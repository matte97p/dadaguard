import { useEffect, useRef, useState } from 'react'
import {
  ApartmentOutlined,
  ClockCircleOutlined,
  HomeOutlined,
  LockOutlined,
  MoonOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SunOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import { Dada, Dot } from '../ui/index.js'
import { rangoLivello } from '../adattatori.js'

// La testata: sopra i cinque posti, sotto le viste del posto aperto e l'ambiente. La seconda riga
// prende la tinta del verdetto della pagina (ui.css, `:has`), e con la fascia fa un blocco solo: il
// colore dello stato arriva fino in cima allo schermo.
//
// Il numero accanto a un posto e' quante cose chiedono attenzione li' dentro: dice DOVE andare senza
// aprire tutto. Zero non si scrive, perche' uno «0» rosso si legge come un allarme.
const ICONE = { now: HomeOutlined, mappa: ApartmentOutlined, tempo: ClockCircleOutlined, soldi: WalletOutlined, accessi: LockOutlined }

const ALCUNI = '__alcuni__'
const peggiore = (ambienti) => ambienti.reduce((p, a) => (rangoLivello(a.livello) < rangoLivello(p) ? a.livello : p), 'off')

export default function Testata({
  posti = [],
  posto,
  vista,
  onVai,
  ambienti = [],
  ambiente,
  // Account scelti che non fanno un ambiente intero (dalla tendina di Servizi): nessuna pillola premuta.
  parziale = false,
  onAmbiente,
  // La pagina non si divide per ambiente: la scelta resta in vista, spenta, e dice che i dati sono di tutti.
  soloTutti = false,
  onCerca,
  aggiornato,
  inCorso,
  onAggiorna,
  email,
  dark,
  onDark,
  lang,
  onLang,
  salute,
  onSalute,
  azioni = [],
  t = (k) => k,
}) {
  const aperto = posti.find((p) => p.key === posto)
  // Sul telefono la fila delle viste scorre: quella aperta deve vedersi, non restare fuori dal bordo.
  const voci = useRef(null)
  useEffect(() => {
    const fila = voci.current
    const qui = fila?.querySelector('[aria-current="page"]')
    if (qui) fila.scrollLeft = qui.offsetLeft - fila.offsetLeft - 16
  }, [vista])
  return (
    <header className="ui-testata">
      <div className="ui-barra">
        <button type="button" className="ui-logo" onClick={() => onVai(posti[0]?.viste[0])} title={t('app.subtitle')}>
          <Dada taglio="muso" />
          <span>Dadaguard</span>
        </button>
        <nav className="ui-posti" aria-label={t('shell.sezioni')}>
          {posti.map((p) => {
            const Icona = ICONE[p.key]
            return (
              <button key={p.key} type="button" data-posto={p.key} data-nav={p.viste[0].to} aria-current={p.key === posto ? 'page' : undefined} onClick={() => onVai(p.viste[0])}>
                {Icona && <Icona aria-hidden="true" />}
                <span>{t(`posto.${p.key}`)}</span>
                {p.n > 0 && <b className={`ui-n ${p.livello === 'warn' ? 'ui-warn' : ''}`}>{p.n}</b>}
              </button>
            )
          })}
        </nav>
        {/* Sul telefono l'ambiente e' una tendina sola: la fila di pillole costava una riga a ogni pagina. */}
        {onAmbiente && (
          <label className="ui-env-tel">
            <Dot livello={(soloTutti ? null : ambienti.find((a) => a.key === ambiente)?.livello) ?? peggiore(ambienti)} />
            <select value={soloTutti ? '' : parziale ? ALCUNI : (ambiente ?? '')} disabled={soloTutti} title={soloTutti ? t('shell.soloTutti') : undefined} aria-label={t('shell.ambiente')} onChange={(e) => onAmbiente(e.target.value || null)}>
              <option value="">{t('shell.tuttiAmbienti')}</option>
              {parziale && (
                <option value={ALCUNI} disabled>
                  {t('shell.alcuni')}
                </option>
              )}
              {ambienti.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="ui-cerca" data-view="cerca" aria-label={t('shell.cerca')} onClick={onCerca}>
          <SearchOutlined aria-hidden="true" />
          <span>{t('shell.cerca')}</span>
          <kbd>⌘K</kbd>
        </button>
        <Preferenze {...{ email, dark, onDark, lang, onLang, salute, onSalute, onAggiorna, azioni, t }} />
      </div>
      <div className="ui-viste">
        <nav ref={voci} className="ui-viste-voci" aria-label={aperto ? t(`posto.${aperto.key}`) : undefined}>
          {/* Una vista sola non e' una scelta: il bottone sarebbe decorazione. */}
          {(aperto?.viste.length > 1 ? aperto.viste : []).map((v) => (
            <button key={v.key} type="button" data-nav={v.to} data-vista={v.key} aria-current={v.key === vista ? 'page' : undefined} onClick={() => onVai(v)}>
              {t(`vista.${v.key}`)}
            </button>
          ))}
        </nav>
        {onAmbiente && soloTutti && (
          <div className="ui-envs" role="group" aria-label={t('shell.ambiente')}>
            <button type="button" className="ui-env" aria-pressed="true" disabled title={t('shell.soloTutti')}>
              <Dot livello={peggiore(ambienti)} />
              {t('shell.tuttiAmbienti')}
            </button>
          </div>
        )}
        {onAmbiente && !soloTutti && (
          <div className="ui-envs" role="group" aria-label={t('shell.ambiente')}>
            <button type="button" className="ui-env" aria-pressed={ambiente == null && !parziale} onClick={() => onAmbiente(null)}>
              <Dot livello={peggiore(ambienti)} />
              {t('shell.tutti')}
            </button>
            {ambienti.map((a) => (
              <button key={a.key} type="button" className="ui-env" aria-pressed={ambiente === a.key} onClick={() => onAmbiente(a.key)}>
                <Dot livello={a.livello} />
                {a.label}
              </button>
            ))}
          </div>
        )}
        <Freschezza aggiornato={aggiornato} inCorso={inCorso} onAggiorna={onAggiorna} t={t} />
      </div>
    </header>
  )
}

// Quello che si tocca una volta e poi basta: tema, lingua, connessione agli account, azioni locali.
function Preferenze({ email, dark, onDark, lang, onLang, salute, onSalute, onAggiorna, azioni, t }) {
  const [aperto, setAperto] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!aperto) return undefined
    const fuori = (e) => !ref.current?.contains(e.target) && setAperto(false)
    const esc = (e) => e.key === 'Escape' && setAperto(false)
    document.addEventListener('pointerdown', fuori)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', fuori)
      window.removeEventListener('keydown', esc)
    }
  }, [aperto])
  const chiudiE = (fn) => () => {
    setAperto(false)
    fn?.()
  }
  return (
    <div className="ui-pref" ref={ref}>
      <button type="button" className="ui-pref-btn" data-view="preferenze" aria-expanded={aperto} aria-label={t('shell.preferenze')} title={t('shell.preferenze')} onClick={() => setAperto((v) => !v)}>
        <SettingOutlined />
        {salute === 'down' && <Dot livello="crit" />}
      </button>
      {aperto && (
        <div className="ui-pref-menu">
          {email && <p className="ui-pref-io">{email}</p>}
          <button type="button" className="ui-pref-aggiorna" onClick={chiudiE(onAggiorna)}>
            <ReloadOutlined />
            {t('btn.refresh')}
          </button>
          <button type="button" onClick={chiudiE(onDark)}>
            {dark ? <SunOutlined /> : <MoonOutlined />}
            {dark ? t('btn.themeLight') : t('btn.themeDark')}
          </button>
          <button type="button" onClick={chiudiE(() => onLang(lang === 'it' ? 'en' : 'it'))}>
            <span className="ui-pref-sigla">{lang === 'it' ? 'EN' : 'IT'}</span>
            {lang === 'it' ? 'English' : 'Italiano'}
          </button>
          <button type="button" onClick={chiudiE(onSalute)}>
            <Dot livello={salute === 'up' ? 'ok' : salute === 'down' ? 'crit' : 'off'} />
            {t('health.title')}
          </button>
          {azioni.map((a) => (
            <button key={a.key} type="button" title={a.title} onClick={chiudiE(a.onClick)}>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// «aggiornato 12 s fa», che scorre da solo. E' anche il bottone per aggiornare: chi guarda l'eta' dei
// dati e la trova vecchia vuole rinfrescarli, e il gesto naturale e' cliccare proprio li'.
function Freschezza({ aggiornato, inCorso, onAggiorna, t }) {
  const [, forza] = useState(0)
  useEffect(() => {
    const id = setInterval(() => forza((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])
  let testo = t(inCorso ? 'poll.updating' : 'poll.mai')
  if (!inCorso && aggiornato) {
    const s = Math.max(0, Math.round((Date.now() - aggiornato) / 1000))
    testo = s < 5 ? t('poll.justNow') : s < 60 ? t('poll.secAgo', { s }) : t('poll.minAgo', { m: Math.floor(s / 60) })
  }
  return (
    <button type="button" className="ui-fresh" onClick={onAggiorna} title={t('btn.refresh')}>
      <Dot livello={inCorso ? 'info' : aggiornato ? 'ok' : 'off'} />
      {testo}
    </button>
  )
}
