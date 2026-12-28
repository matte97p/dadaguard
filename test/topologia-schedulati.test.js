import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deduceTopology } from '../server/topology/deduce.js'
import { classifyScheduleTarget, schedulesFromScheduler } from '../server/schedules.js'
import { candidatesToServices } from '../server/discover.js'
import { mergeServices } from '../server/autodiscover.js'
import { analyzePlanImpact } from '../server/terraform/planImpact.js'
import { buildInventory, readInventory } from '../server/terraform/inventory.js'
import { awsFinto, negato } from './awsFinto.js'

// UN TASK SCHEDULATO NON HA UN SERVIZIO. Ciò che usa sta in due posti: la task definition (variabili e ruoli)
// e lo schedule (security group e subnet). Senza leggerli, un cron mancava da chi soffre se il database cade.
const CONTO = '111122223333'
const arn = (s, r) => `arn:aws:${s}:${s === 'iam' ? '' : 'eu-west-1'}:${CONTO}:${r}`
const td = (famiglia, rev = 3) => arn('ecs', `task-definition/${famiglia}:${rev}`)
const cron = (name, rete) => ({ name, account: 'p', aws: { type: 'ecs-scheduled', cluster: arn('ecs', 'cluster/acme'), taskDefinition: td(name) }, ...(rete ? { rete } : {}) })
const db = { name: 'acme-orders', account: 'p', aws: { type: 'rds', instance: 'acme-orders' } }

const giro = async (services, { env = {}, regole = [], ...risposte } = {}, opzioni = { iam: false, riferimenti: true }) => {
  const finto = awsFinto({
    DescribeTaskDefinitionCommand: ({ taskDefinition }) => {
      const famiglia = taskDefinition.split('/').pop().split(':')[0]
      return { taskDefinition: { taskRoleArn: arn('iam', `role/${famiglia}`), executionRoleArn: arn('iam', 'role/exec'), containerDefinitions: [{ environment: Object.entries(env[famiglia] ?? {}).map(([name, value]) => ({ name, value })) }] } }
    },
    DescribeDBInstancesCommand: { DBInstances: [{ Endpoint: { Address: 'acme-orders.abc.eu-west-1.rds.amazonaws.com' }, VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-db' }] }] },
    DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ taskDefinition: td(n), loadBalancers: [], networkConfiguration: { awsvpcConfiguration: { securityGroups: ['sg-app'] } } }] }),
    DescribeSecurityGroupsCommand: { SecurityGroups: regole.map(([verso, da]) => ({ GroupId: verso, IpPermissions: [{ UserIdGroupPairs: [{ GroupId: da }] }] })) },
    ...risposte,
  })
  try {
    const t = await deduceTopology(services, { p: { accountId: CONTO } }, opzioni)
    return { ...t, archi: Object.fromEntries(t.edges.map((e) => [`${e.source}>${e.target}`, [...e.vias].sort().join('+')])), quante: (n) => finto.chiamate.filter((c) => c === n).length }
  } finally {
    finto.ripristina()
  }
}

test('un task schedulato dipende da ciò che nominano le sue variabili e da chi ammette il suo security group', async () => {
  const { archi, refs } = await giro([cron('acme-report', { sg: ['sg-cron'], subnet: ['subnet-a'] }), db], {
    env: { 'acme-report': { DB_HOST: 'acme-orders.abc.eu-west-1.rds.amazonaws.com' } },
    regole: [['sg-db', 'sg-cron']],
  })
  assert.deepEqual(archi, { 'p::acme-report>p::acme-orders': 'env+net' })
  assert.deepEqual(refs['p::acme-report'], {
    subnet: ['subnet-a'], cluster: [arn('ecs', 'cluster/acme')], taskDefinition: [td('acme-report')],
    role: [arn('iam', 'role/acme-report'), arn('iam', 'role/exec')], sg: ['sg-cron'],
    host: ['acme-orders.abc.eu-west-1.rds.amazonaws.com'],
  })
})

test('senza la rete, o senza il permesso di leggere la task definition, resta ciò che si sa', async () => {
  const env = { 'acme-report': { DB_HOST: 'acme-orders.abc.eu-west-1.rds.amazonaws.com' } }
  const senzaRete = await giro([cron('acme-report'), db], { env, regole: [['sg-db', 'sg-cron']] })
  assert.deepEqual(senzaRete.archi, { 'p::acme-report>p::acme-orders': 'env' })
  const senzaPermesso = await giro([cron('acme-report', { sg: ['sg-cron'], subnet: [] }), db], { env, regole: [['sg-db', 'sg-cron']], DescribeTaskDefinitionCommand: negato() })
  assert.deepEqual(senzaPermesso.archi, { 'p::acme-report>p::acme-orders': 'net' })
})

test('nessuno dipende da un cron perché ne condivide il security group', async () => {
  const web = { name: 'acme-web', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'acme-web' } }
  const api = { name: 'acme-api', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'acme-api' } }
  const reti = { 'acme-web': 'sg-web', 'acme-api': 'sg-api' }
  const { archi } = await giro([web, api, cron('acme-report', { sg: ['sg-api'], subnet: [] }), db], {
    regole: [['sg-api', 'sg-web'], ['sg-db', 'sg-api']],
    DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ taskDefinition: td(n), networkConfiguration: { awsvpcConfiguration: { securityGroups: [reti[n]] } } }] }),
  })
  assert.deepEqual(archi, { 'p::acme-web>p::acme-api': 'net', 'p::acme-api>p::acme-orders': 'net', 'p::acme-report>p::acme-orders': 'net' })
})

test('due schedule dello stesso task: una lettura sola, le reti di entrambi', async () => {
  const { refs, quante } = await giro([cron('acme-report', { sg: ['sg-a'], subnet: ['subnet-a'] }), cron('acme-report', { sg: ['sg-b'], subnet: ['subnet-a'] })])
  assert.equal(quante('DescribeTaskDefinitionCommand'), 1)
  assert.deepEqual([refs['p::acme-report'].sg, refs['p::acme-report'].subnet], [['sg-a', 'sg-b'], ['subnet-a']])
})

test('un cron che lancia la task definition di un servizio non ne cancella i dati', async () => {
  const api = { name: 'acme-api', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'acme-api' } }
  for (const services of [[api, cron('acme-api', { sg: ['sg-cron'], subnet: [] })], [cron('acme-api', { sg: ['sg-cron'], subnet: [] }), api]]) {
    const { refs, archi } = await giro([...services, db], { regole: [['sg-db', 'sg-app']] })
    assert.deepEqual(refs['p::acme-api'].sg, ['sg-app'])
    assert.deepEqual(archi, { 'p::acme-api>p::acme-orders': 'net' })
  }
})

test('i permessi del ruolo di un task schedulato, come per un servizio', async () => {
  const { archi } = await giro([cron('acme-report'), db], {
    ListRolePoliciesCommand: { PolicyNames: ['app'] },
    GetRolePolicyCommand: { PolicyDocument: encodeURIComponent(JSON.stringify({ Statement: [{ Effect: 'Allow', Resource: arn('rds', 'db:acme-orders') }] })) },
    ListAttachedRolePoliciesCommand: { AttachedPolicies: [] },
  }, {})
  assert.deepEqual(archi, { 'p::acme-report>p::acme-orders': 'iam' })
})

test('la rete viaggia dallo schedule al servizio, fuori dalla configurazione', async () => {
  const target = { Arn: arn('ecs', 'cluster/acme'), EcsParameters: { TaskDefinitionArn: td('acme-report'), NetworkConfiguration: { awsvpcConfiguration: { Subnets: ['subnet-a'], SecurityGroups: ['sg-cron'] } } } }
  const rete = { sg: ['sg-cron'], subnet: ['subnet-a'] }
  assert.deepEqual(classifyScheduleTarget(target).rete, rete)
  assert.ok(!('rete' in classifyScheduleTarget({ ...target, EcsParameters: { TaskDefinitionArn: td('acme-report') } })))

  const finto = awsFinto({ ListSchedulesCommand: { Schedules: [{ Name: 'report', GroupName: 'g' }] }, GetScheduleCommand: { ScheduleExpression: 'rate(1 day)', Target: target } })
  try {
    assert.deepEqual((await schedulesFromScheduler({})).ecs[0].rete, rete)
  } finally {
    finto.ripristina()
  }

  const { rete: _, ...nudo } = cron('acme-report')
  const [scoperto] = candidatesToServices([{ name: nudo.name, aws: nudo.aws, rete }], 'p')
  assert.deepEqual([scoperto.rete, 'rete' in scoperto.aws], [rete, false])
  // Dichiarato a mano con un altro nome: vince lui, e la rete arriva da quello scoperto.
  const [dichiarato, ...resto] = mergeServices([{ ...nudo, name: 'Report' }], [scoperto])
  assert.deepEqual([dichiarato.name, dichiarato.rete, resto], ['Report', rete, []])
})

test('dal piano al report: il cron è fra chi soffre se il database sparisce, e fra chi usa il suo ruolo', async () => {
  const services = [cron('acme-report', { sg: ['sg-cron'], subnet: ['subnet-a'] }), db]
  const { edges, refs } = await giro(services, { regole: [['sg-db', 'sg-cron']] })
  const flotta = readInventory(JSON.parse(JSON.stringify(buildInventory({ services, accounts: { p: { accountId: CONTO } }, edges, refs }))))
  const cambia = (type, before, actions) => ({ address: `${type}.x`, mode: 'managed', type, change: { actions, before, after: actions[0] === 'delete' ? null : before } })
  const report = analyzePlanImpact({ resource_changes: [
    cambia('aws_db_instance', { identifier: 'acme-orders', arn: arn('rds', 'db:acme-orders') }, ['delete']),
    cambia('aws_iam_role', { name: 'acme-report', arn: arn('iam', 'role/acme-report') }, ['update']),
    cambia('aws_security_group', { id: 'sg-cron' }, ['update']),
  ] }, flotta)
  const toccati = Object.fromEntries(report.services.map((s) => [s.id, s]))
  assert.deepEqual(Object.keys(toccati).sort(), ['p::acme-orders', 'p::acme-report'])
  assert.deepEqual(toccati['p::acme-orders'].dependents.map((d) => d.id), ['p::acme-report'])
})

test('nessuno si collega alla rete di una Lambda: il security group in comune con un\'app non la rende una dipendenza', async () => {
  const lambda = (name) => ({ name, account: 'p', aws: { type: 'lambda', function: name } })
  const app = { name: 'acme-app', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'acme-app' } }
  const { archi } = await giro([app, lambda('acme-cleanup'), lambda('acme-client'), db], {
    GetFunctionConfigurationCommand: ({ FunctionName }) => ({ VpcConfig: { SecurityGroupIds: [FunctionName === 'acme-cleanup' ? 'sg-app' : 'sg-client'] } }),
    ListEventSourceMappingsCommand: {},
    regole: [['sg-app', 'sg-client'], ['sg-db', 'sg-app']],
  })
  // Chi chiama l'app dipende dall'app; e la Lambda resta fra chi dipende dal database.
  assert.deepEqual(archi, { 'p::acme-client>p::acme-app': 'net', 'p::acme-app>p::acme-orders': 'net', 'p::acme-cleanup>p::acme-orders': 'net' })
})
