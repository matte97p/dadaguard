import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arnCitati, bersagliEcs, servizioCitato, leggiEnv, indirizzi } from '../server/topology/env.js'
import { deduceTopology, dominiPropri, identifiers } from '../server/topology/deduce.js'
import { dipendentiConPercorso } from '../shared/topologia.js'
import { buildInventory } from '../server/terraform/inventory.js'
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

test('ECS comandato via API: servono cluster e nome, con lo stesso prefisso', () => {
  const web = { ...ecs('backend'), ecs: { nome: 'backend', cluster: 'acme' } }
  const report = { type: 'ecs-scheduled', ids: ['acme-report'], ecs: { nome: 'acme-report', cluster: 'acme' } }
  // Chi lancia un task o accende un servizio ne ha bisogno: anche una parola comune, qui, è un nome esatto.
  assert.equal(cita({ REPORT_CLUSTER: 'acme', REPORT_TASK_FAMILY: 'acme-report' }, report), true)
  assert.equal(cita({ REPORT_CLUSTER: 'acme', REPORT_TASK_DEFINITION: 'acme-report:12' }, report), true)
  assert.equal(cita({ DEMO_ECS_CLUSTER: 'arn:aws:ecs:eu-west-1:111122223333:cluster/acme', DEMO_ECS_SERVICE_NAME: 'backend' }, web), true)
  // Un guardiano: agisce sul task, ma senza funziona lo stesso.
  assert.equal(cita({ CLUSTER: 'acme', FAMILY: 'acme-report' }, report), false)
  assert.equal(cita({ FAMILY: 'acme-report' }, report), false)
  // Un elenco in un JSON: chi confronta versioni o aggiorna i servizi li nomina tutti, e non dipende da nessuno.
  const SERVICES = '{"acme-backend":{"cluster":"acme","service":"backend"},"acme-web":{"cluster":"acme","service":"web"}}'
  assert.equal(cita({ SERVICES }, web), false)
  assert.equal(cita({ DEMO_CLUSTER: 'acme', DEMO: '{"service":"backend"}' }, web), false)
  // Metà coppia, prefissi diversi, un altro cluster, un elenco, un log group: niente.
  for (const v of [
    { DEMO_SERVICE: 'backend' },
    { DEMO_CLUSTER: 'acme', OTEL_SERVICE_NAME: 'backend' },
    { DEMO_CLUSTER: 'altro', DEMO_SERVICE: 'backend' },
    { DEMO_CLUSTER: 'acme', DEMO_SERVICES: 'backend,web' },
    { DEMO_CLUSTER: 'acme', DEMO_SERVICE: 'backend,web' },
    { DEMO_CLUSTER: 'acme', DEMO_LOG_GROUP: '/ecs/acme/backend' },
  ]) assert.equal(cita(v, web), false, JSON.stringify(v))
  // Un servizio non è il task con lo stesso nome.
  assert.deepEqual(bersagliEcs(leggiEnv([{ nome: 'A_CLUSTER', valore: 'c' }, { nome: 'A_SERVICE', valore: 's' }])), [{ tipo: 'ecs', prefisso: 'a', nome: 's', cluster: 'c' }])
})

test('un\'email non è un indirizzo, un URL con le credenziali sì', () => {
  const letto = (v) => leggiEnv([{ nome: 'X', valore: v }]).map((x) => x.valore.trim().replace(/\s+/g, ' '))
  for (const v of ['posta@acme.example', 'mario.rossi+cron@posta.acme.example', 'mailto:posta@acme.example', 'a@uno.example, b@due.example;c@tre.example']) {
    assert.doesNotMatch(letto(v).join(''), /example/, v)
  }
  assert.deepEqual(letto('Acme <posta@acme.example>'), ['acme < >'])
  assert.deepEqual(letto('https://api.acme.example/invia?da=posta@partner.example'), ['https://api.acme.example/invia?da='])
  for (const v of [
    'postgres://utente:password@db.acme.example/ordini',
    'postgres://utente:pass,word@db.acme.example:5432/ordini',
    'https://chiave@errori.acme.example/42',
    'mongodb://u:p@uno.acme.example:27017,due.acme.example:27017/x',
    'utente:password@db.acme.example:5432',
    'utente:password@db.acme.example',
    'git@codice.acme.example:acme/repo.git',
  ]) assert.deepEqual(letto(v), [v], v)
})

test('chi può chiamare un servizio non è una sua dipendenza', () => {
  const web = { type: 'cloudfront', ids: ['app.acme.example'] }
  const origine = 'https://app.acme.example,https://admin.acme.example'
  for (const nome of ['CORS_ALLOWED_ORIGINS', 'OAUTH_REDIRECT_ALLOWED_ORIGINS', 'CORS_ORIGIN', 'ACCESS_CONTROL_ALLOW_ORIGIN', 'ALLOWED_HOSTS', 'CSRF_TRUSTED_ORIGINS']) {
    assert.deepEqual(leggiEnv([{ nome, valore: origine }]), [], nome)
    assert.equal(cita({ [nome]: origine }, web), false, nome)
  }
  assert.deepEqual(leggiEnv([{ nome: 'SETTINGS', valore: '{"cors":{"allowedOrigins":["https://app.acme.example"]},"apiUrl":"https://api.acme.example"}' }]).map((x) => x.nome), ['settings_api_url'])
  // L'origine di una CDN o un proxy per il CORS sono invece macchine a cui ci si collega.
  for (const nome of ['APP_URL', 'CDN_ORIGIN', 'CORS_PROXY_URL']) assert.equal(cita({ [nome]: origine }, web), true, nome)
})

test('risorse citate: gli URL delle code diventano ARN, anche dentro un JSON', () => {
  assert.deepEqual([...arnCitati([
    { nome: 'TARGETS', valore: '{"jobs":{"queueUrl":"https://sqs.eu-west-1.amazonaws.com/111122223333/acme-jobs"}}' },
    { nome: 'OLD', valore: 'https://eu-west-1.queue.amazonaws.com/111122223333/acme-mail' },
    { nome: 'STREAM', valore: 'arn:aws:kinesis:eu-west-1:111122223333:stream/acme-events' },
  ])], [
    'arn:aws:sqs:eu-west-1:111122223333:acme-jobs',
    'arn:aws:sqs:eu-west-1:111122223333:acme-mail',
    'arn:aws:kinesis:eu-west-1:111122223333:stream/acme-events',
  ])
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
  assert.deepEqual([...dominiPropri([s('https://api.acme.com/health'), s('https://x.vercel.app'), s('non un url'), {}, s('https://api.acme.co.uk')])], ['acme.com', 'acme.co.uk'])
})

test('un collector con la configurazione in una variabile non diventa il centro del grafo', async () => {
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

// Una flotta inventata, per ciò che si vede solo col grafo intero.
const conFlotta = async (services, env, risposte = {}) => {
  const finto = awsFinto({
    GetFunctionConfigurationCommand: ({ FunctionName: n }) => ({ Environment: { Variables: env[n] ?? {} } }),
    ListEventSourceMappingsCommand: { EventSourceMappings: [] },
    DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ taskDefinition: n, loadBalancers: [{ targetGroupArn: `tg-${n}` }] }] }),
    DescribeTaskDefinitionCommand: ({ taskDefinition: n }) => ({ taskDefinition: { containerDefinitions: [{ environment: Object.entries(env[n] ?? {}).map(([name, value]) => ({ name, value })) }] } }),
    ...risposte,
  })
  try {
    return await deduceTopology(services, { p: {} }, { deboli: false })
  } finally {
    finto.ripristina()
  }
}

test('chi scrive su una coda non monitorata è collegato alla coda che una Lambda legge', async () => {
  const lambda = (n) => ({ name: n, account: 'p', aws: { type: 'lambda', function: n } })
  const url = (conto) => `{"queueUrl":"https://sqs.eu-west-1.amazonaws.com/${conto}/acme-jobs"}`
  const { edges } = await conFlotta(
    [lambda('scrive'), lambda('legge'), lambda('altrove')],
    { scrive: { TARGETS: url('111122223333') }, altrove: { TARGETS: url('444455556666') } },
    { ListEventSourceMappingsCommand: ({ FunctionName }) => ({ EventSourceMappings: FunctionName === 'legge' ? [{ EventSourceArn: 'arn:aws:sqs:eu-west-1:111122223333:acme-jobs' }] : [] }) },
  )
  // `altrove` cita una coda omonima di un altro account: non è questa.
  assert.deepEqual(edges, [
    { source: 'p::legge', target: 'ext:sqs:acme-jobs', vias: ['event'] },
    { source: 'p::scrive', target: 'ext:sqs:acme-jobs', vias: ['env'] },
  ])
})

test('un load balancer citato su una porta che non si conosce: dietro non si va per certo', async () => {
  const servizio = (n) => ({ name: n, account: 'p', aws: { type: 'ecs', cluster: 'acme', service: n } })
  const dns = 'internal-acme-int-1.eu-west-1.elb.amazonaws.com'
  const { edges } = await conFlotta(
    [servizio('acme-api'), servizio('acme-web'), servizio('acme-job'), { name: 'acme-int', account: 'p', aws: { type: 'alb', name: 'acme-int' } }],
    { 'acme-web': { API: `http://${dns}:8000` }, 'acme-job': { API: `http://${dns}:9999` } },
    {
      DescribeLoadBalancersCommand: { LoadBalancers: [{ LoadBalancerArn: 'lb', LoadBalancerName: 'acme-int', DNSName: dns }] },
      DescribeListenersCommand: { Listeners: [{ Port: 8000, ListenerArn: 'l', DefaultActions: [{ TargetGroupArn: 'tg-acme-api' }] }] },
      DescribeRulesCommand: { Rules: [] },
      DescribeTargetGroupsCommand: { TargetGroups: [{ TargetGroupArn: 'tg-acme-api' }] },
    },
  )
  const arco = (a, b) => edges.find((e) => e.source === a && e.target === b)
  assert.deepEqual(arco('p::acme-web', 'p::acme-api'), { source: 'p::acme-web', target: 'p::acme-api', vias: ['route'] })
  assert.deepEqual(arco('p::acme-job', 'p::acme-int'), { source: 'p::acme-job', target: 'p::acme-int', vias: ['route'], unresolved: true })

  const api = dipendentiConPercorso('p::acme-api', edges)
  assert.equal(api.get('p::acme-web').evidence, 'configured')
  assert.equal(api.get('p::acme-int').evidence, 'configured')
  assert.equal(api.get('p::acme-job').evidence, 'inferred')
  assert.deepEqual(api.get('p::acme-job').path.map((p) => p.evidence), ['configured', 'inferred'])
  // Dal load balancer in sé, invece, dipende di certo.
  assert.equal(dipendentiConPercorso('p::acme-int', edges).get('p::acme-job').evidence, 'configured')
  // E l'inventario se lo porta dietro.
  assert.ok(buildInventory({ edges }).edges.some((e) => e.unresolved && e.source === 'p::acme-job'))
})

test('email e origini ammesse non creano sistemi esterni, un database con le credenziali sì', async () => {
  const { edges, extraNodes } = await conFlotta([{ name: 'avvisi', account: 'p', aws: { type: 'lambda', function: 'avvisi' } }], {
    avvisi: { FROM_EMAIL: 'posta@example.com', RECIPIENTS: 'a@partner.com', CORS_ALLOWED_ORIGINS: 'https://app.vetrina.com', DATABASE_URL: 'postgres://u:p@db.fornitore.com:5432/x' },
  })
  assert.deepEqual(extraNodes.map((n) => n.id), ['ext:host:fornitore.com'])
  assert.deepEqual(edges, [{ source: 'p::avvisi', target: 'ext:host:fornitore.com', vias: ['env'] }])
})
