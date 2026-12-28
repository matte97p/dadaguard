// The fleet as AWS describes it: services, accounts, dependencies, and what could not be read. Shared by
// `plan:impact` and `dadaguard scan`.
//
// Everything is imported here and not at the top of the file: who works from a saved file must not load the AWS
// SDK, nor look for a configuration.
import { unreadLine } from '../terraform/planImpact.js'
import { raggruppaLetture } from '../../shared/letture.js'

// What the discovery could not list, account by account. The message of AWS can name who asked: it is for the
// person at the terminal, not for a file that others read.
export const unlisted = (discoveryProblems) =>
  (discoveryProblems ?? []).flatMap((d) => (d.problems ?? []).map((p) => ({ account: d.account ?? null, what: p.what, ...(p.err ? { error: p.err } : {}) })))

export async function readFleet({ who, empty = 'no service found: check the AWS credentials' }) {
  const [{ resolveServices }, { deduceTopology }] = await Promise.all([import('../status.js'), import('../topology/deduce.js')])
  // On a large fleet this takes minutes, almost all spent waiting for AWS: say where it is.
  const step = async (what, work) => {
    const from = performance.now()
    console.error(`${who}: reading ${what}…`)
    const result = await work()
    console.error(`${who}: ${what} read in ${Math.round((performance.now() - from) / 1000)} s`)
    return result
  }
  const { services, accounts, discoveryProblems } = await step('services', resolveServices)
  if (!services.length) throw new Error(empty)
  // An IAM permission alone is not a dependency here, so the slowest pass would be read to be thrown away.
  const topology = await step('dependencies', () => deduceTopology(services, accounts, { iam: false, riferimenti: true })).then(
    (t) => t,
    (err) => {
      console.error(`${who}: topology not read: ${err.message}`)
      return { edges: null, refs: null, unread: [] }
    },
  )
  // Said here too, and not only in the report: a saved file is read later, by someone else.
  for (const g of raggruppaLetture(topology.unread)) console.error(`${who}: not read: ${unreadLine(g)}`)
  // A resource nobody could list must not look like a resource nobody monitors.
  return { services, accounts, edges: topology.edges, refs: topology.refs, unread: [...unlisted(discoveryProblems).map(({ account, what }) => ({ account, what })), ...topology.unread] }
}
