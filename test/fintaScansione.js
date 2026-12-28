// A made-up scan for the tests of the command line: the fleet of the Terraform fixture, with a result for each service.
import { readFileSync } from 'node:fs'

const inventory = JSON.parse(readFileSync(new URL('./fixtures/terraform/inventory.json', import.meta.url), 'utf8'))

export function fintaScansione({ overall = {}, checks = {}, unread = [], edges = inventory.edges, extra = [] } = {}) {
  return {
    kind: 'dadaguard-scan',
    version: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    mode: 'live',
    lang: 'en',
    status: {
      services: [...inventory.services.map((s) => ({
        name: s.name,
        account: { key: s.account, label: s.account, color: null },
        resourceId: `${s.account}|${s.aws.type}|${s.name}`,
        type: s.aws.type,
        region: 'eu-west-1',
        overall: overall[s.name] ?? 'up',
        cause: overall[s.name] ? 'runtime' : null,
        checks: checks[s.name] ?? { runtime: { key: 'runtime', status: overall[s.name] ?? 'up', summary: overall[s.name] ? 'no task running' : 'running' } },
      })), ...extra],
    },
    inventory: { ...inventory, edges, unread },
  }
}
