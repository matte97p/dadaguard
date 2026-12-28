import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chiaveMetriche, componiServizio, grigliaServizio, oreServizio, pannelliDi, payloadServizio, pannelloLog, queryServizio, ultimaRiga } from '../server/metricheServizio.js'
import { demoEvents, demoLogs, demoMetricheServizio, demoRunLogs, demoRuns, demoStatus } from '../server/demo.js'
import { confronto } from '../web/servizioVista.js'

const ORA = Date.parse('2030-01-10T12:07:00Z')
const lambda = { type: 'lambda', function: 'worker' }

test('la finestra si aggancia a quelle previste, e un valore storto vale un giorno', () => {
  assert.deepEqual([oreServizio('6'), oreServizio('48'), oreServizio('9999'), oreServizio('abc'), oreServizio(null)], [6, 168, 168, 24, 24])
  const g = grigliaServizio(24, ORA)
  assert.equal(g.inizio + g.punti * g.passoMs, Date.parse('2030-01-10T12:00:00Z')) // l'ultima fascia e' l'ultima chiusa
})

// Per i tipi senza identificatore `resourceId` e' null: con quello solo in chiave una cache, un modello e la posta
// si dividevano la stessa risposta, cioe' i grafici di uno sotto il nome di un altro.
test('due servizi senza identificatore non si dividono la stessa risposta', () => {
  const a = { name: 'cache-a', account: 'prod', aws: { type: 'elasticache' } }
  const b = { name: 'model-b', account: 'prod', aws: { type: 'bedrock' } }
  const chiavi = [chiaveMetriche(a, 24), chiaveMetriche(b, 24), chiaveMetriche({ ...a, account: 'staging' }, 24), chiaveMetriche(a, 6)]
  assert.equal(new Set(chiavi).size, 4)
})

const risposta = (pannelli, valori, ripiego = {}) =>
  queryServizio(pannelli, 900).map((q) => ({ Id: q.Id, StatusCode: 'Complete', Timestamps: [], Values: [], ...ripiego, ...(valori[q.MetricStat.Metric.MetricName] ?? {}) }))

test('un conteggio senza punti e\' zero, una metrica non letta non lo e\' mai', () => {
  const g = grigliaServizio(24, ORA)
  const p = pannelliDi(lambda)
  const errori = (r) => componiServizio(p, r, g).find((x) => x.k === 'errori')
  assert.equal(errori(risposta(p, {})).valore, 0)
  const nonLette = errori(risposta(p, {}, { StatusCode: 'Forbidden' }))
  assert.equal(nonLette.valore, null)
  assert.ok(nonLette.serie.every((x) => x.nonLetta && x.valori.every((v) => v == null)))
})

test('il periodo prima si confronta, e non entra nel disegno', () => {
  const g = grigliaServizio(24, ORA)
  const p = pannelliDi(lambda)
  const r = risposta(p, {
    Invocations: { Timestamps: [new Date(g.inizio - g.passoMs), new Date(g.inizio)], Values: [100, 100] },
    Errors: { Timestamps: [new Date(g.inizio - g.passoMs), new Date(g.inizio)], Values: [1, 10] },
  })
  const e = componiServizio(p, r, g).find((x) => x.k === 'errori')
  assert.deepEqual([e.valore, e.prima, e.quota, e.quotaPrima], [10, 1, 0.1, 0.01])
  assert.equal(e.serie[0].valori[0], 10)
  assert.equal(confronto(e).peggio, true)
})

test('i log: quante righe, e quando sono state scritte le ultime', () => {
  const g = grigliaServizio(1, ORA)
  const p = [pannelloLog('/aws/lambda/worker')]
  const out = payloadServizio({ g, tipo: 'lambda', pannelli: p, risultati: risposta(p, {}), gruppo: '/aws/lambda/worker', ultima: { da: 1, a: 2 } })
  assert.deepEqual([out.log.totale, out.log.ultima.da, out.pannelli.length], [0, 1, 0])
  assert.deepEqual(ultimaRiga({ Timestamps: [new Date(0), new Date(3_600_000)], Values: [5, 0] }), { da: 0, a: 3_600_000 })
  assert.equal(ultimaRiga({}), null)
})

test('demo: ogni servizio ha la sua pagina, e il guasto comincia dopo il rilascio', () => {
  for (const s of demoStatus('it').services) {
    const m = demoMetricheServizio(s.name, s.account.key, 24)
    assert.ok(Array.isArray(m.pannelli), s.name)
    for (const p of m.pannelli) assert.ok(p.serie.every((x) => x.valori.length === m.punti), `${s.name} ${p.k}`)
  }
  // A un'ora fissa: di notte il traffico finto cala, e questa prova falliva per otto ore al giorno.
  const adesso = Date.now()
  const ora = new Date(adesso).setHours(15, 0, 0, 0)
  const m = demoMetricheServizio('payments-worker', 'prod', 24, ora)
  const errori = m.pannelli.find((p) => p.k === 'errori').serie[0].valori
  const rilascio = Math.max(...demoEvents({ service: 'payments-worker' }).changes.filter((c) => c.eventName === 'UpdateFunctionCode').map((c) => c.ts)) - (adesso - ora)
  const fascia = Math.floor((rilascio - m.inizio) / m.passoMs)
  assert.ok(Math.max(...errori.slice(fascia + 2)) > 5 * Math.max(...errori.slice(0, fascia - 1)))
})

test('demo: i log si cercano, e le corse di un cron hanno i loro', () => {
  const tutte = demoLogs({ service: 'payments-worker', minutes: 60 })
  const trovate = demoLogs({ service: 'payments-worker', minutes: 60, q: 'declined' })
  assert.ok(trovate.events.length > 0 && trovate.events.length < tutte.events.length)
  const [cron] = demoRuns('it', 'prod/nightly-bi-refresh').crons
  const corsa = cron.runs[1]
  const log = demoRunLogs({ cron: cron.key, from: String(corsa.startedAt), to: String(corsa.endedAt), errorsOnly: 'false' })
  assert.ok(log.events.length > 0 && log.events.every((e) => e.ts >= corsa.startedAt && e.ts <= corsa.endedAt))
  assert.equal(demoRuns('it').crons.length, 3) // la pagina dei cron resta quella di prima
})
