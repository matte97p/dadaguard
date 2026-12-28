import { useState } from 'react'
import { ArrowRightOutlined, CloseOutlined } from '@ant-design/icons'
import { BloccoComando, Drawer, IconaTipo, Pill, Sezione, useSchermoLargo } from '../ui/index.js'
import './coda.css'

// Quante voci per gruppo prima del bottone: le altre pesano meno, e in fila spingevano sotto i gruppi dopo.
const QUANTE = 6

// Una coda di cose da fare con accanto quella aperta: la stessa forma della home (a sinistra cosa c'e',
// a destra cosa succede e cosa fare), per i posti dove le voci non sono servizi. La usano Soldi e Porte.
//
// Una voce: { key, livello, etichetta, icona, nome, sotto, cifra, cifraSotto, quota (0-100, la barra
// sotto la cifra), cosa, perche, fare, comando, risorse: [{ id, meta }], link: { label, to | href } }.
export default function Coda({ gruppi = [], onVai, vuoto, t = (k) => k }) {
  const largo = useSchermoLargo('(min-width: 1101px)')
  const [scelta, setScelta] = useState(null)
  const [aperti, setAperti] = useState(() => new Set())
  const pieni = gruppi.filter((g) => g.voci.length > 0)
  const voci = pieni.flatMap((g) => g.voci)
  // Sullo schermo largo si parte dalla prima: e' la piu' grave, o quella che vale di piu'.
  const aperta = voci.find((v) => v.key === scelta) ?? (largo ? voci[0] ?? null : null)
  if (!voci.length) return vuoto ?? null
  const scheda = aperta && <Scheda key={aperta.key} v={aperta} onChiudi={largo ? null : () => setScelta(null)} onVai={onVai} t={t} />
  return (
    <div className="cd">
      <div className="cd-gruppi">
        {pieni.map((g) => (
          <Sezione key={g.key} titolo={g.titolo} sotto={g.sotto}>
            <ul className="cd-lista">
              {(aperti.has(g.key) || g.voci.length <= QUANTE + 1 ? g.voci : g.voci.slice(0, QUANTE)).map((v) => (
                <li key={v.key}>
                  <button type="button" className={`cd-voce cd-${v.livello}`} aria-pressed={aperta?.key === v.key} data-voce={v.key} onClick={() => setScelta(v.key)}>
                    <IconaTipo tipo={v.icona} livello={v.livello} />
                    <span className="cd-testo">
                      <b>{v.nome}</b>
                      <small>{v.sotto}</small>
                    </span>
                    {v.cifra ? (
                      <span className="cd-cifra">
                        {Number.isFinite(v.quota) && (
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
            {!aperti.has(g.key) && g.voci.length > QUANTE + 1 && (
              <button type="button" className="cd-altre" onClick={() => setAperti((p) => new Set(p).add(g.key))}>
                {g.altre?.(g.voci.slice(QUANTE)) ?? t('caso.altri', { n: g.voci.length - QUANTE })}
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
  const [tutte, setTutte] = useState(false)
  const risorse = tutte ? v.risorse ?? [] : (v.risorse ?? []).slice(0, 8)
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
          <h3>{t('svc.cosaSucede')}</h3>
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
        {risorse.length > 0 && (
          <section>
            <h3>{t('coda.risorse')}</h3>
            <ul className="cd-risorse">
              {risorse.map((r) => (
                <li key={r.id}>
                  <span className="ui-mono">{r.id}</span>
                  {r.meta && <small>{r.meta}</small>}
                </li>
              ))}
            </ul>
            {v.risorse.length > risorse.length && (
              <button type="button" className="ui-kbd" onClick={() => setTutte(true)}>
                {t('caso.altri', { n: v.risorse.length - risorse.length })}
              </button>
            )}
          </section>
        )}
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
