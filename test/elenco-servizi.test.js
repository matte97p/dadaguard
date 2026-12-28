import test from 'node:test'
import assert from 'node:assert/strict'
import { gruppiServizi, ordinaServizi, prossimoOrdine, righeServizi, serieCorta, ultimiRilasci } from '../web/elencoServizi.js'

const ORA = Date.UTC(2026, 0, 10, 12)
const srv = (name, livello, extra = {}) => ({ name, livello, type: 'ecs', overall: 'up', account: { key: 'prod', label: 'Prod' }, checks: {}, ...extra })
const metrica = (servizio, richieste, errori, p90, account = 'prod') => ({
  k: `${account}|${servizio}`,
  account,
  servizio,
  richieste: [richieste, richieste],
  errori: [errori, errori],
  p50: [100, 100],
  p90: [p90, p90],
})

test('righeServizi: ogni riga porta stato, traffico e ultimo rilascio dello stesso account', () => {
  const [a, b] = righeServizi({
    now: ORA,
    services: [srv('negozio', 'ok'), srv('negozio', 'crit', { account: { key: 'prova' } })],
    andamento: { servizi: [metrica('negozio', 100, 10, 300)] },
    deploys: { prod: { label: 'Prod', builds: [{ service: 'negozio', status: 'SUCCEEDED', startedAt: ORA - 3_600_000 }] } },
  })
  assert.equal(a.traffico.richieste, 200)
  assert.equal(a.traffico.tasso, 0.1)
  assert.equal(a.traffico.livello, 'crit')
  assert.ok(a.rilascio, 'il rilascio del suo account')
  assert.equal(b.traffico, null, 'stesso nome in un altro account: i numeri non sono suoi')
  assert.equal(b.rilascio, null)
})

test('righeServizi: un database con il nome di un servizio web non ne prende il traffico', () => {
  const [r] = righeServizi({ services: [srv('negozio', 'ok', { type: 'rds' })], andamento: { servizi: [metrica('negozio', 100, 0, 300)] } })
  assert.equal(r.traffico, null)
})

test('ultimiRilasci: conta il piu\' recente, e un riavvio a mano non e\' un rilascio', () => {
  const builds = [
    { service: 'negozio', status: 'SUCCEEDED', trigger: 'manual', startedAt: ORA - 3_600_000 },
    { service: 'negozio', status: 'FAILED', startedAt: ORA - 2 * 3_600_000 },
    { service: 'negozio', status: 'SUCCEEDED', startedAt: ORA - 5 * 3_600_000 },
  ]
  const m = ultimiRilasci({ prod: { label: 'Prod', builds } }, { now: ORA })
  assert.equal(m.get('prod|negozio').esito, 'crit')
  assert.equal(ultimiRilasci(null).size, 0)
})

test('gruppiServizi: dal piu\' grave, solo i gruppi pieni, e i sani lunghi dietro un bottone', () => {
  const sani = Array.from({ length: 40 }, (_, i) => srv(`sano-${String(i).padStart(2, '0')}`, i % 2 ? 'ok' : 'info'))
  const righe = righeServizi({ services: [...sani, srv('spento', 'off'), srv('rotto', 'crit')] })
  const g = gruppiServizi(righe)
  assert.deepEqual(g.map((x) => [x.k, x.n, x.altre]), [['crit', 1, 0], ['ok', 40, 15], ['off', 1, 0]])
  assert.equal(gruppiServizi(righe, { aperti: ['ok'] })[1].altre, 0)
})

test('ordinaServizi: chi non ha il numero sta in fondo in tutti e due i versi', () => {
  const righe = righeServizi({
    services: [srv('muto', 'crit'), srv('poco', 'ok'), srv('tanto', 'ok')],
    andamento: { servizi: [metrica('poco', 1, 0, 50), metrica('tanto', 90, 0, 900)] },
  })
  const nomi = (o) => o.map((r) => r.s.name)
  assert.deepEqual(nomi(ordinaServizi(righe, 'richieste')), ['tanto', 'poco', 'muto'])
  assert.deepEqual(nomi(ordinaServizi(righe, 'richieste', 'su')), ['poco', 'tanto', 'muto'])
  assert.deepEqual(nomi(ordinaServizi(righe)), ['muto', 'poco', 'tanto'], 'senza colonna: dal piu\' grave')
  assert.deepEqual(nomi(ordinaServizi(righe, 'inventata')), ['muto', 'poco', 'tanto'])
})

test('prossimoOrdine: giu\', su, poi di nuovo i gruppi', () => {
  const uno = prossimoOrdine(null, 'errori')
  assert.deepEqual(uno, { colonna: 'errori', verso: 'giu' })
  const due = prossimoOrdine(uno, 'errori')
  assert.deepEqual(due, { colonna: 'errori', verso: 'su' })
  assert.equal(prossimoOrdine(due, 'errori'), null)
  assert.deepEqual(prossimoOrdine(due, 'tempo'), { colonna: 'tempo', verso: 'giu' })
})

test('serieCorta: il totale resta lo stesso', () => {
  const v = Array.from({ length: 288 }, (_, i) => i)
  const c = serieCorta(v, 32)
  assert.equal(c.length, 32)
  assert.equal(c.reduce((a, b) => a + b), v.reduce((a, b) => a + b))
  assert.deepEqual(serieCorta([1, 2]), [1, 2])
})

test('righeServizi: quello che la home mette fra le cose da guardare non risulta a posto', () => {
  const negozio = srv('negozio', 'ok')
  const rotto = srv('rotto', 'crit')
  const riga = (servizio, livello) => ({ livello, servizio, righe: [{ kind: 'web', level: 'warn', livello, detail: 'due richieste su cento' }] })
  const righe = righeServizi({ services: [negozio, rotto, srv('sano', 'ok')], casi: [riga(negozio, 'warn'), riga(rotto, 'warn')] })
  assert.deepEqual(righe.map((r) => r.gruppo), ['warn', 'crit', 'ok'], 'vince il piu\' grave fra controlli e caso')
  assert.equal(righe[0].voci[0].frase, 'rispondeMale')
  assert.equal(righe[0].voci[0].testo, 'due richieste su cento')
  assert.deepEqual(righe[2].voci, [])
})
