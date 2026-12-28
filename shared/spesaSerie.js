// Le SERIE della dashboard della spesa giorno per giorno (Spesa, scheda Andamento): dal valore al giorno
// per servizio che manda `/api/costs/daily` alle colonne impilate, alle tessere in cima, ai piccoli
// multipli e alla tabella. Si fanno nel browser, come shared/tempiSerie.js: cambiare servizio o account
// non deve rifare una chiamata a Cost Explorer, che si paga 0,01 $ l'una.
//
// Un conto (uno per account): { giorni: ['AAAA-MM-GG', ...], servizi: [{ servizio, ai, valori }],
// crediti, tasse, oggi }. I giorni sono quelli di Cost Explorer, in UTC (il conto AWS si chiude in UTC);
// `valori` e' il CONSUMO a listino del servizio giorno per giorno, prima di crediti e tasse, che
// arrivano a parte (negativi i crediti). Tutto puro: lo provano test/spesaSerie.test.js.

const GIORNO = 86_400_000

// Quanti servizi hanno un colore loro nelle colonne impilate: i quattro colori dei grafici di app.css,
// gia' validati per chiaro e scuro. Dal quinto in poi un colore in piu' non si distingue, e il resto
// va in «Altri», grigio.
export const COLORI = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)']
export const COLORE_ALTRI = 'var(--chart-neutro)'
export const ALTRI = '__altri'

// Proiezione di fine mese ("run-rate"): la spesa MTD estrapolata linearmente sui giorni del mese,
// "a questo ritmo, a fine mese avrai speso X". Deterministica, niente ML/GetCostForecast (coerente con
// l'ethos no-LLM dell'app; nessuna chiamata extra a pagamento ne' permesso IAM in piu'):
//   factor = giorniDelMese / giorniTrascorsi.
// Deriva tutto dal `period` (start incluso, end ESCLUSIVO = domani per il mese corrente), quindi per
// un mese PASSATO i giorni trascorsi eguagliano quelli del mese, factor 1, nessuna estrapolazione
// (ritorna null). Proietta sia il netto (post-crediti) sia il lordo (consumo). NB early-month = pochi
// giorni, factor alto e stima rumorosa: il chiamante mostra sempre la base "su X/Y giorni" cosi' e'
// trasparente. Sta qui e non in server/costs.js (che la riesporta) perche' la usa anche la pagina, per
// la proiezione di un servizio solo: quel numero dal server non arriva. Pura/testabile.
export function monthEndProjection({ gross = 0, total = 0, period } = {}) {
  if (!period?.start || !period?.end) return null
  const start = new Date(`${period.start}T00:00:00Z`)
  const end = new Date(`${period.end}T00:00:00Z`) // esclusivo
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
  const daysInMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate()
  const daysElapsed = Math.round((end - start) / 86_400_000) // giorni coperti dall'MTD (end esclusivo)
  if (daysElapsed <= 0 || daysElapsed >= daysInMonth) return null // mese completo, niente da proiettare
  const factor = daysInMonth / daysElapsed
  return {
    daysElapsed,
    daysInMonth,
    pct: Math.round((daysElapsed / daysInMonth) * 100),
    gross: gross * factor,
    net: total * factor,
  }
}

// La mediana: e' il «di solito» della pagina. Non la media: un giorno con un rilascio di modelli da
// 900 $ alzerebbe la media di tutto il mese, e «di solito» smetterebbe di voler dire di solito.
export function mediana(valori = []) {
  const v = valori.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2
}

const somma = (v = []) => v.reduce((s, x) => s + (Number(x) || 0), 0)
// Al centesimo: sommando decine di importi a virgola mobile si arriva a 1240.0000000002, che nella
// tabella non si vede ma in un confronto «uguale a zero» si'.
const cent = (x) => Math.round(x * 100) / 100

// La mezzanotte LOCALE di un giorno 'AAAA-MM-GG': e' dove il grafico mette la colonna, cosi' le tacche
// dell'asse (che cadono sulle mezzanotti locali) dicono lo stesso giorno della colonna.
export function mezzanotte(g) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(g ?? ''))
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN
}

// L'asse del tempo dei grafici (`{ inizio, passoMs, punti }`, la forma di web/ui/Grafici.jsx): una
// colonna per giorno, dalla mezzanotte locale del primo.
export function grigliaGiorni(giorni = []) {
  return { inizio: giorni.length ? mezzanotte(giorni[0]) : 0, passoMs: GIORNO, punti: giorni.length }
}

// Gli account visibili in un conto solo: le date sono l'unione (un account aggiunto ieri ha meno
// giorni), lo stesso servizio in due account si somma. Puro.
export function unisciConti(conti = []) {
  const giorni = [...new Set(conti.flatMap((c) => c?.giorni ?? []))].sort()
  const pos = new Map(giorni.map((g, i) => [g, i]))
  const zeri = () => giorni.map(() => 0)
  const crediti = zeri()
  const tasse = zeri()
  const servizi = new Map()
  for (const c of conti) {
    if (!c) continue
    const suoi = c.giorni ?? []
    suoi.forEach((g, j) => {
      const i = pos.get(g)
      crediti[i] += Number(c.crediti?.[j]) || 0
      tasse[i] += Number(c.tasse?.[j]) || 0
    })
    for (const s of c.servizi ?? []) {
      if (!servizi.has(s.servizio)) servizi.set(s.servizio, { servizio: s.servizio, ai: Boolean(s.ai), valori: zeri() })
      const r = servizi.get(s.servizio)
      suoi.forEach((g, j) => {
        r.valori[pos.get(g)] += Number(s.valori?.[j]) || 0
      })
    }
  }
  const oggi = conti.map((c) => c?.oggi).filter(Boolean).sort().at(-1) ?? giorni.at(-1) ?? null
  return {
    giorni,
    servizi: [...servizi.values()].map((s) => ({ ...s, valori: s.valori.map(cent) })),
    crediti: crediti.map(cent),
    tasse: tasse.map(cent),
    oggi,
  }
}

// Il totale di ogni giorno, sommato sui servizi. Puro.
export function totaliGiorno(dati) {
  const tot = (dati?.giorni ?? []).map(() => 0)
  for (const s of dati?.servizi ?? []) s.valori.forEach((v, i) => (tot[i] += v))
  return tot.map(cent)
}

// I servizi dal piu' caro, col totale della finestra. A parita', per nome: l'ordine non deve cambiare
// da un caricamento all'altro. Puro.
export function classifica(dati) {
  return (dati?.servizi ?? [])
    .map((s) => ({ ...s, totale: cent(somma(s.valori)) }))
    .filter((s) => s.totale > 0.005)
    .sort((a, b) => b.totale - a.totale || a.servizio.localeCompare(b.servizio))
}

// Il colore di ogni servizio: i primi quattro per spesa sulla finestra, in ordine. Va calcolato sui
// dati SENZA filtri (tutti gli account, tutti i servizi): cosi' scegliere un servizio o un account non
// ridipinge le colonne, e il colore segue il servizio e mai il suo posto in classifica di un giorno.
export function coloriServizi(dati) {
  return new Map(classifica(dati).slice(0, COLORI.length).map((s, i) => [s.servizio, COLORI[i]]))
}

// Le colonne impilate: i servizi col loro colore, nell'ordine dei colori (il piu' caro in basso, cosi'
// la base della colonna e' sempre lui e si confronta a occhio fra un giorno e l'altro), e tutto il
// resto in una fetta sola. Se il resto e' un servizio solo (un filtro su un servizio senza colore) la
// fetta porta il suo nome invece di «Altri». Puro.
export function seriePila(dati, colori) {
  const servizi = dati?.servizi ?? []
  const col = servizi.filter((s) => colori.has(s.servizio)).sort((a, b) => [...colori.keys()].indexOf(a.servizio) - [...colori.keys()].indexOf(b.servizio))
  const resto = servizi.filter((s) => !colori.has(s.servizio) && s.valori.some((v) => Math.abs(v) > 0.005))
  const pezzi = col.map((s) => ({ k: s.servizio, servizio: s.servizio, colore: colori.get(s.servizio), valori: s.valori }))
  if (resto.length === 1) pezzi.push({ k: resto[0].servizio, servizio: resto[0].servizio, colore: COLORE_ALTRI, valori: resto[0].valori })
  else if (resto.length > 1) {
    const valori = (dati.giorni ?? []).map((_, i) => cent(somma(resto.map((s) => s.valori[i]))))
    pezzi.push({ k: ALTRI, servizio: null, colore: COLORE_ALTRI, valori, quanti: resto.length })
  }
  return pezzi
}

// Gli indici dei giorni INTERI: tutti tranne oggi, che e' a meta' (e Cost Explorer resta indietro di
// qualche ora). Con oggi dentro, «di solito» e il confronto fra settimane scenderebbero ogni mattina.
const interi = (dati) => (dati?.giorni ?? []).map((g, i) => [g, i]).filter(([g]) => !dati.oggi || g < dati.oggi).map(([, i]) => i)

// Una settimana contro quella prima, sui giorni interi: la variazione in frazione (0,12 = +12%),
// `null` se la settimana prima non c'e' tutta o non c'era spesa (allora `nuovo` dice se ora c'e').
function settimane(valori, idx) {
  const ult = idx.slice(-7)
  const prima = idx.slice(-14, -7)
  const a = somma(ult.map((i) => valori[i]))
  const b = somma(prima.map((i) => valori[i]))
  if (prima.length < 7) return { ultimi: cent(a), prima: null, variazione: null, nuovo: false }
  return { ultimi: cent(a), prima: cent(b), variazione: b > 0.005 ? (a - b) / b : null, nuovo: b <= 0.005 && a > 0.005 }
}

// La tabella «Servizio per servizio», dal piu' caro. `base` e' il totale su cui si calcola la quota:
// quello di TUTTI i servizi degli account visibili, anche quando la tabella ne mostra uno solo, perche'
// «il 40% della spesa» deve voler dire della spesa, non di se stesso. Puro.
export function tabellaServizi(dati, { base } = {}) {
  const idx = interi(dati)
  const righe = classifica(dati)
  const tot = base ?? somma(righe.map((r) => r.totale))
  return righe.map((r) => ({
    servizio: r.servizio,
    ai: r.ai,
    totale: r.totale,
    solito: cent(mediana(idx.map((i) => r.valori[i])) ?? 0),
    settimana: settimane(r.valori, idx),
    quota: tot > 0.005 ? r.totale / tot : null,
  }))
}
