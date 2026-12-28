// Le due domande della pagina «Chi dipende da chi», per un servizio alla volta: chi ne soffre se si ferma, e di
// cosa ha bisogno lui. Puro, provato in test/mappa.test.js; il disegno sta in pages/MappaPage.jsx.
//
// Prima c'era un disegno di tutta l'architettura da trascinare e ingrandire: per sapere chi usa un database si
// entrava in un riquadro e si seguiva una freccia col dito. Qui si sceglie il servizio e i suoi vicini stanno
// scritti accanto. Il grafo e le sue regole restano in shared/topologia.js.
import { livelloServizio, rangoLivello } from './adattatori.js'
import { chiaveDi } from './topoGraph.js'
import { familyPrefixes, splitFamily } from './serviceName.js'
import { adiacenze, dipendentiConPercorso, raggiungibili, usabile } from '../shared/topologia.js'

// Tutti i nodi: i servizi della flotta, quelli che il grafo conosce prima che arrivi lo stato, e i sistemi che
// nessuno ha dichiarato ma che qualcuno usa (una coda, un indirizzo di terzi). Sotto la stessa chiave possono
// stare due risorse omonime (un servizio e il suo load balancer): vince la piu' malmessa, mai l'ultima letta.
export function nodiMappa({ services = [], topo = {} } = {}) {
  const m = new Map()
  for (const s of services) {
    const k = chiaveDi(s)
    const livello = livelloServizio(s)
    const gia = m.get(k)
    if (gia && rangoLivello(gia.livello) <= rangoLivello(livello)) continue
    m.set(k, { chiave: k, nome: s.name, tipo: s.type ?? null, conto: s.account?.key ?? null, contoLabel: s.account?.label ?? s.account?.key ?? null, livello, servizio: s })
  }
  const etichette = new Map(services.map((s) => [s.account?.key, s.account?.label]))
  for (const n of topo.nodes ?? []) {
    if (m.has(n.id)) continue
    m.set(n.id, { chiave: n.id, nome: n.name, tipo: n.type ?? null, conto: n.account ?? null, contoLabel: etichette.get(n.account) ?? n.account ?? null, livello: 'off', servizio: null })
  }
  const citati = new Set((topo.edges ?? []).flatMap((e) => [e.source, e.target]))
  for (const n of topo.extraNodes ?? []) {
    if (m.has(n.id) || !citati.has(n.id)) continue
    m.set(n.id, { chiave: n.id, nome: n.label ?? n.id, tipo: n.type ?? 'esterno', conto: null, contoLabel: null, livello: 'off', servizio: null, esterno: true })
  }
  return conTesta(m)
}

// Il nome diviso fra la testa che in quell'ambiente hanno quasi tutti e la coda che lo distingue: nelle schede
// strette si accorcia la testa, o venti servizi diversi sembrerebbero lo stesso.
function conTesta(m) {
  const perConto = Map.groupBy(m.values(), (n) => n.conto)
  for (const [conto, gruppo] of perConto) {
    const teste = conto === null ? null : familyPrefixes(gruppo.map((n) => n.nome))
    for (const n of gruppo) {
      const { family, tail } = splitFamily(n.nome, teste)
      n.testa = family
      n.coda = tail
    }
  }
  return m
}

// L'elenco da cui si sceglie: prima chi, fermandosi, ne ferma di piu'. A parita', prima chi sta male.
// `conti` restringe agli ambienti scelti; un sistema esterno resta se lo usa qualcuno di quegli ambienti.
export function elencoMappa(nodi, edges = [], { conti = [], cerca = '' } = {}) {
  const { indietro } = adiacenze(edges)
  const q = cerca.trim().toLowerCase()
  const dentro = (n) => !conti.length || conti.includes(n.conto) || (n.esterno && (indietro.get(n.chiave) ?? []).some((k) => conti.includes(nodi.get(k)?.conto)))
  return [...nodi.values()]
    .filter((n) => dentro(n) && (!q || `${n.nome} ${n.tipo ?? ''}`.toLowerCase().includes(q)))
    .map((n) => ({ ...n, soffrono: raggiungibili(n.chiave, indietro).size }))
    .sort((a, b) => b.soffrono - a.soffrono || rangoLivello(a.livello) - rangoLivello(b.livello) || a.nome.localeCompare(b.nome))
}

// Da chi si parte quando nessuno ha ancora scelto: un guasto che ne trascina altri, altrimenti il servizio che ne
// ferma di piu'. Mai un indirizzo di terzi, che ha tanti utenti e di cui qui non si vede lo stato.
export function sceltaIniziale(elenco) {
  const nostri = elenco.filter((n) => n.servizio)
  return nostri.find((n) => n.livello === 'crit' && n.soffrono) ?? nostri[0] ?? elenco[0] ?? null
}

const gira = (edges) => edges.map((e) => ({ ...e, source: e.target, target: e.source }))

function lato(chiave, nodi, edges) {
  const nome = (k) => nodi.get(k)?.nome ?? String(k).split('::').pop()
  // Lo stesso servizio gira in piu' ambienti: di chi sta altrove si dice anche dove, o due righe sembrano una.
  const tramite = (k) => [nome(k), nodi.get(k)?.conto !== nodi.get(chiave)?.conto && nodi.get(k)?.contoLabel].filter(Boolean).join(', ')
  const tutti = [...dipendentiConPercorso(chiave, edges)].map(([k, v]) => {
    const passo = v.path.at(-1)
    return { ...(nodi.get(k) ?? { chiave: k, nome: nome(k), livello: 'off', servizio: null }), passi: v.hops, probabile: v.evidence === 'inferred', vie: passo.vias, tramite: v.hops > 1 ? tramite(passo.to) : null }
  })
  const ordina = (a, b) => rangoLivello(a.livello) - rangoLivello(b.livello) || Number(a.probabile) - Number(b.probabile) || a.nome.localeCompare(b.nome)
  return { diretti: tutti.filter((x) => x.passi === 1).sort(ordina), rimbalzo: tutti.filter((x) => x.passi > 1).sort((a, b) => a.passi - b.passi || ordina(a, b)) }
}

// I vicini di un servizio. `permessi` sono quelli legati solo da un permesso IAM: potrebbero usarlo, e nessuno sa
// se lo fanno. Restano a parte, perche' contarli fra chi ne soffre renderebbe a rischio mezza flotta.
export function vicini(chiave, nodi, edges = []) {
  const soloPermesso = edges.filter((e) => !usabile(e) && (e.source === chiave || e.target === chiave))
  return {
    usato: lato(chiave, nodi, edges),
    usa: lato(chiave, nodi, gira(edges)),
    permessi: soloPermesso.map((e) => {
      const altro = e.source === chiave ? e.target : e.source
      return { chiave: altro, nome: nodi.get(altro)?.nome ?? altro.split('::').pop(), verso: e.source === chiave ? 'usa' : 'usato' }
    }),
  }
}

// Le linee fra una colonna di schede alte uguali e la scheda al centro: da dove parte ognuna e dove arriva.
// `centro` non scende oltre il primo schermo: con quaranta vicini la scheda scelta sparirebbe in basso.
export const PASSO = 74
export function linee(quanti, { altezza, centro }) {
  const inizio = Math.max(0, Math.min(centro - (quanti * PASSO) / 2, altezza - quanti * PASSO))
  return { inizio, y: Array.from({ length: quanti }, (_, i) => inizio + i * PASSO + (PASSO - 10) / 2) }
}
