import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { NonLetto, Tabs, Verdetto, useSchermoLargo } from '../ui/index.js'
import Striscia from '../components/Striscia.jsx'
import { corsieDelTempo } from '../tempo.js'
import { storicoPer } from '../adattatori.js'
import { accorciaDalCentro } from '../rilasci.js'
import { leggi } from './spesaKit.js'
import './tempo.css'

// Il posto «Tempo»: tutto quello che si e' mosso nelle ultime 24 ore, una riga per servizio e per cron,
// sulla stessa scala. In cima lo stato della flotta: si vede a occhio cosa e' successo subito prima che
// diventasse rosso. Deploy e Cron restano accanto per i dettagli.
const ORE = 24
const QUANTE = 30
const FILTRI = ['tutto', 'falliti', 'deploy', 'cron']

export default function TempoPage({ deploys = null, deploysErrore = null, storico = null, accountFilter = [], refreshKey, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [corse, setCorse] = useState(null)
  const largo = useSchermoLargo('(min-width: 861px)')
  const [tutte, setTutte] = useState(false)
  const [cerca, setCerca] = useState('')

  useEffect(() => {
    let vivo = true
    leggi(`/api/runs?minutes=1440&lang=${lang ?? ''}`).then((r) => vivo && setCorse(r))
    return () => {
      vivo = false
    }
  }, [lang, refreshKey])

  const { da, now, fino, corsie } = useMemo(
    () => corsieDelTempo({ deploys: deploys ?? {}, crons: corse?.dati?.crons ?? [], accountFilter, ore: ORE, avanti: 3, perCron: corse?.dati?.perCron }),
    [deploys, corse, accountFilter],
  )
  const passa = { tutto: () => true, falliti: (c) => c.falliti > 0, deploy: (c) => c.tipo === 'deploy', cron: (c) => c.tipo === 'cron' }
  const filtro = FILTRI.includes(params.get('mostra')) ? params.get('mostra') : 'tutto'
  const q = cerca.trim().toLowerCase()
  const viste = corsie.filter(passa[filtro]).filter((c) => !q || c.nome.toLowerCase().includes(q))
  const mostrate = tutte ? viste : viste.slice(0, QUANTE)

  const secchi = storicoPer(storico, accountFilter)?.secchi ?? []
  const passo = (ORE * 3_600_000) / (secchi.length || 1)
  const stato = secchi.map((f, i) => ({ da: da + i * passo, a: da + (i + 1) * passo, livello: f?.livello ?? 'off', motivi: f?.motivi ?? [] }))

  const apri = (c) => navigate(c.tipo === 'cron' ? `/cron?cron=${encodeURIComponent(c.cron)}` : `/deploy?service=${encodeURIComponent(c.nome)}`)
  const righe = [
    ...(stato.length && !q ? [{ key: 'stato', nome: <b className="st-titolo">{t('tempo.flotta')}</b>, stato }] : []),
    ...mostrate.map((c) => ({
      ...c,
      dati: c.tipo === 'cron' ? { 'data-cron': c.nome } : { 'data-build': c.nome },
      nome: (
        <button type="button" onClick={() => apri(c)} title={c.nome}>
          <span>{accorciaDalCentro(c.nome, 32)}</span>
          <small>{[t(c.tipo === 'cron' ? 'striscia.cron' : 'tempo.rilascio'), c.accountLabel].filter(Boolean).join(' · ')}</small>
        </button>
      ),
    })),
  ]

  const rotte = corsie.filter((c) => c.rotta).length
  const ripresi = corsie.filter((c) => c.falliti > 0 && !c.rotta).length
  const mosse = corsie.reduce((n, c) => n + c.eventi.filter((e) => !e.futuro).length, 0)
  // Un rilascio non letto si aspetta solo finche' la lettura e' in volo: se e' caduta la pagina mostra
  // quello che ha e lo dice.
  const pronta = Boolean((deploys || deploysErrore) && corse)
  const muta = !deploys && deploysErrore && corse?.errore
  const verdetto = !pronta
    ? { resto: t('tempo.v.attesa') }
    : rotte
      ? { livello: 'crit', forte: t('tempo.v.rotte', { n: rotte }), resto: ripresi ? t('tempo.v.eRipresi', { n: ripresi }) : null }
      : corse.errore || deploysErrore
        ? { livello: 'warn', forte: t(corse.errore ? 'tempo.v.cronNonLetti' : 'nonLetto.deploy') }
        : { livello: 'ok', forte: t(mosse ? 'tempo.v.bene' : 'tempo.v.fermo'), resto: ripresi ? t('tempo.v.eRipresi', { n: ripresi }) : null }

  if (muta)
    return (
      <div className="sp-col">
        <NonLetto cosa="tempo" errore={corse.errore} t={t} />
      </div>
    )

  return (
    <div className="sp-col">
      <Verdetto {...verdetto} dettaglio={mosse ? t('tempo.v.dettaglio', { n: mosse, m: corsie.length }) : null} />
      {corse?.errore && <div className="ui-readwarn">{t('tempo.erroreCron', { e: corse.errore })}</div>}
      <div className="st-comandi">
        <Tabs
          voci={FILTRI.map((k) => ({ key: k, label: t(`tempo.f.${k}`), n: corsie.filter(passa[k]).length }))}
          attiva={filtro}
          onCambia={(k) => {
            setTutte(false)
            setParams(k === 'tutto' ? {} : { mostra: k }, { replace: true })
          }}
        />
        <input type="search" className="ui-campo" placeholder={t('tempo.cerca')} aria-label={t('tempo.cerca')} value={cerca} onChange={(e) => setCerca(e.target.value)} />
      </div>
      <Striscia className="st-larga" stretto={!largo} da={da} now={now} fino={fino} corsie={righe} onSegno={(g, c) => apri(c)} t={t} />
      {pronta && viste.length === 0 && <p className="ui-note">{t('tempo.vuoto')}</p>}
      {viste.length > mostrate.length && (
        <button type="button" className="ui-kbd st-altre" onClick={() => setTutte(true)}>
          {t('tempo.altre', { n: viste.length - mostrate.length })}
        </button>
      )}
      <ul className="st-legenda">
        {['ok', 'crit', 'info', 'off', 'futuro'].map((l) => (
          <li key={l}>
            <i className={`st-segno st-${l}`} /> {t(l === 'futuro' ? 'striscia.previsto' : `striscia.${l}`)}
          </li>
        ))}
        {corsie.some((c) => c.lettaDa) && (
          <li>
            <i className="st-nonletto" /> {t('tempo.nonLetto', { n: corse?.dati?.perCron })}
          </li>
        )}
        <li>{t('tempo.numero')}</li>
      </ul>
    </div>
  )
}
