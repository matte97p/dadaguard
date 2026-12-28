import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anomalieAperte, cimaTetti, misura, tettiNonLetti, vociTetti } from '../web/tetti.js'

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

test('anomalie: quelle marcate come attese non tornano fra le cose da fare', () => {
  assert.deepEqual(anomalieAperte({ anomalies: [{ id: 1, feedback: 'YES' }, { id: 2, feedback: null }] }).map((a) => a.id), [2])
  assert.deepEqual(anomalieAperte(null), [])
})
