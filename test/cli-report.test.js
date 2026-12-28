import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { buildReport, text } from '../server/cli/report.js'
import { code, markdown } from '../server/cli/markdown.js'
import { readScan } from '../server/cli/scanFile.js'
import { fintaScansione } from './fintaScansione.js'

const path = (p) => fileURLToPath(new URL(p, import.meta.url))
const CLI = path('../server/cli/index.js')
const PLAN = path('./fixtures/terraform/plan.json')
const INVENTORY = path('./fixtures/terraform/inventory.json')
const plan = JSON.parse(readFileSync(PLAN, 'utf8'))
const dir = await mkdtemp(join(tmpdir(), 'dadaguard-report-'))
after(() => rmSync(dir, { recursive: true, force: true }))
// No credentials, no configuration, and a loader that refuses the AWS SDK.
const blocker = join(dir, 'no-aws.mjs')
await writeFile(blocker, "import { registerHooks } from 'node:module'\nregisterHooks({ resolve(s, c, next) { if (s.startsWith('@aws-sdk/')) throw new Error('AWS SDK loaded: ' + s); return next(s, c) } })\n")
const env = { PATH: process.env.PATH, HOME: dir, DADAGUARD_CONFIG: 'not: [valid' }
const save = async (scan) => {
  const file = join(dir, `${Math.random()}.json`)
  await writeFile(file, typeof scan === 'string' ? scan : JSON.stringify(scan))
  return file
}
const cli = async (scan, args, opts = {}) => spawnSync(process.execPath, ['--import', blocker, CLI, 'report', '--from', await save(scan), ...args], { encoding: 'utf8', timeout: 60_000, env, ...opts })
const render = (scan, opts) => {
  const s = readScan(scan)
  const r = buildReport(s, opts)
  return { r, md: markdown(r, s.services), txt: text(r, s.services) }
}
const res = (type, values, address, actions = ['update']) => ({ address, mode: 'managed', type, change: { actions, before: values, after: actions[0] === 'delete' ? null : values } })

describe('report', () => {
  test('the three formats, without AWS', async () => {
    const scan = fintaScansione({ overall: { api: 'down' } })
    const args = ['--plan', PLAN, '--account', 'production']
    const txt = await cli(scan, args)
    assert.equal(txt.status, 0, txt.stderr)
    assert.match(txt.stdout, /^Dadaguard report, from a scan of 2026-01-01T00:00:00\.000Z\n\nTerraform plan: 16 changes, 8 monitored services touched\n/)
    assert.match(txt.stdout, /\nFleet: 10 services · 2 down · 8 up\n {4}✗ production::api \(ecs\): down, no task running {2}\[touched by the plan\]\n {4}✗ staging::api \(ecs\): down, no task running$/m)
    const md = await cli(scan, [...args, '--format', 'md'])
    assert.match(md.stdout, /- ✗ `production::acme-old` \(`lambda`\): \*\*DESTROYED\*\*/)
    assert.match(md.stdout, /- ✗ `production::api` \(`ecs`\): down, `no task running` \*\*touched by the plan\*\*/)
    const json = JSON.parse((await cli(scan, [...args, '--format', 'json'])).stdout)
    assert.deepEqual(json.fleet.problems.map((p) => [p.id, p.touched]), [['production::api', true], ['staging::api', false]])
  })

  test('the impact is the one of `plan:impact` on the same inventory', async () => {
    const mine = JSON.parse((await cli(fintaScansione(), ['--plan', PLAN, '--account', 'production', '--format', 'json'])).stdout)
    const other = spawnSync(process.execPath, [path('../scripts/plan-impact.js'), PLAN, '--inventory', INVENTORY, '--account', 'production', '--json'], { encoding: 'utf8', env })
    assert.deepEqual(mine.plan, JSON.parse(other.stdout))
  })

  test('the plan can come from stdin', async () => {
    const r = await cli(fintaScansione(), ['--plan', '-', '--format', 'json'], { input: JSON.stringify({ resource_changes: [] }) })
    assert.equal(JSON.parse(r.stdout).plan.summary.changes, 0)
  })

  test('thresholds: nothing fails by default, and each gate says that it did', async () => {
    const down = fintaScansione({ overall: { web: 'down' } })
    assert.equal((await cli(down, ['--plan', PLAN])).status, 0)
    const fleet = await cli(down, ['--fail-on', 'down'])
    assert.equal(fleet.status, 1)
    assert.match(fleet.stdout, /Threshold crossed: --fail-on down$/m)
    const destroy = await cli(fintaScansione(), ['--plan', PLAN, '--fail-on-plan', 'destroy', '--format', 'md'])
    assert.equal(destroy.status, 1)
    assert.match(destroy.stdout, /\*\*Threshold crossed:\*\* `--fail-on-plan destroy`/)
  })

  test('--fail-on-plan destroy: destroyed or unknown, not replaced', () => {
    const crossed = (actions) => render(fintaScansione(), { plan: { resource_changes: [res('aws_s3_bucket', { bucket: 'acme-assets' }, 'aws_s3_bucket.assets', actions)] }, failOnPlan: 'destroy' })
    const assets = readScan(fintaScansione()).fleet.services.find((s) => s.name === 'assets').aws.bucket
    assert.equal(assets, 'acme-assets')
    assert.deepEqual(crossed(['delete']).r.thresholds.crossed, ['--fail-on-plan destroy'])
    assert.deepEqual(crossed(['something-new']).r.thresholds.crossed, ['--fail-on-plan destroy'])
    assert.deepEqual(crossed(['delete', 'create']).r.thresholds.crossed, [])
    assert.deepEqual(crossed(['update']).r.thresholds.crossed, [])
  })

  test('what was not read is in every format, and crosses only `unknown`', () => {
    const unread = [{ account: 'production', what: 'queues' }, { account: 'production', service: 'production::web', what: 'configuration', reason: 'denied', error: 'AccessDenied' }]
    for (const opts of [{}, { plan }]) {
      const { r, md, txt } = render(fintaScansione({ unread }), { ...opts, failOn: 'unknown' })
      assert.deepEqual(r.thresholds.crossed, ['--fail-on unknown'])
      assert.deepEqual(r.unread, unread)
      for (const out of [md, txt]) assert.match(out, /Incomplete[^]*queues[^]*configuration of 1 service \(production::web\)[^]*permission missing/)
      assert.deepEqual(render(fintaScansione({ unread }), { ...opts, failOn: 'degraded' }).r.thresholds.crossed, [])
    }
    const blind = render(fintaScansione({ edges: null }), { plan, failOn: 'unknown' })
    assert.deepEqual([blind.r.dependencies, blind.r.thresholds.crossed.length], [false, 1])
    assert.match(blind.md, /who depends on it: unknown, the dependencies could not be read/)
    assert.doesNotMatch(blind.md, /no known dependents/)
    assert.deepEqual(render(fintaScansione(), { failOn: 'unknown' }).r.thresholds.crossed, [])
  })

  test('a service that looks fine with a check nobody verified is listed, with that check', () => {
    const { r } = render(fintaScansione({ checks: { web: { runtime: { status: 'up', summary: 'running' }, alarms: { status: 'unknown', reason: 'no permission' } } } }), {})
    assert.deepEqual(r.fleet.problems.map((p) => [p.id, p.overall, p.reason]), [['production::web', 'up', 'alarms not verified: no permission']])
  })

  test('Markdown: a name cannot add a link, a mention, a row or HTML', () => {
    const hostile = ['[click](https://evil.example)', '@someone please', 'a|b', '`code` ``more``', '<img src=x onerror=1>', 'x\n\n# Title\n- item', '![i](https://evil.example/i.png)', '</details>#12', 'a\u202Eb']
    const plan = { resource_changes: hostile.map((h, i) => res('aws_unknown_thing', {}, `aws_unknown_thing.x["${h}"]`, i % 2 ? ['delete'] : ['update'])) }
    const scan = fintaScansione({ unread: hostile.map((h) => ({ account: h, what: h })), checks: Object.fromEntries(['web', 'assets'].map((n, i) => [n, { runtime: { status: 'down', summary: hostile[i] } }])), overall: { web: 'down', assets: 'down' } })
    scan.status.services[0].name = hostile[0]
    scan.status.services[0].overall = 'down'
    const { md } = render(scan, { plan })
    // Without the code spans, what is left is only text of ours.
    const outside = md.replace(/(`+)(?!`)[^]*?[^`]\1(?!`)/g, '')
    assert.doesNotMatch(outside, /evil|@|\[|\]|img|Title|#12|\u202E/)
    assert.equal(md.split('\n').filter((l) => l === '# Title').length, 0)
    assert.equal(outside.match(/<\/details>/g).length, 1, 'only ours')
  })

  test('Markdown: a code span holds any text', () => {
    for (const [value, expected] of [['api', '`api`'], ['a`b', '``a`b``'], ['`a`', '`` `a` ``'], ['a``b`c', '```a``b`c```'], ['', '`-`'], [null, '`-`'], ['a\nb', '`a b`']]) assert.equal(code(value), expected)
    assert.ok(code('x'.repeat(5000)).length < 250)
  })

  test('Markdown: a huge plan still fits in a comment, and says what it cut', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ name: `fn-${i}`, account: 'production', aws: { type: 'lambda', function: `fn-${i}` } }))
    const scan = fintaScansione({ edges: many.slice(1).map((s) => ({ source: `production::${s.name}`, target: 'production::fn-0', vias: ['env'] })) })
    scan.inventory.services = many
    const { md, txt } = render(scan, { plan: { resource_changes: [...many.map((s) => res('aws_lambda_function', { function_name: s.name }, `aws_lambda_function.${s.name}`, ['delete'])), ...many.map((s) => res('aws_unknown_thing', {}, `aws_unknown_thing.${s.name}`))] } })
    assert.ok(md.length < 65_536, `${md.length} characters`)
    for (const n of [375, 380, 389]) assert.match(md, new RegExp(`and ${n} more`))
    assert.equal(txt.match(/DESTROYED/g).length, 400)
    // Long names, everywhere: the lists are cut and it is still too much. The end is ours, and nothing stays open.
    const long = (i) => `${'n'.repeat(180)}${i}`
    const wide = { resource_changes: Array.from({ length: 25 }, (_, i) => [1, 2, 3, 4, 5].map((k) => res('aws_lambda_alias', { function_name: `fn-${i}` }, `${long(i)}.${k}`))).flat() }
    const deep = buildReport(readScan(scan), { plan: wide })
    for (const s of deep.plan.changes) for (const x of s.services) x.through = Array.from({ length: 10 }, (_, i) => long(i))
    const cut = markdown(deep, [])
    assert.ok(cut.length < 65_536, `${cut.length} characters`)
    assert.match(cut, /Cut here: the report is longer than a comment can be\.[^]*<sub>From a scan of/)
    assert.equal((cut.match(/<details>/g) ?? []).length, (cut.match(/<\/details>/g) ?? []).length)
  })

  test('a large report arrives whole through a slow pipe', async () => {
    const scan = fintaScansione({ extra: Array.from({ length: 2000 }, (_, i) => ({ name: `job-${i}`, account: { key: 'production' }, type: 'lambda', overall: 'down', checks: {} })) })
    const p = spawn(process.execPath, [CLI, 'report', '--from', await save(scan), '--format', 'json'], { stdio: ['ignore', 'pipe', 'ignore'], env })
    const exit = new Promise((r) => p.on('exit', r))
    await Promise.race([exit, wait(1500)])
    let out = ''
    for await (const chunk of p.stdout) out += chunk
    assert.ok(out.length > 65_536)
    assert.equal(JSON.parse(out).fleet.problems.length, 2000)
    assert.equal(await exit, 0)
  })

  test('wrong use exits with 2, before reading, and never quotes a file', async () => {
    const usage = (args, message) => {
      const r = spawnSync(process.execPath, [CLI, 'report', ...args], { encoding: 'utf8', env })
      assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '))
      assert.match(r.stderr, message)
      assert.doesNotMatch(r.stderr, /do-not/)
    }
    const good = await save(fintaScansione())
    usage([], /--from is needed/)
    usage(['--from', good, '--fail-on-plan', 'destroy'], /--fail-on-plan needs --plan/)
    usage(['--from', good, '--account', 'production'], /--account needs --plan/)
    usage(['--from', good, '--fail-on-plan', 'replace', '--plan', PLAN], /invalid --fail-on-plan: 'replace'/)
    usage(['--from', good, '--format', 'html'], /invalid --format/)
    usage(['--from', good, '--plan', PLAN, '--account', 'toString'], /unknown account 'toString' \(known: production, staging\)/)
    usage(['--from', await save('{"kind":"dadaguard-scan","x":"do-not-pr')], /the scan is not valid JSON/)
    usage(['--from', good, '--plan', await save('do-not-print')], /the plan is not valid JSON/)
    usage(['--from', PLAN], /not a Dadaguard scan/)
  })
})
