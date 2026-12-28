// Le righe della pagina Servizi: ogni servizio con lo stato, il traffico e l'ultimo rilascio. Puro, provato in
// test/elenco-servizi.test.js; il disegno sta in components/ElencoServizi.jsx.
//
// Una tabella sola. Prima c'erano tre viste (lista, card, andamento): lo stato stava in una e i numeri in
// un'altra, e per sapere se un servizio rotto stava anche perdendo traffico bisognava ricordarselo.
import { rangoLivello, buildRecenti } from './adattatori.js'
import { casoDelServizio, livelloConCaso, vociDi } from './casi.js'
import { kpiAndamento, livelloErrori } from '../shared/serviziSerie.js'

export const FINESTRE = [24, 168, 720]
export const GRUPPI = ['crit', 'warn', 'ok', 'off']
// Un gruppo sano lungo non deve spingere via niente: se ne vedono tanti cosi', il resto su richiesta.
export const QUANTI = { crit: Infinity, warn: Infinity, ok: 25, off: 5 }

const gruppoDi = (livello) => (livello === 'info' ? 'ok' : GRUPPI.includes(livello) ? livello : 'off')

// L'ultimo rilascio di ogni servizio, dalle build gia' lette per la home. Un riavvio a mano non porta codice
// nuovo: conta solo se non c'e' altro da dire, cioe' mai.
export function ultimiRilasci(deploys, { now = Date.now() } = {}) {
  const m = new Map()
  for (const b of buildRecenti(deploys ?? {}, { now, ore: 24 * 365 })) {
    if (b.aMano || !b.service) continue
    const k = `${b.accountKey}|${b.service}`
    if (!m.has(k)) m.set(k, { at: b.at, esito: b.esito })
  }
  return m
}

// `casi`: le cose da sistemare della home. Il livello e la frase tengono conto anche di quelle.
export function righeServizi({ services = [], andamento = null, deploys = null, casi = [], now = Date.now() } = {}) {
  const metriche = new Map((andamento?.servizi ?? []).map((s) => [s.k, s]))
  const rilasci = ultimiRilasci(deploys, { now })
  // Un servizio e il suo load balancer possono avere lo stesso nome nello stesso account: le metriche sono di chi
  // riceve le richieste, e darle anche a un database omonimo sarebbe inventare.
  const web = (s) => s.type === 'ecs' || s.type === 'alb'
  return services.map((s) => {
    const k = `${s.account?.key ?? '-'}|${s.name}`
    const m = web(s) ? metriche.get(k) : null
    const livello = livelloConCaso(s, casi)
    const voci = livello === 'crit' || livello === 'warn' ? vociDi(casoDelServizio(casi, s), s) : []
    const traffico = m ? { ...kpiAndamento([m]), serie: m.richieste, serieErrori: m.errori } : null
    return { s, k, livello, voci, gruppo: gruppoDi(livello), traffico: traffico && { ...traffico, livello: livelloErrori(traffico.tasso) }, rilascio: rilasci.get(k) ?? null }
  })
}

const perNome = (a, b) => String(a.s.name).localeCompare(String(b.s.name)) || a.k.localeCompare(b.k)
// Ogni colonna parte dal verso che serve: chi ha piu' errori, chi e' piu' lento, chi ha piu' traffico, chi e' appena
// uscito. Chi non ha quel numero sta in fondo in tutti e due i versi: «non misurato» non e' «zero».
const VALORE = {
  richieste: (r) => r.traffico?.richieste ?? null,
  errori: (r) => r.traffico?.tasso ?? null,
  tempo: (r) => r.traffico?.p90 ?? null,
  rilascio: (r) => r.rilascio?.at ?? null,
}
export const COLONNE_ORDINE = Object.keys(VALORE)

export function ordinaServizi(righe, colonna = null, verso = 'giu') {
  const v = VALORE[colonna]
  if (!v) return [...righe].sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello) || perNome(a, b))
  const segno = verso === 'su' ? -1 : 1
  return [...righe].sort((a, b) => {
    const x = v(a)
    const y = v(b)
    if (x == null || y == null) return (x == null) - (y == null) || perNome(a, b)
    return segno * (y - x) || perNome(a, b)
  })
}

// Primo clic: dal piu' alto. Secondo: dal piu' basso. Terzo: si torna ai gruppi, dal piu' grave.
export function prossimoOrdine(adesso, colonna) {
  if (adesso?.colonna !== colonna) return { colonna, verso: 'giu' }
  return adesso.verso === 'giu' ? { colonna, verso: 'su' } : null
}

// I gruppi della tabella, solo quelli che hanno righe, con quante ne restano dietro il bottone.
export function gruppiServizi(righe, { aperti = [] } = {}) {
  const ordinate = ordinaServizi(righe)
  return GRUPPI.map((k) => {
    const tutte = ordinate.filter((r) => r.gruppo === k)
    const mostrate = aperti.includes(k) ? tutte : tutte.slice(0, QUANTI[k])
    return { k, n: tutte.length, righe: mostrate, altre: tutte.length - mostrate.length }
  }).filter((g) => g.n > 0)
}

// Una serie corta per il disegno in tabella: 288 punti in 96 pixel sono rumore. Somme, non medie.
export function serieCorta(valori = [], n = 32) {
  if (valori.length <= n) return valori
  const passo = valori.length / n
  return Array.from({ length: n }, (_, i) => valori.slice(Math.floor(i * passo), Math.floor((i + 1) * passo)).reduce((a, b) => a + (b ?? 0), 0))
}
