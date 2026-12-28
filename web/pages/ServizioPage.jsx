import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeftOutlined } from '@ant-design/icons'
import { Attesa, BloccoComando, ListaLink, Meter, NonLetto, Piega, Pill, Strisce, Verdetto, useSchermoLargo } from '../ui/index.js'
import { buildRecenti, comandoServizio, livelloServizio, ownerServizio, rangoLivello, teamServizio } from '../adattatori.js'
import { cambiatoPrima, casoDelServizio, righeCambiamenti, vociDi } from '../casi.js'
import { controlliDi, diChi, linkAltrove, pct, risorsaLeggibile, sloDi } from '../servizi.js'
import { FINESTRE, confronto, cronologia, finestraDa, indirizzoServizio, intervallo, quotaCorta, segniDi, serieDisegnate, trovaServizio, valoreCorto } from '../servizioVista.js'
import { detailTabs, fmtAgo } from '../format.js'
import { usePoll } from '../usePoll.js'
import ChiNeSoffre, { useDipendenze } from '../components/ChiNeSoffre.jsx'
import EsploraLog from '../components/EsploraLog.jsx'
import Istanze from '../components/Istanze.jsx'
import SchedaCaso from '../components/SchedaCaso.jsx'
import { fraseVoce } from '../components/CosaSuccede.jsx'
import { chiaveDi } from '../topoGraph.js'
import { tipoLabel } from '../components/tipoLabel.js'
import '../components/servizi.css'
import './servizio.css'

// La pagina di UN servizio. Una linea del tempo sola: cosa e' cambiato, quando ha girato, quanto lavora, quanti
// errori, quanto ci mette, quanto e' pieno, quanto scrive. Trascinando sulle strisce si sceglie un intervallo e
// i log qui sotto diventano quelli di quell'intervallo. Accanto, se c'e' un guaio, cosa succede e cosa fare.
//
// Ha un indirizzo suo (`/servizio/<ambiente>/<nome>`): si manda a un collega e si apre sulla stessa cosa.
export default function ServizioPage({ services = [], statusReady, statusError, casi = [], deploys, storico, refreshKey, onDrift, onRemove, t = (k) => k, lang }) {
  const { conto, nome } = useParams()
  const [query, setQuery] = useSearchParams()
  const navigate = useNavigate()
  const r = query.get('r')
  const s = useMemo(() => trovaServizio(services, { conto, nome, r }), [services, conto, nome, r])
  if (!s) {
    if (!statusReady) return statusError ? <NonLetto cosa="servizi" errore={statusError} t={t} /> : <Attesa />
    return <Verdetto forte={t('sv.nonTrovato', { nome })} dettaglio={t('sv.nonTrovatoSotto')} extra={<Indietro navigate={navigate} t={t} />} />
  }
  return (
    <Servizio
      key={`${conto}/${nome}/${s.resourceId ?? ''}`}
      {...{ s, services, casi, deploys, storico, refreshKey, onDrift, onRemove, query, setQuery, navigate, t, lang }}
    />
  )
}

// Indietro nella storia, quando si arriva da dentro: riporta alla lista com'era, coi suoi filtri.
function Indietro({ navigate, t }) {
  return (
    <button type="button" className="sv2-indietro" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/servizi'))}>
      <ArrowLeftOutlined aria-hidden="true" /> {t('sv.indietro')}
    </button>
  )
}

const chiave = (s, extra = {}) => {
  const q = new URLSearchParams({ service: s.name, ...extra })
  if (s.account?.key) q.set('account', s.account.key)
  if (s.resourceId) q.set('resourceId', s.resourceId)
  return q
}
const TONO_CORSA = { ok: 'ok', failed: 'crit', running: 'info' }

function Servizio({ s, services, casi, deploys, storico, refreshKey, onDrift, onRemove, query, setQuery, navigate, t, lang }) {
  const ore = finestraDa(query.get('ore'))
  const caso = casoDelServizio(casi, s)
  const suo = livelloServizio(s)
  const livello = caso && rangoLivello(caso.livello) < rangoLivello(suo) ? caso.livello : suo
  const problema = livello === 'crit' || livello === 'warn'
  const has = detailTabs(s)
  const cron = s.type === 'ecs-scheduled' || Boolean(s.checks?.runtime?.schedule)

  const [scelta, setScelta] = useState(null)
  const [corsa, setCorsa] = useState(null)
  const [soloErrori, setSoloErrori] = useState(query.get('log') === 'errori')
  const [istanza, setIstanza] = useState(null)
  const logRef = useRef(null)
  // Sul telefono grafici, log e scheda stanno chiusi sotto quello che c'e' da fare. Se non c'e' niente da fare
  // i grafici sono aperti: e' per quello che si e' aperta la pagina.
  const largo = useSchermoLargo()
  const [aperte, setAperte] = useState({ grafici: null, log: Boolean(query.get('log')) })
  const grafici = aperte.grafici ?? !problema
  const apre = (k) => (su) => setAperte((x) => ({ ...x, [k]: su }))
  const vaiAiLog = useCallback((errori) => {
    if (errori) setSoloErrori(true)
    setAperte((x) => ({ ...x, log: true }))
    requestAnimationFrame(() => logRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [])
  // Chi arriva da «leggi i log» trova i log, non deve cercarli in fondo alla pagina.
  useEffect(() => {
    if (query.get('log')) vaiAiLog(false)
    // Solo all'arrivo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const m = usePoll(`/api/servizio/metriche?${chiave(s, { ore, lang })}`, { intervalMs: ore === 1 ? 60_000 : 300_000 })
  const ev = usePoll(`/api/events?${chiave(s, { ore, lang })}`, { intervalMs: 300_000, enabled: has.events })
  const corse = usePoll(`/api/runs?cron=${encodeURIComponent(`${s.account?.key}/${s.name}`)}&minutes=${ore * 60}&limit=${MAX_CORSE}&lang=${lang}`, { intervalMs: 60_000, enabled: cron })
  const visto = useRef(refreshKey)
  useEffect(() => {
    if (visto.current === refreshKey) return
    visto.current = refreshKey
    m.refresh()
    if (has.events) ev.refresh()
    if (cron) corse.refresh()
  })

  const d = m.data?.ore === ore ? m.data : null
  const g = useMemo(() => d && { inizio: d.inizio, passoMs: d.passoMs, punti: d.punti }, [d])
  const righe = useMemo(() => (d ? [...d.pannelli.map((p) => strisciaDi(p, t, lang)), ...(d.log ? [strisciaLog(d.log, t, lang)] : [])] : []), [d, t, lang])

  const fine = g ? g.inizio + g.punti * g.passoMs : 0
  const segni = useMemo(() => (g ? segniDi(ev.data?.changes, { inizio: g.inizio }) : []), [ev.data, g])
  const ora = (ts) => new Date(ts).toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const togli = () => {
    setScelta(null)
    setCorsa(null)
  }

  const chiaveCron = `${s.account?.key}/${s.name}`
  const suoCron = (corse.data?.crons ?? []).find((c) => c.key === chiaveCron)
  const elencoCorse = suoCron?.runs ?? []
  // Un cron di cui le corse non si leggono (gli spazzini di servizio, per esempio) non ha la striscia:
  // «nessuna esecuzione» sarebbe falso.
  const corseLette = cron && (!corse.data || suoCron || corse.error)
  const corsie = [
    has.events && {
      k: 'modifiche',
      titolo: t('sv.modifiche'),
      numero: ev.data?.changesError ? null : ev.data ? segni.length ? `${segni.length}${ev.data.changesParziali ? '+' : ''}` : null : null,
      vuoto: ev.error || ev.data?.changesError ? t('sv.nonLette') : ev.data ? t(ev.data.changesParziali ? 'sv.modifiche.nessunaLetta' : 'sv.modifiche.nessuna') : '',
      segni: segni.map((x) => ({
        k: `${x.ts}${x.chi}`,
        da: Math.min(x.ts, fine),
        tono: x.tipo,
        linea: x.tipo === 'rilascio',
        testo: `${t(`sv.segno.${x.tipo}`)} · ${ora(x.ts)}${x.chi ? ` · ${x.chi}` : ''}\n${[...new Set(x.cosa)].join(', ')}`,
      })),
    },
    corseLette && {
      k: 'corse',
      titolo: t('sv.corse'),
      numero: corse.data ? contoCorse(elencoCorse, t) : null,
      vuoto: corse.error ? t('sv.nonLette') : corse.data ? t('sv.corse.nessuna') : '',
      segni: elencoCorse
        .filter((x) => !g || (x.endedAt ?? Date.now()) >= g.inizio)
        .map((x) => ({
          k: x.id,
          da: x.startedAt,
          a: x.endedAt ?? fine,
          tono: TONO_CORSA[x.outcome] ?? 'off',
          scelto: corsa?.id === x.id,
          testo: `${t(`sv.corsa.${TONO_CORSA[x.outcome] ?? 'off'}`)} · ${ora(x.startedAt)}${x.endedAt ? ` · ${valoreCorto(x.endedAt - x.startedAt, 'ms', lang)}` : ''}`,
          onScegli: () => {
            setScelta(null)
            setCorsa(corsa?.id === x.id ? null : { id: x.id, cron: chiaveCron, stream: x.stream, da: x.startedAt, a: x.endedAt })
          },
        })),
    },
  ].filter(Boolean)

  const voce = problema ? vociDi(caso, s)[0] : null
  const frase = voce ? fraseVoce(voce, t) : livello === 'off' ? t(s.overall === 'idle' ? 'sv.fermo' : 'sv.spento') : t('sv.aPosto')
  const link = linkAltrove(s, t)
  const periodo = (
    <div className="ui-seg" role="group" aria-label={t('sv.periodo')}>
      {FINESTRE.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={ore === o}
          onClick={() => {
            togli()
            setQuery(
              (q) => {
                if (o === 24) q.delete('ore')
                else q.set('ore', String(o))
                return q
              },
              { replace: true },
            )
          }}
        >
          {t(`sv.breve.${o}`)}
        </button>
      ))}
    </div>
  )

  return (
    <>
      <Verdetto
        livello={livello}
        forte={s.name}
        resto={<span className="sv2-frase">{frase}</span>}
        dettaglio={[s.account?.label, tipoLabel(s.type, t), s.region, teamServizio(s) ? t('home.team', { team: teamServizio(s) }) : t(`home.owner.${ownerServizio(s)}`)].filter(Boolean).join(' · ')}
      />
      <div className="sv2-barra">
        <Indietro navigate={navigate} t={t} />
        {largo && periodo}
      </div>

      <div className={`sv2 ${problema ? 'sv2-due' : ''}`} data-view="servizio">
        {problema && (
          <aside className={`ca ca-${livello} sv2-caso`} data-view="scheda">
            <div className="ca-corpo">
              <Problema {...{ s, caso, services, deploys, storico, navigate, t, lang }} onLog={() => vaiAiLog(true)} />
            </div>
          </aside>
        )}
        <div className="sv2-corpo">
          {m.error && !d && <div className="ui-readwarn">{t('sv.nonLetteMetriche', { errore: m.error })}</div>}
          {d?.avviso && <div className="ui-readwarn">{t('sv.nonLetteTutte', { errore: d.avviso })}</div>}
          {!largo && (grafici || aperte.log) && periodo}
          <Piega titolo={t('sv.grafici')} aperta={grafici} onAperta={apre('grafici')}>
            {!d && !m.error && <div className="sv2-attesa" role="status" aria-label={t('ui.arriva')} />}
            {g && (righe.length > 0 || corsie.length > 0) && (
              <>
                {righe.length > 0 ? null : <p className="ui-note">{t('sv.senzaMetriche', { tipo: tipoLabel(s.type, t) })}</p>}
                <Strisce
                  griglia={g}
                  righe={righe}
                  corsie={corsie}
                  scelta={corsa ? { da: corsa.da, a: corsa.a ?? fine } : scelta}
                  onScelta={(x) => {
                    setCorsa(null)
                    setScelta(x)
                    if (x) apre('log')(true)
                  }}
                  allinea={intervallo}
                  lang={lang}
                  etichetta={t('sv.strisce')}
                  vuoto={t('sv.nonLette')}
                />
                {has.logs && <p className="sv2-aiuto">{t('sv.aiuto')}</p>}
              </>
            )}
          </Piega>
          {has.logs && (
            <div ref={logRef} className="sv2-log">
              <Piega titolo={t('sv.log')} aperta={aperte.log} onAperta={apre('log')}>
                <EsploraLog
                  servizio={s}
                  ore={ore}
                  scelta={scelta}
                  corsa={corsa}
                  onTogli={togli}
                  ultima={d?.log?.ultima ?? null}
                  maiDaTempo={Boolean(d?.log && !d.log.nonLetta && d.log.totale === 0 && !d.log.ultima)}
                  aggiorna={refreshKey}
                  soloErrori={soloErrori}
                  onSoloErrori={setSoloErrori}
                  istanza={istanza}
                  onIstanza={setIstanza}
                  t={t}
                  lang={lang}
                />
              </Piega>
            </div>
          )}
          {has.instances && (
            <Piega titolo={t('sv.istanze')}>
              <Istanze
                servizio={s}
                aggiorna={refreshKey}
                onLog={(id) => {
                  setIstanza(id)
                  vaiAiLog(false)
                }}
                t={t}
                lang={lang}
              />
            </Piega>
          )}
          {has.events && ev.data && <Successo dati={ev.data} t={t} lang={lang} ora={ora} />}
          <Piega titolo={t('sv.scheda')}>
            <Dettagli {...{ s, link, has, livello, navigate, onDrift, onRemove, services, problema, t, lang }} />
          </Piega>
        </div>
      </div>
    </>
  )
}

// Il server ne da' cinquanta al massimo: un cron che gira ogni cinque minuti ne ha di piu', e si dice.
const MAX_CORSE = 50
const contoCorse = (corse, t) => {
  const ko = corse.filter((c) => c.outcome === 'failed').length
  if (corse.length >= MAX_CORSE) return t('sv.corse.ultime', { n: corse.length, ko })
  return corse.length ? (ko ? t('sv.corse.fallite', { n: corse.length, ko }) : t('sv.corse.tutte', { n: corse.length })) : null
}

// Un pannello del server come striscia: numero, confronto col periodo prima, colori delle serie.
function strisciaDi(p, t, lang) {
  const c = confronto(p)
  const formato = (v) => valoreCorto(v, p.unita, lang)
  const conto = p.serie.every((x) => x.conta)
  const parti = []
  if (p.quota != null && p.valore > 0) parti.push(t('sv.quota', { q: quotaCorta(p.quota, lang) }))
  if (c?.verso === 'nuovo') parti.push(t('sv.c.nuovo'))
  else if (c?.verso === 'uguale') parti.push(t('sv.c.uguale'))
  else if (c) parti.push(c.volte ? t('sv.c.volte', { n: valoreCorto(c.volte, 'n', lang) }) : t(`sv.c.${c.verso}`, { n: c.pct }))
  return {
    k: p.k,
    titolo: t(`sv.p.${p.k}`),
    serie: serieDisegnate(p),
    nomi: Object.fromEntries(p.serie.map((x) => [x.k, t(`sv.s.${x.k}`)])),
    guida: p.guida,
    ferma: p.serie.every((x) => !x.nonLetta && x.valori.every((v) => !v)) && conto,
    somma: conto && p.k === 'errori',
    formato,
    numero: formato(p.valore),
    sotto: parti.join(' · ') || null,
    tono: c?.peggio ? 'warn' : null,
    massimoFisso: p.unita === 'pct' && p.k !== 'quotaErrori' && Math.max(...p.serie.flatMap((x) => x.valori.map((v) => v ?? 0))) > 40 ? 100 : null,
  }
}

const strisciaLog = (l, t, lang) => ({
  k: 'log',
  titolo: t('sv.p.log'),
  serie: [{ k: 'righe', forma: 'barre', colore: 'var(--chart-neutro)', valori: l.righe, nonLetta: l.nonLetta }],
  nomi: {},
  guida: 'righe',
  ferma: !l.nonLetta && l.totale === 0,
  formato: (v) => valoreCorto(v, 'n', lang),
  numero: valoreCorto(l.totale, 'n', lang),
  sotto: l.totale === 0 ? (l.ultima ? t('sv.log.ultima', { quando: fmtAgo(l.ultima.da, t) }) : t('sv.log.maiUltimamente')) : null,
})

function Problema({ s, caso, services, deploys, storico, navigate, onLog, t, lang }) {
  const edges = useDipendenze(true, lang)
  const cambiamenti = useMemo(() => (caso ? righeCambiamenti({ build: buildRecenti(deploys ?? {}, { ore: 24 }), storico }) : []), [caso, deploys, storico])
  return (
    <SchedaCaso
      caso={caso}
      servizio={s}
      services={services}
      edges={edges}
      prima={cambiatoPrima({ caso, cambiamenti, services, edges: edges || null })}
      onVai={navigate}
      onLog={onLog}
      onServizio={(x) => navigate(indirizzoServizio(x, { tra: services }))}
      t={t}
      lang={lang}
    />
  )
}

function Successo({ dati, t, ora }) {
  const voci = cronologia(dati)
  const [tutte, setTutte] = useState(false)
  const errori = [dati.error, dati.changesError].filter(Boolean)
  if (!voci.length && !errori.length) return null
  return (
    <Piega titolo={t('sv.successo')} conto={voci.length || null}>
      <section className="sv2-parte" data-view="successo">
        <h2>{t('sv.successo')}</h2>
        {errori.map((e) => (
          <div key={e} className="ui-readwarn">
            {e}
          </div>
        ))}
        <ol className="sv2-storia">
          {voci.slice(0, tutte ? undefined : 8).map((v, i) => (
            <li key={`${v.ts}${i}`}>
              <time>{ora(v.ts)}</time>
              <i className={`gx-e-${v.tipo === 'evento' ? 'off' : v.tipo}`} aria-hidden="true" />
              <span>
                {v.tipo !== 'evento' && <b>{t(`sv.segno.${v.tipo}`)}</b>} <span className={v.tipo === 'evento' ? undefined : 'ui-mono'}>{v.testo}</span>
                {(v.chi || v.errore) && <small> {[v.chi, v.errore].filter(Boolean).join(' · ')}</small>}
              </span>
            </li>
          ))}
        </ol>
        {voci.length > 8 && !tutte && (
          <button type="button" className="el-testo" onClick={() => setTutte(true)}>
            {t('sv.successo.tutte', { n: voci.length })}
          </button>
        )}
      </section>
    </Piega>
  )
}

// Quello che serve di rado: controlli uno per uno, obiettivo, di chi e', link, comandi.
function Dettagli({ s, link, has, livello, navigate, onDrift, onRemove, services, problema, t, lang }) {
  const [togli, setTogli] = useState(false)
  const edges = useDipendenze(!problema, lang)
  const controlli = controlliDi(s)
  const slo = sloDi(s)
  const chi = diChi(s)
  const comando = problema ? (s.cause && s.checks?.[s.cause]?.comando) || comandoServizio(s) : null
  const kv = [
    s.checks?.runtime?.nextRunLabel && [t('svc.kv.prossima'), s.checks.runtime.nextRunLabel],
    risorsaLeggibile(s.resourceId) && [t('svc.kv.risorsa'), risorsaLeggibile(s.resourceId)],
    chi?.team && [t('svc.kv.team'), chi.team],
    chi?.slack && [t('svc.kv.canale'), chi.slack],
    chi?.runbook && [
      t('svc.kv.runbook'),
      /^https?:\/\//.test(chi.runbook) ? (
        <a href={chi.runbook} target="_blank" rel="noopener noreferrer">
          {chi.runbook}
        </a>
      ) : (
        chi.runbook
      ),
    ],
  ].filter(Boolean)
  return (
    <section className="sv2-parte sv2-dettagli" data-view="dettagli">
      <h2>{t('sv.scheda')}</h2>
      <div className="sv2-carte">
        {controlli.length > 0 && (
          <div>
            <h3>{t('svc.controlli')}</h3>
            <ul className="sv2-controlli">
              {controlli.map((c) => (
                <li key={c.chiave} title={t(`svc.ckSpiega.${c.chiave}`)}>
                  <Pill livello={c.livello}>{c.livello === 'off' ? t('svc.nd') : t(`home.liv.${c.livello}`)}</Pill>
                  <span>
                    <b>{t(`svc.ck.${c.chiave}`)}</b>
                    {c.testo && <small>{c.testo}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div>
          {!problema && <ChiNeSoffre servizio={s} services={services} edges={edges} onServizio={(x) => navigate(indirizzoServizio(x, { tra: services }))} t={t} />}
          {slo && (
            <>
              <h3>{t('svc.disponibilita')}</h3>
              <p>
                {t('svc.slo.obiettivo', { pct: pct(slo.obiettivo, lang, 2) })}
                {slo.rimasto != null && <b className={`ui-t-${slo.livello}`}> {slo.sforato ? t('svc.slo.finito') : t('svc.slo.rimasto', { n: slo.rimasto })}</b>}
              </p>
              {slo.rimasto != null && <Meter valore={slo.rimasto} livello={slo.livello} />}
            </>
          )}
          {kv.length > 0 && (
            <dl className="sv-kv">
              {kv.map(([k, v]) => (
                <div key={k} className="sv2-kv">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div>
          {link.length > 0 && (
            <>
              <h3>{t('svc.altrove')}</h3>
              <ListaLink link={link} />
            </>
          )}
          {comando && (
            <>
              <h3>{t('svc.comando')}</h3>
              <BloccoComando comando={comando} t={t} />
            </>
          )}
          <div className="sv-azioni">
            {has.deploy && (
              <button type="button" className="ui-kbd" onClick={() => navigate(`/deploy?service=${encodeURIComponent(s.name)}`)}>
                {t('svc.az.deploy')}
              </button>
            )}
            <button type="button" className="ui-kbd" onClick={() => navigate(`/topologia?s=${encodeURIComponent(chiaveDi(s))}`)}>
              {t('svc.az.dipende')}
            </button>
            {onDrift && s.checks?.drift && (
              <button type="button" className="ui-kbd" onClick={onDrift}>
                {t('svc.az.terraform')}
              </button>
            )}
            {/* Togliere dalla lista chiede conferma con un secondo clic sullo stesso bottone. */}
            {onRemove && (
              <button type="button" className="ui-kbd" onClick={() => (togli ? onRemove(s) : setTogli(true))} onBlur={() => setTogli(false)}>
                {togli ? t('svc.az.togliConferma') : t('svc.az.togli')}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
