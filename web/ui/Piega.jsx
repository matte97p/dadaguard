import { useEffect, useState } from 'react'
import { DownOutlined } from '@ant-design/icons'
import { useSchermoLargo } from './Modale.jsx'

// Un pezzo di pagina che sul telefono sta chiuso dietro il suo nome, e sullo schermo largo c'e' e basta.
// Chiuso non e' nascosto: quello che c'e' dentro non viene montato, quindi non scarica e non legge niente
// finche' qualcuno non lo apre. Una volta aperto e richiuso resta com'era.
//
// `aperta` + `onAperta`: la decide chi lo usa (un bottone altrove nella pagina lo puo' aprire). Senza `onAperta`
// si tiene lo stato da solo, partendo da `aperta`.
export default function Piega({ titolo, conto = null, aperta = false, onAperta, children }) {
  const largo = useSchermoLargo()
  const [sua, setSua] = useState(aperta)
  const su = onAperta ? aperta : sua
  const [vista, setVista] = useState(su)
  useEffect(() => {
    if (su) setVista(true)
  }, [su])
  if (largo) return children
  return (
    <section className="ui-piega">
      <button type="button" aria-expanded={su} onClick={() => (onAperta ? onAperta(!su) : setSua(!su))}>
        <span>{titolo}</span>
        {conto != null && <small>{conto}</small>}
        <DownOutlined aria-hidden="true" />
      </button>
      {(su || vista) && <div hidden={!su}>{children}</div>}
    </section>
  )
}
