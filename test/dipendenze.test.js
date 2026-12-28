import test from 'node:test'
import assert from 'node:assert/strict'
import { leggiDipendenze, senzaElenco } from '../web/dipendenze.js'

const sicuro = { from: 'a', to: 'b' }
const probabile = { from: 'a', to: 'c', evidence: 'inferred' }
// Un server finto: a ogni giro la sua risposta, e quanto ci mette.
const server = (risposte) => (url) => {
  const [ms, esito] = risposte[url.includes('deboli=0') ? 'veloce' : 'completo']
  return new Promise((ok, ko) => setTimeout(() => (esito instanceof Error ? ko(esito) : ok(esito)), ms))
}
const leggi = async (risposte) => {
  const visti = []
  await leggiDipendenze({ leggi: server(risposte), onDati: (d) => visti.push(d) })
  return visti
}

test('i legami sicuri si vedono subito, quelli probabili si aggiungono dopo', async () => {
  const visti = await leggi({ veloce: [1, { edges: [sicuro] }], completo: [30, { edges: [sicuro, probabile] }] })
  assert.deepEqual(visti, [
    { archi: [sicuro], stato: 'lettura' },
    { archi: [sicuro, probabile], stato: 'completo' },
  ])
})

test('se il giro completo arriva per primo, quello veloce non lo sovrascrive', async () => {
  const visti = await leggi({ veloce: [30, { edges: [sicuro] }], completo: [1, { edges: [sicuro, probabile] }] })
  await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(visti.map((v) => v.stato), ['completo'])
})

test('se il giro completo fallisce restano i legami sicuri, segnati come incompleti', async () => {
  const guasto = new Error('HTTP 500')
  assert.deepEqual((await leggi({ veloce: [20, { edges: [sicuro] }], completo: [1, guasto] })).at(-1), { archi: [sicuro], stato: 'fallito' })
  assert.deepEqual(await leggi({ veloce: [1, guasto], completo: [1, guasto] }), [{ archi: null, stato: 'fallito' }])
  assert.deepEqual((await leggi({ veloce: [1, guasto], completo: [5, { edges: [] }] })), [{ archi: [], stato: 'completo' }])
})

test('«nessuno» si dice solo a giro completo', () => {
  assert.equal(senzaElenco(null, 'lettura'), 'caso.inLettura')
  assert.equal(senzaElenco([], 'lettura'), 'caso.inLettura')
  assert.equal(senzaElenco([], 'completo'), 'caso.nessuno')
  assert.equal(senzaElenco([], 'fallito'), 'caso.nonLette')
  assert.equal(senzaElenco(null, 'fallito'), 'caso.nonLette')
  assert.equal(senzaElenco([{}], 'lettura'), null)
})
