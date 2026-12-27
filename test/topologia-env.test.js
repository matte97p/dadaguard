import { test } from 'node:test'
import assert from 'node:assert/strict'
import { servizioCitato, leggiEnv, indirizzi } from '../server/topology/env.js'
import { deduceTopology, dominiPropri, identifiers } from '../server/topology/deduce.js'
import { awsFinto } from './awsFinto.js'

// CHE COSA PROVA UNA DIPENDENZA. Un arco falso qui ne porta altri a catena: chi dipende da quel servizio
// risulta dipendere anche da tutto ciò che gli sta davanti.
const ecs = (n) => ({ type: 'ecs', ids: [n], nomi: [n] })
const coda = (n) => ({ type: 'sqs', ids: [n], nomi: [n] })
const cita = (variabili, chi, domini) => servizioCitato(Object.entries(variabili).map(([nome, valore]) => ({ nome, valore })), domini)(chi)

test('un documento in una variabile: commenti e parole non sono dipendenze, gli indirizzi sì', () => {
  const CONFIG = `
receivers:
  otlp: { endpoint: 0.0.0.0:4317 }
# il backend manda qui le sue tracce; vedi http://backend:8000
processors:
  filter: { enabled: true, include: [backend, acme-jobs] }
exporters:
  otlphttp:
    endpoint: http://acme-store.acme.internal:4318   # non il backend
`
  assert.equal(cita({ CONFIG }, ecs('backend')), false)
  assert.equal(cita({ CONFIG }, coda('acme-jobs')), false)
  assert.equal(cita({ CONFIG }, ecs('acme-store')), true)
})

test('una parola comune da sola non prova niente, nemmeno come valore intero', () => {
  assert.equal(cita({ MODE: 'worker' }, { type: 'lambda', ids: ['worker'] }), false)
  assert.equal(cita({ TARGETS: 'backend,orders' }, coda('orders')), false)
  assert.equal(cita({ KEY_PREFIX: 'orders:cache:' }, coda('orders')), false)
  // Il nome della variabile dice di che cosa si parla: allora sì.
  assert.equal(cita({ ORDERS_QUEUE: 'orders' }, coda('orders')), true)
  assert.equal(cita({ QUEUES: 'orders,mail' }, coda('orders')), true)
  assert.equal(cita({ SETTINGS: '{"queue":{"name":"orders"},"mode":"orders"}' }, coda('orders')), true)
  assert.equal(cita({ SETTINGS: '{"mode":"orders"}' }, coda('orders')), false)
})

test('un nome specifico basta come valore intero, non dentro un elenco che può essere altro', () => {
  assert.equal(cita({ OUT: 'acme-jobs' }, coda('acme-jobs')), true)
  assert.equal(cita({ ALLOWED_REPOS: 'acme-jobs,acme-site' }, coda('acme-jobs')), false)
  assert.equal(cita({ PARAMS_PATH: '/acme/staging/acme-jobs/' }, coda('acme-jobs')), false)
  assert.equal(cita({ QUEUE_NAMES: 'acme-jobs,acme-mail' }, coda('acme-jobs')), true)
})

test('un servizio ECS si raggiunge per indirizzo: il suo nome da solo non è un uso', () => {
  for (const v of [{ WATCHED: 'acme-web,acme-api' }, { SERVICE: 'acme-web' }, { PREFIX: '/acme/acme-web' }, { IMAGE: 'acme-web:41' }]) {
    assert.equal(cita(v, ecs('acme-web')), false, JSON.stringify(v))
  }
  for (const v of [{ U: 'http://acme-web:8080/x' }, { U: 'acme-web:8080' }, { U: 'https://acme-web.acme.internal' }, { D: 'host=acme-web port=5432' }, { D: 'postgres://u:p@acme-web:5432/db' }]) {
    assert.equal(cita(v, ecs('acme-web')), true, JSON.stringify(v))
  }
})

test('una parola comune in un hostname è il servizio solo se è una macchina nostra', () => {
  const backend = ecs('backend')
  assert.equal(cita({ U: 'http://backend:8000' }, backend), true)
  assert.equal(cita({ U: 'http://backend.acme.internal/v1' }, backend), true)
  assert.equal(cita({ U: 'https://backend.vendor.com' }, backend), false)
  assert.equal(cita({ U: 'https://eu.backend.acme.com' }, backend, new Set(['acme.com'])), false)
  assert.equal(cita({ U: 'https://backend.acme.com' }, backend, new Set(['acme.com'])), true)
  // Una Lambda non è una macchina.
  assert.equal(cita({ U: 'http://worker:8080' }, { type: 'lambda', ids: ['worker'] }), false)
})

test('un ARN e un host AWS dicono anche il TIPO: un omonimo di un altro tipo non c’entra', () => {
  const arn = (x) => `arn:aws:${x}`
  assert.equal(cita({ A: arn('ecr:eu-west-1:111122223333:repository/backend') }, ecs('backend')), false)
  assert.equal(cita({ A: arn('logs:eu-west-1:111122223333:log-group:/ecs/backend') }, ecs('backend')), false)
  assert.equal(cita({ A: arn('ecs:eu-west-1:111122223333:service/acme/backend') }, ecs('backend')), true)
  assert.equal(cita({ A: arn('sqs:eu-west-1:111122223333:orders') }, coda('orders')), true)
  assert.equal(cita({ A: arn('sqs:eu-west-1:111122223333:orders') }, { type: 'dynamodb', ids: ['orders'] }), false)
  assert.equal(cita({ U: 'https://sqs.eu-west-1.amazonaws.com/111122223333/orders' }, coda('orders')), true)
  assert.equal(cita({ U: 'https://s3.eu-west-1.amazonaws.com/assets/logo.png' }, { type: 's3', ids: ['assets'] }), true)
  assert.equal(cita({ U: 's3://assets/logo.png' }, { type: 's3', ids: ['assets'] }), true)
  assert.equal(cita({ R: 'rediss://master.sessions.abc123.euw1.cache.amazonaws.com:6379' }, { type: 'elasticache', ids: ['sessions'] }), true)
  assert.equal(cita({ R: 'rediss://master.sessions.abc123.euw1.cache.amazonaws.com:6379' }, ecs('sessions')), false)
})

test('il nome che il servizio ha qui da noi vale solo in un indirizzo', () => {
  const db = { type: 'rds', ids: ['main-db', 'acme-main'], nomi: ['acme-main'] }
  assert.equal(cita({ LABEL: 'main-db' }, db), false)
  assert.equal(cita({ DB: 'main-db.acme.internal:5432' }, db), true)
  assert.equal(cita({ DB_ID: 'acme-main' }, db), true)
})

test('i valori che non sono testo o JSON non rompono la lettura', () => {
  assert.deepEqual(leggiEnv(undefined), [])
  assert.deepEqual(leggiEnv([{ nome: 'A', valore: null }, { nome: 'B', valore: '{rotto' }]), [{ nome: 'b', valore: '{rotto' }])
  assert.deepEqual([...indirizzi('10.0.0.1:5432 e 0.0.0.0:4317').host], [])
})

test('identificativi: cadenza, fuso e stato di un cron non identificano niente', async () => {
  const ids = await identifiers({
    name: 'acme-report',
    aws: { type: 'ecs-scheduled', taskDefinition: 'acme-report-task', scheduleState: 'ENABLED', scheduleTz: 'Europe/Rome', schedule: 'daily', scheduleExpr: 'cron(0 3 * * ? *)', roleName: 'acme-role' },
  }, {})
  assert.deepEqual(ids.sort(), ['acme-report', 'acme-report-task'])
})

test('i domini di casa vengono dagli healthUrl, senza quelli condivisi', () => {
  const s = (healthUrl) => ({ healthUrl })
  assert.deepEqual([...dominiPropri([s('https://api.acme.com/health'), s('https://x.vercel.app'), s('non un url'), {}])], ['acme.com'])
})

test('dal vero: un collector con la configurazione in una variabile non diventa il centro del grafo', async () => {
  const services = [
    { name: 'collector', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'collector' } },
    { name: 'backend', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'backend' } },
    ...['uno', 'due'].map((n) => ({ name: `cron-${n}`, account: 'p', aws: { type: 'ecs-scheduled', taskDefinition: `cron-${n}`, scheduleState: 'ENABLED' } })),
    { name: 'acme-cache', account: 'p', aws: { type: 'elasticache', replicationGroup: 'acme-cache' } },
  ]
  const environment = {
    collector: [{ name: 'CONFIG', value: '# dal backend\nsampling: { enabled: true }\nurl: https://traces.vendor.com\n# vecchio: https://old.vendor-two.com' }],
    backend: [{ name: 'REDIS_URL', value: 'rediss://master.acme-cache.abc123.euw1.cache.amazonaws.com:6379' }],
  }
  const finto = awsFinto({
    DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ taskDefinition: n, loadBalancers: [] }] }),
    DescribeTaskDefinitionCommand: ({ taskDefinition: n }) => ({ taskDefinition: { containerDefinitions: [{ environment: environment[n] }] } }),
  })
  try {
    const { edges } = await deduceTopology(services, { p: {} }, { deboli: false })
    assert.deepEqual(edges.map((e) => `${e.source}>${e.target}`).sort(), ['p::backend>p::acme-cache', 'p::collector>ext:host:vendor.com'])
  } finally {
    finto.ripristina()
  }
})
