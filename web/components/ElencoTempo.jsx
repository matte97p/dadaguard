import { useState } from 'react'
import { RightOutlined } from '@ant-design/icons'
import { IconaTipo } from '../ui/index.js'
import { fmtMs } from '../format.js'
import { cosaEvento, durataEvento, gruppiTempo, inOrdine, quandoBreve, quota, segniRiga, tacche } from '../elencoTempo.js'
import './elencotempo.css'

const locale = (lang) => (lang === 'it' ? 'it-IT' : 'en-GB')
const ICONA = { deploy: 'deploy', cron: 'cron', porta: 'waf' }

const orario = (ts, lang, conGiorno) => new Date(ts).toLocaleString(locale(lang), { ...(conGiorno ? { day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' })

// I segni di una riga. Il mouse ne apre uno preciso; da tastiera ci si arriva dal pannello, che li elenca tutti: sessanta
// fermate di Tab per riga non le vuole nessuno.
function Pista({ v, asse, onSegno, t, lang }) {
  const { da, fino, now } = asse
  const segni = segniRiga(v, asse)
  return (
    <span className="tl-pista" aria-hidden="true">
      {v.lettaDa && <i className="tl-nonletto" style={{ left: 0, width: `${quota(v.lettaDa, da, fino)}%` }} title={t('striscia.nonLetto')} />}
      {segni.map((g) => (
        <i
          key={g.k}
          className={`tl-segno ${g.futuro ? 'tl-poi' : `tl-s-${g.livello}`}${g.aMano ? ' tl-mano' : ''}`}
          style={{ left: `${quota(g.da, da, fino)}%`, width: `calc(${quota(g.a, da, fino) - quota(g.da, da, fino)}% - 1px)` }}
          title={[orario(g.t, lang, asse.ore > 24), t(g.futuro ? 'striscia.previsto' : `tl.segno.${g.livello}`), g.n > 1 ? t('tl.segno.n', { n: g.n }) : null].filter(Boolean).join(' · ')}
          onClick={g.id ? () => onSegno(v, g.id) : undefined}
        />
      ))}
      <i className="tl-adesso" style={{ left: `${quota(now, da, fino)}%` }} />
    </span>
  )
}

function Asse({ asse, t, lang }) {
  const { da, fino, now, ore } = asse
  const lontane = tacche(asse).filter((x) => Math.abs(quota(x, da, fino) - quota(now, da, fino)) > 9 && quota(x, da, fino) > 3)
  return (
    <span className="tl-asse" aria-hidden="true">
      {lontane.map((x) => (
        <i key={x} style={{ left: `${quota(x, da, fino)}%` }}>
          {ore > 24 ? new Date(x).toLocaleDateString(locale(lang), ore > 168 ? { day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric' }) : orario(x, lang)}
        </i>
      ))}
      <i className="tl-asse-ora" style={{ left: `${quota(now, da, fino)}%` }}>
        {t('rilasci.adesso')}
      </i>
    </span>
  )
}

function Riga({ v, asse, scelta, onApri, t, lang }) {
  // Le ancore del video demo.
  const dati = v.tipo === 'cron' ? { 'data-cron': v.nome } : { 'data-build': v.nome }
  return (
    <div className={`tl-riga tl-${v.gruppo}${scelta ? ' tl-scelta' : ''}`} {...dati}>
      <span className="tl-nome">
        <IconaTipo tipo={ICONA[v.tipo]} />
        <span>
          <button type="button" className="tl-apri" aria-expanded={scelta} onClick={() => onApri(v, v.evento)}>
            {v.titolo}
          </button>
          <small title={v.sotto}>{v.sotto}</small>
        </span>
      </span>
      <span className="tl-cosa">
        <b>{v.cosa}</b>
        {v.quota != null ? (
          <span className="tl-quota">
            <i className={v.quota > 1 ? 'tl-oltre' : undefined} style={{ width: `${Math.min(100, v.quota * 100)}%` }} />
          </span>
        ) : null}
        {v.hint && <span>{v.hint}</span>}
      </span>
      <Pista v={v} asse={asse} onSegno={onApri} t={t} lang={lang} />
      <span className="tl-quando">
        <b>{v.quando ? quandoBreve(v.quando, t, asse.now) : '-'}</b>
        {v.prossima && <small>{t('tl.prossima', { ora: orario(v.prossima, lang, v.prossima - asse.now > 86_400_000) })}</small>}
      </span>
      <RightOutlined className="tl-freccia" aria-hidden="true" />
    </div>
  )
}

function PerNome({ voci, asse, scelta, onApri, t, lang }) {
  const [aperti, setAperti] = useState([])
  return (
    <>
      <div className="tl-testa">
        <span>{t('tl.col.nome')}</span>
        <span>{t('tl.col.cosa')}</span>
        <Asse asse={asse} t={t} lang={lang} />
        <span className="tl-dx">{t('tl.col.quando')}</span>
        <span />
      </div>
      {gruppiTempo(voci, { aperti }).map((g) => (
        <section key={g.k} data-gruppo={g.k}>
          <h2 className={`tl-gruppo tl-${g.k}`}>
            {t(`tl.gruppo.${g.k}`)} <span>{g.n}</span>
          </h2>
          {g.righe.map((v) => (
            <Riga key={v.key} v={v} asse={asse} scelta={scelta === v.key} onApri={onApri} t={t} lang={lang} />
          ))}
          {g.altre > 0 && (
            <button type="button" className="tl-altre" onClick={() => setAperti((x) => [...x, g.k])}>
              {t('sl.altri', { n: g.altre })}
            </button>
          )}
        </section>
      ))}
    </>
  )
}

const PASSO = 60
function PerOra({ voci, mostra, asse, onApri, t, lang }) {
  const [quanti, setQuanti] = useState(PASSO)
  const eventi = inOrdine(voci, { mostra, da: asse.da })
  const giorno = (ts) => new Date(ts).toLocaleDateString(locale(lang), { weekday: 'long', day: 'numeric', month: 'long' })
  const perGiorno = Map.groupBy(eventi.slice(0, quanti), ({ e }) => giorno(e.t))
  if (!eventi.length) return <p className="ui-vuoto">{t('tempo.vuoto')}</p>
  return (
    <>
      {[...perGiorno].map(([g, righe]) => (
        <section key={g}>
          <h2 className="tl-gruppo tl-giorno">{g}</h2>
          {righe.map(({ v, e }) => {
            const { cosa, hint } = cosaEvento(e, t)
            const d = durataEvento(e, asse.now)
            return (
              <button key={`${v.key}${e.reaper ? 'r' : ''}${e.id}`} type="button" className={`tl-evento tl-${e.livello}`} onClick={() => onApri(v, e.reaper ? v.evento : e.id)}>
                <span className="tl-ora">{orario(e.t, lang)}</span>
                <span className={`tl-punto tl-s-${e.livello}`} aria-hidden="true" />
                <span className="tl-evento-nome">
                  <b>
                    {v.titolo}
                  </b>
                  <small>{[v.accountLabel, e.reaper ? t('rilasci.cron.kv.reaper') : null].filter(Boolean).join(' · ')}</small>
                </span>
                <span className="tl-cosa">
                  <b>{cosa}</b>
                  {hint && <span>{hint}</span>}
                </span>
                <span className="tl-dx tl-durata">{d != null ? fmtMs(d) : ''}</span>
                <RightOutlined className="tl-freccia" aria-hidden="true" />
              </button>
            )
          })}
        </section>
      ))}
      {eventi.length > quanti && (
        <button type="button" className="tl-altre" onClick={() => setQuanti((n) => n + PASSO * 2)}>
          {t('sl.altri', { n: eventi.length - quanti })}
        </button>
      )}
    </>
  )
}

function Legenda({ voci, perCron, t }) {
  return (
    <ul className="tl-legenda">
      {['ok', 'crit', 'warn', 'info'].map((l) => (
        <li key={l}>
          <i className={`tl-segno tl-s-${l}`} /> {t(`tl.segno.${l}`)}
        </li>
      ))}
      {voci.some((v) => v.segniPoi?.length) && (
        <li>
          <i className="tl-segno tl-poi" /> {t('striscia.previsto')}
        </li>
      )}
      {voci.some((v) => v.lettaDa) && (
        <li>
          <i className="tl-nonletto" /> {t('tempo.nonLetto', { n: perCron })}
        </li>
      )}
    </ul>
  )
}

// Una riga per servizio e per cron, divisa per gravita', con la linea del tempo dentro. Oppure un evento per riga.
export default function ElencoTempo({ voci, mostra, inOraDiTempo = false, asse, scelta, onApri, perCron, vuoto, t, lang }) {
  if (!voci.length) return <div className="tl"><p className="ui-vuoto">{vuoto}</p></div>
  if (inOraDiTempo) return <div className="tl" data-view="tempo"><PerOra {...{ voci, mostra, asse, onApri, t, lang }} /></div>
  return (
    <>
      <div className="tl" data-view="tempo">
        <PerNome {...{ voci, asse, scelta, onApri, t, lang }} />
      </div>
      <Legenda voci={voci} perCron={perCron} t={t} />
    </>
  )
}
