import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe as about, format, pick } from '../server/cli/inspect.js'
import { readScan } from '../server/cli/scanFile.js'
import { fintaScansione } from './fintaScansione.js'

const CLI = fileURLToPath(new URL('../server/cli/index.js', import.meta.url))
const dir = await mkdtemp(join(tmpdir(), 'dadaguard-inspect-'))
after(() => rm(dir, { recursive: true, force: true }))
// No credentials, no configuration, and a loader that refuses the AWS SDK: with a file, nothing of that is needed.
const blocker = join(dir, 'no-aws.mjs')
await writeFile(blocker, "import { registerHooks } from 'node:module'\nregisterHooks({ resolve(s, c, next) { if (s.startsWith('@aws-sdk/')) throw new Error('AWS SDK loaded: ' + s); return next(s, c) } })\n")
const env = { PATH: process.env.PATH, HOME: dir, DADAGUARD_CONFIG: 'not: [valid' }
const cli = async (scan, ...args) => {
  const file = join(dir, `${Math.random()}.json`)
  await writeFile(file, typeof scan === 'string' ? scan : JSON.stringify(scan))
  return spawnSync(process.execPath, ['--import', blocker, CLI, 'inspect', ...args, '--from', file], { encoding: 'utf8', timeout: 60_000, env })
}
const show = (scan, name, account) => {
  const { services, fleet, generatedAt } = readScan(scan)
  const d = about(pick(services, name, account), fleet)
  return { d, text: format(d, generatedAt) }
}

describe('inspect', () => {
  test('one service from a file: checks, both directions, no AWS', async () => {
    const r = await cli(fintaScansione({ overall: { api: 'down' } }), 'api', '--account', 'production')
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /^✗ production::api \(ecs, eu-west-1\): down\n {2}read at 2026-01-01T00:00:00\.000Z\n/)
    assert.match(r.stdout, /\nChecks\n {2}✗ runtime {2}down {6}no task running\n/)
    assert.match(r.stdout, /\nDepends on\n(?: {2}.*\n)*? {2}production::main-db \(rds\) {2}inferred \(env\+net\)\n/)
    assert.match(r.stdout, /\nWho depends on it\n(?: {2}.*\n)*? {2}production::acme-public \(alb\) {2}configured \(lb\)\n/)
    assert.doesNotMatch(r.stdout, /Incomplete|not everything/)
  })

  test('--json is the same answer', async () => {
    const scan = fintaScansione()
    const r = await cli(scan, 'main-db', '--json', '--account', 'production')
    const out = JSON.parse(r.stdout)
    assert.deepEqual(out, JSON.parse(JSON.stringify({ generatedAt: scan.generatedAt, ...show(scan, 'main-db', 'production').d })))
    const lb = out.dependents.find((x) => x.id === 'production::acme-public')
    assert.deepEqual([lb.hops, lb.evidence, lb.type], [2, 'inferred', 'alb'])
    assert.match(show(scan, 'main-db', 'production').text, /production::acme-public \(alb\) {2}inferred \(env\+net > lb\), 2 steps through production::api/)
  })

  test('a name that repeats is never a guess', async () => {
    const twin = { name: 'api', account: { key: 'production' }, resourceId: 'production|alb|api', type: 'alb', overall: 'up', checks: {} }
    const scan = fintaScansione({ extra: [{ ...twin, account: { key: 'other' }, resourceId: 'other|ecs|api' }] })
    const r = await cli(scan, 'api')
    assert.equal(r.status, 2)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, /services are called 'api', choose one with --account:\n[^]*production[^]*other/)
    // The same name in the same account: only the identifier of the resource tells them apart.
    const services = readScan(fintaScansione({ extra: [twin] })).services
    assert.throws(() => pick(services, 'api', 'production'), /choose one with the identifier in the last column/)
    assert.equal(pick(services, 'production|alb|api').type, 'alb')
  })

  test('a part of a name is not the name', async () => {
    const r = await cli(fintaScansione(), 'main')
    assert.equal(r.status, 2)
    assert.match(r.stderr, /no service is called 'main'\. Similar names:\n {4}main-db {2}production/)
    assert.match((await cli(fintaScansione(), 'main-db', '--account', 'nowhere')).stderr, /no service 'main-db' in 'nowhere'\. It is in:\n {4}main-db {2}production/)
  })

  test('«no known dependents» only when everything was read', () => {
    const whole = show(fintaScansione({ edges: [] }), 'main-db')
    assert.match(whole.text, /Depends on\n {2}nothing known\n\nWho depends on it\n {2}no known dependents\n/)
    const unread = [{ account: 'production', service: 'production::web', what: 'configuration', reason: 'throttled', error: 'ThrottlingException' }]
    const partly = show(fintaScansione({ edges: [], unread }), 'main-db').text
    assert.match(partly, /no known dependents, but not everything could be read: see below/)
    assert.match(partly, /Incomplete:\n {4}could not read configuration of 1 service \(production::web\) in production: AWS rate limit/)
    assert.match(show(fintaScansione({ unread }), 'main-db').text, /There may be others: not everything could be read/)
    const none = show(fintaScansione({ edges: null }), 'main-db')
    assert.equal(none.d.dependents, null)
    assert.match(none.text, /Who depends on it\n {2}unknown, the dependencies could not be read/)
  })

  test('a permission alone is not a dependency, in either direction', () => {
    const edges = [{ source: 'production::api', target: 'production::assets', vias: ['iam'] }]
    assert.deepEqual(show(fintaScansione({ edges }), 'api', 'production').d.dependencies, [])
    assert.deepEqual(show(fintaScansione({ edges }), 'assets').d.dependents, [])
  })

  test('wrong use exits with 2, and does not quote a broken file', async () => {
    for (const [args, message] of [[[], /which service\?/], [['api', 'web'], /only one service/], [['api', '--lang', 'en'], /--lang cannot be used with --from/], [['api', '--all'], /unknown option --all/]]) {
      const r = await cli(fintaScansione(), ...args)
      assert.deepEqual([r.status, r.stdout], [2, ''])
      assert.match(r.stderr, message)
    }
    const broken = await cli('{"kind":"dadaguard-scan","x":"do-not-pr', 'api')
    assert.equal(broken.status, 2)
    assert.doesNotMatch(broken.stderr, /do-not/)
    assert.equal(spawnSync(process.execPath, [CLI, 'inspect', 'api', '--from', join(dir, 'missing.json')], { env }).status, 2)
  })
})
