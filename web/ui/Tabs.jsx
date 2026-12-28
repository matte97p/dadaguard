import { useEffect, useRef } from 'react'

// Schede sottili con conteggio facoltativo. `voci`: [{ key, label, n }]. Il conteggio sta sulla
// scheda perche' dice dove guardare prima di aprirla.
export default function Tabs({ voci = [], attiva, onCambia }) {
  const corrente = attiva ?? voci[0]?.key
  // Sul telefono la fila scorre: la scheda aperta deve vedersi, anche arrivando da un link. Le voci possono crescere
  // mentre arrivano i dati, quindi si riguarda anche quando ne compare una.
  const fila = useRef(null)
  useEffect(() => {
    const qui = fila.current?.querySelector('[aria-selected="true"]')
    if (qui) fila.current.scrollLeft = qui.offsetLeft - fila.current.offsetLeft - 16
  }, [corrente, voci.length])
  return (
    <div ref={fila} className="ui-tabs" role="tablist">
      {voci.map((v) => (
        <button key={v.key} type="button" role="tab" data-tab={v.key} aria-selected={corrente === v.key} aria-pressed={corrente === v.key} onClick={() => onCambia?.(v.key)}>
          {v.label}
          {v.n != null && <span>{v.n}</span>}
        </button>
      ))}
    </div>
  )
}
