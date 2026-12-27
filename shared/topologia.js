// Il grafo delle dipendenze, senza niente intorno: chi usa chi, chi si raggiunge, e quanto ci si può
// credere. Vive qui, senza import, perché lo usano la dashboard (web/topoImpact.js: «se questo si ferma,
// chi ne soffre?») e l'analisi di un piano Terraform (server/terraform/planImpact.js: «se questo piano
// parte, chi ne soffre?»). È la stessa domanda, e due visite del grafo prima o poi danno due risposte.
//
// VERSO DEGLI ARCHI. In tutte le passate di deduzione l'arco va da chi USA a ciò che è USATO: il
// servizio cita il Redis nella sua configurazione, la state machine invoca il task, il load balancer ha
// bisogno che dietro qualcuno risponda. Quindi: seguire gli archi in avanti dà LE DIPENDENZE di un
// nodo, seguirli all'indietro dà CHI DIPENDE da lui.
//
// I permessi IAM NON propagano. «Questo ruolo potrebbe scrivere su quel bucket» non è un uso: se lo si
// contasse, qualunque servizio con una policy larga risulterebbe a rischio per qualcosa che non tocca
// mai, e la riga «a rischio» diventerebbe rumore da ignorare, che è il modo in cui muoiono gli
// indicatori.
export const VIE_CHE_NON_PROPAGANO = new Set(['iam'])

export const usabile = (e) => (e.vias ?? []).some((v) => !VIE_CHE_NON_PROPAGANO.has(v)) || (e.vias ?? []).length === 0

// Liste di adiacenza nei due versi. Pura.
export function adiacenze(edges = []) {
  const avanti = new Map()
  const indietro = new Map()
  for (const e of edges) {
    if (!usabile(e)) continue
    if (!avanti.has(e.source)) avanti.set(e.source, [])
    if (!indietro.has(e.target)) indietro.set(e.target, [])
    avanti.get(e.source).push(e.target)
    indietro.get(e.target).push(e.source)
  }
  return { avanti, indietro }
}

// Chiusura transitiva da un nodo, con guardia sui cicli: due servizi che si citano a vicenda esistono
// (il Backend e la chat lo fanno), e una visita ingenua ci girerebbe dentro per sempre. Pura.
export function raggiungibili(chiave, mappa) {
  const visti = new Set()
  const coda = [chiave]
  while (coda.length) {
    for (const prossimo of mappa.get(coda.shift()) ?? []) {
      if (prossimo === chiave || visti.has(prossimo)) continue
      visti.add(prossimo)
      coda.push(prossimo)
    }
  }
  return visti
}

// Da dove viene un arco, detto a chi deve decidere se fidarsi:
//   configured  l'ha scritto AWS: un target group che registra il servizio, un event source mapping, un
//               ARN nella definizione di una state machine, l'ascoltatore di un indirizzo citato
//   declared    l'ha scritto una persona in config (`dependsOn`)
//   inferred    un nome che compare in una variabile, un security group che ammette l'altro: possibile
// Nessuno dei tre dice che il traffico passa davvero: quello non lo misura nessuno.
// (`net` qui è `inferred` anche se la mappa lo disegna a linea piena: ammettere non è usare.)
const PROVA = { lb: 'configured', route: 'configured', event: 'configured', flow: 'configured', declared: 'declared', env: 'inferred', net: 'inferred', iam: 'inferred' }
const FORZA = { inferred: 0, declared: 1, configured: 2 }
export const provaDi = (vias = []) =>
  vias.map((v) => PROVA[v] ?? 'inferred').reduce((a, b) => (FORZA[b] > FORZA[a] ? b : a), 'inferred')
const piuDebole = (a, b) => (FORZA[a] <= FORZA[b] ? a : b)

// CHI DIPENDE da un nodo, e per quale strada: chiave → { hops, evidence, path }. La strada è la più
// corta; a parità di passi, quella con le prove migliori. `evidence` è quella dell'anello PIÙ DEBOLE:
// una catena non è più certa del suo passaggio peggiore. `path` va dal nodo verso chi ne dipende, un
// arco per passo, con le sue provenienze. Pura.
export function dipendentiConPercorso(chiave, edges = []) {
  const usati = edges.filter(usabile)
  const trovati = new Map()
  let fronte = [[chiave, { hops: 0, evidence: 'configured', path: [] }]]
  while (fronte.length) {
    const livello = new Map()
    for (const [nodo, info] of fronte) {
      for (const e of usati) {
        if (e.target !== nodo || e.source === chiave || trovati.has(e.source)) continue
        // Un load balancer citato senza sapere chi risponde dietro: che dipenda dal load balancer è certo, che
        // dipenda da questo servizio là dietro no.
        const prova = e.unresolved && info.hops > 0 ? 'inferred' : provaDi(e.vias)
        const nuovo = {
          hops: info.hops + 1,
          evidence: piuDebole(info.evidence, prova),
          path: [...info.path, { from: e.source, to: e.target, vias: [...(e.vias ?? [])], evidence: prova }],
        }
        const gia = livello.get(e.source)
        if (!gia || FORZA[nuovo.evidence] > FORZA[gia.evidence]) livello.set(e.source, nuovo)
      }
    }
    for (const [k, v] of livello) trovati.set(k, v)
    fronte = [...livello]
  }
  return trovati
}
