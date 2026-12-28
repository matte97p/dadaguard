import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseOptions } from '../server/cli/options.js'
import { buildScan, loadScan, readScan } from '../server/cli/scanFile.js'
import { crosses, serviceTable, tally, unreadLines } from '../server/cli/text.js'

// The real command in a real process: exit codes and streams are half of what it promises. AWS does not answer (the
// address is a closed port), and one declared service is enough to have a result. Made-up names.
const path = (p) => fileURLToPath(new URL(p, import.meta.url))
const CLI = path('../server/cli/index.js')
const env = {
  ...process.env,
  DADAGUARD_CONFIG: 'accounts: { p: { region: eu-west-1 } }\nservices:\n  - { name: jobs, account: p, aws: { type: lambda, function: jobs } }\n  - { name: orders, account: p, aws: { type: sqs, queue: orders } }\n',
  AWS_ACCESS_KEY_ID: 'x',
  AWS_SECRET_ACCESS_KEY: 'x',
  AWS_ENDPOINT_URL: 'http://127.0.0.1:9',
  DADAGUARD_AWS_MAX_ATTEMPTS: '1',
}
const node = async (script, args, extra = {}) => {
  const p = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, ...extra } })
  const text = async (stream) => { let t = ''; for await (const c of stream.setEncoding('utf8')) t += c; return t }
  const [stdout, stderr, status] = await Promise.all([text(p.stdout), text(p.stderr), new Promise((r) => p.on('close', r))])
  return { stdout, stderr, status }
}
const run = (args, extra) => node(CLI, args, extra)
const dir = await mkdtemp(join(tmpdir(), 'dadaguard-scan-'))
after(() => rm(dir, { recursive: true, force: true }))

// Together: they spend almost all their time waiting for an answer that does not come.
describe('command line', { concurrency: true }, () => {
test('a wrong command or option exits with 2, and stdout stays empty', async () => {
  for (const [args, message] of [
    [[], /no command given/],
    [['scna'], /unknown command 'scna'/],
    [['toString'], /unknown command/],
    [['scan', '--josn'], /unknown option --josn/],
    [['scan', 'jobs'], /unexpected argument 'jobs'/],
    [['scan', '--out'], /--out needs a value/],
    [['scan', '--fail-on', 'degradd'], /invalid --fail-on: 'degradd'/],
    [['scan', '--lang', 'xx'], /invalid --lang: 'xx'/],
    [['scan', '--service', 'jobs', '--out', join(dir, 'x.json')], /--service cannot be used with --out/],
    [['scan', '--out', join(dir, 'missing', 'x.json')], /cannot write in/],
  ]) {
    const r = await run(args, { DADAGUARD_CONFIG: 'not: [valid' }) // reading the configuration would be another error
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, message)
    assert.equal(r.stdout, '')
  }
})

test('help is a result: stdout, exit 0', async () => {
  for (const args of [['--help'], ['scan', '--help'], ['scan', '--out', '-h']]) {
    const r = await run(args)
    assert.equal(r.status, 0)
    assert.match(r.stdout, /^Usage: dadaguard/)
  }
})

test('scan: the table and the tally on stdout, the logs on stderr', async () => {
  const r = await run(['scan'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^\? jobs {4}p {2}unknown {2}\S/m)
  assert.match(r.stdout, /^2 services · 2 unknown\n\nIncomplete:\n {4}could not list lambda in p: \S/m)
  assert.doesNotMatch(r.stdout, /"level"/)
  assert.match(r.stderr, /"msg":"status"/)
})

test('scan: thresholds and filter', async () => {
  const strict = await run(['scan', '--fail-on', 'unknown', '--service', 'job'])
  assert.equal(strict.status, 1)
  assert.match(strict.stdout, /1 service · 1 unknown\n[^]*\n\nThreshold crossed: --fail-on unknown/)
  const none = await run(['scan', '--service', 'nobody'])
  assert.equal(none.status, 2)
  assert.match(none.stderr, /no service matched --service 'nobody'/)
})

test('scan: no service at all is not a healthy fleet', async () => {
  const r = await run(['scan'], { DADAGUARD_CONFIG: 'accounts: { p: { region: eu-west-1 } }\ndiscoverAccounts: false\nservices: []\n' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /no service found/)
})

test('scan --json has the services of `check --json`', async () => {
  const mine = JSON.parse((await run(['scan', '--json'])).stdout)
  const check = JSON.parse((await node(path('../scripts/check.js'), ['--json'])).stdout)
  const shape = (r) => r.services.map((s) => [s.name, s.overall, Object.keys(s), Object.entries(s.checks).map(([k, c]) => [k, c.status])])
  assert.deepEqual(shape(mine), shape(check))
  // `check` does not say what could not be listed: here it is in the result, with the reason.
  assert.ok(mine.unread.some((u) => u.account === 'p' && u.what === 'lambda' && u.error))
})

test('scan --json: a large fleet arrives whole through a slow pipe', async () => {
  const services = Array.from({ length: 200 }, (_, i) => `  - { name: queue${i}, account: p, aws: { type: sqs, queue: queue${i} } }`).join('\n')
  const p = spawn(process.execPath, [CLI, 'scan', '--json'], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...env, DADAGUARD_DISCOVER: '0', DADAGUARD_CONFIG: `accounts: { p: { region: eu-west-1 } }\nservices:\n${services}\n` } })
  const exit = new Promise((r) => p.on('exit', r))
  await Promise.race([exit, wait(3000)]) // nobody reads until the buffer of the pipe is full
  let out = ''
  for await (const chunk of p.stdout) out += chunk
  assert.ok(out.length > 65_536, `only ${out.length} bytes: this proves nothing`)
  assert.equal(JSON.parse(out).services.length, 200)
  assert.equal(await exit, 0)
})

test('scan --out: a file only its owner can read, with what could not be read', async () => {
  const file = join(dir, 'scan.json')
  await writeFile(file, 'old', { mode: 0o644 })
  const r = await run(['scan', '--out', file, '--json'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual([saved.kind, saved.version, saved.lang], ['dadaguard-scan', 1, 'en'])
  const printed = JSON.parse(r.stdout)
  assert.deepEqual(saved.status.services, printed.services)
  assert.equal(saved.generatedAt, saved.inventory.generatedAt)
  // The configuration of the function was not read: it is in the file, on stdout, and it crosses `unknown`.
  assert.ok(printed.unread.some((u) => u.service === 'p::jobs' && u.what === 'configuration'))
  // The same things in both; the message of AWS about a list that failed can name who asked, and stays out of the file.
  const what = (list) => list.map((u) => [u.account, u.service, u.what])
  assert.deepEqual(what(saved.inventory.unread), what(printed.unread))
  assert.ok(saved.inventory.unread.filter((u) => !u.reason).every((u) => !('error' in u)))

  const back = await loadScan(file)
  assert.deepEqual(back.services, JSON.parse(await readFile(file, 'utf8')).status.services)
  assert.equal(back.fleet.services.length, 2)
})

test('a scan file that is not one, or not whole, is refused', async () => {
  const scan = buildScan({ status: { generatedAt: '2026-01-01T00:00:00.000Z', mode: 'live', services: [] }, fleet: { services: [] }, lang: 'en' })
  assert.ok(readScan(scan))
  for (const [data, message] of [
    [null, /not a Dadaguard scan/],
    [{ ...scan, kind: 'other' }, /not a Dadaguard scan/],
    [scan.inventory, /not a Dadaguard scan/],
    [{ ...scan, version: 2 }, /version 2 is not supported/],
    [{ ...scan, status: {} }, /not complete/],
    [{ ...scan, inventory: undefined }, /not a Dadaguard inventory/],
    [{ ...scan, inventory: { ...scan.inventory, version: 9 } }, /inventory version 9/],
  ]) assert.throws(() => readScan(data), message)
  const file = join(dir, 'half.json')
  await writeFile(file, '{"kind":"dadaguard-scan","token":"do-not-pr')
  await assert.rejects(loadScan(file), (e) => /not valid JSON/.test(e.message) && !/do-not/.test(e.message))
})

test('the reason in the table is the one of the check that decides the status', async () => {
  const s = { name: 'api', account: { key: 'p' }, overall: 'down', cause: 'runtime', checks: { liveness: { status: 'up', summary: 'fine' }, runtime: { status: 'down', summary: 'no task\nrunning' } } }
  assert.deepEqual(serviceTable([s, { name: 'worker', overall: 'unknown', checks: { version: { status: 'unknown', reason: 'no permission' } } }]), [
    '✗ api     p  down     no task running',
    '? worker  -  unknown  no permission',
  ])
  assert.equal(tally([s, s, { overall: 'up' }]), '3 services · 2 down · 1 up')
})

test('what was not read crosses only `unknown`, whatever it is', async () => {
  const up = [{ overall: 'up', checks: {} }]
  for (const missing of [{ unread: [{ what: 'queues', account: 'p' }] }, { edges: null }]) {
    assert.equal(crosses(up, 'unknown', missing), true)
    assert.equal(crosses(up, 'degraded', missing), false)
    assert.equal(unreadLines(missing).length, 1)
  }
  assert.equal(crosses(up, 'unknown', { unread: [], edges: [] }), false)
  assert.deepEqual(unreadLines({ unread: [], edges: [] }), [])
  assert.deepEqual(unreadLines({ unread: [{ what: 'queues', account: 'p', error: 'denied' }, { account: 'p', service: 'p::jobs', what: 'configuration', reason: 'throttled' }] }), [
    'could not list queues in p: denied',
    'could not read configuration of 1 service (p::jobs) in p: AWS rate limit, read again later',
  ])
})

test('options: an option given twice is a mistake, not a choice', async () => {
  const spec = { usage: 'Usage', positional: 'service', flags: { '--json': 'json' }, values: { '--from': 'from' } }
  assert.deepEqual(parseOptions(['api', '--json', '--from', 'a.json'], spec), { service: 'api', json: true, from: 'a.json' })
  assert.throws(() => parseOptions(['--from', 'a', '--from', 'b'], spec), /given twice/)
  assert.throws(() => parseOptions(['a', 'b'], spec), /only one service/)
})

test('plan:impact still says where it is, and what it could not read', async () => {
  const file = join(dir, 'fleet.json')
  const r = await node(path('../scripts/plan-impact.js'), ['--export-inventory', file], { DADAGUARD_DISCOVER: '0' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '')
  const lines = r.stderr.split('\n').filter((l) => l && !l.startsWith('{')).map((l) => l.replace(/\d+ s$/, 'N s').replaceAll(file, 'FILE'))
  assert.deepEqual(lines.filter((l) => !l.includes('not read')), [
    'dadaguard plan-impact: reading services…',
    'dadaguard plan-impact: services read in N s',
    'dadaguard plan-impact: reading dependencies…',
    'dadaguard plan-impact: dependencies read in N s',
    '2 services, 0 dependencies → FILE',
  ])
  assert.match(r.stderr, /dadaguard plan-impact: not read: configuration of 1 service \(p::jobs\) in p: /)
  assert.ok(JSON.parse(await readFile(file, 'utf8')).unread.length)
})
})
