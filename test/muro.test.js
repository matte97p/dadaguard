import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cambiatoPrima, chiNeSoffre, corsieDelTempo, gruppiPerTipo, raggruppaSegni, righeCambiamenti, tacche, zoneDelMuro } from '../web/muro.js'

// La home a muro: una casella per servizio, divisa per ambiente. Quello che si prova qui e' la promessa
// della pagina: niente sparisce, niente si conta due volte, e «non letto» non diventa «nessuno».

const LIVELLO = { up: 'ok', degraded: 'warn', down: 'crit' }
const svc = (name, overall = 'up', conto = 'prod', type = 'ecs') => ({ livello: LIVELLO[overall], name, type, overall, resourceId: `${type}/${name}`, account: { key: conto, label: conto } })
const segnale = (nome, livello, extra = {}) => ({ id: `${extra.kind ?? 'service'}:${nome}`, kind: 'service', title: nome, nome, livello, accountKey: 'prod', accountLabel: 'prod', ...extra })
const ambienti = [
  { key: 'prod', label: 'Production', accounts: ['prod'] },
  { key: 'staging', label: 'Staging', accounts: ['staging'] },
]

test('ogni servizio sta sul muro una volta sola: o e\' un caso o e\' una tessera', () => {
  const giu = svc('orders-api', 'down')
  const services = [giu, svc('billing-api'), svc('orders-api', 'up', 'staging')]
  const { zone, casi } = zoneDelMuro({ ambienti, services, righe: [segnale('orders-api', 'crit', { servizio: giu })] })
  assert.deepEqual(zone.map((z) => [z.key, z.casi.length, z.tessere.length]), [['prod', 1, 1], ['staging', 0, 1]])
  assert.equal(casi.length, 1)
  assert.equal(zone[0].livello, 'crit')
  assert.equal(zone[1].livello, 'ok', 'l\'omonimo di un altro conto non eredita il guasto')
})

test('due segnali sullo stesso servizio sono una casella sola, col livello del peggiore', () => {
  const s = svc('orders-api', 'degraded')
  const { casi } = zoneDelMuro({
    ambienti,
    services: [s],
    righe: [segnale('orders-api', 'warn', { servizio: s }), segnale('orders-api', 'crit', { kind: 'deploy' })],
  })
  assert.equal(casi.length, 1)
  assert.equal(casi[0].livello, 'crit')
  assert.deepEqual(casi[0].righe.map((r) => r.livello), ['crit', 'warn'])
})

test('un segnale senza servizio trova il suo per nome, ma fra due omonimi non sceglie', () => {
  const uno = zoneDelMuro({ ambienti, services: [svc('export')], righe: [segnale('export', 'crit', { kind: 'deploy' })] })
  assert.equal(uno.casi[0].servizio.name, 'export')
  const due = zoneDelMuro({ ambienti, services: [svc('export'), svc('export', 'up', 'prod', 'lambda')], righe: [segnale('export', 'crit', { kind: 'deploy' })] })
  assert.equal(due.casi[0].servizio, null)
})

test('un conto che il selettore non elenca ha la sua zona, e il filtro ambiente vale per tutto', () => {
  const righe = [segnale('login-negati', 'crit', { kind: 'alarm', accountKey: 'audit', accountLabel: 'Audit' })]
  assert.deepEqual(zoneDelMuro({ ambienti, righe }).zone.map((z) => z.label), ['Audit', 'Production', 'Staging'], 'chi ha un guasto viene prima')
  const soloStaging = zoneDelMuro({ ambienti, services: [svc('a'), svc('b', 'up', 'staging')], accountFilter: ['staging'] })
  assert.deepEqual(soloStaging.zone.map((z) => [z.key, z.tessere.length]), [['staging', 1]])
})

test('oltre la soglia la zona diventa compatta, e le tessere si raggruppano per tipo dal piu\' numeroso', () => {
  const services = [...Array.from({ length: 4 }, (_, i) => svc(`f-${i}`, 'up', 'prod', 'lambda')), svc('db', 'up', 'prod', 'rds')]
  const { zone } = zoneDelMuro({ ambienti, services, compatto: 4 })
  assert.equal(zone[0].compatta, true)
  assert.deepEqual(gruppiPerTipo(zone[0].tessere).map((g) => [g.tipo, g.voci.length]), [['lambda', 4], ['rds', 1]])
})

test('chi ne soffre: senza dipendenze lette la risposta e\' null, non un elenco vuoto', () => {
  const services = [svc('lb'), svc('api'), svc('db')]
  assert.equal(chiNeSoffre(services[2], services, null), null)
  assert.deepEqual(chiNeSoffre(services[0], services, []), [])
  const edges = [{ source: 'prod::lb', target: 'prod::api', vias: ['lb'] }, { source: 'prod::api', target: 'prod::db', vias: ['env'] }]
  assert.deepEqual(chiNeSoffre(services[2], services, edges).map((v) => [v.nome, v.diretto]), [['api', true], ['lb', false]])
})

test('cosa e\' cambiato prima: solo quello che lo riguarda, e mai dopo il guaio', () => {
  const services = [svc('api', 'down'), svc('db'), svc('altro')]
  const edges = [{ source: 'prod::api', target: 'prod::db', vias: ['env'] }]
  const caso = { nome: 'api', accountKey: 'prod', servizio: services[0], righe: [{ kind: 'service', when: 1000 }] }
  const e = (servizio, ts, etichetta = 'rilascio') => ({ key: `${servizio}${ts}`, servizio, ts, etichetta, conti: ['prod'] })
  const prima = cambiatoPrima({ caso, services, edges, cambiamenti: [e('api', 1500), e('api', 1000, 'guasto'), e('db', 900), e('api', 800), e('altro', 700)] })
  assert.deepEqual(prima.map((x) => [x.servizio, x.ts, x.suo]), [['db', 900, false], ['api', 800, true]])
})

test('i cambiamenti: con lo storico le build finite non si contano due volte', () => {
  const build = [
    { id: '1', at: 10, esito: 'ok', service: 'api', accountKey: 'prod' },
    { id: '2', at: 20, esito: 'info', service: 'api', accountKey: 'prod' },
  ]
  const storico = { ambienti: { prod: { conti: ['prod'] } }, cronologia: [{ tipo: 'deploy', esito: 'ok', ts: 10, servizio: 'api', ambiente: 'prod' }] }
  assert.deepEqual(righeCambiamenti({ build, storico }).map((r) => r.etichetta), ['inCorso', 'rilascio'])
  assert.equal(righeCambiamenti({ build }).length, 2)
})

test('il tempo: in cima chi ha l\'ultimo evento fallito, e chi si e\' ripreso non e\' piu\' rotto', () => {
  const now = Date.UTC(2030, 0, 2, 12)
  const ore = (n) => new Date(now + n * 3_600_000).toISOString()
  const corsa = (id, quando, outcome) => ({ id, startedAt: ore(quando), endedAt: ore(quando + 0.1), outcome })
  const crons = [
    { key: 'ripreso', name: 'ripreso', account: 'prod', runs: [corsa('a', -5, 'failed'), corsa('b', -1, 'ok')] },
    { key: 'rotto', name: 'rotto', account: 'prod', runs: [corsa('c', -3, 'failed')], nextRunAt: ore(2) },
    { key: 'vecchio', name: 'vecchio', account: 'prod', runs: [corsa('d', -40, 'failed')] },
  ]
  const { corsie } = corsieDelTempo({ crons, now })
  assert.deepEqual(corsie.map((c) => [c.cron, c.rotta, c.falliti]), [['rotto', true, 1], ['ripreso', false, 1]])
  assert.equal(corsie[0].eventi.at(-1).futuro, true, 'la prossima corsa e\' un evento previsto, non un esito')
})

test('i segni vicini si fondono, e il rosso vince', () => {
  const g = raggruppaSegni([{ t: 10, livello: 'ok' }, { t: 11, livello: 'crit' }, { t: 90, livello: 'ok' }, { t: 200, livello: 'crit' }], { da: 0, fino: 100, fasce: 10 })
  assert.deepEqual(g.map((x) => [x.livello, x.eventi.length]), [['crit', 2], ['ok', 1]])
})

test('le tacche cadono sulle ore intere dentro la finestra', () => {
  const da = new Date(2030, 0, 1, 10, 20).getTime()
  const out = tacche({ da, fino: da + 9 * 3_600_000, ogni: 3 }).map((x) => new Date(x).getHours())
  assert.deepEqual(out, [12, 15, 18])
})

test('un ambiente con un guasto viene prima di uno sano, e la casella dice la parte del nome che distingue', () => {
  const nomi = ['acme-prod-cron-export', 'acme-prod-cron-digest', 'acme-prod-cron-sync']
  const services = [svc('web', 'up', 'prod'), ...nomi.map((n) => svc(n, n.endsWith('sync') ? 'down' : 'up', 'staging'))]
  const { zone } = zoneDelMuro({ ambienti, services, righe: [segnale('acme-prod-cron-sync', 'crit', { accountKey: 'staging' })] })
  assert.deepEqual(zone.map((z) => z.key), ['staging', 'prod'])
  assert.equal(zone[0].casi[0].corto, 'sync')
  assert.equal(zone[0].casi[0].titolo, 'acme-prod-cron-sync', 'il nome intero resta')
  assert.deepEqual(zone[0].tessere.map((x) => x.corto), ['digest', 'export'])
  assert.equal(zone[1].tessere[0].corto, 'web')
})

test('un cron di cui si leggono solo le ultime corse dice da quando si sa, e sta in fondo', () => {
  const now = Date.UTC(2030, 0, 2, 12)
  const corse = (n, passo) => Array.from({ length: n }, (_, i) => ({ id: `${passo}-${i}`, startedAt: new Date(now - (i + 1) * passo).toISOString(), outcome: 'ok' }))
  const crons = [
    { key: 'minuto', name: 'minuto', account: 'prod', runs: corse(6, 60_000) },
    { key: 'raro', name: 'raro', account: 'prod', runs: corse(2, 6 * 3_600_000) },
  ]
  const { corsie } = corsieDelTempo({ crons, now, perCron: 6 })
  assert.deepEqual(corsie.map((c) => [c.cron, c.lettaDa]), [['raro', null], ['minuto', now - 6 * 60_000]])
})
