import { useEffect, useMemo, useState } from 'react'
import { ExportOutlined } from '@ant-design/icons'
import { Drawer, ListaLink, Pill, Rimedio } from '../ui/index.js'
import { LogLines } from '../logline.jsx'
import { usePoll } from '../usePoll.js'
import { durata, fmtMs } from '../format.js'
import { FAILED_STATUSES, isManualRestart } from '../deployKinds.js'
import { comandoCron, durataTipica, linkBuild, linkCron, motivoCorsa } from '../rilasci.js'
import { statoReaper } from '../../shared/cron.js'
import { etichettaCodice } from '../../shared/codice.js'
import { chiBuild, cosaEvento, durataEvento, fasePerBene, quandoBreve, tipoCron, voceCron } from '../elencoTempo.js'
import './dettagliotempo.css'

// Il pannello di una riga di «Tempo»: come sta, cosa fare, le ultime volte una per una, e di quella scelta i fatti,
// le fasi (rilascio) o i log (cron). Lo stesso per tutti: la domanda e' la stessa.
const QUANTI = 6
// Una corsa viva si rilegge da se': chiedere di premere «Aggiorna» ogni dieci secondi non e' guardare un job che gira.
const DAL_VIVO = 10_000

const livelloFase = (s) => (s === 'SUCCEEDED' ? 'ok' : s === 'IN_PROGRESS' ? 'info' : FAILED_STATUSES.includes(s) ? 'crit' : 'off')

function Fatti({ righe }) {
  const piene = righe.filter(([, v]) => v)
  if (!piene.length) return null
  return (
    <dl className="td-fatti">
      {piene.map(([k, v, mono]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className={mono ? 'ui-mono' : undefined}>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

// Dove e' andato il tempo di un rilascio: una barra per fase, sulla stessa scala. Le fasi da niente si dicono in una riga.
function Fasi({ fasi, t }) {
  // COMPLETED non e' una fase: e' il segno che la build e' finita.
  const vere = fasi.filter((f) => f.type !== 'COMPLETED')
  const max = Math.max(...vere.map((f) => f.durationMs ?? 0), 1)
  const contano = vere.filter((f) => livelloFase(f.status) !== 'ok' || (f.durationMs ?? 0) >= max * 0.03)
  const altre = vere.length - contano.length
  return (
    <section>
      <h4>{t('deploys.phases')}</h4>
      <ul className="td-fasi">
        {contano.map((f, i) => (
          <li key={i} className={`td-${livelloFase(f.status)}`}>
            <span>{fasePerBene(f.type)}</span>
            <i style={{ width: `${Math.max(1, ((f.durationMs ?? 0) / max) * 100)}%` }} />
            <b>{f.durationMs != null ? fmtMs(f.durationMs) : ''}</b>
            {f.message && <pre>{f.message}</pre>}
          </li>
        ))}
      </ul>
      {altre > 0 && <p className="td-nota">{t('td.fasiVeloci', { n: altre })}</p>}
    </section>
  )
}

function Log({ cron, corsa, t, lang }) {
  const [soloErrori, setSoloErrori] = useState(false)
  const q = new URLSearchParams({ lang: lang ?? '', errorsOnly: String(soloErrori), limit: '400' })
  if (corsa.source === 'prefect') {
    q.set('source', 'prefect')
    q.set('run', corsa.id)
  } else {
    // La finestra e' quella di QUESTA corsa, e dove c'e' anche il suo stream: nessuna riga di un'altra.
    q.set('cron', cron.key)
    q.set('run', corsa.id ?? '')
    if (corsa.stream) q.set('stream', corsa.stream)
    if (corsa.startedAt) q.set('from', String(corsa.startedAt))
    if (corsa.endedAt) q.set('to', String(corsa.endedAt))
  }
  // Il log di una corsa finita non cambia piu': rileggerlo e' solo traffico verso CloudWatch.
  const { data, loading, error, refresh } = usePoll(`/api/runs/logs?${q}`, { intervalMs: corsa.running ? DAL_VIVO : 24 * 3_600_000 })
  const eventi = data?.events ?? []
  const nonLetti = error ?? data?.error
  return (
    <section>
      <h4>
        {t('rilasci.cron.log')}
        <span className="td-azioni">
          <button type="button" className="ui-kbd" aria-pressed={soloErrori} onClick={() => setSoloErrori((v) => !v)}>
            {t(soloErrori ? 'td.tutteLeRighe' : 'logs.errorsOnly')}
          </button>
          <button type="button" className="ui-kbd" onClick={refresh} disabled={loading}>
            {t('logs.refresh')}
          </button>
        </span>
      </h4>
      {corsa.running && <p className="td-nota">{t('runs.logs.live')}</p>}
      {nonLetti && <div className="ui-readwarn">{nonLetti}</div>}
      {!data && !error ? (
        <p className="td-nota">{t('logs.loading')}</p>
      ) : data?.notApplicable ? (
        <p className="td-nota">{t('logs.notApplicable')}</p>
      ) : data && !eventi.length && !nonLetti ? (
        // Nessuna riga e' il caso del task morto prima di scrivere: dirlo indirizza la ricerca.
        <p className="td-nota">{t(soloErrori ? 'td.nessunErrore' : 'runs.logs.empty')}</p>
      ) : eventi.length ? (
        <>
          <LogLines events={eventi} maxHeight="46vh" />
          {data?.truncated && <p className="td-nota">{t('runs.logs.truncated')}</p>}
        </>
      ) : null}
    </section>
  )
}

function Reaper({ cron, t }) {
  if (!cron?.reaper) return null
  const stato = statoReaper(cron)
  const motivo = motivoCorsa((cron.reaper.runs ?? []).find((r) => !r.running), t)
  return (
    <>
      <Pill livello={stato}>{t(`tl.stato.${stato}`)}</Pill> <span className="ui-mono">{cron.reaper.name}</span>
      {motivo && ` · ${motivo}`}
    </>
  )
}

const intera = (ts, lang) => new Date(ts).toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function DettaglioTempo({ voce, evento, onEvento, onChiudi, onServizio, ore = 24, t, lang }) {
  const daLeggere = voce?.tipo === 'cron' && voce.cron.type !== 'prefect'
  // Nell'elenco ogni cron porta le sue ultime corse; qui se ne leggono di piu', e un indirizzo con un cron che
  // l'elenco non ha (troppi, o fuori dal filtro) si apre lo stesso.
  const piu = usePoll(`/api/runs?cron=${encodeURIComponent(voce?.cron?.key ?? '')}&minutes=${ore * 60}&limit=25&lang=${lang}`, { intervalMs: 30_000, enabled: daLeggere })
  const letto = daLeggere ? piu.data?.crons?.find((c) => c.key === voce.cron.key) : null
  const v = useMemo(() => (letto ? voceCron(letto, { ore, t }) : voce), [letto, voce, ore, t])
  const [tutti, setTutti] = useState(false)
  useEffect(() => setTutti(false), [voce?.key])
  if (!voce) return null

  const e = v.eventi.find((x) => x.id === evento) ?? v.eventi.find((x) => x.id === v.evento) ?? v.eventi[0] ?? null
  const cron = v.cron ?? null
  const b = e?.build ?? null
  // La riga scelta resta in vista anche quando e' piu' vecchia delle prime.
  const visti = tutti ? v.eventi : v.eventi.filter((x, i) => i < QUANTI || x === e)
  const problema = v.livello === 'crit' || v.livello === 'warn'
  const guasto = v.eventi.find((x) => x.id === v.evento)
  const comando = b ? b.comando ?? guasto?.build?.comando ?? null : problema ? comandoCron(cron) : null
  const link = b ? linkBuild(b, t) : linkCron(cron, t)
  const attesa = daLeggere && !piu.data && !piu.error && !v.eventi.length
  // Un link vecchio puo' portare un cron che non c'e' piu': dirlo, invece di leggerlo per sempre.
  const sparito = daLeggere && piu.data && !letto && !v.eventi.length

  return (
    <Drawer
      aperto
      onChiudi={onChiudi}
      etichettaChiudi={t('ui.chiudi')}
      livello={sparito || attesa ? null : v.livello}
      sopra={sparito || attesa ? null : <Pill livello={v.livello}>{t(`tl.stato.${v.gruppo}`)}</Pill>}
      titolo={v.titolo}
      nome={v.titolo}
      sotto={[v.sotto, v.nome !== v.titolo && v.tipo === 'cron' ? v.nome : null].filter(Boolean).join(' · ')}
    >
      <div className="td">
        {attesa ? (
          <p className="td-nota">{t('rilasci.cron.v.attesa')}</p>
        ) : sparito ? (
          <Rimedio titolo={t('td.sparito')} testo={t('td.sparitoHint')} t={t} />
        ) : (
          <Rimedio
            livello={problema || v.livello === 'info' ? v.livello : null}
            titolo={v.cosa}
            testo={[guasto?.build?.failReason && v.livello === 'crit' ? guasto.build.failReason : v.hint, v.prossima ? t('rilasci.cron.prossima', { ora: intera(v.prossima, lang) }) : null].filter(Boolean).join(' · ')}
            comando={comando}
            t={t}
          />
        )}
        {b?.trigger === 'hotfix' && <Rimedio livello="warn" testo={t('deploys.hotfixWarn')} t={t} />}
        {onServizio && (
          <button type="button" className="ui-pieno" onClick={onServizio}>
            {t('td.apriServizio')}
          </button>
        )}

        {piu.error && <div className="ui-readwarn">{t('td.nonLette', { errore: piu.error })}</div>}
        {v.eventi.length > 0 && (
          <section>
            <h4>{t(v.tipo === 'cron' ? 'td.corse' : v.tipo === 'porta' ? 'td.porte' : 'td.rilasci')}</h4>
            <div className="td-elenco">
              {visti.map((x) => {
                const { cosa, hint } = cosaEvento(x, t)
                const d = durataEvento(x)
                return (
                  <button key={x.id} type="button" aria-pressed={x === e} onClick={() => onEvento(x.id)}>
                    <i className={`td-punto td-${x.livello}`} aria-hidden="true" />
                    <span>
                      <b>{cosa}</b>
                      <small>{[intera(x.t, lang), x.build && chiBuild(x.build, t), hint].filter(Boolean).join(' · ')}</small>
                    </span>
                    <em>{d != null ? fmtMs(d) : ''}</em>
                  </button>
                )
              })}
            </div>
            {v.eventi.length > visti.length && (
              <button type="button" className="ui-kbd" onClick={() => setTutti(true)}>
                {t('sl.altri', { n: v.eventi.length - visti.length })}
              </button>
            )}
          </section>
        )}

        {b?.phases?.length > 0 && <Fasi fasi={b.phases} t={t} />}
        {cron && e && <Log key={e.id} cron={cron} corsa={e.corsa} t={t} lang={lang} />}

        {!sparito && !attesa && <section>
          <h4>{t('td.dettagli')}</h4>
          {b && (
            <Fatti
              righe={[
                [t('deploys.whenLabel'), `${intera(e.t, lang)} (${quandoBreve(e.t, t)})`],
                ['Commit', b.commit, true],
                [t('deploys.authorLabel'), isManualRestart(b) ? null : b.author],
                [t('deploys.forcedByLabel'), b.forcedBy && `${b.forcedBy}${b.viaTeleport ? ` · ${t('deploys.viaTeleport')}` : ''}`],
                [t('deploys.triggerLabel'), b.trigger && t(`deploys.trigger.${b.trigger}`)],
                [t('deploys.branchLabel'), b.kind === 'pages' && b.branch ? [b.branch, b.env].filter(Boolean).join(' · ') : null],
                [t('deploys.clusterLabel'), b.cluster],
                [t('deploys.rollout'), b.versions?.length > 1 ? b.versions.map((x) => `${String(x.id).slice(0, 8)}${x.percentage != null ? ` ${x.percentage}%` : ''}`).join(' · ') : null, true],
                ['Build', b.number != null ? `#${b.number}` : null, true],
              ]}
            />
          )}
          {cron && (
            <Fatti
              righe={[
                [
                  t('rilasci.cron.kv.codice'),
                  cron.codice &&
                    (cron.codiceUrl ? (
                      <a href={cron.codiceUrl} target="_blank" rel="noreferrer">
                        {etichettaCodice(cron.codice)} <ExportOutlined aria-hidden="true" />
                      </a>
                    ) : (
                      etichettaCodice(cron.codice)
                    )),
                  true,
                ],
                [t('rilasci.cron.kv.reaper'), cron.reaper && <Reaper cron={cron} t={t} />],
                [t('rilasci.cron.kv.tipo'), t(`runs.type.${tipoCron(cron)}`)],
                [t('rilasci.cron.kv.tipica'), durataTipica(cron) ? durata(durataTipica(cron), t) : t('rilasci.nonSo')],
                [t('rilasci.cron.kv.prossima'), v.prossima ? intera(v.prossima, lang) : cron.enabled === false ? t('runs.disabled') : t('rilasci.nonSo')],
                [t('logs.group'), cron.logGroup, true],
              ]}
            />
          )}
          <ListaLink link={link} />
        </section>}
      </div>
    </Drawer>
  )
}
