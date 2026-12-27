// LE LETTURE NON RIUSCITE. La topologia va avanti anche se un pezzo non si legge, ed è giusto: un permesso che
// manca non deve far cadere il disegno. Ma «non letto» non è «non ha dipendenze». Finché l'errore si buttava
// via, un servizio limitato da AWS perdeva i suoi archi e il report diceva «nessuno ne dipende».
//
// Quindi ogni lettura passa da `leggi`, che fa due cose:
//   - se può riuscire più tardi (limite di frequenza, timeout, errore di AWS) la RIPROVA, una alla volta e
//     dopo una pausa. Chi aspetta non chiama, e il carico che ha causato il limite cala da solo;
//   - se non riesce lo SEGNA, con il motivo. Un permesso negato si segna subito: riprovare non serve.
// Una risorsa che non esiste non è una lettura fallita: AWS ha risposto.
import { awsReason, isRetryable } from '../runtime/awsClient.js'

const TENTATIVI = 2
const attesa = (ms) => new Promise((r) => setTimeout(r, ms))

// `tettoMs`: con AWS irraggiungibile le riprove di una flotta intera durerebbero ore. Passato il tetto si segna
// e basta.
export function registroLetture({ pausaMs = 2_000, tettoMs = 60_000 } = {}) {
  const fallite = new Map()
  let coda = Promise.resolve()
  let fine = null

  const riprova = (fn) => {
    const giro = coda.then(async () => {
      fine ??= Date.now() + tettoMs
      if (Date.now() >= fine) return { scaduto: true }
      await attesa(pausaMs)
      return { valore: await fn() }
    })
    coda = giro.catch(() => {})
    return giro
  }

  // `chi` = { account, service }: `service` è la chiave del servizio, o manca se la lettura è di tutto l'account.
  const segna = (what, { account = null, service = null }, err) => {
    const reason = awsReason(err)
    if (reason === 'notfound' && service) return
    fallite.set(`${account}|${service}|${what}`, { account, service, what, reason, error: err?.name ?? 'Error' })
  }

  const leggi = async (what, chi, fn, altrimenti = null) => {
    let errore
    try {
      return await fn()
    } catch (err) {
      errore = err
    }
    for (let i = 0; i < TENTATIVI && isRetryable(errore); i++) {
      try {
        const { scaduto, valore } = await riprova(fn)
        if (scaduto) break
        return valore
      } catch (err) {
        errore = err
      }
    }
    segna(what, chi, errore)
    return altrimenti
  }

  return { leggi, segna, elenco: () => [...fallite.values()] }
}
