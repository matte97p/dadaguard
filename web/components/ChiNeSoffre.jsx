import { useEffect, useMemo, useState } from 'react'
import { chiNeSoffre } from '../casi.js'

const QUANTI = 6

// Le dipendenze, lette quando si apre il primo pannello e tenute finche' la pagina resta aperta: `null` in
// lettura, `false` se non hanno risposto. La differenza si vede: «non lette» non e' «nessuna».
export function useDipendenze(serve, lang) {
  const [edges, setEdges] = useState(null)
  useEffect(() => {
    if (!serve || edges) return undefined
    let vivo = true
    fetch(`/api/topology?lang=${lang ?? ''}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => vivo && setEdges(Array.isArray(j?.edges) ? j.edges : false))
      .catch(() => vivo && setEdges(false))
    return () => {
      vivo = false
    }
    // `edges` fuori apposta: dentro, una lettura fallita ripartirebbe da sola all'infinito. Riprova la
    // prossima apertura.
  }, [serve, lang])
  return edges
}

// Chi si ferma, o si fermerebbe, insieme a questo servizio. Un nome si clicca e apre il suo pannello.
export default function ChiNeSoffre({ servizio, services, edges, problema, onServizio, t }) {
  const [tutti, setTutti] = useState(false)
  const elenco = useMemo(() => chiNeSoffre(servizio, services, edges || null), [servizio, services, edges])
  // Con un guaio aperto si legge in fretta: chi non ha dipendenti, o li sta ancora leggendo, non mette una
  // riga in piu'. «Non lette» invece si dice sempre: tacerlo farebbe credere che non ne soffra nessuno.
  if (problema && edges !== false && !elenco?.length) return null
  const visti = tutti ? elenco : elenco?.slice(0, QUANTI)
  return (
    <section className="cs">
      <h4>{t(problema ? 'caso.soffre' : 'caso.soffrirebbe')}</h4>
      {elenco == null ? (
        <p>{t(edges === false ? 'caso.nonLette' : 'caso.inLettura')}</p>
      ) : elenco.length === 0 ? (
        <p>{t('caso.nessuno')}</p>
      ) : (
        <div className="cs-nomi">
          {visti.map((v) => (
            <button key={v.chiave} type="button" disabled={!v.servizio} onClick={() => onServizio?.(v.servizio)} title={[v.diretto ? t('caso.diretto') : t('caso.rimbalzo'), v.probabile ? t('caso.probabile') : null].filter(Boolean).join(' · ')}>
              {v.nome}
              {!v.diretto && <small>{t('caso.rimbalzo')}</small>}
            </button>
          ))}
          {elenco.length > visti.length && (
            <button type="button" className="cs-altri" onClick={() => setTutti(true)}>
              {t('caso.altri', { n: elenco.length - visti.length })}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
