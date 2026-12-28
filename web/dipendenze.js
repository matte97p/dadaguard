// Le dipendenze della flotta, lette in due giri. Il primo (`deboli=0`) porta i legami sicuri e arriva in fretta; il
// secondo aggiunge quelli probabili (permessi IAM, regole di rete), che a freddo costano quasi un minuto. Chi guarda
// un guasto vede subito i primi, invece di aspettare i secondi.
//
// `stato`: `lettura` finche' manca il giro completo, `completo`, o `fallito` se non e' arrivato. Serve perche' un elenco
// vuoto vuol dire «nessuno» solo a giro completo.
export const IN_LETTURA = { archi: null, stato: 'lettura' }

export async function leggiDipendenze({ lang = '', leggi, onDati }) {
  const giro = (deboli) => leggi(`/api/topology?deboli=${deboli}&lang=${lang}`).then((j) => (Array.isArray(j?.edges) ? j.edges : Promise.reject(new Error('edges'))))
  let finito = false
  let veloci = null
  const primo = giro(0).then(
    (archi) => {
      veloci = archi
      if (!finito) onDati({ archi, stato: 'lettura' })
    },
    () => {}, // il giro completo contiene anche questi legami: se arriva lui, non manca niente
  )
  try {
    const archi = await giro(1)
    finito = true
    onDati({ archi, stato: 'completo' })
  } catch {
    await primo
    finito = true
    onDati({ archi: veloci, stato: 'fallito' })
  }
}

// Cosa scrivere al posto dell'elenco, o `null` se l'elenco si puo' mostrare.
export function senzaElenco(elenco, stato) {
  if (elenco?.length) return null
  if (stato === 'fallito') return 'caso.nonLette'
  return stato === 'completo' && elenco ? 'caso.nessuno' : 'caso.inLettura'
}
