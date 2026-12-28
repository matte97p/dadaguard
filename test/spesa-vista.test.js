import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contoMese, cresce, mesePrima, mesiSpesi, nonLetti, soloMese, statoSpesa, stessiGiorni, unaTantum, vecchiaScheda, vociSpesa } from '../web/spesaVista.js'

const q = (s) => new URLSearchParams(s)
const giorniDa = (inizio, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${inizio}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10))

test('spesa: un mese scritto male o futuro torna a quello corrente', () => {
  assert.equal(statoSpesa(q('mese=2026-02'), '2026-03').mese, '2026-02')
  assert.equal(statoSpesa(q('mese=2026-04'), '2026-03').mese, '2026-03')
  assert.equal(statoSpesa(q('mese=2026-13&per=boh'), '2026-03').mese, '2026-03')
  assert.equal(statoSpesa(q('per=boh'), '2026-03').per, 'servizio')
  assert.equal(mesePrima('2026-01'), '2025-12')
})

test('spesa: i link di prima portano dove adesso sta la risposta', () => {
  assert.equal(vecchiaScheda('/spesa', q('tab=sprechi')), '/soldi')
  assert.equal(vecchiaScheda('/spesa', q('tab=budget')), '/limiti')
  assert.equal(vecchiaScheda('/spesa', q('tab=giorni')), '/spesa')
  assert.equal(vecchiaScheda('/spesa', q('mese=2026-02')), null)
  assert.equal(vecchiaScheda('/efficienza', q('lente=squadra')), '/spesa?per=componente')
  assert.equal(vecchiaScheda('/efficienza', q('voce=uso:a:b')), null)
  assert.equal(vecchiaScheda('/limiti', q('tab=quote')), '/limiti')
})

test('spesa: i mesi partono dalla prima spesa', () => {
  const m = [0, 0, 5, 0, 7].map((usage, i) => ({ month: `2026-0${i + 1}`, usage }))
  assert.deepEqual(mesiSpesi(m).map((x) => x.month), ['2026-03', '2026-04', '2026-05'])
  assert.deepEqual(mesiSpesi(m.slice(0, 2)).map((x) => x.month), ['2026-02'])
  assert.deepEqual(mesiSpesi([]), [])
})

test('spesa: il mese scelto ha tutti i suoi giorni, e quelli da venire sono vuoti, non zero', () => {
  const giorni = giorniDa('2026-02-01', 38) // fino al 10 marzo
  const dati = { giorni, servizi: [{ servizio: 'X', valori: giorni.map(() => 2) }], crediti: [], tasse: [] }
  const m = soloMese(dati, '2026-03')
  assert.equal(m.giorni.length, 31)
  assert.deepEqual(m.servizi[0].valori.slice(8, 12), [2, 2, null, null])
  assert.equal(soloMese(dati, '2026-01'), null, 'un mese fuori dalla finestra non e\' un mese da zero')
})

test('spesa: il confronto e\' sugli stessi giorni, senza oggi che e\' a meta\'', () => {
  const giorni = giorniDa('2026-02-01', 38)
  const valori = giorni.map((g) => (g.startsWith('2026-02') ? 1 : 2))
  const c = stessiGiorni({ giorni, oggi: '2026-03-10' }, '2026-03', valori)
  assert.deepEqual(c, { ora: 18, prima: 9, giorni: 9, variazione: 1, nuovo: false })
  assert.equal(stessiGiorni({ giorni, oggi: '2026-03-10' }, '2026-02', valori), null, 'gennaio non e\' stato letto')
  assert.equal(stessiGiorni({ giorni: giorniDa('2026-02-01', 29), oggi: '2026-03-01' }, '2026-03', valori), null, 'il primo del mese non c\'e\' niente da confrontare')
})

test('spesa: cresce solo se conta, non per pochi spiccioli', () => {
  assert.equal(cresce({ ora: 30, prima: 20, variazione: 0.5 }), true)
  assert.equal(cresce({ ora: 3, prima: 1, variazione: 2 }), false)
  assert.equal(cresce({ ora: 30, prima: 0, variazione: null, nuovo: true }), true)
  assert.equal(cresce(null), false)
})

const costi = {
  a: { label: 'Alpha', gross: 10, credits: -4, tax: 1, total: 7, aiGross: 0, projection: { net: 20 }, items: [{ service: 'X', amount: 6 }, { service: 'Y', amount: 4 }] },
  b: { label: 'Beta', gross: 5, total: 5, items: [{ service: 'X', amount: 5 }] },
  c: { label: 'Gamma', error: 'negato' },
}

test('spesa: lo stesso servizio si somma fra gli account, e le due viste danno lo stesso totale', () => {
  const s = vociSpesa({ per: 'servizio', costi })
  assert.deepEqual(s.voci.map((v) => [v.nome, v.usd, v.conti.length]), [['X', 11, 2], ['Y', 4, 1]])
  const a = vociSpesa({ per: 'ambiente', costi })
  assert.deepEqual(a.voci.map((v) => [v.nome, v.usd]), [['Alpha', 10], ['Beta', 5]])
  assert.equal(a.totale, s.totale)
  assert.deepEqual(vociSpesa({ per: 'servizio', costi, accountLabels: new Set(['Beta']) }).voci.map((v) => v.usd), [5])
})

test('spesa: quella senza tag resta in elenco', () => {
  const componenti = { a: { label: 'Alpha', components: [{ component: null, amount: 3, services: [{ service: 'X', amount: 3 }] }, { component: 'web', amount: 1, services: [] }] } }
  assert.deepEqual(vociSpesa({ per: 'componente', componenti }).voci.map((v) => v.nome), [null, 'web'])
})

test('spesa: il pagato e\' il listino meno i crediti, e chi non ha previsione porta quello che ha speso', () => {
  assert.deepEqual(contoMese(costi), { listino: 15, crediti: -4, tasse: 1, ai: 0, pagato: 12, previsto: 25 })
  assert.equal(contoMese({ c: costi.c }), null)
  assert.deepEqual(nonLetti(costi), [{ conto: 'Gamma', errore: 'negato' }])
})

test('spesa: un acquisto una tantum esce dal grafico col suo giorno, una spesa che cresce no', () => {
  const giorni = ['2026-03-01', '2026-03-02', '2026-03-03']
  const dati = { giorni, servizi: [{ servizio: 'Abbonamento', valori: [0, 5000, 0] }, { servizio: 'Solito', valori: [40, 50, 60] }, { servizio: 'Cresce', valori: [10, 200, 300] }, { servizio: 'Spiccioli', valori: [0, 9, null] }] }
  const r = unaTantum(dati)
  assert.deepEqual(r.acquisti, [{ servizio: 'Abbonamento', giorno: '2026-03-02', usd: 5000 }])
  assert.deepEqual(r.dati.servizi.map((s) => s.servizio), ['Solito', 'Cresce', 'Spiccioli'])
  const normale = { giorni, servizi: [dati.servizi[1]] }
  assert.equal(unaTantum(normale).dati, normale)
})
