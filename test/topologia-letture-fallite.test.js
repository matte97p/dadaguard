import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deduceTopology } from '../server/topology/deduce.js'
import { registroLetture } from '../server/topology/letture.js'
import { isRetryable, isThrottle } from '../server/runtime/awsClient.js'
import { analyzePlanImpact, formatPlanImpact } from '../server/terraform/planImpact.js'
import { buildInventory, readInventory } from '../server/terraform/inventory.js'
import { raggruppaLetture, serviziNonLetti } from '../shared/letture.js'
import { awsFinto, errore, negato } from './awsFinto.js'

// «NON LETTO» NON È «NON HA DIPENDENZE». Con AWS che limita le richieste un servizio perdeva i suoi archi, e chi
// guardava il report leggeva che nessuno ne soffriva.
const limite = () => errore('ThrottlingException', 'Rate exceeded')
const db = { name: 'acme-orders', account: 'p', aws: { type: 'rds', instance: 'acme-orders' } }
const ecs = (n) => ({ name: n, account: 'p', aws: { type: 'ecs', cluster: 'acme', service: n } })
const lambda = (n) => ({ name: n, account: 'p', aws: { type: 'lambda', function: n } })
const variabili = [{ name: 'DB_NAME', value: 'acme-orders' }]
const SANE = {
  DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ taskDefinition: n, networkConfiguration: { awsvpcConfiguration: { securityGroups: [`sg-${n}`] } } }] }),
  DescribeTaskDefinitionCommand: { taskDefinition: { containerDefinitions: [{ environment: variabili }] } },
  GetFunctionConfigurationCommand: { Environment: { Variables: { DB_NAME: 'acme-orders' } } },
  ListEventSourceMappingsCommand: { EventSourceMappings: [] },
  DescribeDBInstancesCommand: { DBInstances: [{ VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-db' }] }] },
  DescribeSecurityGroupsCommand: { SecurityGroups: [] },
}
const giro = async (services, risposte = {}, letture = { pausaMs: 0 }) => {
  const finto = awsFinto({ ...SANE, ...risposte })
  try {
    const t = await deduceTopology(services, { p: {} }, { iam: false, riferimenti: true, letture })
    return { ...t, archi: t.edges.map((e) => `${e.source}>${e.target}`).sort(), quante: (n) => finto.chiamate.filter((c) => c === n).length }
  } finally {
    finto.ripristina()
  }
}

test('un limite di frequenza passeggero si riprova, e non resta traccia', async () => {
  const falliti = new Set()
  const { archi, unread } = await giro([ecs('acme-api'), ecs('acme-web'), db], {
    DescribeServicesCommand: (q) => {
      const n = q.services[0]
      if (falliti.has(n)) return SANE.DescribeServicesCommand(q)
      falliti.add(n)
      return limite()
    },
  })
  assert.deepEqual(archi, ['p::acme-api>p::acme-orders', 'p::acme-web>p::acme-orders'])
  assert.deepEqual(unread, [])
})

test('se non passa, il servizio è segnato con il motivo, e gli altri restano', async () => {
  const { archi, unread, quante } = await giro([ecs('acme-api'), lambda('acme-jobs'), db], { DescribeServicesCommand: limite() })
  assert.deepEqual(archi, ['p::acme-jobs>p::acme-orders'])
  assert.deepEqual(unread, [{ account: 'p', service: 'p::acme-api', what: 'configuration', reason: 'throttled', error: 'ThrottlingException' }])
  assert.equal(quante('DescribeServicesCommand'), 3)
})

test('un permesso negato si segna subito: riprovare non serve', async () => {
  const { unread, quante } = await giro([lambda('acme-jobs'), db], { ListEventSourceMappingsCommand: negato() })
  assert.deepEqual(unread.map((u) => [u.service, u.what, u.reason]), [['p::acme-jobs', 'event sources', 'denied']])
  assert.equal(quante('ListEventSourceMappingsCommand'), 1)
})

test('ogni lettura per servizio lascia traccia: Lambda, task schedulati, indirizzo e rete di un database', async () => {
  const cron = { name: 'acme-report', account: 'p', aws: { type: 'ecs-scheduled', cluster: 'acme', taskDefinition: 'acme-report:3' } }
  const { unread } = await giro([lambda('acme-jobs'), cron, db], {
    GetFunctionConfigurationCommand: limite(), DescribeTaskDefinitionCommand: limite(), DescribeDBInstancesCommand: limite(),
  })
  assert.deepEqual(unread.map((u) => `${u.service} ${u.what}`).sort(), ['p::acme-jobs configuration', 'p::acme-orders address', 'p::acme-orders security groups', 'p::acme-report configuration'])
})

test('senza la task definition restano la rete e il load balancer del servizio', async () => {
  const { archi, refs, unread } = await giro([ecs('acme-api'), db], {
    DescribeTaskDefinitionCommand: negato(),
    DescribeSecurityGroupsCommand: { SecurityGroups: [{ GroupId: 'sg-db', IpPermissions: [{ UserIdGroupPairs: [{ GroupId: 'sg-acme-api' }] }] }] },
  })
  assert.deepEqual([archi, refs['p::acme-api'].sg, unread.length], [['p::acme-api>p::acme-orders'], ['sg-acme-api'], 1])
})

test('una lettura che vale per tutto l\'account non è di nessun servizio', async () => {
  const { unread } = await giro([ecs('acme-api'), db], { DescribeSecurityGroupsCommand: negato() })
  assert.deepEqual(unread, [{ account: 'p', service: null, what: 'security group rules', reason: 'denied', error: 'AccessDeniedException' }])
})

test('una risorsa che non esiste non è una lettura fallita', async () => {
  assert.deepEqual((await giro([lambda('acme-jobs')], { GetFunctionConfigurationCommand: errore('ResourceNotFoundException'), ListEventSourceMappingsCommand: errore('ResourceNotFoundException') })).unread, [])
})

test('le riprove vanno una alla volta, e oltre il tetto non si riprova', async () => {
  let insieme = 0
  let massimo = 0
  const prova = (primo) => async () => {
    if (primo.fatto) {
      massimo = Math.max(massimo, ++insieme)
      await new Promise((r) => setTimeout(r, 5))
      insieme--
      return 'letto'
    }
    primo.fatto = true
    throw limite()
  }
  const uno = registroLetture({ pausaMs: 0 })
  assert.deepEqual(await Promise.all(['a', 'b', 'c'].map((s) => uno.leggi('x', { service: s }, prova({})))), ['letto', 'letto', 'letto'])
  assert.equal(massimo, 1)

  const due = registroLetture({ pausaMs: 0, tettoMs: 0 })
  let volte = 0
  assert.equal(await due.leggi('x', { service: 'a' }, async () => { volte++; throw limite() }, 'niente'), 'niente')
  assert.deepEqual([volte, due.elenco()[0].reason], [1, 'throttled'])
})

test('che cosa si può riprovare', () => {
  // EC2 e S3 chiamano il limite di frequenza a modo loro.
  for (const e of [limite(), errore('RequestLimitExceeded', 'Request limit exceeded.'), errore('SlowDown', 'Please reduce your request rate.'), errore('ThrottledException', '')]) assert.ok(isThrottle(e), e.name)
  assert.ok(isRetryable(Object.assign(new Error('x'), { $metadata: { httpStatusCode: 503 } })))
  assert.ok(isRetryable(Object.assign(new Error('x'), { code: 'ECONNRESET' })))
  for (const e of [negato(), errore('ResourceNotFoundException'), errore('ValidationException'), undefined]) assert.equal(isRetryable(e), false)
})

test('il report lo dice, e «nessun dipendente» smette di sembrare una certezza', async () => {
  const services = [ecs('acme-api'), db]
  const { edges, refs, unread } = await giro(services, { DescribeServicesCommand: limite() })
  const piano = { resource_changes: [{ address: 'aws_db_instance.x', mode: 'managed', type: 'aws_db_instance', change: { actions: ['delete'], before: { identifier: 'acme-orders' }, after: null } }] }
  const flotta = readInventory(JSON.parse(JSON.stringify(buildInventory({ services, accounts: { p: {} }, edges, refs, unread }))))
  const r = analyzePlanImpact(piano, flotta)
  assert.deepEqual([r.topology.complete, r.unread], [false, unread])
  const testo = formatPlanImpact(r)
  assert.match(testo, /no known dependents, but not everything could be read: see below/)
  assert.match(testo, /Incomplete: some reads failed, so dependencies may be missing:\n {4}configuration of 1 service \(p::acme-api\) in p: AWS rate limit, read again later/)
  assert.doesNotMatch(testo, /could not list/)

  const intero = await giro(services)
  const sano = analyzePlanImpact(piano, { services, accounts: { p: {} }, edges: intero.edges, refs: null, unread: intero.unread })
  assert.equal(sano.topology.complete, true)
  assert.doesNotMatch(formatPlanImpact(sano), /Incomplete|not everything/)
})

test('cento righe uguali diventano una', () => {
  const tante = Array.from({ length: 7 }, (_, i) => ({ account: 'p', service: `p::s${i}`, what: 'event sources', reason: 'denied', error: 'AccessDenied' }))
  const [g, ...altri] = raggruppaLetture([...tante, { account: 'p', service: 'p::s0', what: 'configuration', reason: 'throttled', error: 'Throttling' }])
  assert.deepEqual([g.services.length, altri.length, serviziNonLetti(tante)], [7, 1, 7])
  assert.match(formatPlanImpact(analyzePlanImpact({ resource_changes: [] }, { edges: [], unread: tante })), /event sources of 7 services \(p::s0, p::s1, p::s2, p::s3, p::s4, …\) in p: permission missing/)
})
