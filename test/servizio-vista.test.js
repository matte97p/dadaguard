import { test } from 'node:test'
import assert from 'node:assert/strict'
import { confronto, cronologia, finestraDa, indirizzoServizio, intervallo, quotaCorta, rigaLog, unisciPezzi, segniDi, serieDisegnate, trovaServizio, valoreCorto } from '../web/servizioVista.js'
import { vistaAttiva } from '../web/posti.js'

const H = 3_600_000
const s = (name, conto, resourceId) => ({ name, account: { key: conto }, resourceId })

test('indirizzo: corto, e con la risorsa solo quando due servizi si chiamano uguale', () => {
  const uno = s('api', 'prod', 'prod|ecs|api')
  const due = s('api', 'prod', 'prod|alb|api')
  assert.equal(indirizzoServizio(uno, { tra: [uno] }), '/servizio/prod/api')
  assert.equal(indirizzoServizio(uno, { tra: [uno, s('api', 'staging')], ore: 24 }), '/servizio/prod/api')
  assert.equal(indirizzoServizio(due, { tra: [uno, due], ore: 6, log: 'errori' }), '/servizio/prod/api?r=prod%7Calb%7Capi&ore=6&log=errori')
  assert.equal(indirizzoServizio(s('model-v1:0/eu', 'prod')), '/servizio/prod/model-v1%3A0%2Feu')
  assert.equal(trovaServizio([uno, due], { conto: 'prod', nome: 'api', r: 'prod|alb|api' }), due)
  assert.equal(trovaServizio([uno, due], { conto: 'staging', nome: 'api' }), null)
  assert.equal(vistaAttiva('/servizio/prod/api').key, 'services')
  assert.deepEqual([finestraDa('168'), finestraDa('999'), finestraDa(null)], [168, 24, 24])
})

test('valori: corti, e un dato che manca non e\' zero', () => {
  assert.equal(valoreCorto(null, 'ms'), '-')
  assert.equal(valoreCorto(0, 'n'), '0')
  assert.equal(valoreCorto(2300, 'ms', 'it'), '2,3 s')
  assert.equal(valoreCorto(12_000, 'n', 'en'), '12,000')
  assert.equal(valoreCorto(8 * 1024 ** 3, 'byte', 'en'), '8 GB')
  assert.equal(quotaCorta(0.00012, 'it'), '0,012%') // mai «0%» quando qualche errore c'e'
})

test('confronto: gli errori si pesano sul traffico, e piu\' richieste non e\' un guasto', () => {
  assert.deepEqual(confronto({ k: 'errori', valore: 20, prima: 10, quota: 0.01, quotaPrima: 0.01 }), { verso: 'uguale', peggio: false })
  assert.equal(confronto({ k: 'errori', valore: 20, prima: 10, quota: 0.04, quotaPrima: 0.01 }).peggio, true)
  assert.equal(confronto({ k: 'richieste', valore: 300, prima: 100 }).peggio, false)
  assert.deepEqual(confronto({ k: 'errori', valore: 1, prima: 0 }), { verso: 'nuovo', peggio: true })
  assert.equal(confronto({ k: 'errori', valore: 3, prima: null }), null) // prima non letto: nessun confronto
})

test('serie: rosso solo agli errori, la mediana col suo p95 e\' una fascia dello stesso colore', () => {
  const [a, b] = serieDisegnate({ serie: [{ k: 'p50' }, { k: 'p95' }] })
  assert.deepEqual([a.forma, b.forma, b.sotto, a.colore === b.colore], ['linea', 'fascia', 'p50', true])
  assert.equal(serieDisegnate({ serie: [{ k: 'errori5xx', conta: true }] })[0].colore, 'var(--crit-pieno)')
})

test('segni: un rilascio, una modifica rifiutata, e le copie regolate da AWS non sono rilasci', () => {
  const t = 1_700_000_000_000
  const cambi = [
    { ts: t, eventName: 'UpdateService', user: 'AutoScaling-UpdateDesiredCapacity' },
    { ts: t + H, eventName: 'UpdateFunctionCode', user: 'ci' },
    { ts: t + H + 60_000, eventName: 'PublishVersion', user: 'ci' },
    { ts: t + 2 * H, eventName: 'PutScalingPolicy', user: 'alex', errorCode: 'AccessDenied' },
  ]
  assert.deepEqual(segniDi(cambi).map((x) => [x.tipo, x.cosa.length]), [['scala', 1], ['rilascio', 2], ['negata', 1]])
  assert.equal(segniDi(cambi, { inizio: t + 1 }).length, 2)
  assert.deepEqual(segniDi(null), [])
  const c = cronologia({ events: [{ ts: t + 3 * H, message: 'steady' }], changes: cambi })
  assert.deepEqual(c.map((x) => x.tipo), ['evento', 'negata', 'rilascio', 'scala'])
})

test('righe di log: livello, frase e campi, da JSON e da testo', () => {
  const j = rigaLog({ ts: 1, message: '{"level":"error","msg":"card declined","code":"no","ts":"x"}' })
  assert.deepEqual([j.livello, j.testo, j.campi], ['errore', 'card declined', [['code', 'no']]])
  assert.equal(rigaLog({ message: 'ValueError: bad input' }).livello, 'errore')
  assert.equal(rigaLog({ message: '2026 WARN slow' }).livello, 'avviso')
  assert.equal(rigaLog({ message: "{'found': 2, 'failed': 0}" }).livello, 'info') // un conto di zero errori non e' un errore
  assert.equal(rigaLog({ message: 'START RequestId: 1 Version: 2' }).contorno, true)
})

test('trascinare sceglie fasce intere, anche al contrario e oltre il bordo', () => {
  const g = { inizio: 0, passoMs: 100, punti: 10 }
  assert.deepEqual(intervallo(g, 250, 410), { da: 200, a: 500 })
  assert.deepEqual(intervallo(g, 410, 250), { da: 200, a: 500 })
  assert.deepEqual(intervallo(g, 900, 5000), { da: 900, a: 1000 })
})

test('i pezzi di una lettura dei log si uniscono dal piu vecchio, e si sa quando e finita', () => {
  const uno = unisciPezzi(null, { events: [{ ts: 30 }], streams: ['b'], healthSkipped: 2, truncated: false, finoA: 20 }, 3)
  assert.equal(uno.riprendi, 20)
  const due = unisciPezzi(uno.dati, { events: [{ ts: 5 }, { ts: 10 }], streams: ['a'], healthSkipped: 1, truncated: false }, 3)
  assert.deepEqual(due.dati.events.map((e) => e.ts), [5, 10, 30])
  assert.deepEqual([due.riprendi, due.dati.healthSkipped, due.dati.truncated], [null, 3, false])
  assert.deepEqual(due.dati.streams, ['a', 'b'])
})

test('con le righe chieste gia tutte ci si ferma, e si dice che ce ne sono altre', () => {
  const r = unisciPezzi(null, { events: [{ ts: 1 }, { ts: 2 }], finoA: 1 }, 2)
  assert.equal(r.riprendi, null)
  assert.equal(r.dati.truncated, true)
})

test('un pezzo caduto ferma la lettura e tiene le righe gia arrivate', () => {
  const r = unisciPezzi({ events: [{ ts: 9 }] }, { error: 'accesso negato', logGroup: 'g' }, 200)
  assert.equal(r.riprendi, null)
  assert.equal(r.dati.error, 'accesso negato')
  assert.deepEqual(r.dati.events, [{ ts: 9 }])
})
