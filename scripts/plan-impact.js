// What a Terraform plan touches, and who depends on it. Read-only: it does not run Terraform, and calls
// only the AWS read APIs that the dashboard already uses.
//
//   npm run plan:impact -- plan.json                         # reads services and topology from AWS
//   npm run -s plan:impact -- plan.json --json               # machine-readable (-s: no npm header on stdout)
//   npm run plan:impact -- plan.json --all-dependents        # lists who depends on every service touched
//   npm run plan:impact -- plan.json --account production    # the account of the plan, when names repeat
//   npm run plan:impact -- plan.json --inventory fleet.json  # offline: no AWS call, no credentials
//   npm run plan:impact -- --export-inventory fleet.json     # writes that file
//
// `-` reads the plan from stdin. Exit code: 0 analyzed, 2 could not be analyzed. What to do with the
// result is up to whoever reads it.
import { readFile, writeFile } from 'node:fs/promises'
import { analyzePlanImpact, formatPlanImpact, unreadLine } from '../server/terraform/planImpact.js'
import { serviceRefs } from '../server/terraform/planMapping.js'
import { buildInventory, readInventory } from '../server/terraform/inventory.js'
import { raggruppaLetture } from '../shared/letture.js'

// The logger writes info lines to stdout: here stdout is the report, everything else goes to stderr.
const print = console.log.bind(console)
console.log = console.error

const USAGE = 'Usage: node scripts/plan-impact.js <plan.json | -> [--json] [--all-dependents] [--account <key>] [--inventory <file>]\n       node scripts/plan-impact.js --export-inventory <file>'

function parseArgs(argv) {
  const out = { plan: null, json: false }
  const valued = { '--account': 'account', '--inventory': 'inventory', '--export-inventory': 'exportTo' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') out.json = true
    else if (a === '--all-dependents') out.allDependents = true
    else if (valued[a]) {
      const v = argv[++i]
      if (!v || v.startsWith('--')) throw new Error(`${a} needs a value\n${USAGE}`)
      out[valued[a]] = v
    } else if (a !== '-' && a.startsWith('-')) throw new Error(`unknown option ${a}\n${USAGE}`)
    else if (out.plan) throw new Error(`only one plan at a time\n${USAGE}`)
    else out.plan = a
  }
  if (Boolean(out.plan) === Boolean(out.exportTo)) throw new Error(USAGE)
  return out
}

async function readJson(path, what) {
  let raw
  if (path === '-') {
    const chunks = []
    for await (const c of process.stdin) chunks.push(Buffer.from(c))
    raw = Buffer.concat(chunks).toString('utf8')
  } else raw = await readFile(path, 'utf8')
  try {
    return JSON.parse(raw)
  } catch {
    // Never the original message: V8 quotes the start of the input, and a plan can hold secrets.
    throw new Error(`${what} is not valid JSON`)
  }
}

// Imported only when needed: the offline path must not load the AWS SDK, nor look for a configuration.
async function readFleet() {
  const [{ resolveServices }, { deduceTopology }] = await Promise.all([import('../server/status.js'), import('../server/topology/deduce.js')])
  // On a large fleet this takes minutes, almost all spent waiting for AWS: say where it is.
  const step = async (what, work) => {
    const from = performance.now()
    console.error(`dadaguard plan-impact: reading ${what}…`)
    const result = await work()
    console.error(`dadaguard plan-impact: ${what} read in ${Math.round((performance.now() - from) / 1000)} s`)
    return result
  }
  const { services, accounts, discoveryProblems } = await step('services', resolveServices)
  if (!services.length) throw new Error('no service found: check the AWS credentials, or use --inventory')
  // An IAM permission alone is not a dependency here, so the slowest pass would be read to be thrown away.
  const topology = await step('dependencies', () => deduceTopology(services, accounts, { iam: false, riferimenti: true })).then(
    (t) => t,
    (err) => {
      console.error(`dadaguard plan-impact: topology not read: ${err.message}`)
      return { edges: null, refs: null, unread: [] }
    },
  )
  // The reasons are already on stderr, from the logger. What could not be read goes in the report: a
  // resource nobody could list must not look like a resource nobody monitors.
  const unread = (discoveryProblems ?? []).flatMap((d) => (d.problems ?? []).map((p) => ({ account: d.account ?? null, what: p.what })))
  // Said here too, and not only in the report: an exported inventory is read later, by someone else.
  for (const g of raggruppaLetture(topology.unread)) console.error(`dadaguard plan-impact: not read: ${unreadLine(g)}`)
  return { services, accounts, edges: topology.edges, refs: topology.refs, unread: [...unread, ...topology.unread] }
}

// The inventory stores the references already in the form the mapping compares.
const canonical = (fleet) => ({ ...fleet, refs: fleet.refs && Object.fromEntries(Object.entries(fleet.refs).map(([k, r]) => [k, serviceRefs(r)])) })

try {
  const args = parseArgs(process.argv.slice(2))
  if (args.exportTo) {
    const inventory = buildInventory(await readFleet())
    await writeFile(args.exportTo, `${JSON.stringify(inventory, null, 2)}\n`, { mode: 0o600 })
    console.error(`${inventory.services.length} services, ${inventory.edges?.length ?? 'unknown'} dependencies → ${args.exportTo}`)
  } else {
    const plan = await readJson(args.plan, 'the plan')
    const fleet = args.inventory ? readInventory(await readJson(args.inventory, 'the inventory')) : canonical(await readFleet())
    if (args.account && !(args.account in fleet.accounts)) {
      throw new Error(`unknown account '${args.account}' (known: ${Object.keys(fleet.accounts).join(', ') || 'none'})`)
    }
    const report = analyzePlanImpact(plan, { ...fleet, account: args.account ?? null })
    print(args.json ? JSON.stringify(report, null, 2) : formatPlanImpact(report, args))
  }
  // Writing to a pipe is asynchronous: exiting right away cut a large report at 64 KB. The callback of an
  // empty write comes after everything before it is out.
  await new Promise((done) => process.stdout.write('', done))
  process.exit(0)
} catch (err) {
  console.error(`dadaguard plan-impact: ${err.message}`)
  process.exit(2)
}
