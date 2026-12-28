import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextRun, parseCron, prevRun, missedWindow, zoneFields } from '../server/util/nextrun.js'

// 2026-01-01 è giovedì (Thu); 02 ven, 03 sab, 04 dom, 05 lun.

test('cron daily 02:00 — prima delle 02:00 → oggi', () => {
  assert.equal(nextRun('cron(0 2 * * ? *)', Date.UTC(2026, 0, 1, 1, 0)), Date.UTC(2026, 0, 1, 2, 0))
})

test('cron daily 02:00 — dopo le 02:00 → domani', () => {
  assert.equal(nextRun('cron(0 2 * * ? *)', Date.UTC(2026, 0, 1, 3, 0)), Date.UTC(2026, 0, 2, 2, 0))
})

test('cron hourly :00', () => {
  assert.equal(nextRun('cron(0 * * * ? *)', Date.UTC(2026, 0, 1, 1, 30)), Date.UTC(2026, 0, 1, 2, 0))
})

test('cron ogni 15 minuti (*/15)', () => {
  assert.equal(nextRun('cron(*/15 * * * ? *)', Date.UTC(2026, 0, 1, 1, 7)), Date.UTC(2026, 0, 1, 1, 15))
})

test('cron feriali 09:00 (MON-FRI) — giovedì dopo le 9 → venerdì', () => {
  assert.equal(nextRun('cron(0 9 ? * MON-FRI *)', Date.UTC(2026, 0, 1, 10, 0)), Date.UTC(2026, 0, 2, 9, 0))
})

test('cron feriali 09:00 — venerdì dopo le 9 salta il weekend → lunedì', () => {
  assert.equal(nextRun('cron(0 9 ? * MON-FRI *)', Date.UTC(2026, 0, 2, 10, 0)), Date.UTC(2026, 0, 5, 9, 0))
})

test('cron domenicale (dow=1=DOM in AWS)', () => {
  assert.equal(nextRun('cron(0 0 ? * 1 *)', Date.UTC(2026, 0, 1, 0, 0)), Date.UTC(2026, 0, 4, 0, 0))
})

test('rate(...) → null (anchor sconosciuto)', () => {
  assert.equal(nextRun('rate(1 hour)', Date.UTC(2026, 0, 1, 0, 0)), null)
})

test('caratteri avanzati non supportati (L) → null', () => {
  assert.equal(nextRun('cron(0 0 L * ? *)', Date.UTC(2026, 0, 1, 0, 0)), null)
})

test('parseCron: numero di campi errato → null', () => {
  assert.equal(parseCron('cron(0 2 * * ?)'), null)
  assert.equal(parseCron('non-cron'), null)
  assert.equal(parseCron(''), null)
})

// --- prevRun / missedWindow: il dead man's switch per i cron a cadenza NON costante ---
// Caso reale (27/07/2026): due `scrape-volume-monitor` (staging e prod) rossi insieme di lunedì.
// Il cron è `cron(0 17 ? * MON-FRI *)`: l'ultima esecuzione attesa era venerdì 17:00, 67 ore prima.
// Con la finestra dedotta da una cadenza "giornaliera" (29h) il controllo grida al guasto ogni
// lunedì. La finestra deve venire dall'espressione, non da una cadenza inventata.

test('prevRun: fire precedente (lun-ven 17:00, guardando lunedì mattina → venerdì)', () => {
  // 2026-07-27 è lunedì; 2026-07-24 venerdì.
  const lunMattina = Date.UTC(2026, 6, 27, 12, 4)
  assert.equal(prevRun('cron(0 17 ? * MON-FRI *)', lunMattina), Date.UTC(2026, 6, 24, 17, 0))
})

test('prevRun: daily → il fire di ieri; subito dopo lo scatto → quello appena passato', () => {
  assert.equal(prevRun('cron(0 2 * * ? *)', Date.UTC(2026, 0, 2, 1, 0)), Date.UTC(2026, 0, 1, 2, 0))
  assert.equal(prevRun('cron(0 2 * * ? *)', Date.UTC(2026, 0, 2, 2, 30)), Date.UTC(2026, 0, 2, 2, 0))
})

test('prevRun: rate() e caratteri non gestiti → null (niente stima inventata)', () => {
  assert.equal(prevRun('rate(1 hour)', Date.UTC(2026, 0, 2, 1, 0)), null)
  assert.equal(prevRun('cron(0 17 L * ? *)', Date.UTC(2026, 0, 2, 1, 0)), null)
})

test('missedWindow: lun-ven visto di lunedì → finestra che copre il venerdì (non 29h)', () => {
  const lunMattina = Date.UTC(2026, 6, 27, 12, 4)
  const w = missedWindow('cron(0 17 ? * MON-FRI *)', lunMattina)
  assert.equal(w.expectedAt, Date.UTC(2026, 6, 24, 17, 0))
  const oreDiFinestra = Math.round(w.windowMin / 60)
  assert.ok(oreDiFinestra >= 67 && oreDiFinestra <= 68, `finestra ${oreDiFinestra}h, attese ~67h`)
})

test('missedWindow: appena scattato → misura sul fire PRECEDENTE (metrica non ancora pubblicata)', () => {
  // 2 minuti dopo lo scatto delle 17:00: il riferimento resta quello del giorno prima, altrimenti
  // il controllo diventa rosso per un paio di minuti a ogni esecuzione.
  const w = missedWindow('cron(0 2 * * ? *)', Date.UTC(2026, 0, 2, 2, 2))
  assert.equal(w.expectedAt, Date.UTC(2026, 0, 1, 2, 0))
})

test('missedWindow: cron ogni minuto → finestra corta (cadenza + grazia)', () => {
  const w = missedWindow('cron(* * * * ? *)', Date.UTC(2026, 0, 2, 3, 30))
  assert.ok(w.windowMin <= 21, `finestra ${w.windowMin}m troppo larga per un cron al minuto`)
})

test('missedWindow: espressione non calcolabile → null (il chiamante torna all euristica)', () => {
  assert.equal(missedWindow('rate(4 hours)', Date.UTC(2026, 0, 2, 3, 30)), null)
})

// --- Fuso dello schedule (ScheduleExpressionTimezone di EventBridge Scheduler) ---
// Caso reale: i nostri cron hanno `ScheduleExpressionTimezone: Europe/Rome`. Letta in UTC, l'espressione
// `cron(0 17 ? * MON-FRI *)` punta 2 ore dopo l'esecuzione vera (in estate) — abbastanza per cercare
// l'invocazione nella finestra sbagliata e dichiarare fermo un cron che ha girato regolarmente.

test('nextRun/prevRun: cron su Europe/Rome — 17:00 locali = 15:00 UTC in estate (CEST)', () => {
  const lunMattina = Date.UTC(2026, 6, 27, 12, 4) // lunedì 27/07
  const e = 'cron(0 17 ? * MON-FRI *)'
  assert.equal(prevRun(e, lunMattina, 'Europe/Rome'), Date.UTC(2026, 6, 24, 15, 0)) // venerdì 15:00Z
  assert.equal(nextRun(e, lunMattina, 'Europe/Rome'), Date.UTC(2026, 6, 27, 15, 0)) // oggi 15:00Z
  assert.equal(prevRun(e, lunMattina), Date.UTC(2026, 6, 24, 17, 0)) // senza fuso: 2h di scarto
})

test('nextRun: ora solare — 17:00 locali = 16:00 UTC (CET), l\'ora legale è gestita da sola', () => {
  const gennaio = Date.UTC(2026, 0, 5, 6, 0) // lunedì 5 gennaio
  assert.equal(nextRun('cron(0 17 ? * MON-FRI *)', gennaio, 'Europe/Rome'), Date.UTC(2026, 0, 5, 16, 0))
})

test('missedWindow: col fuso giusto la finestra COPRE l\'esecuzione vera del venerdì', () => {
  const lunMattina = Date.UTC(2026, 6, 27, 12, 4)
  const e = 'cron(0 17 ? * MON-FRI *)'
  const conFuso = missedWindow(e, lunMattina, 'Europe/Rome')
  const senzaFuso = missedWindow(e, lunMattina)
  const runVera = Date.UTC(2026, 6, 24, 15, 0) // l'invocazione che CloudWatch riporta davvero
  assert.ok(lunMattina - conFuso.windowMin * 60000 <= runVera, 'la finestra col fuso deve coprire la run vera')
  assert.ok(lunMattina - senzaFuso.windowMin * 60000 > runVera, 'senza fuso la run vera resta fuori: il falso rosso')
})

test('nextRun: fuso inesistente → si valuta in UTC invece di esplodere', () => {
  assert.equal(nextRun('cron(0 2 * * ? *)', Date.UTC(2026, 0, 1, 1, 0), 'Mars/Olympus'), Date.UTC(2026, 0, 1, 2, 0))
})

// La ricerca minuto per minuto: lenta, ma giusta per definizione. Qui fa da riscontro a quella per ore.
const orologio = new Map()
const campi = (t, tz) => {
  const k = `${tz} ${t}`
  if (!orologio.has(k)) orologio.set(k, zoneFields(new Date(t), tz))
  return orologio.get(k)
}
function aMinuti(expr, da, verso, tz, giorni) {
  const c = parseCron(expr)
  for (let t = da, n = giorni * 1440; n >= 0; n--, t += verso * 60_000) {
    const f = campi(t, tz)
    if (!c.minute.has(f.minute) || !c.hour.has(f.hour) || !c.month.has(f.month) || !c.year.has(f.year)) continue
    const dom = c.dom.has(f.day)
    const dow = c.dow.has(f.dow + 1)
    if (!c.domRestricted ? dow : !c.dowRestricted ? dom : dom || dow) return t
  }
  return null
}

test('la ricerca per ore risponde come quella minuto per minuto, anche al cambio dell ora', () => {
  const espressioni = ['cron(0 17 ? * MON-FRI *)', 'cron(30 2 * * ? *)', 'cron(0/15 * * * ? *)', 'cron(5 0 * * ? *)', 'cron(59 23 ? * SUN *)', 'cron(10 3 28 * ? *)', 'cron(0 0,12 ? * 2 *)', 'cron(45 1 29,30 * ? *)']
  const fusi = [null, 'Europe/Rome', 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe']
  // Attorno ai due cambi dell'ora europei e americani, un giorno qualunque e un capodanno.
  const istanti = ['2026-03-29T00:37:20Z', '2026-03-30T10:00:00Z', '2026-10-25T01:10:00Z', '2026-10-26T00:00:00Z', '2026-03-08T07:05:00Z', '2026-11-01T06:30:00Z', '2026-04-04T15:20:00Z', '2026-07-15T12:34:56Z', '2027-01-01T00:00:00Z']
  for (const tz of fusi)
    for (const i of istanti) {
      orologio.clear()
      for (const expr of espressioni) {
        const da = new Date(i).getTime()
        const minuto = Math.floor(da / 60_000) * 60_000
        const dove = `${expr} ${tz} ${i}`
        assert.equal(nextRun(expr, da, tz), aMinuti(expr, minuto + 60_000, 1, tz, 62), `prossimo: ${dove}`)
        assert.equal(prevRun(expr, da, tz), aMinuti(expr, minuto, -1, tz, 62), `precedente: ${dove}`)
      }
    }
})

test('uno schedule che non scatta mai non tiene fermo il server', () => {
  // Contate, non cronometrate: un tempo dipende dalla macchina, le letture dell'orologio no.
  const vero = Intl.DateTimeFormat.prototype.formatToParts
  let letture = 0
  Intl.DateTimeFormat.prototype.formatToParts = function (...a) {
    letture += 1
    return vero.apply(this, a)
  }
  try {
    assert.equal(prevRun('cron(0 9 1 1 ? 2199)', new Date('2026-06-01T00:00:00Z').getTime(), 'Europe/Rome'), null)
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = vero
  }
  assert.ok(letture > 0 && letture < 2000, `letture: ${letture}`)
})
