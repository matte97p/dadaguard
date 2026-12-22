import { test } from 'node:test'
import assert from 'node:assert/strict'
import { monthRange, monthEndProjection, ordinaCategorie, scegliCategoria, buildFilter, categorieNascoste } from '../server/costs.js'

test('monthRange: mese passato → intervallo completo del mese (End esclusivo)', () => {
  const now = new Date('2026-07-01T02:00:00Z')
  assert.deepEqual(monthRange('2026-06', now), { start: '2026-06-01', end: '2026-07-01' })
  assert.deepEqual(monthRange('2026-02', now), { start: '2026-02-01', end: '2026-03-01' })
  // wrap di fine anno: dicembre → primo gennaio dell'anno dopo
  assert.deepEqual(monthRange('2026-12', new Date('2027-01-05T02:00:00Z')), {
    start: '2026-12-01',
    end: '2027-01-01',
  })
})

test('monthRange: mese corrente → End cappato a domani (MTD, niente date future)', () => {
  const now = new Date('2026-07-10T02:00:00Z')
  assert.deepEqual(monthRange('2026-07', now), { start: '2026-07-01', end: '2026-07-11' })
})

test('monthRange: month assente/non valido → mese corrente', () => {
  const now = new Date('2026-07-10T02:00:00Z')
  assert.deepEqual(monthRange(undefined, now), { start: '2026-07-01', end: '2026-07-11' })
  assert.deepEqual(monthRange('nope', now), { start: '2026-07-01', end: '2026-07-11' })
})

test('monthEndProjection: mese corrente (MTD) → run-rate lineare sui giorni trascorsi', () => {
  // 10 giorni coperti su 30 (giugno) → factor 3
  const p = monthEndProjection({ gross: 100, total: 60, period: { start: '2026-06-01', end: '2026-06-11' } })
  assert.equal(p.daysElapsed, 10)
  assert.equal(p.daysInMonth, 30)
  assert.equal(p.pct, 33)
  assert.equal(p.gross, 300)
  assert.equal(p.net, 180)
})

test('monthEndProjection: mese chiuso (end = primo del mese dopo) → null', () => {
  assert.equal(monthEndProjection({ gross: 100, total: 100, period: { start: '2026-06-01', end: '2026-07-01' } }), null)
  // luglio completo (31 gg coperti su 31)
  assert.equal(monthEndProjection({ gross: 100, total: 100, period: { start: '2026-07-01', end: '2026-08-01' } }), null)
})

test('monthEndProjection: period assente/malformato → null (nessuna proiezione)', () => {
  assert.equal(monthEndProjection({ gross: 10, total: 10 }), null)
  assert.equal(monthEndProjection({}), null)
  assert.equal(monthEndProjection({ gross: 10, total: 10, period: { start: 'nope', end: 'nope' } }), null)
})

test('ordinaCategorie: la predefinita prima anche se Cost Explorer non la nomina, poi le altre in ordine', () => {
  assert.deepEqual(ordinaCategorie(['Reparto', 'Cliente', 'Livello', 'Reparto'], 'Livello'), ['Livello', 'Cliente', 'Reparto'])
  assert.deepEqual(ordinaCategorie([], 'Livello'), ['Livello'])
  assert.deepEqual(ordinaCategorie(['', 'Progetto'], 'Livello'), ['Livello', 'Progetto'])
})

test('scegliCategoria: solo un nome che esiste arriva a Cost Explorer', () => {
  const nomi = ['Livello', 'Reparto']
  assert.equal(scegliCategoria('Reparto', nomi, 'Livello'), 'Reparto')
  assert.equal(scegliCategoria('Inventata', nomi, 'Livello'), 'Livello')
  assert.equal(scegliCategoria(undefined, nomi, 'Livello'), 'Livello')
  assert.equal(scegliCategoria(['Reparto'], nomi, 'Livello'), 'Livello')
})

test('buildFilter: il valore filtra sulla category scelta, non sulla predefinita', () => {
  assert.deepEqual(buildFilter({ type: 'magazzino', categoryName: 'Reparto' }), { CostCategories: { Key: 'Reparto', Values: ['magazzino'] } })
})

test('categorieNascoste: elenco separato da virgola, spazi e vuoti ignorati', () => {
  assert.deepEqual(categorieNascoste('Progetto, Cliente ,,'), ['Progetto', 'Cliente'])
  assert.deepEqual(categorieNascoste(''), [])
  assert.deepEqual(categorieNascoste(undefined), [])
})

test('ordinaCategorie: una category nascosta sparisce dal menu, la predefinita no', () => {
  assert.deepEqual(ordinaCategorie(['Reparto', 'Cliente', 'Progetto'], 'Livello', ['Cliente']), ['Livello', 'Progetto', 'Reparto'])
  assert.deepEqual(ordinaCategorie(['Reparto'], 'Livello', ['Livello']), ['Livello', 'Reparto'])
  const nomi = ordinaCategorie(['Reparto', 'Cliente'], 'Livello', ['Cliente'])
  assert.equal(scegliCategoria('Cliente', nomi, 'Livello'), 'Livello')
})
