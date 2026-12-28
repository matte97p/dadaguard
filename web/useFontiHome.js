import { useEffect, useState } from 'react'
import { ORE_HOME } from './home.js'

// Ogni quanto si rileggono con la pagina aperta: sono riassunti di ore o giorni, non lo stato di adesso.
const OGNI = 5 * 60_000

// Le fonti della home che App non ha gia'. Una che non risponde non spegne le altre: quelle senza le quali la
// home direbbe il falso finiscono in `errori`, le altre mancano e basta.
// `aree`: quelle che il server non apre a questo login non si chiedono. Non e' un errore di lettura, e la home lo
// scrive a parte.
export function useFontiHome({ lang, refreshKey, aree = {} }) {
  const soldi = aree.soldi !== false
  const accessi = aree.accessi !== false
  const [fonti, setFonti] = useState({})
  const [errori, setErrori] = useState([])
  const [giro, setGiro] = useState(0)
  useEffect(() => {
    const id = setInterval(() => document.visibilityState !== 'hidden' && setGiro((n) => n + 1), OGNI)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    let vivo = true
    const nuovi = []
    const leggi = (nome, url, { avvisa = false } = {}) =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url.split('?')[0]}: HTTP ${r.status}`))))
        .then((j) => vivo && setFonti((p) => ({ ...p, [nome]: j })))
        // 403 = area chiusa a questo login: succede solo prima che /api/me risponda la prima volta.
        .catch((e) => avvisa && !e.message.endsWith('HTTP 403') && nuovi.push(e.message))
    let tz = ''
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
    } catch {
      /* fuso del server */
    }
    const l = lang ?? ''
    Promise.all([
      accessi && leggi('waf', `/api/waf?hours=${ORE_HOME}`, { avvisa: true }),
      soldi && leggi('budgets', `/api/budgets?lang=${l}`, { avvisa: true }),
      leggi('tempi', `/api/deploys/tempi?lang=${l}`),
      leggi('cron', `/api/runs/storico?giorni=7&tz=${encodeURIComponent(tz)}&lang=${l}`),
      leggi('web', `/api/servizi/andamento?ore=24&lang=${l}`),
      soldi && leggi('spesa', `/api/costs/daily?giorni=30&lang=${l}`),
    ]).then(() => vivo && setErrori(nuovi))
    return () => {
      vivo = false
    }
  }, [lang, refreshKey, giro, soldi, accessi])
  return { fonti, errori }
}
