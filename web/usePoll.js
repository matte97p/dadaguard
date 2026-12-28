import { useCallback, useEffect, useRef, useState } from 'react'
import { PAUSA_MS, statoDato, VOLTE } from './rilettura.js'

// Fetch con auto-refresh "educato": ricarica `url` a intervallo, MA si mette in PAUSA quando il tab è
// nascosto (niente chiamate AWS sprecate quando non stai guardando) e rifà SUBITO il fetch al rientro
// nel tab / focus della finestra. Così la vista è sempre fresca quando la guardi, senza martellare AWS
// in background. On-demand read-only: nessuno stato lato server.
//
// Il PRIMO caricamento espone `loading` (per lo skeleton); i giri successivi aggiornano i dati IN PLACE
// (`refreshing`) senza farli sparire, e un errore transitorio non cancella i dati già mostrati.
// `lastUpdated` = timestamp (ms) dell'ultimo fetch riuscito, per l'indicatore "aggiornato Ns fa".
export function usePoll(url, { intervalMs = 20000, enabled = true } = {}) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false) // solo il primissimo caricamento (per lo skeleton)
  const [refreshing, setRefreshing] = useState(false) // giri successivi (indicatore discreto)
  const [error, setError] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [vecchio, setVecchio] = useState(false) // il dato mostrato ha piu' di dieci minuti e quello nuovo sta arrivando
  const hasData = useRef(false)
  const riprova = useRef({ timer: null, volte: 0 })

  const fetchOnce = useCallback(
    async (signal) => {
      if (hasData.current) setRefreshing(true)
      else setLoading(true)
      try {
        const r = await fetch(url, { signal })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        setData(await r.json())
        hasData.current = true
        setError(null)
        // L'età del DATO, non del fetch: il server consegna subito il giro precedente e rinfresca
        // dietro (server/util/swr.js), quindi «aggiornato 2s fa» su un dato calcolato un minuto fa
        // sarebbe una bugia. Senza header (endpoint senza quella cache) resta l'ora del fetch.
        const stato = statoDato(r.headers)
        setLastUpdated(stato.letto)
        setVecchio(stato.vecchio)
        // Il giro nuovo e' in arrivo: lo si richiede fra poco, invece di aspettare l'intervallo intero.
        clearTimeout(riprova.current.timer)
        riprova.current.volte = stato.inArrivo ? riprova.current.volte + 1 : 0
        if (stato.inArrivo && riprova.current.volte <= VOLTE && intervalMs > PAUSA_MS && !signal?.aborted)
          riprova.current.timer = setTimeout(() => !document.hidden && fetchOnce(signal), PAUSA_MS)
      } catch (e) {
        if (e.name === 'AbortError') return // fetch annullato (url cambiato / unmount): scartalo
        setError(e.message) // NON azzero `data`: meglio dati vecchi + errore che una pagina vuota
      } finally {
        if (!signal?.aborted) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [url, intervalMs],
  )

  useEffect(() => {
    if (!enabled) return undefined
    const controller = new AbortController()
    fetchOnce(controller.signal)

    let timer = null
    const tick = () => {
      if (!document.hidden) fetchOnce()
    }
    const start = () => {
      if (!timer) timer = setInterval(tick, intervalMs)
    }
    const stop = () => {
      if (timer) {
        clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else {
        fetchOnce() // rientrato nel tab → fresco subito
        start() // ...e riprendi il polling
      }
    }

    if (!document.hidden) start()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', tick)
    return () => {
      controller.abort()
      clearTimeout(riprova.current.timer)
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', tick)
    }
  }, [fetchOnce, intervalMs, enabled])

  return { data, loading, refreshing, error, lastUpdated, vecchio, refresh: () => fetchOnce() }
}
