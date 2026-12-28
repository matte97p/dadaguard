// What a Terraform plan touches, in terms of monitored services, and who depends on them.
//
// Pure: no AWS, no Terraform, no file. It joins three things that already exist: the value-free parser
// (planJson.js), the mapping to services (planMapping.js) and the dependency graph of the topology page
// (shared/topologia.js, the same visit).
//
// It explains, it does not predict. There is no score: every line can be traced to a resource of the
// plan, a match by identity and a list of edges with their provenance.
import { parseTerraformPlan } from './planJson.js'
import { mapPlanResources } from './planMapping.js'
import { dipendentiConPercorso } from '../../shared/topologia.js'
import { raggruppaLetture } from '../../shared/letture.js'
import { topologyNodeId } from '../../shared/nodeId.js'

export const IMPACT_VERSION = 1

// What happens to the service, worst first. Only the first two take it away, even for a moment.
export const EFFECTS = ['destroyed', 'replaced', 'unknown', 'changed', 'created', 'unmanaged', 'none']
const INTERRUPTS = new Set(['destroyed', 'replaced', 'unknown'])
const worst = (a, b) => (EFFECTS.indexOf(a) <= EFFECTS.indexOf(b) ? a : b)

// The effect on a SERVICE is not the action on the resource: replacing a task definition is how an ECS
// service is deployed, not the end of it. Only the resource that IS the service can destroy it.
export function effectOf({ action, deposed }, relation) {
  if (deposed) return 'none' // a leftover of an old replacement, not the live resource
  if (action === 'forget') return 'unmanaged' // Terraform stops tracking it, AWS does not change
  if (action === 'unknown') return 'unknown'
  if (relation !== 'self') return 'changed'
  return { delete: 'destroyed', replace: 'replaced', create: 'created', update: 'changed' }[action] ?? 'none'
}

// `["create", "delete"]` = the new one exists before the old one goes away (create_before_destroy).
const replaceOrder = (c) => (c.action !== 'replace' ? undefined : c.actions.indexOf('create') < c.actions.indexOf('delete') ? 'create-first' : 'destroy-first')

const count = (list, key) => list.reduce((m, x) => ((m[x[key]] = (m[x[key]] ?? 0) + 1), m), {})

// `edges: null` = the topology could not be read. Then `dependents` is null too: «we do not know» is not
// «nobody depends on it».
export function analyzePlanImpact(plan, { services = [], accounts = {}, edges = null, refs = null, unread = [], account = null } = {}) {
  const parsed = parseTerraformPlan(plan)
  const mapping = mapPlanResources(plan, { services, accounts, refs, account })

  const changes = []
  const touched = new Map()
  parsed.changes.forEach((c, i) => {
    if (!c.changed) return
    const m = mapping[i]
    const hits = m.targets.map((t) => ({ id: t.service.id, relation: t.relation, effect: effectOf(c, t.relation), through: t.through, account: t.account, ...(t.link ? { link: t.link } : {}) }))
    const order = replaceOrder(c)
    changes.push({
      address: c.address,
      type: c.type,
      action: c.action,
      ...(order ? { replaceOrder: order } : {}),
      ...(c.deposed ? { deposed: true } : {}),
      changedAttributes: c.changedAttributes,
      changedAttributesTruncated: c.changedAttributesTruncated,
      replacePaths: c.replacePaths,
      mapping: { status: m.status, ...(m.reason ? { reason: m.reason } : {}), ...(m.candidates ? { candidates: m.candidates } : {}) },
      services: hits,
    })
    m.targets.forEach((t, k) => {
      const { effect } = hits[k]
      const s = touched.get(t.service.id) ?? { ...t.service, effect: 'none', changes: [] }
      s.effect = worst(s.effect, effect)
      s.changes.push(c.address)
      // How long it is away depends on the order: it belongs next to the effect.
      if (effect === 'replaced') s.replaceOrder = order
      touched.set(t.service.id, s)
    })
  })

  const byId = new Map(services.map((s) => [topologyNodeId(s.name, s.account), s]))
  const affected = [...touched.values()]
    .map((s) => ({
      ...s,
      interrupts: INTERRUPTS.has(s.effect),
      dependents: edges
        ? [...dipendentiConPercorso(s.id, edges)].map(([id, d]) => ({
            id,
            name: byId.get(id)?.name ?? id.split('::').pop(),
            account: byId.get(id)?.account ?? null,
            type: byId.get(id)?.aws?.type ?? null,
            ...d,
            alsoChanged: touched.has(id),
          }))
        : null,
    }))
    .sort((a, b) => EFFECTS.indexOf(a.effect) - EFFECTS.indexOf(b.effect) || a.id.localeCompare(b.id))

  const atRisk = new Set(affected.filter((s) => s.interrupts).flatMap((s) => (s.dependents ?? []).map((d) => d.id)))
  return {
    version: IMPACT_VERSION,
    formatVersion: parsed.formatVersion,
    terraformVersion: parsed.terraformVersion,
    // `complete: false` = something could not be read, so a dependency that is not here may still exist.
    topology: edges ? { status: 'available', edges: edges.length, complete: !unread.length } : { status: 'unavailable' },
    // `plan` = shared resources are linked only to services of this plan; `aws` = also to those of other states.
    references: refs ? 'aws' : 'plan',
    // Parts of the fleet that could not be listed (a resource of these may be monitored and look like it is not),
    // and, with a `reason`, services that were listed but not read in full.
    unread,
    summary: {
      changes: changes.length,
      actions: count(changes, 'action'),
      mapping: count(changes.map((c) => c.mapping), 'status'),
      services: count(affected, 'effect'),
      // Services that lose a dependency, even for a moment. Null when the topology is unknown.
      dependentsOfInterrupted: edges ? atRisk.size : null,
    },
    services: affected,
    changes,
  }
}

// ── For people ────────────────────────────────────────────────────────────────────────────────────
export const LABEL = {
  destroyed: 'DESTROYED',
  replaced: 'REPLACED',
  unknown: 'UNKNOWN ACTION',
  changed: 'changed',
  created: 'created',
  unmanaged: 'no longer managed by Terraform, unchanged in AWS',
  none: 'not affected (only a leftover object is removed)',
}
export const ORDER = { 'destroy-first': ', removed before the new one exists', 'create-first': ', the new one is created first' }
export const REASON = {
  'unsupported-type': 'resource type not supported',
  'identity-unknown': 'identity unknown or sensitive in the plan',
  'not-monitored': 'no monitored service with this identity',
  'no-user-in-plan': 'no monitored service refers to it in this plan',
  'no-user-found': 'no monitored service is known to use it',
  'data-source': 'data source',
  'several-services-match': 'more than one service matches',
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const MAX_ATTRIBUTES = 5

export const LINK = { aws: 'used in AWS', 'aws-rule': 'has a network rule to it, in AWS', 'aws-host': 'has its address in an environment variable', 'aws-source': 'is triggered by it, or names it in an environment variable' }

// How a change reaches the service: the plan resources in between, and whether the last step was read from
// AWS because the service is not in this plan.
const via = ({ through, link }) => {
  const steps = [through.length ? `via ${through.join(' > ')}` : null, LINK[link]].filter(Boolean)
  return steps.length ? `  (${steps.join(', ')})` : ''
}

// «Many services depend on it» would sound like a fact. Most links are deduced, and most reach the service
// through another one: the line says how many of each.
export function dependentsLine(dependents) {
  const n = dependents.length
  const by = count(dependents, 'evidence')
  const proof = ['configured', 'declared', 'inferred'].filter((k) => by[k]).map((k) => `${by[k]} ${k}`).join(', ')
  return `${plural(n, 'service')} may depend on it: ${dependents.filter((d) => d.hops === 1).length} directly; ${proof}`
}

// The reason decides what to do about it: wait and read again, or grant a permission.
const WHY = { throttled: 'AWS rate limit, read again later', denied: 'permission missing', expired: 'credentials expired', timeout: 'no answer from AWS, read again later', network: 'network error, read again later', notfound: 'not found' }
const MAX_SERVICES = 5
export function unreadLine({ account, what, reason, error, services }) {
  const names = services.slice(0, MAX_SERVICES).join(', ')
  const of = services.length ? ` of ${plural(services.length, 'service')} (${names}${services.length > MAX_SERVICES ? ', …' : ''})` : ''
  // `ENOTFOUND` and `ECONNREFUSED` send you to two different places: the name server, or a proxy.
  const code = reason === 'network' && error ? ` (${error})` : ''
  return `${what}${of}${account ? ` in ${account}` : ''}: ${WHY[reason] ?? error ?? 'error'}${code}`
}

// `allDependents` spells them out for every service, not only for those that are taken away.
export function formatPlanImpact(r, { allDependents = false } = {}) {
  const out = [`Terraform plan: ${plural(r.summary.changes, 'change')}, ${plural(r.services.length, 'monitored service')} touched`]
  const byAddress = new Map()
  for (const c of r.changes) byAddress.set(c.address, [...(byAddress.get(c.address) ?? []), c])

  for (const s of r.services) {
    out.push('', `${s.interrupts ? '✗' : '·'} ${s.id} (${s.type}): ${LABEL[s.effect]}${ORDER[s.replaceOrder] ?? ''}`)
    for (const address of new Set(s.changes)) {
      for (const c of byAddress.get(address)) {
        const hit = c.services.find((x) => x.id === s.id)
        if (!hit) continue
        const cause = c.replacePaths.length ? c.replacePaths : c.changedAttributes
        const attributes = ['update', 'replace'].includes(c.action) && cause.length
          ? `: ${cause.slice(0, MAX_ATTRIBUTES).join(', ')}${cause.length > MAX_ATTRIBUTES ? ', …' : ''}`
          : ''
        out.push(`    ${c.action} ${address}${attributes}${via(hit)}${hit.account === 'assumed' ? '  [account not verified]' : ''}`)
      }
    }
    if (s.dependents === null) out.push('    who depends on it: unknown, the topology was not available')
    else if (!s.dependents.length) out.push(`    no known dependents${r.unread.length ? ', but not everything could be read: see below' : ''}`)
    else {
      const spell = s.interrupts || allDependents
      out.push(`    ${dependentsLine(s.dependents)}${spell ? ':' : ''}`)
      if (!spell) continue
      for (const d of s.dependents) {
        const vias = d.path.map((p) => p.vias.join('+') || '?').join(' > ')
        const steps = d.hops > 1 ? `, ${d.hops} steps through ${d.path.slice(0, -1).map((p) => p.from).join(' > ')}` : ''
        out.push(`      ${d.id}  ${d.evidence} (${vias})${steps}`)
      }
    }
  }

  const loose = r.changes.filter((c) => c.mapping.status !== 'mapped')
  if (loose.length) {
    out.push('', `Not linked to a service (${loose.length}):`)
    for (const c of loose) {
      const blind = c.mapping.reason === 'no-user-found' && /security_group/.test(c.type)
      const why = c.mapping.status === 'new' ? 'new resource' : `${REASON[c.mapping.reason] ?? c.mapping.reason}${blind ? ', or to have a rule to it (rules by address range are not checked)' : ''}`
      out.push(`    ${c.action} ${c.address}: ${why}${c.mapping.candidates ? ` (${c.mapping.candidates.join(', ')})` : ''}`)
    }
  }
  const partly = r.changes.filter((c) => c.mapping.status === 'mapped' && c.mapping.candidates)
  for (const c of partly) out.push(`    ${c.address}: also matches more than one service (${c.mapping.candidates.join(', ')})`)
  const unlisted = r.unread.filter((u) => !u.reason)
  if (unlisted.length) {
    const byAccount = new Map()
    for (const u of unlisted) byAccount.set(u.account ?? '?', [...(byAccount.get(u.account ?? '?') ?? []), u.what])
    out.push('', `Incomplete: could not list ${[...byAccount].map(([a, w]) => `${[...new Set(w)].join(', ')} in ${a}`).join('; ')}. A resource shown as not monitored may be one of these.`)
  }
  const failed = raggruppaLetture(r.unread.filter((u) => u.reason))
  if (failed.length) {
    out.push('', 'Incomplete: some reads failed, so dependencies may be missing:')
    for (const g of failed) out.push(`    ${unreadLine(g)}`)
  }
  if (r.references === 'plan' && r.changes.some((c) => c.mapping.reason === 'no-user-in-plan')) {
    out.push('', 'Services of other Terraform states were not checked: export the inventory again to link them.')
  }
  out.push('', 'Dependencies come from configuration, not from observed traffic. A missing AWS permission hides some of them.')
  return out.join('\n')
}
