// dadaguard inspect: one service. Its checks with their reasons, what it depends on, who depends on it, and what
// could not be read.
import { LANGS } from '../i18n.js'
import { topologyNodeId } from '../../shared/nodeId.js'
import { dipendentiConPercorso, provaDi, usabile } from '../../shared/topologia.js'
import { parseOptions, UsageError } from './options.js'
import { loadScan } from './scanFile.js'
import { oneLine, plural, symbol, unreadLines } from './text.js'

export const usage = 'Usage: dadaguard inspect <service> [--account <key>] [--from <file>] [--lang <code>] [--json]'
const spec = { usage, positional: 'service', flags: { '--json': 'json' }, values: { '--account': 'account', '--from': 'from', '--lang': ['lang', LANGS] } }

async function live(lang) {
  const [{ getStatus }, { readFleet, unlisted }] = await Promise.all([import('../status.js'), import('./fleet.js')])
  const status = await getStatus(lang)
  const fleet = await readFleet({ who: 'dadaguard inspect' })
  return { ...status, fleet: { ...fleet, unread: [...unlisted(status.discoveryProblems), ...fleet.unread.filter((u) => u.reason)] } }
}

// Exactly one: a part of a name, or the first of two, would answer about another service. The identifier of the
// resource is accepted too: it is the only thing that tells apart a service and a load balancer with the same name in
// the same account.
export function pick(services, name, account = null) {
  const same = services.filter((s) => s.name === name || (s.resourceId && s.resourceId === name))
  const found = account ? same.filter((s) => s.account?.key === account) : same
  if (found.length === 1) return found[0]
  const list = (l) => l.map((s) => `    ${s.name}  ${s.account?.key ?? '-'}  ${s.resourceId ?? s.type ?? '-'}`).join('\n')
  if (found.length) {
    const accounts = new Set(found.map((s) => s.account?.key))
    const how = accounts.size === found.length ? '--account' : 'the identifier in the last column instead of the name'
    throw new Error(`${found.length} services are called '${name}', choose one with ${how}:\n${list(found)}`)
  }
  if (same.length) throw new Error(`no service '${name}' in '${account}'. It is in:\n${list(same)}`)
  const near = services.filter((s) => s.name.toLowerCase().includes(name.toLowerCase())).slice(0, 10)
  throw new Error(`no service is called '${name}'${near.length ? `. Similar names:\n${list(near)}` : ''}`)
}

// `null` = the dependencies could not be read: not the same as none.
export function describe(service, { services = [], edges = null, unread = [] } = {}) {
  const id = topologyNodeId(service.name, service.account)
  // Two resources can have the same name in the same account, for example a service and its load balancer. In the graph
  // they are one node.
  const types = new Map()
  for (const s of services) {
    const k = topologyNodeId(s.name, s.account)
    types.set(k, [...new Set([...(types.get(k) ?? []), s.aws?.type].filter(Boolean))])
  }
  const node = (k) => ({ id: k, type: types.get(k)?.join('+') || (k.startsWith('ext:') ? 'external' : null) })
  return {
    id,
    name: service.name,
    account: service.account?.key ?? null,
    type: service.type ?? null,
    region: service.region ?? null,
    overall: service.overall,
    cause: service.cause ?? null,
    checks: service.checks ?? {},
    dependencies: edges && edges.filter((e) => e.source === id && usabile(e)).map((e) => ({ ...node(e.target), evidence: provaDi(e.vias), vias: e.vias ?? [] })),
    dependents: edges && [...dipendentiConPercorso(id, edges)].map(([k, d]) => ({ ...node(k), ...d })),
    // What is missing in the whole fleet: a service that was not read can be one that depends on this.
    unread,
  }
}

export function format(d, generatedAt) {
  const out = [`${symbol(d.overall)} ${d.id}${d.type ? ` (${d.type}${d.region ? `, ${d.region}` : ''})` : ''}: ${d.overall}`, `  read at ${generatedAt ?? 'an unknown time'}`, '', 'Checks']
  const checks = Object.entries(d.checks)
  const w = Math.max(0, ...checks.map(([k]) => k.length))
  for (const [k, c] of checks) out.push(`  ${symbol(c.status)} ${k.padEnd(w)}  ${String(c.status).padEnd(8)}  ${oneLine(c.summary ?? c.reason)}`.trimEnd())
  if (!checks.length) out.push('  none applies to this service')

  const missing = unreadLines({ unread: d.unread, edges: d.dependents })
  const partial = missing.length ? ', but not everything could be read: see below' : ''
  const row = (x) => `  ${x.id}${x.type ? ` (${x.type})` : ''}  ${x.evidence}`
  out.push('', 'Depends on')
  if (!d.dependencies) out.push('  unknown, the dependencies could not be read')
  else if (!d.dependencies.length) out.push(`  nothing known${partial}`)
  else for (const x of d.dependencies) out.push(`${row(x)} (${x.vias.join('+') || '?'})`)

  out.push('', 'Who depends on it')
  if (!d.dependents) out.push('  unknown, the dependencies could not be read')
  else if (!d.dependents.length) out.push(`  no known dependents${partial}`)
  else {
    for (const x of d.dependents) {
      const steps = x.hops > 1 ? `, ${plural(x.hops, 'step')} through ${x.path.slice(0, -1).map((p) => p.from).join(' > ')}` : ''
      out.push(`${row(x)} (${x.path.map((p) => p.vias.join('+') || '?').join(' > ')})${steps}`)
    }
    if (missing.length) out.push('  There may be others: not everything could be read, see below')
  }

  if (missing.length) out.push('', 'Incomplete:', ...missing.map((l) => `    ${l}`))
  out.push('', 'Dependencies come from configuration, not from observed traffic. A missing AWS permission hides some of them.')
  return out.join('\n')
}

export async function run(argv, { print }) {
  const { service, account, from, lang, json } = parseOptions(argv, spec)
  if (!service) throw new UsageError(`which service?\n${usage}`)
  // The texts of a saved scan are already written, in its own language.
  if (from && lang) throw new UsageError(`--lang cannot be used with --from: a scan keeps the language it was taken in\n${usage}`)
  const { services, fleet, generatedAt } = from ? await loadScan(from) : await live(lang ?? 'en')
  if (!services.length) throw new Error('no service found: check the AWS credentials and the configuration')
  const d = describe(pick(services, service, account), fleet)
  print(json ? JSON.stringify({ generatedAt, ...d }, null, 2) : format(d, generatedAt))
  return 0
}
