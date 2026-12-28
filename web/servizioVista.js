// Le regole della pagina di un servizio (web/pages/ServizioPage.jsx), fuori dai componenti perche' sono quelle
// che decidono cosa si legge: l'indirizzo, i numeri e il loro confronto, cosa e' un rilascio, che livello ha
// una riga di log. Pure, provate in test/servizio-vista.test.js.
import { numero } from './grafici.js'
import { isNoise } from './logNoise.js'

export const FINESTRE = [1, 6, 24, 168]
export const finestraDa = (q) => (FINESTRE.includes(Number(q)) ? Number(q) : 24)

// L'indirizzo di un servizio. Account e nome non bastano quando una risorsa e il suo load balancer si chiamano
// uguale nello stesso account: solo allora `r` dice quale delle due (`tra` e' la flotta in cui guardare), cosi'
// di norma l'indirizzo resta corto e si puo' leggere e mandare.
export function indirizzoServizio(s, { ore, log, tra = [] } = {}) {
  const q = new URLSearchParams()
  if (s.resourceId && tra.filter((x) => x.name === s.name && x.account?.key === s.account?.key).length > 1) q.set('r', s.resourceId)
  if (ore && ore !== 24) q.set('ore', String(ore))
  if (log) q.set('log', log)
  const qs = q.toString()
  return `/servizio/${encodeURIComponent(s.account?.key ?? '-')}/${encodeURIComponent(s.name)}${qs ? `?${qs}` : ''}`
}

export function trovaServizio(services = [], { conto, nome, r } = {}) {
  const omonimi = services.filter((s) => s.name === nome && (s.account?.key ?? '-') === conto)
  return omonimi.find((s) => r && s.resourceId === r) ?? omonimi[0] ?? null
}

const locale = (lang) => (lang === 'it' ? 'it-IT' : 'en-GB')

// Un valore con la sua unita', corto: sta nella colonna accanto al grafico.
export function valoreCorto(v, unita = 'n', lang = 'it') {
  if (v == null || !Number.isFinite(v)) return '-'
  if (unita === 'pct') return `${numero(v, lang, v < 10 ? 1 : 0)}%`
  if (unita === 'ms') {
    if (v < 1000) return `${numero(v, lang, v < 10 ? 1 : 0)} ms`
    if (v < 120_000) return `${numero(v / 1000, lang, v < 10_000 ? 1 : 0)} s`
    if (v < 7_200_000) return `${Math.round(v / 60_000)} min`
    return `${numero(v / 3_600_000, lang, 1)} h`
  }
  if (unita === 'byte') {
    const passi = ['B', 'KB', 'MB', 'GB', 'TB']
    let i = 0
    let x = v
    while (x >= 1024 && i < passi.length - 1) {
      x /= 1024
      i += 1
    }
    return `${numero(x, lang, x < 10 && i > 0 ? 1 : 0)} ${passi[i]}`
  }
  if (v >= 1_000_000) return new Intl.NumberFormat(locale(lang), { notation: 'compact', maximumFractionDigits: 1 }).format(v)
  return v < 10 && !Number.isInteger(v) ? numero(v, lang, 1) : Math.round(v).toLocaleString(locale(lang), { useGrouping: 'always' })
}

// Una quota con due cifre quando e' piccola: «0%» su dodici errori sarebbe falso.
export const quotaCorta = (x, lang = 'it') => (x == null || !Number.isFinite(x) ? null : `${numero(x * 100, lang, x > 0 && x < 0.001 ? 3 : x < 0.01 ? 2 : 1)}%`)

// Le grandezze per cui salire e' un peggioramento. Le richieste no: piu' traffico non e' un guasto.
const PEGGIO_SE_SALE = new Set(['errori', 'quotaErrori', 'tempo', 'durata', 'attesa', 'inCoda', 'latenzaDisco', 'chiaviTolte'])

// Il pannello contro il periodo prima: di quanto, e se e' un peggioramento da colorare. Sotto il 10% e' il
// rumore di tutti i giorni e non si dice. Gli errori si confrontano in QUOTA quando c'e': il doppio degli
// errori col doppio del traffico non e' un peggioramento.
export function confronto(p) {
  const ora = p?.quota ?? p?.valore
  const prima = p?.quota != null ? p.quotaPrima : p?.prima
  if (ora == null || prima == null) return null
  if (prima === 0) return ora > 0 && PEGGIO_SE_SALE.has(p.k) ? { verso: 'nuovo', peggio: true } : null
  const d = (ora - prima) / prima
  if (Math.abs(d) < 0.1) return { verso: 'uguale', peggio: false }
  return { verso: d > 0 ? 'su' : 'giu', pct: Math.round(Math.abs(d) * 100), volte: d >= 1 ? ora / prima : null, peggio: d >= 0.3 && PEGGIO_SE_SALE.has(p.k) }
}

// Come si disegna una serie. Gli errori hanno il rosso dello stato perche' sono uno stato, il resto prende i
// colori dei grafici. Un valore tipico col suo picco (mediana e p95, media e massimo) sono la STESSA misura:
// una linea e la fascia che le sale sopra, non due colori.
const COPPIE = { p50: 'p95', media: 'massimo' }
const ROSSE = new Set(['errori5xx', 'errori', 'fallite', 'erroriServer', 'controlliFalliti', 'nonConsegnati'])
const AMBRA = new Set(['rifiutate', 'errori4xx', 'scadute', 'erroriClient', 'letturaRifiutata', 'scritturaRifiutata', 'tolte'])
export function serieDisegnate(p) {
  const chiavi = p.serie.map((x) => x.k)
  let n = 0
  return p.serie.map((x) => {
    const sotto = Object.keys(COPPIE).find((k) => COPPIE[k] === x.k && chiavi.includes(k))
    if (sotto) return { ...x, forma: 'fascia', sotto, colore: 'var(--chart-1)' }
    if (ROSSE.has(x.k)) return { ...x, forma: x.conta ? 'barre' : 'linea', colore: 'var(--crit-pieno)' }
    if (AMBRA.has(x.k)) return { ...x, forma: x.conta ? 'barre' : 'linea', colore: 'var(--warn-pieno)' }
    n += 1
    // Due conteggi buoni (arrivati e lavorati) si confrontano: due linee, non una pila che li somma.
    return { ...x, forma: x.conta && p.serie.length === 1 ? 'barre' : 'linea', colore: `var(--chart-${Math.min(n, 4)})` }
  })
}

// Le modifiche lette da CloudTrail, come segni sulla linea del tempo. Un rilascio e' la chiamata che cambia il
// codice in esecuzione; tutto il resto e' una modifica. Dello stesso minuto e della stessa mano se ne tiene
// una: un rilascio fa tre chiamate in fila e tre righe una sull'altra non dicono di piu'.
const RILASCIO = /^(UpdateFunctionCode|UpdateService|CreateDeployment|PublishVersion|UpdateAlias)/
// Le copie di un servizio ECS aggiunte o tolte dallo scaling: per AWS e' la stessa chiamata di un rilascio, ma
// il codice non cambia. Su un servizio che scala spesso sembravano dodici rilasci in un pomeriggio.
const DA_SOLO = /^AutoScaling-/
export function segniDi(cambi = [], { inizio, fine } = {}) {
  const fuori = []
  for (const c of [...(cambi ?? [])].sort((a, b) => new Date(a.ts) - new Date(b.ts))) {
    const ts = new Date(c.ts).getTime()
    if (!Number.isFinite(ts) || (inizio != null && ts < inizio) || (fine != null && ts > fine)) continue
    const tipo = c.errorCode ? 'negata' : DA_SOLO.test(c.user ?? '') ? 'scala' : RILASCIO.test(c.eventName ?? '') ? 'rilascio' : 'modifica'
    const gia = fuori.at(-1)
    if (gia && gia.chi === (c.user ?? null) && ts - gia.ts < 5 * 60_000 && (gia.tipo === tipo || tipo === 'modifica')) {
      gia.cosa.push(c.eventName)
      continue
    }
    fuori.push({ ts, tipo, chi: c.user ?? null, cosa: [c.eventName], errore: c.errorCode ?? null })
  }
  return fuori
}

// Gli eventi del servizio e le modifiche in un elenco solo, dal piu' recente: chi cerca «cos'e' successo» non
// deve incrociare due liste a mano.
export function cronologia({ events = [], changes = [] } = {}) {
  return [
    ...(events ?? []).map((e) => ({ ts: new Date(e.ts).getTime(), tipo: 'evento', testo: e.message })),
    ...segniDi(changes ?? []).map((x) => ({ ts: x.ts, tipo: x.tipo, testo: [...new Set(x.cosa)].join(', '), chi: x.chi, errore: x.errore })),
  ]
    .filter((x) => Number.isFinite(x.ts))
    .sort((a, b) => b.ts - a.ts)
}

const LIVELLO = { error: 'errore', err: 'errore', fatal: 'errore', critical: 'errore', panic: 'errore', warn: 'avviso', warning: 'avviso', info: 'info', debug: 'debug', trace: 'debug' }
const NOMI_LIVELLO = ['level', 'severity', 'lvl', 'levelname', 'severity_text']
const NOMI_TESTO = ['message', 'msg', 'error', 'event', 'body']
const NOMI_ORA = ['ts', 'time', 'timestamp', 'asctime', '@timestamp']

// Una riga di log come la legge una persona: il livello, la frase, e il resto dei campi da aprire. Il livello
// dichiarato vince; senza, lo dice la riga («Traceback», «XxxError:», « WARN »).
export function rigaLog(e) {
  const grezzo = String(e?.message ?? '').trimEnd()
  const base = { ts: e?.ts, stream: e?.stream ?? null, grezzo, contorno: isNoise(grezzo), campi: [] }
  const s = grezzo.trimStart()
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s)
      const kl = NOMI_LIVELLO.find((k) => o[k] != null)
      const kt = NOMI_TESTO.find((k) => typeof o[k] === 'string' && o[k]) ?? NOMI_TESTO.find((k) => o[k] != null)
      if (kt) {
        const campi = Object.entries(o)
          .filter(([k, v]) => k !== kl && k !== kt && !NOMI_ORA.includes(k) && v != null && v !== '')
          .map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])
        return { ...base, livello: LIVELLO[String(o[kl] ?? '').toLowerCase()] ?? 'info', testo: typeof o[kt] === 'object' ? JSON.stringify(o[kt]) : String(o[kt]), campi }
      }
    } catch {
      /* comincia con una graffa ma non e' JSON: si legge com'e' */
    }
  }
  const livello = /\b(ERROR|FATAL|CRITICAL|PANIC)\b|^Traceback\b|^[\w.]*(Error|Exception)\b[^:]*:|Status:\s*(error|timeout|failure)|Task timed out/.test(s)
    ? 'errore'
    : /\b(WARN|WARNING)\b/.test(s)
      ? 'avviso'
      : 'info'
  return { ...base, livello, testo: grezzo }
}

// L'intervallo fra due istanti, allineato alle fasce: trascinare sul grafico sceglie fasce intere.
export function intervallo(g, a, b) {
  const k = (t) => Math.max(0, Math.min(g.punti - 1, Math.floor((t - g.inizio) / g.passoMs)))
  const [i, j] = [k(a), k(b)].sort((x, y) => x - y)
  return { da: g.inizio + i * g.passoMs, a: g.inizio + (j + 1) * g.passoMs }
}

// Due pezzi della stessa lettura dei log: il secondo e' piu' vecchio e va davanti. La lettura e' finita quando
// il pezzo non dice piu' da dove riprendere, o quando le righe chieste ci sono tutte.
export function unisciPezzi(prima, dopo, quante) {
  const uniti = {
    ...dopo,
    events: [...(dopo.events ?? []), ...(prima?.events ?? [])],
    healthSkipped: (prima?.healthSkipped ?? 0) + (dopo.healthSkipped ?? 0),
    streams: [...new Set([...(prima?.streams ?? []), ...(dopo.streams ?? [])])].sort(),
    truncated: Boolean(prima?.truncated || dopo.truncated),
  }
  const continua = dopo.finoA != null && !dopo.error && uniti.events.length < quante
  if (!continua && dopo.finoA != null) uniti.truncated = true
  return { dati: uniti, riprendi: continua ? dopo.finoA : null }
}
