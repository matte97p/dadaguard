import { useState } from 'react'
import { IconaTipo, Dot, NomeLungo } from '../ui/index.js'
import { linee, PASSO } from '../mappa.js'
import { tipoLabel } from './tipoLabel.js'
import './mappa.css'

const QUANTI = 8
const GAP = 64

function Scheda({ n, onScegli, t }) {
  const vie = n.vie.map((v) => t(`topo.legend.${v}`)).join(' · ')
  return (
    <button type="button" className={`mp-scheda mp-${n.livello}`} onClick={() => onScegli(n.chiave)} title={vie}>
      <IconaTipo tipo={n.tipo} />
      <span>
        <b>
          <NomeLungo famiglia={n.testa} coda={n.coda ?? n.nome} title={n.nome} />
        </b>
        <small>{[tipoLabel(n.tipo, t), n.contoLabel, vie].filter(Boolean).join(' · ')}</small>
      </span>
    </button>
  )
}

// Un lato della mappa: i vicini diretti con la loro linea, e sotto quelli raggiunti passando da un altro.
function Lato({ quale, nodo, dati, altezza, centro, aperto, onApri, onScegli, t }) {
  const mostrati = aperto ? dati.diretti : dati.diretti.slice(0, QUANTI)
  const altri = dati.diretti.length - mostrati.length
  const l = linee(mostrati.length, { altezza, centro })
  const sinistra = quale === 'usato'
  return (
    <section className={`mp-lato mp-${quale}`} aria-label={t(`mp.${quale}`)}>
      <h2>
        {t(`mp.${quale}`)} <span>{dati.diretti.length}</span>
      </h2>
      <div className="mp-tela" style={{ '--mp-h': `${altezza}px` }}>
        <div className="mp-schede" style={{ '--mp-da': `${l.inizio}px` }}>
          {mostrati.map((n) => (
            <Scheda key={n.chiave} n={n} onScegli={onScegli} t={t} />
          ))}
          {!dati.diretti.length && <p>{t(`mp.${quale}.nessuno`)}</p>}
        </div>
        <svg width={GAP} height={altezza} aria-hidden="true">
          {l.y.map((y, i) => (
            <path
              key={mostrati[i].chiave}
              className={`mp-linea mp-${mostrati[i].livello} ${mostrati[i].probabile ? 'mp-probabile' : ''}`}
              d={sinistra ? `M0 ${y} C ${GAP / 2} ${y}, ${GAP / 2} ${centro}, ${GAP} ${centro}` : `M0 ${centro} C ${GAP / 2} ${centro}, ${GAP / 2} ${y}, ${GAP} ${y}`}
            />
          ))}
        </svg>
      </div>
      {altri > 0 && (
        <button type="button" className="mp-altri" onClick={onApri}>
          {t('sl.altri', { n: altri })}
        </button>
      )}
      {dati.rimbalzo.length > 0 && (
        <div className="mp-rimbalzo">
          <h3>
            {t('mp.rimbalzo')} <span>{dati.rimbalzo.length}</span>
          </h3>
          <ul>
            {dati.rimbalzo.map((n) => (
              <li key={n.chiave}>
                <button type="button" onClick={() => onScegli(n.chiave)}>
                  <Dot livello={n.livello} /> <b>{n.nome}</b> <small>{[n.contoLabel !== nodo.contoLabel && n.contoLabel, t('mp.tramite', { x: n.tramite })].filter(Boolean).join(' · ')}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

// Chi usa un servizio, lui, e cosa usa lui: da sinistra a destra come va una richiesta. Un clic su un vicino lo
// mette al centro.
export default function Vicini({ nodo, dati, stato, onScegli, onServizio, t }) {
  // Aperto per il servizio che si sta guardando: cambiandolo si riparte dalla lista corta.
  const [aperti, setAperti] = useState(null)
  const aperto = aperti === nodo.chiave
  const n = (d) => (aperto ? d.diretti.length : Math.min(QUANTI, d.diretti.length))
  const altezza = Math.max(2, n(dati.usato), n(dati.usa)) * PASSO
  const centro = Math.min(altezza / 2, PASSO * 3)
  const comune = { nodo, altezza, centro, aperto, onApri: () => setAperti(nodo.chiave), onScegli, t }
  return (
    <div className="mp-vicini">
      <Lato quale="usato" dati={dati.usato} {...comune} />
      <div className="mp-centro" style={{ '--mp-c': `${centro}px` }}>
        <div className={`mp-scelto mp-${nodo.livello}`}>
          <IconaTipo tipo={nodo.tipo} />
          <b>{nodo.nome}</b>
          <small>{[tipoLabel(nodo.tipo, t), nodo.contoLabel].filter(Boolean).join(' · ')}</small>
          {stato && <p>{stato}</p>}
          {nodo.servizio && (
            <button type="button" className="ui-kbd" onClick={() => onServizio(nodo.servizio)}>
              {t('topo.panel.openService')}
            </button>
          )}
        </div>
      </div>
      <Lato quale="usa" dati={dati.usa} {...comune} />
    </div>
  )
}
