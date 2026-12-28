import { useEffect, useState } from 'react'
import { sessioneScaduta } from '../sessione.js'

// L'avviso «rifai il login». `errore` e' quello della lettura della flotta: si controlla solo quando ce n'e'
// uno, quindi finche' tutto va bene non parte nessuna richiesta in piu'.
export default function SessioneScaduta({ errore, t }) {
  const [scaduta, setScaduta] = useState(false)
  useEffect(() => {
    if (!errore) {
      setScaduta(false)
      return undefined
    }
    let vivo = true
    sessioneScaduta().then((s) => vivo && setScaduta(s))
    return () => {
      vivo = false
    }
  }, [errore])
  if (!scaduta) return null
  return (
    <div className="ui-scaduta" role="alert">
      <span>{t('shell.scaduta')}</span>
      <button type="button" onClick={() => location.reload()}>
        {t('shell.accedi')}
      </button>
    </div>
  )
}
