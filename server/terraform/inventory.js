// The inventory: what the impact analysis needs to know about the fleet, in a file.
//
// It lets a pipeline analyze a plan WITHOUT AWS credentials: whoever has them exports the inventory, the
// pipeline reads it. It holds names, identifiers and account ids of the infrastructure: no environment
// value, no secret, no credential. It is internal data all the same, see docs/terraform-plan-impact.md.
import { accountIdOf } from './planMapping.js'

export const INVENTORY_VERSION = 1

// Only what identifies a resource. A service in `services.yaml` can carry more (thresholds, health URLs,
// paths of secrets), and none of it leaves.
const IDENTITY = ['type', 'region', 'function', 'cluster', 'service', 'taskDefinition', 'asg', 'instance', 'instanceId', 'arn', 'name', 'queue', 'table', 'replicationGroup', 'apiName', 'id', 'bucket', 'stream', 'domain', 'endpoint']

export function buildInventory({ services = [], accounts = {}, edges = null, unread = [], now = new Date() } = {}) {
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
    })),
    edges: edges ? edges.map((e) => ({ source: e.source, target: e.target, vias: e.vias ?? [], ...(e.unresolved ? { unresolved: true } : {}) })) : null,
    unread: unread.map((u) => ({ account: u.account ?? null, what: u.what })),
  }
}

export function readInventory(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.services)) throw new TypeError('not a Dadaguard inventory')
  if (data.version !== INVENTORY_VERSION) throw new TypeError(`inventory version ${data.version} is not supported (expected ${INVENTORY_VERSION})`)
  return { services: data.services, accounts: data.accounts ?? {}, edges: Array.isArray(data.edges) ? data.edges : null, unread: Array.isArray(data.unread) ? data.unread : [], generatedAt: data.generatedAt ?? null }
}
