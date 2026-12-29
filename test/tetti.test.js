import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anomaliaPassata, anomalieAperte, cimaTetti, misura, nomeConsumo, tettiNonLetti, vociTetti } from '../web/tetti.js'

const b = (name, actualPct, forecastPct, level) => ({ name, limit: 100, actual: actualPct, forecast: forecastPct, actualPct, forecastPct, unit: 'USD', timeUnit: 'MONTHLY', level })
const budgets = { accounts: { a: { label: 'Alpha', budgets: [b('calmo', 20, 50, 'ok'), b('sfora', 42, 108, 'willOver'), b('quasi', 37, 95, 'warn'), b('oltre', 104, 200, 'over')] }, b: { label: 'Beta', error: 'negato' } } }
const quote = { accounts: [{ account: 'a', label: 'Alpha', quotas: [{ name: 'q1', used: 85, limit: 100, pct: 85 }, { name: 'q2', used: 10, limit: 100, pct: 10 }] }] }
const freetier = { items: [{ service: 'S', usageType: 'u', used: 200, limit: 100, pct: 200 }, { service: 'T', usageType: 'u', used: 82, limit: 100, pct: 82 }] }

test('tetti: un elenco solo, prima i superati e poi i vicini, dal piu\' alto', () => {
  assert.deepEqual(vociTetti({ budgets, quote, freetier }).map((x) => [x.nome, x.gruppo]), [
    ['S', 'oltre'],
    ['oltre', 'oltre'],
    ['sfora', 'vicini'],
    ['quasi', 'vicini'],
    ['q1', 'vicini'],
    ['T', 'vicini'],
    ['calmo', 'lontani'],
    ['q2', 'lontani'],
  ])
})

test('tetti: un budget vicino per la previsione mostra la previsione, non quello che ha speso', () => {
  const per = Object.fromEntries(vociTetti({ budgets, quote, freetier }).map((x) => [x.nome, misura(x)]))
  assert.deepEqual(per.quasi, { futuro: true, pct: 95 })
  assert.deepEqual(per.sfora, { futuro: true, pct: 108 })
  assert.deepEqual(per.oltre, { futuro: false, pct: 104 })
  assert.deepEqual(per.q1, { futuro: false, pct: 85 })
  assert.equal(cimaTetti(vociTetti({ budgets, freetier })), 200)
  assert.equal(cimaTetti([]), 100)
})

test('tetti: solo una quota puo\' essere rossa, un piano gratuito finito e\' un conto da pagare', () => {
  const piena = { accounts: [{ label: 'Alpha', quotas: [{ name: 'q', used: 100, limit: 100, pct: 100 }] }] }
  assert.equal(vociTetti({ quote: piena })[0].livello, 'crit')
  assert.equal(vociTetti({ budgets, quote: piena, freetier })[0].nome, 'q', 'quella che ferma qualcosa sta in cima')
  assert.ok(vociTetti({ budgets, freetier }).every((x) => x.livello !== 'crit'))
})

test('tetti: un account negato si dice, e non sembra un account a posto', () => {
  assert.deepEqual(tettiNonLetti({ budgets, quote, freetier: { error: 'giu' } }), [
    { cosa: 'budgets', conto: 'Beta', errore: 'negato' },
    { cosa: 'freetier', errore: 'giu' },
  ])
  assert.deepEqual(tettiNonLetti({ budgets, accountLabels: new Set(['Alpha']) }), [])
})

test('tetti: i servizi di quote non letti si dicono, uno per motivo, e col filtro degli account', () => {
  const parziali = { accounts: [{ label: 'Alpha', quotas: [], nonLette: [{ service: 'lambda', error: 'negato' }, { service: 'ec2', error: 'lento' }, { service: 'rds', error: 'negato' }] }] }
  assert.deepEqual(tettiNonLetti({ quote: parziali }), [{ cosa: 'quote', conto: 'Alpha', errore: 'lambda, rds: negato; ec2: lento' }])
  assert.deepEqual(tettiNonLetti({ quote: parziali, accountLabels: new Set(['Beta']) }), [])
})

test('anomalie: quelle marcate come attese non tornano fra le cose da fare', () => {
  assert.deepEqual(anomalieAperte({ anomalies: [{ id: 1, feedback: 'YES' }, { id: 2, feedback: null }] }).map((a) => a.id), [2])
  assert.deepEqual(anomalieAperte(null), [])
})

test('anomalie: il filtro degli account vale anche qui, e una senza account resta in vista', () => {
  const b = { accounts: { a1: { label: 'Alpha' }, b1: { label: 'Beta' } }, anomalies: [{ id: 1, accountKey: 'a1' }, { id: 2, accountKey: 'b1' }, { id: 3, accountKey: null }] }
  assert.deepEqual(anomalieAperte(b, new Set(['Alpha'])).map((a) => a.id), [1, 3])
  assert.deepEqual(anomalieAperte(b).map((a) => a.id), [1, 2, 3])
})

test('anomalie: finita da piu\' di una settimana e\' passata; in corso o senza date resta aperta', () => {
  const now = Date.parse('2026-03-20T12:00:00Z')
  assert.equal(anomaliaPassata({ start: '2026-03-01T00:00:00Z', end: '2026-03-05T00:00:00Z' }, now), true)
  assert.equal(anomaliaPassata({ start: '2026-03-01T00:00:00Z', end: '2026-03-15T00:00:00Z' }, now), false)
  assert.equal(anomaliaPassata({ start: null, end: null }, now), false)
})

test('il tipo di consumo si legge senza la sigla della region', () => {
  assert.equal(nomeConsumo('EUC1-SpotUsage:m5.large'), 'Spot m5.large')
  assert.equal(nomeConsumo('BoxUsage:t3.micro'), 'On-Demand t3.micro')
  assert.equal(nomeConsumo('TimedStorage-ByteHrs'), 'TimedStorage-ByteHrs')
  assert.equal(nomeConsumo('EUC1-MP:EUC1_input_tokens-Units'), 'input tokens')
  assert.equal(nomeConsumo('MP:output_tokens'), 'output tokens')
  assert.equal(nomeConsumo(null), null)
})
