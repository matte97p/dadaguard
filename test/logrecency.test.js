import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filtroTesto, istante, prossimaFetta, readSlice, readWindow, recentLogs, HEALTH_LINE } from '../server/logs.js'

// CloudWatch finto: restituisce le pagine dichiarate, una per chiamata.
const fakeCw = (...pages) => {
  let i = 0
  return {
    send: async () => {
      const events = pages[i++] ?? []
      return { events, nextToken: i < pages.length ? `t${i}` : undefined }
    },
  }
}
const ev = (ts, message) => ({ timestamp: ts, message })

// "Log recenti" deve dire le righe PIÙ RECENTI. FilterLogEvents pagina dal più vecchio, quindi
// chiedere 100 righe alla finestra intera dava le 100 più VECCHIE: su agentic-chat staging (3 nodi ALB
// che fanno health-check ogni 10s, ~1000 righe/h) il tetto si esauriva nei primi 90 secondi della
// finestra da 1h — e l'attività di adesso non compariva affatto.
// Le fette a ritroso sono il meccanismo che lo evita: qui si fissano copertura, ordine e costo.

// Le fette di una finestra su un servizio che scrive `alMinuto` righe, come le chiede recentLogs.
const fette = (finestra, { alMinuto = 0, tetto = 100, pagine = 1 } = {}) => {
  const out = []
  let ultima = null
  let letti = 0
  let righe = 0
  while (letti < finestra && righe < tetto) {
    const minuti = prossimaFetta({ ultima, letti, righe, mancano: tetto - righe, finestra })
    out.push(minuti)
    letti += minuti
    righe += Math.floor(minuti * alMinuto)
    ultima = { minuti, pagine }
  }
  return out
}

test('le fette coprono tutta la finestra e non la superano', () => {
  for (const minuti of [1, 5, 60, 360, 1440, 10_080]) {
    assert.equal(fette(minuti).reduce((a, b) => a + b, 0), minuti)
    assert.equal(fette(minuti, { alMinuto: 0.01 }).reduce((a, b) => a + b, 0), minuti)
  }
})

test('dove non scrive nessuno un giorno costa poche chiamate, una settimana anche', () => {
  assert.ok(fette(1440).length <= 4, `24 ore in ${fette(1440).length} fette`)
  assert.ok(fette(10_080).length <= 5, `7 giorni in ${fette(10_080).length} fette`)
})

test('a chi scrive tanto bastano due fette, e la seconda non chiede ore intere', () => {
  assert.equal(fette(1440, { alMinuto: 50 }).length, 1)
  const f = fette(1440, { alMinuto: 5 })
  assert.ok(f.length <= 3)
  assert.ok(f.every((m) => m <= 24), 'la larghezza segue le righe che mancano')
})

test('se le pagine sono tante la fetta dopo si stringe', () => {
  assert.ok(prossimaFetta({ ultima: { minuti: 100, pagine: 16 }, letti: 100, righe: 1, mancano: 100, finestra: 1440 }) <= 50)
})

test('readSlice tiene le righe più recenti PER TIMESTAMP, non le ultime arrivate', () => {
  // Un servizio ECS con 3 task = 3 flussi letti in parallelo: l'ordine che CloudWatch restituisce non
  // è quello degli orologi. Chi arriva per ultimo non è chi è successo per ultimo.
  return readSlice(fakeCw([ev(300, 'terza'), ev(100, 'prima'), ev(200, 'seconda')]), {}, 2, { pages: 0 }).then((r) => {
    assert.deepEqual(
      r.events.map((e) => e.message),
      ['seconda', 'terza'],
    )
    assert.equal(r.more, true) // 'prima' è stata scartata: la risposta è troncata
  })
})

test('readSlice pagina fino in fondo alla fetta: i più recenti stanno nell ultima pagina', () => {
  return readSlice(fakeCw([ev(100, 'vecchia')], [ev(200, 'nuova')]), {}, 1, { pages: 0 }).then((r) => {
    assert.deepEqual(
      r.events.map((e) => e.message),
      ['nuova'],
    )
  })
})

test('readSlice scarta gli health check e li conta', () => {
  const page = [
    ev(100, 'INFO:     10.0.66.94:41352 - "GET /health HTTP/1.1" 200 OK'),
    ev(200, '[turn] Task done'),
    ev(300, 'INFO:     10.0.93.178:55304 - "GET /health HTTP/1.1" 200 OK'),
  ]
  return readSlice(fakeCw(page), {}, 100, { pages: 0 }).then((r) => {
    assert.deepEqual(
      r.events.map((e) => e.message),
      ['[turn] Task done'],
    )
    assert.equal(r.skipped, 2)
  })
})

test('readSlice con skipHealth disattivato restituisce tutto', () => {
  const page = [ev(100, 'INFO: - "GET /health HTTP/1.1" 200 OK'), ev(200, '[turn] Task done')]
  return readSlice(fakeCw(page), {}, 100, { pages: 0 }, { skipHealth: false }).then((r) => {
    assert.equal(r.events.length, 2)
    assert.equal(r.skipped, 0)
  })
})

// L'altra metà del problema: le righe di health-check sono ~90% del log di un servizio HTTP sano e da
// sole esaurivano il tetto. Si scartano alla fonte, quindi il pattern deve essere STRETTO: una riga
// applicativa buttata via è un'informazione perduta senza che nessuno lo sappia.
test('HEALTH_LINE riconosce gli access log di health-check (ALB → target)', () => {
  for (const line of [
    '16:13:51 INFO:     10.0.66.94:41352 - "GET /health HTTP/1.1" 200 OK',
    'INFO:     10.0.93.178:55304 - "HEAD /healthz HTTP/1.1" 200 OK',
    '10.0.105.11 - - "GET /readyz HTTP/1.1" 200 3',
  ]) {
    assert.ok(HEALTH_LINE.test(line), `non riconosciuta: ${line}`)
  }
})

test('HEALTH_LINE non tocca le righe applicative', () => {
  for (const line of [
    '15:13:26 INFO:main:[1920c5cb] [turn] ResultMessage stop_reason=end_turn num_turns=1 cost=$0.3232',
    '15:13:12 INFO:agent:[-] Session chat_c1 created (prewarm=True) for user … Active sessions: 2',
    'ERROR:main: health check failed: upstream timeout', // parla di health check, NON è un health check
    'INFO:     10.0.66.94 - "GET /healthy-tenders HTTP/1.1" 200 OK', // rotta applicativa che inizia per health
    'INFO:     10.0.66.94 - "POST /health HTTP/1.1" 200 OK', // non è una sonda: una POST lì è roba da guardare
  ]) {
    assert.ok(!HEALTH_LINE.test(line), `scartata per errore: ${line}`)
  }
})

// CloudWatch finto con una riga sola, scritta un secondo fa: la da' solo a chi chiede la finestra giusta.
const cwVivo = () => {
  const ts = Date.now() - 1000
  const chieste = []
  return {
    chieste,
    send: async ({ input }) => {
      chieste.push(input)
      return { events: ts >= input.startTime && ts < input.endTime ? [ev(ts, 'viva')] : [] }
    },
  }
}
const lambda = { name: 'worker', account: null, aws: { type: 'lambda', function: 'worker', region: 'eu-west-1' } }

// La pagina non manda `from`, il server lo passa come null, e `Number(null)` fa 0: il pannello leggeva i log
// del 1970 e scriveva «nessun evento» su ogni servizio.
test('senza intervallo si leggono le righe recenti, non quelle del 1970', async () => {
  for (const vuoto of [null, undefined, '']) {
    const client = cwVivo()
    const r = await recentLogs(lambda, {}, { minutes: 60, from: vuoto, to: vuoto, client })
    assert.deepEqual(r.events.map((e) => e.message), ['viva'])
    assert.ok(client.chieste.every((q) => q.startTime > Date.now() - 2 * 3_600_000))
  }
})

test('una esecuzione ancora in corso si legge fino ad adesso', async () => {
  const cw = cwVivo()
  const r = await readWindow(cw, { logGroup: 'g', from: Date.now() - 600_000, to: null })
  assert.deepEqual(r.events.map((e) => e.message), ['viva'])
})

test('un istante che manca e\' null, mai zero', () => {
  assert.deepEqual([null, undefined, '', 'abc', 0, '0'].map(istante), [null, null, null, null, null, null])
  assert.equal(istante('1700000000000'), 1_700_000_000_000)
})

// CloudWatch come si comporta davvero: estremi compresi, dalla piu' vecchia, `perPagina` righe alla volta.
const cwVero = (righe, { perPagina = 1000 } = {}) => {
  const ordinate = [...righe].sort((a, b) => a.timestamp - b.timestamp)
  const client = {
    chiamate: 0,
    send: async ({ input }) => {
      client.chiamate += 1
      const dentro = ordinate.filter((r) => r.timestamp >= input.startTime && r.timestamp <= input.endTime)
      const da = Number(input.nextToken ?? 0)
      return { events: dentro.slice(da, da + perPagina), nextToken: da + perPagina < dentro.length ? String(da + perPagina) : undefined }
    },
  }
  return client
}
const ogni = (n, ms, ora = Date.now()) => Array.from({ length: n }, (_, i) => ev(ora - (i + 1) * ms, `r${i}`))

test('le righe restano in ordine, senza doppioni, e non passano il tetto', async () => {
  const righe = ogni(120, 90_000)
  const r = await recentLogs(lambda, {}, { minutes: 360, limit: 50, client: cwVero(righe) })
  assert.equal(r.events.length, 50)
  assert.equal(r.truncated, true)
  assert.deepEqual(r.events.map((e) => e.message), righe.slice(0, 50).map((e) => e.message).reverse())
})

test('cinque righe in un giorno costano poche chiamate', async () => {
  const client = cwVero(ogni(5, 4 * 3_600_000))
  const r = await recentLogs(lambda, {}, { minutes: 1440, limit: 200, client })
  assert.equal(r.events.length, 5)
  assert.equal(r.truncated, false)
  assert.ok(client.chiamate <= 5, `${client.chiamate} chiamate`)
})

// Le pagine arrivano dalla riga piu' vecchia: fermarsi a meta' lascerebbe fuori proprio le piu' recenti.
test('una fetta con troppe pagine si rifa piu stretta, e le ultime righe ci sono sempre', async () => {
  // Silenzio negli ultimi dieci minuti, poi una valanga: la fetta larga dopo il silenzio non ci sta.
  const ora = Date.now()
  const righe = Array.from({ length: 900 }, (_, i) => ev(ora - 10 * 60_000 - i * 1000, `r${i}`))
  const r = await recentLogs(lambda, {}, { minutes: 1440, limit: 50, client: cwVero(righe, { perPagina: 20 }) })
  assert.equal(r.events.at(-1).message, 'r0')
  assert.deepEqual(r.events.map((e) => e.message), righe.slice(0, 50).map((e) => e.message).reverse())
})

test('a pezzi: si risponde entro il tempo, e da finoA si riprende senza buchi ne doppioni', async () => {
  const righe = ogni(40, 30 * 60_000)
  const tutte = []
  let prima = null
  let giri = 0
  do {
    const r = await recentLogs(lambda, {}, { minutes: 1440, limit: 200, prima, tempoMs: 1, client: { send: async (c) => (await new Promise((ok) => setTimeout(ok, 2)), cwVero(righe).send(c)) } })
    tutte.unshift(...r.events)
    prima = r.finoA ?? null
    giri += 1
  } while (prima && giri < 30)
  assert.ok(giri > 2 && giri < 12, `la lettura si e divisa in ${giri}`)
  assert.deepEqual(tutte.map((e) => e.message), righe.map((e) => e.message).reverse())
})

test('senza chiederlo a pezzi la risposta e intera', async () => {
  const r = await recentLogs(lambda, {}, { minutes: 1440, client: cwVero(ogni(3, 3_600_000)) })
  assert.equal('finoA' in r, false)
})
