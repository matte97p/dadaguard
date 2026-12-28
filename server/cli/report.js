// dadaguard report: a saved scan for people, with the impact of a Terraform plan if there is one. It never calls AWS,
// and needs no credentials: whoever comments on a pull request must not have them.
import { FAIL_ON, shouldFail } from '../cliPolicy.js'
import { analyzePlanImpact, formatPlanImpact } from '../terraform/planImpact.js'
import { topologyNodeId } from '../../shared/nodeId.js'
import { checkAccount, readJson } from './input.js'
import { markdown } from './markdown.js'
import { parseOptions, UsageError } from './options.js'
import { loadScan } from './scanFile.js'
import { count, crosses, oneLine, reasonOf, symbol, tally, unreadLines } from './text.js'

export const REPORT_VERSION = 1
export const FAIL_ON_PLAN = ['none', 'destroy']
const FORMATS = ['text', 'md', 'json']

export const usage = `Usage: dadaguard report --from <file> [--plan <file | ->] [--account <key>]
                        [--fail-on none|down|degraded|unknown] [--fail-on-plan none|destroy] [--format text|md|json]`
const spec = {
  usage,
  values: { '--from': 'from', '--plan': 'plan', '--account': 'account', '--fail-on': ['failOn', FAIL_ON], '--fail-on-plan': ['failOnPlan', FAIL_ON_PLAN], '--format': ['format', FORMATS] },
}

// Down, degraded, unknown, and those that look fine but have a check nobody could verify. What the plan touches first:
// it is what the reader is deciding about.
const RANK = { down: 0, degraded: 1, unknown: 2 }
function problems(services, touched) {
  return services
    .filter((s) => shouldFail([s], 'unknown'))
    .map((s) => {
      const id = topologyNodeId(s.name, s.account)
      const unverified = s.overall in RANK ? null : Object.entries(s.checks ?? {}).find(([, c]) => c?.status === 'unknown')
      const reason = unverified ? `${unverified[0]} not verified: ${unverified[1].summary ?? unverified[1].reason ?? ''}` : reasonOf(s)
      return { id, type: s.type ?? null, overall: s.overall, reason: oneLine(reason), touched: touched.has(id) }
    })
    .sort((a, b) => b.touched - a.touched || (RANK[a.overall] ?? 3) - (RANK[b.overall] ?? 3) || a.id.localeCompare(b.id))
}

// `unknown` = the parser does not know what the plan does to it, so it cannot say that it survives.
export const destroys = (impact) => impact.services.filter((s) => s.effect === 'destroyed' || s.effect === 'unknown').map((s) => s.id)

export function buildReport({ generatedAt, mode, services, fleet }, { plan = null, account = null, failOn = 'none', failOnPlan = 'none' } = {}) {
  const impact = plan && analyzePlanImpact(plan, { ...fleet, account })
  const crossed = [
    ...(crosses(services, failOn, fleet) ? [`--fail-on ${failOn}`] : []),
    ...(impact && failOnPlan === 'destroy' && destroys(impact).length ? [`--fail-on-plan ${failOnPlan}`] : []),
  ]
  return {
    version: REPORT_VERSION,
    scannedAt: generatedAt,
    mode,
    fleet: { services: services.length, status: count(services, 'overall'), problems: problems(services, new Set(impact?.services.map((s) => s.id))) },
    plan: impact,
    unread: fleet.unread,
    // `false` = the dependencies could not be read at all.
    dependencies: fleet.edges !== null,
    thresholds: { failOn, failOnPlan, crossed },
  }
}

export function text(r, services) {
  const missing = unreadLines({ unread: r.unread, edges: r.dependencies ? undefined : null })
  return [
    `Dadaguard report, from a scan of ${r.scannedAt ?? 'an unknown time'}`,
    // It says by itself what could not be read.
    ...(r.plan ? ['', formatPlanImpact(r.plan)] : []),
    '',
    `Fleet: ${tally(services)}`,
    ...r.fleet.problems.map((p) => `    ${symbol(p.overall)} ${p.id}${p.type ? ` (${p.type})` : ''}: ${p.overall}${p.reason ? `, ${p.reason}` : ''}${p.touched ? '  [touched by the plan]' : ''}`),
    ...(missing.length && !r.plan ? ['', 'Incomplete:', ...missing.map((l) => `    ${l}`)] : []),
    ...r.thresholds.crossed.map((t) => `\nThreshold crossed: ${t}`),
  ].join('\n')
}

export async function run(argv, { print }) {
  const { from, plan, account = null, failOn, failOnPlan, format = 'text' } = parseOptions(argv, spec)
  if (!from) throw new UsageError(`--from is needed: write a scan with \`dadaguard scan --out <file>\`\n${usage}`)
  // A gate on a plan that is not there would always be green.
  if (!plan && (failOnPlan || account)) throw new UsageError(`${failOnPlan ? '--fail-on-plan' : '--account'} needs --plan\n${usage}`)
  const scan = await loadScan(from)
  checkAccount(account, scan.fleet.accounts)
  const r = buildReport(scan, { plan: plan ? await readJson(plan, 'the plan') : null, account, failOn, failOnPlan })
  print(format === 'json' ? JSON.stringify(r, null, 2) : format === 'md' ? markdown(r, scan.services) : text(r, scan.services))
  return r.thresholds.crossed.length ? 1 : 0
}
