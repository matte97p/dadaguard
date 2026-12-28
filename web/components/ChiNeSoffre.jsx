import { useEffect, useMemo, useState } from 'react'
import { chiNeSoffre } from '../casi.js'
import { IN_LETTURA, leggiDipendenze, senzaElenco } from '../dipendenze.js'

const QUANTI = 6

// Le dipendenze, lette quando si apre il primo pannello e tenute finche' la pagina resta aperta.
export function useDipendenze(serve, lang) {
  const [dip, setDip] = useState(IN_LETTURA)
  const letto = dip.stato === 'completo'
  useEffect(() => {
    if (!serve || letto) return undefined
    let vivo = true
    leggiDipendenze({
      lang,
      leggi: (url) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      onDati: (d) => vivo && setDip(d),
    })
    return () => {
      vivo = false
    }
    // `letto` fuori apposta: dentro, una lettura fallita ripartirebbe da sola all'infinito. Riprova la
    // prossima apertura.
  }, [serve, lang])
  return dip
}

// Chi si ferma, o si fermerebbe, insieme a questo servizio. Un nome si clicca e apre il suo pannello.
export default function ChiNeSoffre({ servizio, services, dip = IN_LETTURA, problema, onServizio, t }) {
  const [tutti, setTutti] = useState(false)
  const elenco = useMemo(() => chiNeSoffre(servizio, services, dip.archi), [servizio, services, dip.archi])
  const avviso = senzaElenco(elenco, dip.stato)
  // Con un guaio aperto si legge in fretta: chi non ha dipendenti, o li sta ancora leggendo, non mette una
  // riga in piu'. «Non lette» invece si dice sempre: tacerlo farebbe credere che non ne soffra nessuno.
  if (problema && avviso && avviso !== 'caso.nonLette') return null
  const visti = tutti ? elenco : elenco?.slice(0, QUANTI)
  return (
    <section className="cs">
      <h4>{t(problema ? 'caso.soffre' : 'caso.soffrirebbe')}</h4>
      {avviso ? (
        <p>{t(avviso)}</p>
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
      {!avviso && dip.stato === 'fallito' && <p>{t('caso.parziali')}</p>}
    </section>
  )
}
