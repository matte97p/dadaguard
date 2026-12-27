// The inventory: what the impact analysis needs to know about the fleet, in a file.
//
// It lets a pipeline analyze a plan WITHOUT AWS credentials: whoever has them exports the inventory, the
// pipeline reads it. It holds names, identifiers and account ids of the infrastructure: no environment
// value, no secret, no credential. It is internal data all the same, see docs/terraform-plan-impact.md.
import { accountIdOf, serviceRefs } from './planMapping.js'
import { topologyNodeId } from '../../shared/nodeId.js'
import { CAMPI_IDENTITA } from '../topology/identita.js'

export const INVENTORY_VERSION = 1

// Only what identifies a resource. A service in `services.yaml` can carry more (thresholds, health URLs,
// paths of secrets), and none of it leaves.
const IDENTITY = ['type', 'region', ...CAMPI_IDENTITA]

export function buildInventory({ services = [], accounts = {}, edges = null, refs = null, unread = [], now = new Date() } = {}) {
  return {
    version: INVENTORY_VERSION,
    generatedAt: now.toISOString(),
    accounts: Object.fromEntries(
      Object.entries(accounts).map(([k, a]) => [k, { accountId: accountIdOf(a), region: a?.region ?? null }]),
    ),
    services: services.map((s) => ({
      name: s.name,
      account: s.account ?? null,
      aws: Object.fromEntries(IDENTITY.filter((f) => typeof s.aws?.[f] === 'string').map((f) => [f, s.aws[f]])),
      // Security groups, roles, subnets it uses: what links it to a plan of another Terraform state.
      ...(refs ? { refs: serviceRefs(refs[topologyNodeId(s.name, s.account)]) } : {}),
    })),
    edges: edges ? edges.map((e) => ({ source: e.source, target: e.target, vias: e.vias ?? [], ...(e.unresolved ? { unresolved: true } : {}) })) : null,
    // What could not be listed, or read in full: without it, a missing dependency looks like no dependency.
    unread: unread.map((u) => ({ account: u.account ?? null, what: u.what, ...(u.reason ? { service: u.service ?? null, reason: u.reason, error: u.error ?? null } : {}) })),
  }
}

export function readInventory(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.services)) throw new TypeError('not a Dadaguard inventory')
  if (data.version !== INVENTORY_VERSION) throw new TypeError(`inventory version ${data.version} is not supported (expected ${INVENTORY_VERSION})`)
  // An inventory without `refs` is still good: it links shared resources only within the plan.
  const refs = data.services.some((s) => Array.isArray(s.refs))
    ? Object.fromEntries(data.services.map((s) => [topologyNodeId(s.name, s.account), s.refs ?? []]))
    : null
  return { services: data.services, refs, accounts: data.accounts ?? {}, edges: Array.isArray(data.edges) ? data.edges : null, unread: Array.isArray(data.unread) ? data.unread : [], generatedAt: data.generatedAt ?? null }
}
