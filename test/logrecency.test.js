import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aGruppi, backwardSlices, filtroTesto, istante, readSlice, readWindow, recentLogs, HEALTH_LINE } from '../server/logs.js'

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

test('le fette partono da adesso e vanno a ritroso', () => {
  const s = backwardSlices(60)
  assert.equal(s[0][0], 0) // la prima fetta tocca il presente
  for (let i = 1; i < s.length; i++) assert.equal(s[i][0], s[i - 1][1]) // contigue, senza buchi
})

test('le fette coprono tutta la finestra e non la superano', () => {
  for (const minutes of [1, 5, 60, 360, 1440, 2880]) {
    const s = backwardSlices(minutes)
    assert.equal(s[0][0], 0)
    assert.equal(s[s.length - 1][1], minutes, `finestra ${minutes} non coperta fino in fondo`)
    for (const [from, to] of s) assert.ok(to > from && to <= minutes)
  }
})

test('la prima fetta è piccola: sui servizi densi basta una chiamata per gli ultimi 100 eventi', () => {
  assert.deepEqual(backwardSlices(60)[0], [0, 1])
})

test('le fette crescono: 48h senza match si coprono in una ventina di chiamate, non in seicento', () => {
  const s = backwardSlices(2880)
  assert.ok(s.length <= 25, `48h in ${s.length} fette: troppe chiamate`)
  const naive = 2880 / 1
  assert.ok(s.length < naive / 20)
})

test('finestra di un minuto: una fetta sola', () => {
  assert.deepEqual(backwardSlices(1), [[0, 1]])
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

test('le fette si leggono a gruppi, e insieme coprono la stessa finestra', () => {
  const g = aGruppi(backwardSlices(1440))
  assert.equal(g[0].length, 1) // a chi scrive tanto basta la prima
  assert.ok(g.every((x) => x.length <= 4))
  assert.deepEqual(g.flat(), backwardSlices(1440))
  assert.deepEqual(aGruppi([]), [])
})

test('lette a gruppi, le righe restano in ordine e non passano il tetto', async () => {
  const ora = Date.now()
  const righe = Array.from({ length: 120 }, (_, i) => ev(ora - (i + 1) * 90_000, `r${i}`))
  const client = { send: async ({ input }) => ({ events: righe.filter((r) => r.timestamp >= input.startTime && r.timestamp < input.endTime) }) }
  const r = await recentLogs(lambda, {}, { minutes: 360, limit: 50, client })
  assert.equal(r.events.length, 50)
  assert.equal(r.truncated, true)
  assert.deepEqual(r.events.map((e) => e.message), righe.slice(0, 50).map((e) => e.message).reverse())
})

test('il testo cercato e\' una frase esatta, e le sue virgolette non chiudono il filtro', () => {
  assert.equal(filtroTesto('  card declined '), '"card declined"')
  assert.equal(filtroTesto('a "b" \\c'), '"a \\"b\\" \\\\c"')
  assert.equal(filtroTesto('   '), null)
})

test('cercando un testo con i soli errori, gli errori si scelgono dopo', async () => {
  const ora = Date.now()
  const chiesti = []
  const client = { send: async ({ input }) => (chiesti.push(input.filterPattern), { events: input.endTime > ora - 1000 ? [ev(ora - 2000, 'ERROR job 7'), ev(ora - 1500, 'job 7 done')] : [] }) }
  const r = await recentLogs(lambda, {}, { minutes: 1, q: 'job 7', errorsOnly: true, client })
  assert.deepEqual(r.events.map((e) => e.message), ['ERROR job 7'])
  assert.deepEqual([...new Set(chiesti)], ['"job 7"'])
})
