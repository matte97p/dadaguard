import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { analyzePlanImpact, effectOf, formatPlanImpact } from '../server/terraform/planImpact.js'
import { buildInventory, readInventory } from '../server/terraform/inventory.js'

const path = (n) => fileURLToPath(new URL(n, import.meta.url))
const load = (n) => JSON.parse(readFileSync(path(`./fixtures/terraform/${n}.json`), 'utf8'))
const plan = load('plan')
const fleet = readInventory(load('inventory'))
const report = analyzePlanImpact(plan, fleet)
const service = (r, id) => r.services.find((s) => s.id === id)

test('impact: only the resource that IS the service can take it away', () => {
  assert.equal(effectOf({ action: 'delete' }, 'self'), 'destroyed')
  assert.equal(effectOf({ action: 'replace' }, 'self'), 'replaced')
  // Every ECS deploy replaces the task definition: calling it an outage would make the report noise.
  assert.equal(effectOf({ action: 'replace' }, 'used-by'), 'changed')
  assert.equal(effectOf({ action: 'delete' }, 'part-of'), 'changed')
  assert.equal(effectOf({ action: 'forget' }, 'self'), 'unmanaged')
  assert.equal(effectOf({ action: 'unknown' }, 'part-of'), 'unknown')
  assert.equal(effectOf({ action: 'delete', deposed: true }, 'self'), 'none')
})

test('impact: effects of a realistic plan, worst first', () => {
  assert.deepEqual(report.services.map((s) => [s.id, s.effect, s.interrupts]), [
    ['production::acme-old', 'destroyed', true],
    ['production::main-db', 'replaced', true],
    ['production::acme-public', 'changed', false],
    ['production::acme-report', 'changed', false],
    ['production::acme-thumbs', 'changed', false],
    ['production::api', 'changed', false],
    ['production::assets', 'changed', false],
    ['production::bastion', 'none', false],
  ])
  assert.equal(service(report, 'production::main-db').replaceOrder, 'destroy-first')
})

test('impact: unchanged resources and data sources are not in the report', () => {
  const addresses = report.changes.map((c) => c.address)
  for (const a of ['aws_lb.public', 'module.api.aws_iam_role.task', 'data.aws_iam_policy_document.queue']) assert.ok(!addresses.includes(a), a)
  assert.equal(report.summary.changes, addresses.length)
})

test('impact: multi-hop dependents keep provenance, and a chain is as good as its weakest link', () => {
  const d = Object.fromEntries(service(report, 'production::main-db').dependents.map((x) => [x.id, x]))
  assert.deepEqual(Object.keys(d).sort(), ['production::acme-public', 'production::acme-report', 'production::api', 'production::web'])
  const lb = d['production::acme-public']
  assert.equal(lb.hops, 2)
  assert.equal(lb.evidence, 'inferred', 'configured lb link behind an inferred one')
  assert.deepEqual(lb.path, [
    { from: 'production::api', to: 'production::main-db', vias: ['env', 'net'], evidence: 'inferred' },
    { from: 'production::acme-public', to: 'production::api', vias: ['lb'], evidence: 'configured' },
  ])
  assert.equal(d['production::api'].alsoChanged, true)
  assert.equal(d['production::web'].alsoChanged, false)
})

test('impact: an IAM permission alone is not a dependency, as in the topology page', () => {
  assert.ok(!service(report, 'production::main-db').dependents.some((d) => d.id === 'production::acme-thumbs'))
})

test('impact: with no topology the dependents are unknown, not zero', () => {
  const r = analyzePlanImpact(plan, { ...fleet, edges: null })
  assert.equal(r.topology.status, 'unavailable')
  assert.equal(service(r, 'production::main-db').dependents, null)
  assert.equal(r.summary.dependentsOfInterrupted, null)
  assert.match(formatPlanImpact(r), /who depends on it: unknown/)
  assert.doesNotMatch(formatPlanImpact(r), /no known dependents/)
})

test('impact: the number of dependents comes with how many are direct and how far to trust them', () => {
  const text = formatPlanImpact(report)
  const api = text.split('\n\n').find((b) => b.includes('production::api (ecs)'))
  assert.match(api, /2 services may depend on it: 2 directly; 1 configured, 1 inferred$/m)
  assert.doesNotMatch(api, /production::web/, 'not spelled out: the service is not taken away')
  const db = text.split('\n\n').find((b) => b.includes('main-db'))
  assert.match(db, /4 services may depend on it: 2 directly; 4 inferred:/)
  const all = formatPlanImpact(report, { allDependents: true }).split('\n\n').find((b) => b.includes('production::api (ecs)'))
  assert.match(all, /production::web {2}inferred \(env\)/)
  assert.match(all, /production::acme-public {2}configured \(lb\)/)
})

test('impact: what could not be listed is said, next to what looks not monitored', () => {
  const r = analyzePlanImpact(plan, { ...fleet, unread: [{ account: 'production', what: 'lambda' }, { account: 'production', what: 'ecs' }] })
  assert.match(formatPlanImpact(r), /Incomplete: could not list lambda, ecs in production/)
  assert.doesNotMatch(formatPlanImpact(report), /Incomplete/)
})

test('impact: every change not linked to a service is listed with its reason', () => {
  assert.deepEqual(
    report.changes.filter((c) => c.mapping.status !== 'mapped').map((c) => [c.address, c.mapping.status, c.mapping.reason]),
    [
      ['aws_lambda_function.jobs["new"]', 'new', undefined],
      ['aws_cloudwatch_log_group.api', 'unmapped', 'unsupported-type'],
      ['aws_sqs_queue.jobs', 'unmapped', 'not-monitored'],
    ],
  )
})

test('impact: ambiguous resources are never attached, and the report says between what', () => {
  const twins = { services: ['a', 'b'].map((account) => ({ name: 'jobs', account, aws: { type: 'lambda', function: 'jobs' } })), edges: [] }
  const p = { resource_changes: [{ address: 'aws_lambda_function.x', mode: 'managed', type: 'aws_lambda_function', change: { actions: ['delete'], before: { function_name: 'jobs' }, after: null } }] }
  const r = analyzePlanImpact(p, twins)
  assert.deepEqual(r.services, [])
  assert.match(formatPlanImpact(r), /more than one service matches \(a::jobs, b::jobs\)/)
})

test('impact: no plan value in the report, in either form', () => {
  for (const out of [JSON.stringify(report), formatPlanImpact(report)]) assert.doesNotMatch(out, /hunter2|arn:aws|sg-0|111122223333|cron\(|postgres/)
})

test('inventory: only identities leave, and the analysis does not change', () => {
  const services = fleet.services.map((s) => ({ ...s, healthUrl: 'https://x/?token=s3cr3t', ssm: { path: '/s3cr3t' }, aws: { ...s.aws, soglie: { rate: 1 }, note: 's3cr3t' } }))
  const accounts = { production: { roleArn: 'arn:aws:iam::111122223333:role/ro', externalId: 's3cr3t', region: 'eu-west-1' }, staging: { accountId: '444455556666' } }
  const inventory = buildInventory({ services, accounts, edges: fleet.edges })
  assert.doesNotMatch(JSON.stringify(inventory), /s3cr3t|soglie|externalId/)
  assert.equal(inventory.accounts.production.accountId, '111122223333')
  assert.deepEqual(analyzePlanImpact(plan, readInventory(JSON.parse(JSON.stringify(inventory)))), report)
})

test('inventory: a file of another kind or version is refused', () => {
  assert.throws(() => readInventory(plan), /not a Dadaguard inventory/)
  assert.throws(() => readInventory({ version: 9, services: [] }), /version 9 is not supported/)
})

const cli = (args, opts = {}) => spawnSync(process.execPath, [path('../scripts/plan-impact.js'), ...args], { encoding: 'utf8', timeout: 60_000, ...opts })
const PLAN = path('./fixtures/terraform/plan.json')
const INVENTORY = path('./fixtures/terraform/inventory.json')

test('plan:impact CLI: offline, text and JSON', () => {
  // No configuration and no credentials: the offline path must not look for them.
  const env = { PATH: process.env.PATH, HOME: '/nonexistent' }
  const text = cli([PLAN, '--inventory', INVENTORY], { env })
  assert.equal(text.status, 0, text.stderr)
  assert.match(text.stdout, /✗ production::main-db \(rds\): REPLACED, removed before the new one exists/)
  assert.equal(text.stderr, '')
  const json = cli(['-', '--inventory', INVENTORY, '--json'], { env, input: readFileSync(PLAN) })
  assert.deepEqual(JSON.parse(json.stdout), JSON.parse(JSON.stringify(report)))
})

test('plan:impact CLI: a large report arrives whole, even to a slow reader', async () => {
  const resource_changes = Array.from({ length: 600 }, (_, i) => ({
    address: `aws_lambda_function.f["${i}"]`, mode: 'managed', type: 'aws_lambda_function',
    change: { actions: ['update'], before: { function_name: `f${i}`, memory_size: 1 }, after: { function_name: `f${i}`, memory_size: 2 } },
  }))
  const p = spawn(process.execPath, [path('../scripts/plan-impact.js'), '-', '--inventory', INVENTORY, '--json'], { stdio: ['pipe', 'pipe', 'ignore'] })
  const exit = new Promise((r) => p.on('exit', r))
  p.stdin.end(JSON.stringify({ resource_changes }))
  // Nobody reads until the pipe is full: that is where the early exit used to cut.
  await Promise.race([exit, wait(1500)])
  let out = ''
  for await (const chunk of p.stdout) out += chunk
  assert.ok(out.length > 65_536)
  assert.equal(JSON.parse(out).changes.length, 600)
  assert.equal(await exit, 0)
})

test('plan:impact CLI: errors exit 2, on stderr, without quoting the plan', () => {
  for (const [args, input, expected] of [
    [[], '', /Usage/],
    [[PLAN, '--nope'], '', /unknown option --nope/],
    [[PLAN, '--account'], '', /--account needs a value/],
    [[PLAN, '--inventory', INVENTORY, '--account', 'prodution'], '', /unknown account 'prodution' \(known: production, staging\)/],
    [['-', '--inventory', INVENTORY], 'password=s3cr3t', /the plan is not valid JSON/],
    [[PLAN, '--inventory', PLAN], '', /not a Dadaguard inventory/],
  ]) {
    const r = cli(args, { input })
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, expected)
    assert.doesNotMatch(r.stderr, /s3cr3t/)
    assert.equal(r.stdout, '')
  }
})

test('plan:impact CLI: the inventory it writes is private and can be read back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dadaguard-inventory-'))
  try {
    const file = join(dir, 'fleet.json')
    // Declared services and one declared dependency; AWS does not answer, and the file says so.
    const config = `
accounts: { production: { accountId: "111122223333", region: eu-west-1 } }
services:
  - { name: main-db, account: production, aws: { type: rds, instance: acme-main } }
  - { name: api, account: production, dependsOn: [main-db], aws: { type: ecs, cluster: acme-production, service: api } }
`
    const env = { ...process.env, DADAGUARD_CONFIG: config, AWS_ACCESS_KEY_ID: 'x', AWS_SECRET_ACCESS_KEY: 'x', AWS_ENDPOINT_URL: 'http://127.0.0.1:9', DADAGUARD_AWS_MAX_ATTEMPTS: '1' }
    const r = cli(['--export-inventory', file], { env })
    assert.equal(r.status, 0, r.stderr)
    assert.equal((await stat(file)).mode & 0o777, 0o600)
    const read = readInventory(JSON.parse(await readFile(file, 'utf8')))
    assert.deepEqual(read.edges, [{ source: 'production::api', target: 'production::main-db', vias: ['declared'] }])
    assert.ok(read.unread.some((u) => u.what === 'lambda'))
    assert.match(r.stderr, /services read in \d+ s[\s\S]*dependencies read in \d+ s/)
    assert.equal(r.stdout, '')
    assert.match(cli([PLAN, '--inventory', file]).stdout, /production::api {2}declared \(declared\)/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
