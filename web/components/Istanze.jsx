import { useEffect, useState } from 'react'
import { Lista, Pill } from '../ui/index.js'
import { isTransientTargetState, isUnmeasuredTargetState } from '../../shared/targetStates.js'
import { quotaCorta, valoreCorto } from '../servizioVista.js'

// Le istanze di un servizio ECS, una riga per task. Le strisce sono MEDIE sul servizio, e una media su tre
// repliche nasconde il caso che si sta cercando: una che macina CPU mentre le altre stanno bene. Da ognuna si
// salta ai suoi log.
const piena = (pct) => (pct >= 90 ? 'crit' : pct >= 75 ? 'warn' : null)

function Uso({ nome, pct, lang }) {
  const l = piena(pct)
  return (
    <span className="sv2-uso">
      <small>{nome}</small>
      <b className={l ? `ui-t-${l}` : undefined}>{valoreCorto(pct, 'pct', lang)}</b>
      <i style={{ '--w': `${Math.min(100, pct ?? 0)}%` }} className={l ? `sv2-uso-${l}` : undefined} />
    </span>
  )
}

// Lo stato nel load balancer vince su quello di ECS: un task puo' essere su e non ricevere traffico, e per chi
// usa il servizio quello e' giu'.
function statoDi(r, t) {
  if (r.gone) return ['off', t('instances.gone')]
  if (r.target) return [r.target.state === 'healthy' ? 'ok' : isTransientTargetState(r.target.state, r.target.reason) || isUnmeasuredTargetState(r.target.state) ? 'off' : 'crit', r.target.state, r.target.reason ?? r.target.description]
  if (r.health) return [r.health === 'HEALTHY' ? 'ok' : 'warn', r.health.toLowerCase()]
  return ['off', (r.status ?? '-').toLowerCase()]
}

export default function Istanze({ servizio: s, aggiorna = 0, onLog, t = (k) => k, lang }) {
  const [data, setData] = useState(null)
  const [errore, setErrore] = useState(null)
  useEffect(() => {
    const c = new AbortController()
    const q = new URLSearchParams({ service: s.name, lang: lang ?? '' })
    if (s.account?.key) q.set('account', s.account.key)
    if (s.resourceId) q.set('resourceId', s.resourceId)
    fetch(`/api/task-metrics?${q}`, { signal: c.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => (setData(d), setErrore(d.error ?? null)))
      .catch((e) => e.name !== 'AbortError' && setErrore(e.message))
    return () => c.abort()
  }, [s.name, s.account?.key, s.resourceId, aggiorna, lang])
  if (data?.notApplicable) return null
  const task = data?.tasks ?? []
  const fermati = data?.stopped ?? []
  return (
    <section className="sv2-parte" data-view="istanze">
      <h2>
        {t('sv.istanze')} <small>{t('instances.window')}</small>
      </h2>
      {errore && (
        <div className="ui-readwarn">
          {errore} {data?.error ? t('instances.needsInsights') : ''}
        </div>
      )}
      {(data?.revisions?.length ?? 0) > 1 && <p className="ui-note">{t('instances.mixedRevisions', { list: data.revisions.map((r) => `v${r}`).join(', ') })}</p>}
      {data && !errore && (
        <Lista griglia="104px minmax(150px, 1.4fr) repeat(3, minmax(64px, 1fr)) minmax(90px, 1fr) auto" grigliaMobile="repeat(3, minmax(0, 1fr))" vuoto={t('instances.empty')}>
          {task.map((r) => {
            const [livello, parola, perche] = statoDi(r, t)
            return (
              <div key={r.taskId} className="ui-row sv2-istanza">
                <Pill livello={livello}>{parola}</Pill>
                <span className="sv2-task" title={r.taskId}>
                  <b className="ui-mono">{r.shortId}</b>
                  <small>{[r.az, r.revision && `v${r.revision}`, perche].filter(Boolean).join(' · ')}</small>
                </span>
                <Uso nome={t('instances.col.cpu')} pct={r.cpuPct} lang={lang} />
                <Uso nome={t('instances.col.mem')} pct={r.memPct} lang={lang} />
                <Uso nome={t('instances.col.disk')} pct={r.diskPct} lang={lang} />
                <span className="sv2-uso" title={r.latency ? t('instances.latencyDetail', { p50: r.latency.p50, p99: r.latency.p99, max: r.latency.max, n: r.latency.requests, err: r.latency.errors }) : undefined}>
                  <small>p95</small>
                  <b>{r.latency ? valoreCorto(r.latency.p95, 'ms', lang) : '-'}</b>
                  {r.latency?.errors > 0 && <small className="ui-t-crit">{t('sv.istanze.errori', { q: quotaCorta(r.latency.errors / Math.max(1, r.latency.requests), lang) })}</small>}
                </span>
                <button type="button" className="el-testo" onClick={() => onLog(r.taskId)}>
                  {t('sv.istanze.log')}
                </button>
              </div>
            )
          })}
        </Lista>
      )}
      {fermati.length > 0 && (
        <details className="sv2-fermati">
          <summary>{t('sv.istanze.fermate', { n: fermati.length })}</summary>
          <ul>
            {fermati.map((x) => (
              <li key={x.taskId}>
                <time>{x.stoppedAt ? new Date(x.stoppedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '-'}</time>
                <b className="ui-mono">{x.shortId}</b>
                {x.kind && <span className={x.kind === 'oom' ? 'ui-t-crit' : x.kind === 'health' ? 'ui-t-warn' : 'ui-mute'}>{t(`instances.stop.${x.kind}`)}</span>}
                <small>{[x.stoppedReason, ...(x.containerReasons ?? [])].filter(Boolean).join(' · ')}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
