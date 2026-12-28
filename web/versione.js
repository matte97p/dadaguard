// Dopo un rilascio i file della versione di prima non ci sono piu': chi ha la pagina aperta da ieri clicca e
// il pezzo non arriva. Si ricarica UNA volta (la pagina nuova ha i nomi nuovi); se non basta, lo si dice.
const CHIAVE = 'dadaguard-ricaricata'
export function ricaricaSeVecchia({ ora = Date.now(), memoria = sessionStorage, ricarica = () => location.reload() } = {}) {
  try {
    if (ora - Number(memoria.getItem(CHIAVE) ?? 0) < 60_000) return false
    memoria.setItem(CHIAVE, String(ora))
  } catch {
    return false // senza memoria non si sa se si e' gia' provato: meglio dirlo che ricaricare all'infinito
  }
  ricarica()
  return true
}
