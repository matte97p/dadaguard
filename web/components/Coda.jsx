import { useState } from 'react'
import { ArrowRightOutlined, CloseOutlined } from '@ant-design/icons'
import { BloccoComando, Drawer, IconaTipo, Pill, Sezione, Sparkline, useSchermoLargo } from '../ui/index.js'
import './coda.css'

// Quante voci per gruppo prima del bottone: le altre pesano meno, e in fila spingevano sotto i gruppi dopo.
const QUANTE = 6

const LINEA = { warn: 'warn', crit: 'crit' }

// Una coda di cose da fare con accanto quella aperta: la stessa forma della home (a sinistra cosa c'e',
// a destra cosa succede e cosa fare), per i posti dove le voci non sono servizi. La usano Soldi e Accessi.
//
// Una voce: { key, livello, etichetta, icona, nome, sotto, cifra, cifraSotto, quota (0-100, la barra
// accanto alla cifra) o linea (valori: l'andamento al posto della barra), cosa, perche, grafico, fare, comando,
// elenchi: [{ titolo, righe: [{ id, meta }], mono, nota }], corpo (un nodo, in fondo alla scheda), link: { label,
// to | href } }. `cifraNeutra`: la cifra non e' il problema della voce, quindi non ne prende il colore.
//
// `iniziale` e' la voce da aprire arrivando da un link; `onScelta` la rimanda a chi la tiene nell'indirizzo.
export default function Coda({ gruppi = [], onVai, vuoto, iniziale = null, onScelta, t = (k) => k }) {
  const largo = useSchermoLargo('(min-width: 1101px)')
  const [scelta, metti] = useState(iniziale)
  const setScelta = (k) => {
    metti(k)
    onScelta?.(k)
  }
  const [aperti, setAperti] = useState(() => new Set())
  const pieni = gruppi.filter((g) => g.voci.length > 0)
  const voci = pieni.flatMap((g) => g.voci)
  // Sullo schermo largo si parte dalla prima: e' la piu' grave, o quella che vale di piu'.
  const aperta = voci.find((v) => v.key === scelta) ?? (largo ? voci[0] ?? null : null)
  if (!voci.length) return vuoto ?? null
  // Una voce aperta da un link non resta nascosta dietro a «mostra le altre».
  const mostrate = (g) => {
    const n = g.quante ?? QUANTE
    return aperti.has(g.key) || g.voci.length <= n + 1 || g.voci.findIndex((v) => v.key === scelta) >= n ? g.voci : g.voci.slice(0, n)
  }
  const scheda = aperta && <Scheda key={aperta.key} v={aperta} onChiudi={largo ? null : () => setScelta(null)} onVai={onVai} t={t} />
  return (
    <div className="cd">
      <div className="cd-gruppi">
        {pieni.map((g) => (
          <Sezione key={g.key} titolo={g.titolo} sotto={g.sotto}>
            <ul className="cd-lista">
              {mostrate(g).map((v) => (
                <li key={v.key}>
                  <button type="button" className={`cd-voce cd-${v.livello}${v.cifraNeutra ? ' cd-neutra' : ''}`} aria-pressed={aperta?.key === v.key} data-voce={v.key} onClick={() => setScelta(v.key)}>
                    <IconaTipo tipo={v.icona} livello={v.livello} />
                    <span className="cd-testo">
                      <b>{v.nome}</b>
                      <small>{v.sotto}</small>
                    </span>
                    {v.cifra ? (
                      <span className="cd-cifra">
                        {v.linea && <Sparkline valori={v.linea} dominio={v.dominio} livello={(!v.cifraNeutra && LINEA[v.livello]) || 'brand'} larghezza={110} altezza={30} />}
                        {!v.linea && Number.isFinite(v.quota) && (
                          <i aria-hidden="true">
                            <i style={{ width: `${Math.max(2, Math.min(100, v.quota))}%` }} />
                          </i>
                        )}
                        <span>
                          <b>{v.cifra}</b>
                          {v.cifraSotto && <small>{v.cifraSotto}</small>}
                        </span>
                      </span>
                    ) : (
                      <span className="cd-quando">{v.quando}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {mostrate(g).length < g.voci.length && (
              <button type="button" className="cd-altre" onClick={() => setAperti((p) => new Set(p).add(g.key))}>
                {g.altre?.(g.voci.slice(mostrate(g).length)) ?? t('caso.altri', { n: g.voci.length - mostrate(g).length })}
              </button>
            )}
          </Sezione>
        ))}
      </div>
      {largo ? (
        scheda
      ) : (
        <Drawer aperto={Boolean(scheda)} onChiudi={() => setScelta(null)} titolo={aperta?.nome} etichettaChiudi={t('ui.chiudi')} nudo>
          {scheda}
        </Drawer>
      )}
    </div>
  )
}

function Scheda({ v, onChiudi, onVai, t }) {
  return (
    <aside className={`ca ca-${v.livello}`} data-view="scheda-voce" aria-live="polite">
      <header>
        <div className="ca-riga">
          <Pill livello={v.livello}>{v.etichetta}</Pill>
          {v.quando && <span>{v.quando}</span>}
          {onChiudi && (
            <button type="button" className="ca-x" onClick={onChiudi} aria-label={t('ui.chiudi')}>
              <CloseOutlined />
            </button>
          )}
        </div>
        <h2>
          <IconaTipo tipo={v.icona} />
          {v.nome}
        </h2>
        <p>{v.dove ?? v.sotto}</p>
      </header>
      <div className="ca-corpo">
        <section>
          {!v.senzaTitolo && <h3>{t('svc.cosaSucede')}</h3>}
          <p className="ca-cosa">{v.cosa}</p>
          {v.perche && <p className="ca-anche">{v.perche}</p>}
        </section>
        {v.fare && (
          <section>
            <h3>{t('svc.cosaFare')}</h3>
            <p className="ca-anche cd-fare">{v.fare}</p>
            <BloccoComando comando={v.comando} t={t} />
          </section>
        )}
        {v.grafico}
        {(v.elenchi ?? []).map((e) => (
          <Elenco key={e.titolo} {...e} t={t} />
        ))}
        {v.corpo}
      </div>
      <footer>
        {v.link?.to && (
          <button type="button" className="ca-pieno" onClick={() => onVai(v.link.to)}>
            {v.link.label} <ArrowRightOutlined />
          </button>
        )}
        {/^https?:\/\//i.test(v.link?.href ?? '') && (
          <a className="ca-pieno" href={v.link.href} target="_blank" rel="noopener noreferrer">
            {v.link.label} <ArrowRightOutlined />
          </a>
        )}
      </footer>
    </aside>
  )
}

const RIGHE = 8
// Un elenco dentro la scheda, con le prime righe e «mostra le altre». Lo usa anche chi riempie `corpo`.
export function Elenco({ titolo, righe = [], mono = false, nota = null, t }) {
  const [tutte, setTutte] = useState(false)
  if (!righe.length && !nota) return null
  const visibili = tutte ? righe : righe.slice(0, RIGHE)
  return (
    <section>
      <h3>{titolo}</h3>
      {nota && <p className="ca-anche">{nota}</p>}
      <ul className="cd-risorse">
        {visibili.map((r) => (
          <li key={r.key ?? r.id}>
            <span className={mono ? 'ui-mono' : undefined}>{r.id}</span>
            {r.meta && <small>{r.meta}</small>}
          </li>
        ))}
      </ul>
      {righe.length > visibili.length && (
        <button type="button" className="ui-kbd" onClick={() => setTutte(true)}>
          {t('caso.altri', { n: righe.length - visibili.length })}
        </button>
      )}
    </section>
  )
}
