// Il server consegna subito il giro precedente e ne fa partire uno nuovo dietro (server/util/swr.js): lo dice con
// `X-Dadaguard-Stale`. La pagina mostra quel dato, e lo richiede poco dopo, da sola. Puro, tranne `leggiERileggi`.
export const PAUSA_MS = 4000
export const VOLTE = 8
// Oltre dieci minuti un dato vecchio non regge un verdetto: «tutto in ordine» di tre ore fa e' una bugia.
export const TROPPO_VECCHIO_MS = 10 * 60_000

export function statoDato(headers, adesso = Date.now()) {
  const generato = Number(headers?.get?.('x-dadaguard-generated-at'))
  const letto = Number.isFinite(generato) && generato > 0 ? generato : adesso
  const inArrivo = headers?.get?.('x-dadaguard-stale') === '1'
  return { letto, inArrivo, vecchio: inArrivo && adesso - letto > TROPPO_VECCHIO_MS }
}

// GET che risolve sempre (`{ dati, letto, vecchio }` o `{ errore }`) e chiama `mostra` a ogni lettura, finche' il dato
// e' quello nuovo. `mostra` che risponde `false` ferma tutto: la pagina non c'e' piu'. Senza `mostra` legge una
// volta sola. Una rilettura fallita non toglie
// il dato gia' mostrato.
export async function leggiERileggi(url, mostra = () => false, { prendi = fetch, aspetta = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let ultimo = null
  for (let i = 0; i <= VOLTE; i++) {
    let x
    let inArrivo = false
    try {
      const r = await prendi(url)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const s = statoDato(r.headers)
      inArrivo = s.inArrivo
      x = { dati: await r.json(), letto: s.letto, vecchio: s.vecchio }
    } catch (e) {
      if (ultimo) return ultimo
      x = { errore: e.message }
    }
    ultimo = x
    if (mostra(x) === false || !inArrivo || i === VOLTE) return ultimo
    await aspetta(PAUSA_MS)
  }
  return ultimo
}
