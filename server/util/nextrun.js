// Prossima/precedente esecuzione di uno schedule EventBridge. Puro/testabile.
// Valutato nel FUSO dello schedule quando dichiarato (`ScheduleExpressionTimezone` di EventBridge
// Scheduler, es. Europe/Rome); senza fuso → UTC, come le EventBridge Rules classiche.
// Supporta `cron(min hour dom month dow year)`. Per `rate(...)` ritorna null: senza l'istante di
// creazione/abilitazione della regola non è possibile sapere QUANDO ricade il prossimo tick.
// Caratteri avanzati (L/W/#) non supportati → null (nessuna stima inventata).
//
// Numerazione AWS: giorno-della-settimana 1=DOM … 7=SAB; mese 1-12. Nomi (JAN.., SUN..) ammessi.

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 }
const DOWS = { SUN: 1, MON: 2, TUE: 3, WED: 4, THU: 5, FRI: 6, SAT: 7 }

function nameOrNum(tok, names) {
  const s = String(tok).trim().toUpperCase()
  if (s in names) return names[s]
  if (/^\d+$/.test(s)) return parseInt(s, 10)
  return null // L/W/# o spazzatura → non gestito
}

// Espande un campo cron in un Set di valori ammessi. Ritorna null se non parsabile (→ niente stima).
function parseField(spec, min, max, names = {}) {
  const set = new Set()
  for (const partRaw of String(spec).split(',')) {
    let part = partRaw.trim()
    if (part === '*' || part === '?') {
      for (let v = min; v <= max; v++) set.add(v)
      continue
    }
    let step = 1
    const slash = part.indexOf('/')
    if (slash !== -1) {
      step = parseInt(part.slice(slash + 1), 10)
      if (!step || step < 1) return null
      part = part.slice(0, slash)
    }
    let lo, hi
    if (part === '*') {
      lo = min
      hi = max
    } else if (part.includes('-')) {
      const [a, b] = part.split('-')
      lo = nameOrNum(a, names)
      hi = nameOrNum(b, names)
    } else {
      lo = nameOrNum(part, names)
      hi = slash !== -1 ? max : lo // "a/n" = da a fino a max con passo n
    }
    if (lo == null || hi == null || lo < min || hi > max || lo > hi) return null
    for (let v = lo; v <= hi; v += step) set.add(v)
  }
  return set
}

// Parsa `cron(...)` → struttura di match, o null.
export function parseCron(expr) {
  const m = /^\s*cron\((.+)\)\s*$/i.exec(String(expr ?? ''))
  if (!m) return null
  const f = m[1].trim().split(/\s+/)
  if (f.length !== 6) return null
  const [minSpec, hourSpec, domSpec, monthSpec, dowSpec, yearSpec] = f
  const minute = parseField(minSpec, 0, 59)
  const hour = parseField(hourSpec, 0, 23)
  const dom = parseField(domSpec, 1, 31)
  const month = parseField(monthSpec, 1, 12, MONTHS)
  const dow = parseField(dowSpec, 1, 7, DOWS)
  const year = parseField(yearSpec, 1970, 2199)
  if (!minute || !hour || !dom || !month || !dow || !year) return null
  const isStar = (s) => s === '*' || s === '?'
  return { minute, hour, dom, month, dow, year, domRestricted: !isStar(domSpec), dowRestricted: !isStar(dowSpec) }
}

// Campi di calendario di un istante, nel FUSO dello schedule. EventBridge Scheduler accetta
// `ScheduleExpressionTimezone` (i nostri cron sono su Europe/Rome): valutare l'espressione in UTC
// sposta ogni calcolo di 1-2 ore — abbastanza per cercare l'esecuzione nella finestra sbagliata.
// Niente aritmetica manuale sui fusi: si chiede a Intl i campi dell'orologio locale di quell'istante,
// così l'ora legale è gestita per costruzione.
const DOW_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
const fmtCache = new Map()
export function zoneFields(date, tz) {
  if (!tz) {
    return {
      minute: date.getUTCMinutes(),
      hour: date.getUTCHours(),
      day: date.getUTCDate(),
      month: date.getUTCMonth() + 1,
      year: date.getUTCFullYear(),
      dow: date.getUTCDay(),
    }
  }
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    })
    fmtCache.set(tz, f)
  }
  const p = {}
  for (const { type, value } of f.formatToParts(date)) p[type] = value
  return {
    minute: Number(p.minute),
    hour: Number(p.hour) % 24, // 'en-US' con hour12:false può dare 24 a mezzanotte
    day: Number(p.day),
    month: Number(p.month),
    year: Number(p.year),
    dow: DOW_IDX[p.weekday] ?? 0,
  }
}

// Fuso non valido (typo, zona sconosciuta) → si valuta in UTC invece di esplodere.
// Creare un formato di Intl costa, e i fusi di una flotta sono due o tre: la risposta si ricorda.
const fusi = new Map()
export function safeTz(tz) {
  if (!tz) return null
  if (!fusi.has(tz)) {
    let buono = tz
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz })
    } catch {
      buono = null
    }
    fusi.set(tz, buono)
  }
  return fusi.get(tz)
}

// Il giorno locale e' uno di quelli dello schedule?
function giornoOk(f, c) {
  if (!c.month.has(f.month)) return false
  if (!c.year.has(f.year)) return false
  const domOk = c.dom.has(f.day)
  const dowOk = c.dow.has(f.dow + 1) // JS 0=DOM → AWS 1=DOM
  // AWS impone che uno tra dom/dow sia `?`: quello ristretto governa. Se entrambi ristretti → OR (cron std).
  if (!c.domRestricted) return dowOk
  if (!c.dowRestricted) return domOk
  return domOk || dowOk
}

const MIN = 60_000
const ORA = 60 * MIN
const ANNO = 366 * 24 * ORA
const minutiDi = (c) => [...c.minute].sort((x, y) => x - y)

// Gli scatti dentro l'ora UTC che comincia in `h`, in ordine. In un'ora UTC i minuti locali sono di una o due
// ore locali (due solo nei fusi a mezz'ora, India o Nepal): `f` e' l'orologio locale all'inizio dell'ora, e se
// l'ora UTC ne attraversa un'altra si legge anche quella.
function scattiNellOra(h, f, c, z, minuti) {
  const fuori = []
  const confine = f.minute ? h + (60 - f.minute) * MIN : h + ORA
  const pezzo = (campi, da, a, base) => {
    if (!c.hour.has(campi.hour) || !giornoOk(campi, c)) return
    for (const m of minuti) {
      const t = base + m * MIN
      if (t >= da && t < a) fuori.push(t)
    }
  }
  pezzo(f, h, confine, h - f.minute * MIN)
  if (f.minute) {
    const dopo = zoneFields(new Date(confine), z)
    pezzo(dopo, confine, h + ORA, confine - dopo.minute * MIN)
  }
  return fuori
}

// Il primo scatto da `da` in avanti (`verso` 1) o all'indietro (-1), entro un anno.
//
// ⚠️ Mai un minuto alla volta. Ogni passo legge l'orologio locale da Intl, e uno schedule mensile ne chiedeva
// decine di migliaia: su una flotta con qualche centinaio di cron, la rilettura dello stato teneva fermo il
// server per secondi, e chi apriva una pagina in quel momento aspettava. Si va per ore, e un giorno in cui lo
// schedule non puo' scattare si salta quasi intero. «Quasi»: il giorno in cui torna l'ora legale dura 23 ore, e
// un salto fino a mezzanotte esatta potrebbe finire oltre.
function cerca(expr, da, verso, tz) {
  const c = parseCron(expr)
  if (!c) return null
  const z = safeTz(tz)
  const minuti = minutiDi(c)
  const fine = da + verso * ANNO
  let h = Math.floor(da / ORA) * ORA
  while (verso > 0 ? h <= fine : h + ORA > fine) {
    const f = zoneFields(new Date(h), z)
    const scatti = scattiNellOra(h, f, c, z, minuti).filter((t) => (verso > 0 ? t >= da && t <= fine : t <= da && t >= fine))
    if (scatti.length) return verso > 0 ? scatti[0] : scatti.at(-1)
    const salto = giornoOk(f, c) ? 1 : Math.max(1, verso > 0 ? 22 - f.hour : f.hour - 1)
    h += verso * salto * ORA
  }
  return null
}

// Prossimo istante di fire (ms) dopo `fromMs`, o null se non calcolabile entro ~366 giorni.
// `tz` = ScheduleExpressionTimezone dello schedule (assente → UTC, come le EventBridge Rules).
export function nextRun(expr, fromMs, tz = null) {
  return cerca(expr, Math.floor(fromMs / MIN) * MIN + MIN, 1, tz)
}

// Fire PRECEDENTE (ms) a `fromMs`, o null. Serve al dead man's switch: "quando avrebbe dovuto
// girare l'ultima volta?" è l'unica domanda che rende il controllo corretto per i cron che NON
// hanno cadenza costante (lun-ven, giorni del mese, mesi).
export function prevRun(expr, fromMs, tz = null) {
  return cerca(expr, Math.floor(fromMs / MIN) * MIN, -1, tz)
}

const GRACE_MIN = 10 // pubblicazione metriche CloudWatch (~1-3 min) + durata della run

// Finestra del dead man's switch: entro quanto tempo indietro DEVE esserci una traccia di esecuzione.
//
// Prima si assumeva una cadenza costante (finestra = cadenza × 1.2) e per i cron lun-ven questo dava
// un ROSSO falso ogni fine settimana: un `cron(0 17 ? * MON-FRI *)` visto di lunedì mattina ha
// l'ultima esecuzione attesa il venerdì, 67 ore prima, ben oltre le 29h di una cadenza "giornaliera".
//
// Qui la finestra arriva dall'espressione vera: fino all'ultimo fire atteso, più una grazia. E si
// prende come riferimento l'ultimo fire più VECCHIO della grazia: subito dopo uno scatto la metrica
// non è ancora pubblicata, e misurare da lì darebbe un altro falso rosso per un paio di minuti.
// Ritorna null se l'espressione non è calcolabile (`rate(...)`, caratteri L/W/#) → il chiamante
// resta sull'euristica della cadenza.
export function missedWindow(expr, nowMs, tz = null, graceMin = GRACE_MIN) {
  const graceMs = graceMin * 60000
  let ref = prevRun(expr, nowMs, tz)
  while (ref != null && nowMs - ref < graceMs) ref = prevRun(expr, ref - 60000, tz)
  if (ref == null) return null
  const windowMin = Math.ceil((nowMs - ref) / 60000) + graceMin
  // Tetto a 31 giorni: oltre, la finestra non è più un dead-man ma un'archeologia (e le metriche
  // CloudWatch a quella distanza sono aggregate in bucket enormi).
  return { windowMin: Math.min(windowMin, 31 * 24 * 60), expectedAt: ref }
}

// TUTTI gli scatti di uno schedule `cron(...)` in [da, a), in ms, in ordine. Serve allo storico dei cron
// (server/cronStorico.js) per contare le corse attese, cioe' quelle che mancano. `null` se l'espressione
// non si espande (rate, L/W/#): chi chiama lascia il conto vuoto, non a zero.
//
// Si scorre per ORE e non per minuti, come in `cerca`.
export function espandiCron(expr, da, a, tz = null) {
  const c = parseCron(expr)
  if (!c || !(a > da)) return null
  const z = safeTz(tz)
  const minuti = minutiDi(c)
  const fuori = []
  for (let h = Math.floor(da / ORA) * ORA; h < a; h += ORA) {
    for (const t of scattiNellOra(h, zoneFields(new Date(h), z), c, z, minuti)) if (t >= da && t < a) fuori.push(t)
  }
  return fuori
}

// La cadenza di uno schedule `rate(...)`, in ms; `null` per tutto il resto. Di un rate si sa QUANTE volte
// scatta in una fascia (se la cadenza la divide esatta), non QUANDO: l'istante dipende da quando la
// regola e' stata accesa, che EventBridge non restituisce.
export function cadenzaRate(expr) {
  const m = /^\s*rate\((\d+)\s+(minute|minutes|hour|hours|day|days)\)\s*$/i.exec(String(expr ?? ''))
  if (!m) return null
  const n = Number(m[1])
  const u = m[2].toLowerCase()
  return n * (u.startsWith('minute') ? 60_000 : u.startsWith('hour') ? 3_600_000 : 86_400_000) || null
}
