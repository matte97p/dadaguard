import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoRitmo, demoStatus, demoCosts, demoMeseChiuso, demoCostTrend, demoCostDaily, demoBudgets, demoPeriod, demoMonths, demoQuotas, demoLogs, demoEvents, demoTopology } from '../server/demo.js'
import { budgetLevel } from '../server/budgets.js'

const ymdOf = (d) => d.toISOString().slice(0, 10)

test('demoStatus: forma valida + ogni check ha uno status', () => {
  const s = demoStatus('it')
  assert.equal(s.mode, 'demo')
  assert.equal(s.capabilities.watchlist, false)
  assert.ok(s.services.length >= 8)
  for (const svc of s.services) {
    assert.ok(svc.name && svc.account?.key && svc.overall, `servizio incompleto: ${svc.name}`)
    assert.ok(Object.keys(svc.checks).length > 0)
    for (const c of Object.values(svc.checks)) assert.ok(c.status, `check senza status in ${svc.name}`)
  }
})

test('demoStatus: copre tutti gli stati chiave (up/degraded/down/disabled)', () => {
  const states = new Set(demoStatus('en').services.map((x) => x.overall))
  for (const st of ['up', 'degraded', 'down', 'disabled']) {
    assert.ok(states.has(st), `la flotta demo non copre lo stato ${st}`)
  }
})

test('demoStatus: bilingue it/en', () => {
  const it = demoStatus('it').services.find((s) => s.name === 'nightly-report').checks.runtime.summary
  const en = demoStatus('en').services.find((s) => s.name === 'nightly-report').checks.runtime.summary
  assert.notEqual(it, en)
})

test('demo drawer: forme coerenti', () => {
  assert.ok(demoCosts().prod.items.length > 0)
  assert.ok(demoQuotas().accounts[0].quotas.length > 0)
  assert.ok(demoLogs().events.length > 0)
  assert.ok(demoEvents().events.length > 0)
})

test('demo costi: periodo, trend e anomalie stanno nel mese che la pagina dichiara', () => {
  const now = new Date()
  const mese = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  for (const [acc, a] of Object.entries(demoCosts())) {
    assert.ok(a.period.start.startsWith(mese), `${acc}: il periodo non è del mese corrente (${a.period.start})`)
    assert.ok(a.period.end <= ymdOf(new Date(now.getTime() + 86_400_000)), `${acc}: MTD che copre giorni futuri (${a.period.end})`)
  }
  const ultimo = demoCostTrend().prod.months.at(-1)
  assert.equal(ultimo.month, mese, 'il trend non finisce col mese corrente')
  assert.ok(ultimo.partial, 'il mese in corso deve essere marcato parziale')
  for (const an of demoBudgets().anomalies) {
    assert.ok(an.start.slice(0, 10) <= ymdOf(now), `anomalia nel futuro: ${an.start}`)
  }
})

test('demo costi: il mese in corso e quelli chiusi dicono lo stesso totale in ogni vista', () => {
  const trend = demoCostTrend()
  for (const [k, a] of Object.entries(demoCosts())) assert.equal(trend[k].months.at(-1).usage, a.gross, `${k}: l'andamento non coincide col mese in corso`)
  // Una data ferma: la finestra giornaliera copre febbraio per intero.
  const ora = new Date('2026-03-20T12:00:00Z')
  const chiuso = demoMeseChiuso(demoCosts(), '2026-02', ora)
  assert.equal(chiuso.prod.projection, undefined, 'un mese chiuso non ha una previsione')
  assert.deepEqual(chiuso.prod.period, { start: '2026-02-01', end: '2026-03-01' })
  assert.notEqual(chiuso.prod.gross, demoCosts().prod.gross)
  assert.ok(Math.abs(chiuso.prod.items.reduce((s, i) => s + i.amount, 0) - chiuso.prod.gross) < 1e-9)
  assert.ok(demoCostDaily(90, null, ora).prod.giorni[0] < '2026-02-01')
  assert.deepEqual(demoMeseChiuso(demoCosts(), '2026-03', ora), demoCosts())
})

test('demoRitmo: il primo del mese non proietta un mese intero da un giorno solo', () => {
  // ⚠️ Il guasto del 01/09/2026: con un giorno di MTD il fattore vale 30, ogni budget demo finiva
  // oltre il limite, nessuno restava verde e la prova dei quattro stati era rossa, insieme alla
  // pipeline (`deploy` skipped, quindi in produzione restava il codice vecchio).
  const marzo = 31
  assert.equal(demoRitmo(new Date('2026-03-01T09:00:00Z')), marzo / 12)
  assert.equal(demoRitmo(new Date('2026-03-05T09:00:00Z')), marzo / 12)
  // Dal giorno 12 in poi il pavimento non serve piu': il ritmo e' quello vero della finestra.
  assert.equal(demoRitmo(new Date('2026-03-28T09:00:00Z')), marzo / 12)
})

test('demoPeriod: il primo del mese non produce un MTD che copre giorni futuri', () => {
  // È l'edge che romperebbe il fix: start e end coincidono col mese, ma end resta a domani.
  assert.deepEqual(demoPeriod(new Date('2026-03-01T09:00:00Z')), { start: '2026-03-01', end: '2026-03-02' })
  assert.deepEqual(demoPeriod(new Date('2026-03-28T09:00:00Z')), { start: '2026-03-01', end: '2026-03-13' })
  // A cavallo d'anno le etichette del trend devono tornare indietro di anno, non di mese soltanto.
  assert.deepEqual(demoMonths(3, new Date('2026-01-15T09:00:00Z')), ['2025-11', '2025-12', '2026-01'])
})

test('demo budget: proiezione e livello escono dallo stesso ritmo dei costi, non da cifre a mano', () => {
  const costi = demoCosts()
  // ⚠️ Il ritmo si chiede a `demoRitmo()` e non si ricalcola qui: ha un PAVIMENTO, perché nei primi
  // giorni del mese l'MTD è di un giorno solo e il fattore vale 30. Ricalcolarlo a mano da
  // `daysElapsed` faceva fallire questa prova ogni primo del mese, e con lei tutta la pipeline.
  const rate = demoRitmo()
  const tutti = Object.values(demoBudgets().accounts).flatMap((a) => a.budgets)
  for (const b of tutti.filter((x) => x.timeUnit === 'MONTHLY')) {
    assert.ok(Math.abs(b.forecast - b.actual * rate) < 0.01, `${b.name}: proiezione scollegata dal run-rate`)
  }
  for (const b of tutti) {
    assert.equal(b.level, budgetLevel(b), `${b.name}: il badge non segue le sue percentuali`)
  }
  // Il lordo demo è la scala di riferimento: un budget d'organizzazione che non la vede era il difetto
  // di prima (4380 $ dichiarati su un lordo di 837,60 $).
  const lordo = Object.values(costi).reduce((s, a) => s + a.gross, 0)
  const org = tutti.find((b) => b.name === 'org-monthly')
  assert.ok(Math.abs(org.actual - lordo) < 0.01, 'org-monthly non misura la spesa demo')
  // La demo deve mostrare tutti e quattro gli stati, o metà del pannello non si vede mai.
  for (const lvl of ['over', 'willOver', 'warn', 'ok']) {
    assert.ok(tutti.some((b) => b.level === lvl), `nessun budget demo in stato ${lvl}`)
  }
})

test('demoTopology: ogni arco punta a un servizio reale o a un extraNode', () => {
  const { edges, extraNodes } = demoTopology()
  // Gli estremi sono CHIAVI `account::nome`: confrontarle con i soli nomi lasciava passare un arco
  // che punta al servizio omonimo dell'ambiente sbagliato, che è l'errore da intercettare qui.
  const keys = new Set(demoStatus('en').services.map((s) => `${s.account?.key ?? '__none__'}::${s.name}`))
  const extraIds = new Set(extraNodes.map((n) => n.id))
  const known = (id) => keys.has(id) || extraIds.has(id)
  for (const e of edges) {
    assert.ok(known(e.source), `arco da servizio inesistente: ${e.source}`)
    assert.ok(known(e.target), `arco verso nodo inesistente: ${e.target}`)
    assert.ok(e.vias?.length, `arco senza provenienza: ${e.source}->${e.target}`)
  }
  // la demo deve esercitare tutte le provenienze, legenda inclusa
  const vias = new Set(edges.flatMap((e) => e.vias))
  for (const v of ['declared', 'env', 'event', 'flow', 'iam', 'lb', 'net']) {
    assert.ok(vias.has(v), `la topologia demo non copre la provenienza ${v}`)
  }
})

test('demoStatus: link ai log di PostHog solo sui servizi col tag, mai agli errori', () => {
  const s = demoStatus('it')
  const conTag = s.services.find((x) => x.name === 'checkout-api')
  const log = conTag.altrove.find((a) => a.chiave === 'posthog-log')
  assert.ok(log, 'checkout-api porta il tag e deve avere il link')
  assert.deepEqual(JSON.parse(new URL(log.url).searchParams.get('serviceNames')), ['shop-checkout-api'])
  const senzaTag = s.services.find((x) => x.name === 'image-resizer')
  assert.ok(!senzaTag.altrove.some((a) => a.chiave.startsWith('posthog')))
  for (const x of s.services) assert.ok(!(x.altrove ?? []).some((a) => a.chiave === 'posthog-errori' || /error_tracking/.test(a.url)))
})
