// Il POLSO della flotta: cosa hanno fatto i servizi web nelle ultime 24 ore, in tre misure sulla stessa linea
// del tempo (richieste, errori, tempo di risposta) coi rilasci segnati sopra. Sta in cima alla home. Qui le
// regole, pure e provate in test/polso.test.js; il disegno e' in components/Polso.jsx.
//
// I dati sono quelli di `/api/servizi/andamento?ore=24`, gli stessi della vista «Andamento»: la home non paga
// una metrica in piu' quando la cache e' calda.
import { kpiAndamento, livelloErrori, serieInsieme } from '../shared/serviziSerie.js'

const somma = (v, da, a) => {
  let n = 0
  for (let i = da; i <= a; i++) n += v?.[i] ?? 0
  return n
}

// Chi ha fatto gli errori fra due fasce, dal peggiore. Un numero di errori senza il nome di chi li fa manda a
// cercare: il nome e' la meta' utile. Di un bilanciatore restano solo gli errori che nessuno dei servizi
// dietro spiega: gli altri hanno gia' un nome migliore.
export function chiSbaglia(servizi = [], da = 0, a = 0) {
  const spiegati = new Map()
  for (const s of servizi) if (s.dietro) spiegati.set(s.dietro, (spiegati.get(s.dietro) ?? 0) + somma(s.errori, da, a))
  return servizi
    .map((s) => ({ k: s.k, account: s.account, servizio: s.servizio, n: somma(s.errori, da, a) - (spiegati.get(s.k) ?? 0) }))
    .filter((s) => s.n > 0)
    .sort((x, y) => y.n - x.n || x.servizio.localeCompare(y.servizio))
}

// Il servizio piu' lento nei momenti lenti, fra quelli che qualcuno usa davvero: con tre richieste in un giorno
// il tempo di una sola decide, e il nome in home sarebbe a caso. Un bilanciatore con dei servizi dietro non
// concorre: e' lento perche' lo e' uno di loro.
const POCHE = 100
export function piuLento(servizi = []) {
  const davanti = new Set(servizi.map((s) => s.dietro).filter(Boolean))
  return servizi
    .filter((s) => !davanti.has(s.k))
    .map((s) => ({ k: s.k, account: s.account, servizio: s.servizio, ...kpiAndamento([s]) }))
    .filter((s) => s.richieste >= POCHE && s.p90 != null)
    .sort((x, y) => y.p90 - x.p90 || x.servizio.localeCompare(y.servizio))[0] ?? null
}

// Quello che la home disegna. `null` = nessun servizio web da mostrare e niente di non letto: la home non dice
// niente, invece di tre grafici vuoti. Un account non letto si nomina, e non diventa mai uno zero.
export function polsoFlotta(dati, { accountFilter = [], cambiamenti = [] } = {}) {
  if (!dati?.punti) return null
  const dentro = (k) => !accountFilter?.length || accountFilter.includes(k)
  const servizi = (dati.servizi ?? []).filter((s) => dentro(s.account))
  const nonLetti = Object.entries(dati.account ?? {})
    .filter(([k, a]) => a?.error && dentro(k))
    .map(([k, a]) => ({ k, label: a.label ?? k, errore: a.error }))
  if (!servizi.length && !nonLetti.length) return null
  const griglia = { inizio: dati.inizio, passoMs: dati.passoMs, punti: dati.punti }
  const fine = griglia.inizio + griglia.punti * griglia.passoMs
  const totale = kpiAndamento(servizi)
  const b = dati.bersagli
  return {
    griglia,
    servizi,
    serie: serieInsieme(servizi, griglia.punti),
    totale,
    livello: livelloErrori(totale.tasso),
    colpevoli: chiSbaglia(servizi, 0, griglia.punti - 1),
    lento: piuLento(servizi),
    etichette: Object.fromEntries(Object.entries(dati.account ?? {}).map(([k, a]) => [k, a?.label ?? k])),
    // Un rilascio e' il codice che cambia, riuscito o no: guasti e riavvii non spiegano una curva allo stesso modo.
    rilasci: cambiamenti.filter((c) => (c.etichetta === 'rilascio' || c.etichetta === 'fallito') && c.ts >= griglia.inizio && c.ts <= fine),
    nonLetti,
    tagliati: b && b.trovati > b.mostrati ? { mostrati: b.mostrati, trovati: b.trovati } : null,
  }
}

// La fascia sotto il mirino, coi numeri di quell'istante e chi ha sbagliato li'.
export function istantePolso(p, i) {
  if (!p || i == null) return null
  const { richieste, errori, p50, p90 } = p.serie
  const t = p.griglia.inizio + i * p.griglia.passoMs
  return {
    t,
    richieste: richieste[i],
    errori: errori[i],
    p50: p50[i],
    p90: p90[i],
    chi: chiSbaglia(p.servizi, i, i)[0] ?? null,
    // Il rilascio di quel momento: il segno e' largo pochi pixel, quindi vale anche per le due fasce accanto.
    rilascio: p.rilasci.find((r) => Math.abs(r.ts - (t + p.griglia.passoMs / 2)) <= 1.5 * p.griglia.passoMs) ?? null,
  }
}
