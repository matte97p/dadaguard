import { chiaveDi } from './topoGraph.js'
import { VIE_CHE_NON_PROPAGANO, adiacenze, raggiungibili } from '../shared/topologia.js'

// A COSA SERVE «CHI DIPENDE DA CHI». Un disegno dell'architettura è carino e non serve a niente se
// risponde solo a «com'è fatto»: quello lo dice meglio un documento, che non va tenuto in sincrono con
// AWS. Questa mappa esiste per due domande che nessun'altra pagina di dadaguard sa rispondere, e sono
// entrambe domande che si fanno mentre qualcosa è rotto:
//
//   1. SE QUESTO SI FERMA, CHI NE SOFFRE?  (raggio d'impatto: chi dipende da lui, anche di rimbalzo)
//   2. QUESTO È ROTTO, DA COSA DIPENDE?    (la causa sta quasi sempre un passo più a valle)
//
// La home dice CHE COSA è rotto. La topologia dice CHI ALTRO ne sta soffrendo e DOVE guardare: è
// l'unica delle due cose che si legge da un grafo e non da un elenco.
//
// Il verso degli archi, quali propagano e come si visita il grafo stanno in shared/topologia.js, che è
// condiviso con l'analisi dei piani Terraform.
export { VIE_CHE_NON_PROPAGANO, adiacenze, raggiungibili }

// Nome leggibile di un nodo, servizi e sistemi fuori da AWS insieme. Pura.
export const nomeNodo = (s) => s?.esterno?.label ?? s?.name ?? ''

// I nodi in difficoltà, per chiave. `unknown` NON è un guasto: sui nodi che arrivano dal grafo prima
// dello stato vale «non l'ho ancora guardato», e propagare quello colorerebbe di allarme mezza mappa
// ogni volta che la pagina si apre. Pura.
export function inDifficolta(servizi = []) {
  const m = new Map()
  for (const s of servizi) if (s.overall === 'down' || s.overall === 'degraded') m.set(chiaveDi(s), nomeNodo(s))
  return m
}

// A RISCHIO: chiave → nomi delle sue dipendenze in difficoltà, anche indirette. Si calcola sulla flotta
// INTERA e non su un ambiente, perché le dipendenze cross-account esistono davvero (una lambda di
// staging che legge il database di produzione) e tagliarle fuori nasconderebbe proprio i casi che
// interessano. Pura.
export function rischi(servizi = [], edges = []) {
  const rotti = inDifficolta(servizi)
  if (rotti.size === 0) return new Map()
  const { avanti } = adiacenze(edges)
  const out = new Map()
  for (const s of servizi) {
    const k = chiaveDi(s)
    if (rotti.has(k)) continue // è lui il problema, non una vittima: sarebbe una riga in doppio
    const colpevoli = [...raggiungibili(k, avanti)].filter((x) => rotti.has(x)).map((x) => rotti.get(x))
    if (colpevoli.length) out.set(k, colpevoli.sort())
  }
  return out
}
