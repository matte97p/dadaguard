import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leggiERileggi, statoDato, TROPPO_VECCHIO_MS, VOLTE } from '../web/rilettura.js'
import { etaInsieme, leggiParte } from '../server/accessi.js'

const risposta = (dati, h = {}, ok = true) => ({ ok, status: ok ? 200 : 500, headers: { get: (k) => h[k] ?? null }, json: async () => dati })
const ARRIVA = { 'x-dadaguard-stale': '1' }

test('statoDato: vecchio solo se sta arrivando il nuovo E ha piu di dieci minuti', () => {
  const adesso = 100 * 60_000
  const h = (at, stale) => ({ get: (k) => ({ 'x-dadaguard-generated-at': String(at), 'x-dadaguard-stale': stale ? '1' : null })[k] })
  assert.deepEqual(statoDato(h(adesso - 1000, true), adesso), { letto: adesso - 1000, inArrivo: true, vecchio: false })
  assert.equal(statoDato(h(adesso - TROPPO_VECCHIO_MS - 1, true), adesso).vecchio, true)
  assert.equal(statoDato(h(adesso - TROPPO_VECCHIO_MS - 1, false), adesso).vecchio, false)
  assert.deepEqual(statoDato({ get: () => null }, adesso), { letto: adesso, inArrivo: false, vecchio: false })
})

test('leggiERileggi: mostra subito il giro vecchio, poi quello nuovo, e si ferma', async () => {
  const giri = [risposta('vecchio', ARRIVA), risposta('vecchio', ARRIVA), risposta('nuovo'), risposta('di troppo')]
  const visti = []
  await leggiERileggi('/x', (x) => (visti.push(x.dati), true), { prendi: async () => giri.shift(), aspetta: async () => {} })
  assert.deepEqual(visti, ['vecchio', 'vecchio', 'nuovo'])
})

test('leggiERileggi: pagina chiusa = basta; un dato che non arriva mai non si chiede per sempre', async () => {
  let n = 0
  const prendi = async () => ((n += 1), risposta('x', ARRIVA))
  await leggiERileggi('/x', () => false, { prendi, aspetta: async () => {} })
  assert.equal(n, 1)
  n = 0
  await leggiERileggi('/x', () => true, { prendi, aspetta: async () => {} })
  assert.equal(n, VOLTE + 1)
})

test('leggiERileggi: il primo errore si dice, uno dopo non toglie il dato mostrato', async () => {
  assert.deepEqual(await leggiERileggi('/x', undefined, { prendi: async () => risposta(null, {}, false) }), { errore: 'HTTP 500' })
  const giri = [risposta('buono', ARRIVA), risposta(null, {}, false)]
  const x = await leggiERileggi('/x', () => true, { prendi: async () => giri.shift(), aspetta: async () => {} })
  assert.equal(x.dati, 'buono')
})

test('etaInsieme: vale la lettura piu vecchia, e basta una in arrivo', () => {
  assert.deepEqual(etaInsieme([{ at: 5, stale: false }, null, { at: 3, stale: true }]), { at: 3, stale: true })
  assert.deepEqual(etaInsieme([]), { at: null, stale: false })
})

test('leggiParte: un errore resta un errore, e la volta dopo si riprova', async () => {
  const rotta = await leggiParte('prova:x', async () => {
    throw new Error('niente permesso')
  })
  assert.match(rotta.value.errore, /niente permesso/)
  assert.equal((await leggiParte('prova:x', async () => 'ok')).value, 'ok')
})
