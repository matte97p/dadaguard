// Il polso della flotta in cima alla home (web/polso.js): cosa conta, di chi sono gli errori, cosa non si sa.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chiSbaglia, istantePolso, piuLento, polsoFlotta } from '../web/polso.js'

const PASSO = 300_000
const INIZIO = Date.UTC(2026, 0, 10)
const servizio = (account, nome, { richieste = [100, 100, 100], errori = [0, 0, 0], p50 = [50, 50, 50], p90 = [90, 90, 90] } = {}) => ({ k: `${account}|${nome}`, account, servizio: nome, richieste, errori, p50, p90 })
const dati = (servizi, extra = {}) => ({ inizio: INIZIO, passoMs: PASSO, punti: 3, servizi, account: { prod: { label: 'Produzione' }, test: { label: 'Prova' } }, bersagli: { trovati: servizi.length, mostrati: servizi.length }, ...extra })

test('le misure sommano i servizi e dicono chi fa gli errori', () => {
  const p = polsoFlotta(dati([servizio('prod', 'negozio', { errori: [0, 12, 0] }), servizio('prod', 'catalogo', { errori: [1, 0, 0] })]))
  assert.deepEqual(p.serie.richieste, [200, 200, 200])
  assert.deepEqual(p.serie.errori, [1, 12, 0])
  assert.equal(p.totale.errori, 13)
  assert.deepEqual(p.colpevoli.map((c) => [c.servizio, c.n]), [['negozio', 12], ['catalogo', 1]])
  assert.equal(p.livello, 'warn', 'due errori su cento richieste')
})

test("l'ambiente scelto in alto vale anche per i grafici", () => {
  const p = polsoFlotta(dati([servizio('prod', 'negozio'), servizio('test', 'negozio', { errori: [9, 9, 9] })]), { accountFilter: ['prod'] })
  assert.equal(p.servizi.length, 1)
  assert.equal(p.totale.errori, 0)
})

test('senza servizi web non si disegna niente, ma un account non letto si dice', () => {
  assert.equal(polsoFlotta(null), null)
  assert.equal(polsoFlotta(dati([])), null)
  const p = polsoFlotta(dati([], { account: { prod: { label: 'Produzione', error: 'accesso negato' } } }))
  assert.deepEqual(p.nonLetti, [{ k: 'prod', label: 'Produzione', errore: 'accesso negato' }])
  assert.equal(p.servizi.length, 0)
  assert.equal(polsoFlotta(dati([], { account: { prod: { label: 'Produzione', error: 'accesso negato' } } }), { accountFilter: ['test'] }), null, 'un account fuori dal filtro non riguarda')
})

test('dei cambiamenti si segnano i rilasci dentro la finestra, riusciti e falliti', () => {
  const cambiamenti = [
    { key: 'a', etichetta: 'rilascio', servizio: 'negozio', ts: INIZIO + PASSO },
    { key: 'b', etichetta: 'fallito', servizio: 'negozio', ts: INIZIO + 2 * PASSO },
    { key: 'c', etichetta: 'riavvio', servizio: 'negozio', ts: INIZIO + PASSO },
    { key: 'd', etichetta: 'rilascio', servizio: 'negozio', ts: INIZIO - PASSO },
  ]
  assert.deepEqual(polsoFlotta(dati([servizio('prod', 'negozio')]), { cambiamenti }).rilasci.map((r) => r.key), ['a', 'b'])
})

test('sotto il mirino: i numeri di quella fascia, chi ha sbagliato e il rilascio vicino', () => {
  const punti = 10
  const vuoto = Array(punti).fill(0)
  const errori = vuoto.with(1, 5)
  const s = servizio('prod', 'negozio', { richieste: vuoto.map(() => 100).with(9, 0), errori, p50: vuoto.map(() => 50).with(9, null), p90: vuoto.map(() => 90).with(9, null) })
  const p = polsoFlotta({ ...dati([s]), punti }, { cambiamenti: [{ key: 'a', etichetta: 'rilascio', servizio: 'negozio', ts: INIZIO + PASSO }] })
  const qui = istantePolso(p, 1)
  assert.equal(qui.errori, 5)
  assert.equal(qui.chi.servizio, 'negozio')
  assert.equal(qui.rilascio.key, 'a')
  const fine = istantePolso(p, 9)
  assert.equal(fine.p50, null, 'senza richieste il tempo non si sa: non e zero')
  assert.equal(fine.chi, null)
  assert.equal(fine.rilascio, null)
  assert.equal(istantePolso(p, null), null)
})

test('il piu lento si sceglie fra i servizi usati davvero', () => {
  const raro = servizio('prod', 'raro', { richieste: [1, 0, 0], p50: [5000, null, null], p90: [9000, null, null] })
  const lento = servizio('prod', 'lento', { p50: [300, 300, 300], p90: [800, 800, 800] })
  assert.equal(piuLento([raro, servizio('prod', 'svelto'), lento]).servizio, 'lento')
  assert.equal(piuLento([raro]), null)
  assert.deepEqual(chiSbaglia([raro], 0, 2), [])
})

test('se i servizi letti sono meno di quelli trovati lo si dice', () => {
  assert.deepEqual(polsoFlotta(dati([servizio('prod', 'negozio')], { bersagli: { trovati: 40, mostrati: 30 } })).tagliati, { mostrati: 30, trovati: 40 })
  assert.equal(polsoFlotta(dati([servizio('prod', 'negozio')])).tagliati, null)
})

test('un bilanciatore e i servizi dietro contano una volta sola, e gli errori hanno il nome del servizio', () => {
  const davanti = servizio('prod', 'ingresso', { richieste: [300, 300, 300], errori: [0, 12, 2], p90: [900, 900, 900] })
  const dietro = (nome, extra) => ({ ...servizio('prod', nome, extra), dietro: 'prod|ingresso' })
  const p = polsoFlotta(dati([davanti, dietro('negozio', { errori: [0, 12, 0] }), dietro('catalogo', { p90: [400, 400, 400] })]))
  assert.deepEqual(p.serie.richieste, [300, 300, 300], 'le 100 che mancano sono di un servizio non monitorato')
  assert.equal(p.totale.errori, 14)
  assert.deepEqual(p.colpevoli.map((c) => [c.servizio, c.n]), [['negozio', 12], ['ingresso', 2]])
  assert.equal(p.lento.servizio, 'catalogo')
  assert.equal(istantePolso(p, 1).chi.servizio, 'negozio')
})
