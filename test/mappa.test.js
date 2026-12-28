import { test } from 'node:test'
import assert from 'node:assert/strict'
import { elencoMappa, linee, nodiMappa, PASSO, sceltaIniziale, vicini } from '../web/mappa.js'
import { haSchedule, topologyNodeId } from '../web/topoGraph.js'
import { topologyNodeId as chiaveServer } from '../server/topology/deduce.js'

const srv = (name, livello = 'ok', extra = {}) => ({ name, livello, type: 'ecs', overall: 'up', account: { key: 'prod', label: 'Prod' }, checks: {}, ...extra })
const arco = (a, b, vias = ['env']) => ({ source: a, target: b, vias })
// bilanciatore → api → dati; report → dati; api → un sistema di terzi
const FLOTTA = [srv('bilanciatore', 'ok', { type: 'alb' }), srv('api'), srv('dati', 'crit', { type: 'rds' }), srv('report', 'ok', { account: { key: 'prova', label: 'Prova' } }), srv('solo')]
const EDGES = [arco('prod::bilanciatore', 'prod::api', ['lb']), arco('prod::api', 'prod::dati'), arco('prova::report', 'prod::dati', ['declared']), arco('prod::api', 'ext:host:esempio.com')]
const TOPO = { edges: EDGES, nodes: [], extraNodes: [{ id: 'ext:host:esempio.com', label: 'esempio.com', type: 'esterno' }, { id: 'ext:host:mai-usato.com', label: 'mai-usato.com' }] }
const nodi = nodiMappa({ services: FLOTTA, topo: TOPO })

test('nodiMappa: i servizi, quelli che conosce solo il grafo, e i sistemi esterni che qualcuno usa', () => {
  assert.equal(nodi.get('ext:host:esempio.com').esterno, true)
  assert.equal(nodi.has('ext:host:mai-usato.com'), false)
  const prima = nodiMappa({ services: [], topo: { nodes: [{ id: 'prod::api', name: 'api', account: 'prod', type: 'ecs' }] } })
  assert.equal(prima.get('prod::api').livello, 'off', 'senza lo stato non si dice che sta bene')
})

test('nodiMappa: due risorse con lo stesso nome, vince la più malmessa in qualunque ordine arrivino', () => {
  const a = srv('api')
  const b = srv('api', 'crit', { type: 'alb' })
  assert.equal(nodiMappa({ services: [a, b] }).get('prod::api').livello, 'crit')
  assert.equal(nodiMappa({ services: [b, a] }).get('prod::api').livello, 'crit')
})

test('vicini: chi ne soffre se si ferma, subito e di rimbalzo, con chi sta in mezzo', () => {
  const { usato, usa } = vicini('prod::dati', nodi, EDGES)
  assert.deepEqual(usato.diretti.map((x) => [x.nome, x.probabile]), [['report', false], ['api', true]])
  assert.deepEqual(usato.rimbalzo.map((x) => [x.nome, x.tramite]), [['bilanciatore', 'api']])
  assert.deepEqual(usa, { diretti: [], rimbalzo: [] })
})

test('vicini: di cosa ha bisogno, anche passando da un altro e fuori da AWS', () => {
  const { usa } = vicini('prod::bilanciatore', nodi, EDGES)
  assert.deepEqual(usa.diretti.map((x) => x.nome), ['api'])
  assert.deepEqual(usa.rimbalzo.map((x) => [x.nome, x.tramite]), [['dati', 'api'], ['esempio.com', 'api']])
})

test('vicini: un permesso IAM non è un uso, e si dice a parte', () => {
  const edges = [...EDGES, arco('prod::solo', 'prod::dati', ['iam'])]
  const v = vicini('prod::dati', nodi, edges)
  assert.ok(!v.usato.diretti.some((x) => x.nome === 'solo'))
  assert.deepEqual(v.permessi, [{ chiave: 'prod::solo', nome: 'solo', verso: 'usato' }])
})

test('elencoMappa: prima chi ne ferma di più, e l’ambiente scelto restringe senza perdere i sistemi che usa', () => {
  const nomi = (o) => elencoMappa(nodi, EDGES, o).map((n) => [n.nome, n.soffrono])
  assert.deepEqual(nomi().slice(0, 2), [['dati', 3], ['esempio.com', 2]])
  assert.deepEqual(nomi({ conti: ['prova'] }), [['report', 0]])
  assert.ok(nomi({ conti: ['prod'] }).some(([n]) => n === 'esempio.com'))
  assert.deepEqual(nomi({ cerca: 'RDS' }), [['dati', 3]])
})

test('sceltaIniziale: un guasto che ne trascina altri, poi il servizio che ne ferma di più, mai uno di terzi', () => {
  const n = (nome, soffrono, livello, servizio = {}) => ({ nome, soffrono, livello, servizio })
  const terzi = n('esempio.com', 9, 'off', null)
  assert.equal(sceltaIniziale([terzi, n('api', 5, 'ok'), n('dati', 2, 'crit')]).nome, 'dati')
  assert.equal(sceltaIniziale([terzi, n('api', 5, 'ok'), n('solo', 0, 'crit')]).nome, 'api')
  assert.equal(sceltaIniziale([terzi]).nome, 'esempio.com')
  assert.equal(sceltaIniziale([]), null)
})

test('vicini: chi sta in mezzo in un altro ambiente lo dice, o due omonimi sembrano lo stesso', () => {
  const m = nodiMappa({ services: [srv('dati'), srv('api', 'ok', { account: { key: 'prova', label: 'Prova' } }), srv('web')] })
  const { usato } = vicini('prod::dati', m, [arco('prova::api', 'prod::dati'), arco('prod::web', 'prova::api')])
  assert.equal(usato.rimbalzo[0].tramite, 'api, Prova')
})

test('nodiMappa: la testa comune si stacca dal nome, ambiente per ambiente', () => {
  const m = nodiMappa({ services: [srv('acme-prod-api'), srv('acme-prod-web'), srv('acme-prod-dati'), srv('altro', 'ok', { account: { key: 'prova', label: 'Prova' } })] })
  assert.deepEqual([m.get('prod::acme-prod-api').testa, m.get('prod::acme-prod-api').coda], ['acme-prod-', 'api'])
  assert.deepEqual([m.get('prova::altro').testa, m.get('prova::altro').coda], [null, 'altro'])
})

test('linee: ogni scheda ha la sua, dentro il disegno anche quando sono tante', () => {
  const poche = linee(1, { altezza: 4 * PASSO, centro: 2 * PASSO })
  assert.equal(poche.y[0], 2 * PASSO - 5)
  const tante = linee(8, { altezza: 8 * PASSO, centro: 3 * PASSO })
  assert.equal(tante.inizio, 0)
  assert.ok(tante.y.at(-1) < 8 * PASSO)
})

test('la chiave di un nodo è la stessa del server', () => {
  const s = { name: 'api', account: { key: 'prod', label: 'Prod' } }
  assert.equal(topologyNodeId(s), chiaveServer('api', 'prod'))
  assert.equal(topologyNodeId('prod::api'), 'prod::api')
})

test('haSchedule: una Lambda a orario si riconosce dallo schedule, non dal tipo', () => {
  assert.equal(haSchedule(srv('notturno', 'ok', { type: 'lambda', checks: { runtime: { schedule: '1440m' } } })), true)
  assert.equal(haSchedule(srv('evento', 'ok', { type: 'lambda' })), false)
})
