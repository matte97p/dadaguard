import { useEffect, useMemo, useState } from 'react'
import { Drawer, Tabs, Pill, Lista, Sezione, Rimedio, ListaLink, Meter } from '../ui/index.js'
import { cambiatoPrima, righeCambiamenti, vociDi } from '../casi.js'
import { detailTabs } from '../format.js'
import { buildRecenti, livelloServizio, ownerServizio, comandoServizio, rangoLivello } from '../adattatori.js'
import { controlliDi, cosaSuccede, linkAltrove, sloDi, pct, diChi, risorsaLeggibile, rigaLeggibile } from '../servizi.js'
import { tipoLabel, latenzaTesto } from './ServicesTable.jsx'
import CosaSuccede from './CosaSuccede.jsx'
import ChiNeSoffre, { useDipendenze } from './ChiNeSoffre.jsx'
import { CosaFare } from './PannelloSegnale.jsx'
import LogsPanel from './LogsPanel.jsx'
import EventsPanel from './EventsPanel.jsx'
import InstancesPanel from './InstancesPanel.jsx'
import './servizi.css'

// Il pannello di un servizio, UNO solo da qualunque pagina lo si apra. Prima le quattro domande di chi ha un
// guaio davanti, nell'ordine in cui se le fa: cosa succede, cosa faccio, chi ne soffre, cosa e' cambiato
// prima. Il resto (controlli uno per uno, obiettivo, link, di chi e') sta sotto «Tutti i dettagli», chiuso
// se c'e' un problema e aperto se non c'e'. Istanze, log completi ed eventi restano in schede: si montano
// solo quando le apri, quindi aprire un servizio non scarica tutto il suo storico.
//
// Il bottone "Costi" resta TOLTO: la pagina Spesa ragiona per servizio AWS (EC2, S3, Bedrock), non
// per servizio monitorato, e da qui portava a numeri che non parlano di questo servizio.
export default function ServiceDetailDrawer({
  service,
  tab = 'overview',
  onTab,
  logsDefaultMinutes = 60,
  logsDefaultErrorsOnly = false,
  onClose,
  onNavigate,
  onDrift,
  onRemove,
  // Il servizio fra le cose da sistemare (web/casi.js), se c'e': porta anche i deploy e i cron falliti,
  // che non sono controlli del servizio e senza i quali un deploy rotto direbbe «niente da fare».
  caso = null,
  services = [],
  deploys = null,
  storico = null,
  onServizio,
  t = (k) => k,
  lang,
}) {
  const has = detailTabs(service)
  // Richiesta «apri i log DI QUESTA istanza» dalla scheda Istanze. Un oggetto nuovo a ogni clic, non
  // il solo id: ricliccare lo stesso task deve riapplicare il filtro anche se nel frattempo il
  // pannello log e' tornato su «Tutte». Si azzera cambiando servizio.
  const [logFocus, setLogFocus] = useState(null)
  useEffect(() => {
    setLogFocus(null)
  }, [service?.name, service?.account?.key])

  const schede = [
    { key: 'overview', label: t('detail.tab.overview') },
    has.instances && { key: 'instances', label: t('instances.button') },
    has.logs && { key: 'logs', label: t('logs.button') },
    has.events && { key: 'events', label: t('events.button') },
  ].filter(Boolean)
  // Se il servizio aperto non ha la scheda richiesta (i log di un bucket S3) si torna alla
  // panoramica, invece di mostrare una scheda vuota.
  const attiva = schede.some((s) => s.key === tab) ? tab : 'overview'
  const suo = service ? livelloServizio(service) : 'off'
  const livello = caso && rangoLivello(caso.livello) < rangoLivello(suo) ? caso.livello : suo
  const edges = useDipendenze(Boolean(service), lang)
  const cambiamenti = useMemo(() => (service && caso ? righeCambiamenti({ build: buildRecenti(deploys ?? {}, { ore: 24 }), storico }) : []), [service, caso, deploys, storico])

  return (
    <Drawer
      aperto={Boolean(service)}
      onChiudi={onClose}
      titolo={service?.name}
      sopra={service && <Pill livello={livello}>{t(`home.liv.${livello}`)}</Pill>}
      sotto={
        service &&
        [service.account?.label, tipoLabel(service.type, t), service.region, t(`home.tocca.${ownerServizio(service)}`)]
          .filter(Boolean)
          .join(' · ')
      }
      etichettaChiudi={t('ui.chiudi')}
    >
      {service && (
        <>
          {/* Una scheda sola non e' una scelta: la barra sarebbe decorazione. */}
          {schede.length > 1 && <Tabs voci={schede} attiva={attiva} onCambia={onTab} />}
          {attiva === 'overview' && (
            <Panoramica
              s={service}
              caso={caso}
              services={services}
              edges={edges}
              prima={cambiatoPrima({ caso, cambiamenti, services, edges: edges || null })}
              onServizio={onServizio}
              livello={livello}
              has={has}
              onNavigate={onNavigate}
              onDrift={onDrift}
              onRemove={onRemove}
              onTab={onTab}
              t={t}
              lang={lang}
            />
          )}
          {attiva === 'instances' && (
            <InstancesPanel
              service={service.name}
              account={service.account?.key}
              resourceId={service.resourceId}
              onTaskLogs={(taskId, allTasks) => {
                setLogFocus({ task: taskId, tasks: allTasks ?? [] })
                onTab?.('logs')
              }}
              t={t}
              lang={lang}
            />
          )}
          {attiva === 'logs' && (
            <LogsPanel
              service={service.name}
              account={service.account?.key}
              resourceId={service.resourceId}
              focus={logFocus}
              defaultMinutes={logsDefaultMinutes}
              defaultErrorsOnly={logsDefaultErrorsOnly}
              t={t}
              lang={lang}
            />
          )}
          {attiva === 'events' && (
            <EventsPanel service={service.name} account={service.account?.key} resourceId={service.resourceId} t={t} lang={lang} />
          )}
        </>
      )}
    </Drawer>
  )
}

function Panoramica({ s, caso, services, edges, prima, onServizio, livello, has, onNavigate, onDrift, onRemove, onTab, t, lang }) {
  const problema = livello === 'crit' || livello === 'warn'
  const cosa = cosaSuccede(s)
  const voci = problema ? vociDi(caso, s) : []
  // Il comando: quello del controllo colpevole, se il server l'ha messo li', poi quello del servizio. Se la
  // cosa rotta e' un deploy o un cron il comando sui log del servizio manderebbe nel posto sbagliato: li' c'e'
  // il bottone che apre la build o la corsa.
  const segnale = caso?.righe[0]?.kind !== 'service' && voci[0]?.kind !== 'service' ? caso?.righe : null
  const comando = segnale ? null : (s.cause && s.checks?.[s.cause]?.comando) || comandoServizio(s)
  const controlli = controlliDi(s)
  const slo = sloDi(s)
  const link = linkAltrove(s, t)
  const chi = diChi(s)
  const lat = latenzaTesto(s, t)
  const [togli, setTogli] = useState(false)

  return (
    <>
      {voci.length > 0 ? (
        <CosaSuccede voci={voci} t={t} />
      ) : (
        cosa && (
          <div className="sv-cosa">
            <span className="ui-faint">{t('svc.cosaSucede')}</span>
            <b>{cosa}</b>
          </div>
        )
      )}

      {problema ? (
        <CosaFare righe={segnale} livello={livello} testo={segnale ? null : t(`svc.rimedio.${ownerServizio(s)}`)} comando={comando} onVai={onNavigate} onLog={!segnale && has.logs ? () => onTab?.('logs') : null} t={t} />
      ) : (
        <Rimedio titolo={t('svc.nienteDaFare')} testo={livello === 'off' ? t('svc.spentoSpiega') : t('svc.tuttoVerde')} t={t} />
      )}

      {has.logs && problema && !segnale && <UltimeRighe s={s} onTutte={() => onTab?.('logs')} t={t} lang={lang} />}

      <ChiNeSoffre key={s.resourceId ?? s.name} servizio={s} services={services} edges={edges} problema={problema} onServizio={onServizio} t={t} />

      {problema && prima.length > 0 && (
        <section className="cs">
          <h4>{t('caso.prima')}</h4>
          <ul className="cs-prima">
            {prima.map((e) => (
              <li key={e.key}>
                <time>{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
                <span>
                  <b className={`ui-t-${e.livello}`}>{t(`home.ev.${e.etichetta}`)}</b> {e.servizio}
                  {!e.suo && <small> {t('caso.daCuiDipende')}</small>}
                  {(e.chi || e.commit) && <small className="ui-mono"> {[e.chi, e.commit].filter(Boolean).join(' · ')}</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <details className="sv-altro" open={!problema} data-view="dettagli">
        <summary>{t('svc.dettagli')}</summary>

      {controlli.length > 0 && (
        <Sezione titolo={t('svc.controlli')} sotto={t('svc.controlliSotto')}>
          <Lista griglia="96px minmax(0, 1fr)" grigliaMobile="96px minmax(0, 1fr)">
            {controlli.map((c) => (
              <div key={c.chiave} className="ui-row">
                <Pill livello={c.livello}>{c.livello === 'off' ? t('svc.nd') : t(`home.liv.${c.livello}`)}</Pill>
                <span className="ui-what">
                  <b>{t(`svc.ck.${c.chiave}`)}</b> <span className="ui-mute">{t(`svc.ckSpiega.${c.chiave}`)}</span>
                  {c.testo && <span className="ui-hint">{c.testo}</span>}
                </span>
              </div>
            ))}
          </Lista>
        </Sezione>
      )}

      <dl className="sv-kv">
        {s.account?.label && (
          <>
            <dt>{t('svc.kv.ambiente')}</dt>
            <dd>{[s.account.label, s.region].filter(Boolean).join(' · ')}</dd>
          </>
        )}
        {lat && (
          <>
            <dt>{t('svc.kv.latenza')}</dt>
            <dd className="ui-mono">{lat}</dd>
          </>
        )}
        {s.checks?.runtime?.nextRunLabel && (
          <>
            <dt>{t('svc.kv.prossima')}</dt>
            <dd>{s.checks.runtime.nextRunLabel}</dd>
          </>
        )}
        {risorsaLeggibile(s.resourceId) && (
          <>
            <dt>{t('svc.kv.risorsa')}</dt>
            <dd className="ui-mono ui-mute">{risorsaLeggibile(s.resourceId)}</dd>
          </>
        )}
      </dl>

      <Sezione titolo={t('svc.disponibilita')}>
        <Slo slo={slo} t={t} lang={lang} />
      </Sezione>

      {link.length > 0 && (
        <Sezione titolo={t('svc.altrove')} sotto={t('svc.altroveSotto')}>
          <ListaLink link={link} />
        </Sezione>
      )}

      {chi && (
        <Sezione titolo={t('svc.diChi')}>
          <dl className="sv-kv">
            {chi.team && (
              <>
                <dt>{t('svc.kv.team')}</dt>
                <dd>{chi.team}</dd>
              </>
            )}
            {chi.slack && (
              <>
                <dt>{t('svc.kv.canale')}</dt>
                <dd className="ui-mono">{chi.slack}</dd>
              </>
            )}
            {chi.runbook && (
              <>
                <dt>{t('svc.kv.runbook')}</dt>
                <dd>
                  {/^https?:\/\//.test(chi.runbook) ? (
                    <a href={chi.runbook} target="_blank" rel="noopener noreferrer">
                      {chi.runbook}
                    </a>
                  ) : (
                    chi.runbook
                  )}
                </dd>
              </>
            )}
          </dl>
        </Sezione>
      )}

      <div className="sv-azioni">
        {has.deploy && (
          // Col servizio in query: la pagina Deploy si apre gia' filtrata su questo servizio.
          <button type="button" className="ui-kbd" onClick={() => onNavigate?.(`/deploy?service=${encodeURIComponent(s.name)}`)}>
            {t('svc.az.deploy')}
          </button>
        )}
        <button type="button" className="ui-kbd" onClick={() => onNavigate?.('/topologia')}>
          {t('svc.az.dipende')}
        </button>
        {onDrift && s.checks?.drift && (
          <button type="button" className="ui-kbd" onClick={onDrift}>
            {t('svc.az.terraform')}
          </button>
        )}
        {/* Togliere dalla lista chiede conferma con un secondo clic sullo stesso bottone: niente
            finestra in piu' sopra il pannello, e un clic sbagliato da solo non cancella niente. */}
        {onRemove && (
          <button type="button" className="ui-kbd" onClick={() => (togli ? onRemove(s) : setTogli(true))} onBlur={() => setTogli(false)}>
            {togli ? t('svc.az.togliConferma') : t('svc.az.togli')}
          </button>
        )}
      </div>
      </details>
      <p className="ui-note">{t('home.soloLettura')}</p>
    </>
  )
}

// Obiettivo e budget d'errore. Senza obiettivo lo si dice, con il tag che serve per metterlo: il
// numero lo decide chi possiede il servizio, Dadaguard non se lo inventa.
function Slo({ slo, t, lang }) {
  if (!slo) return <p className="ui-note">{t('svc.slo.nessuno')}</p>
  const obiettivo = pct(slo.obiettivo, lang, 2)
  return (
    <div className="sv-slo">
      <div className="sv-slo-h">
        <b>{t('svc.slo.obiettivo', { pct: obiettivo })}</b>
        {slo.rimasto != null && (
          <Pill livello={slo.livello}>{slo.sforato ? t('svc.slo.finito') : t('svc.slo.rimasto', { n: slo.rimasto })}</Pill>
        )}
      </div>
      {slo.rimasto != null && <Meter valore={slo.rimasto} livello={slo.livello} />}
      <span className="ui-faint">
        {slo.disponibilita != null ? t('svc.slo.misurata', { pct: pct(slo.disponibilita, lang, 2) }) : t('svc.slo.nonMisurata')}
        {slo.sforato ? ` ${t('svc.slo.sforatoSpiega')}` : ''}
      </span>
    </div>
  )
}

// Le ultime righe di errore dell'ultima ora: la domanda «cosa dice?» ha quasi sempre risposta li'.
// Si chiedono solo per un servizio con un problema: su uno sano sarebbe una lettura dei log a ogni
// apertura del pannello per non mostrare niente.
function UltimeRighe({ s, onTutte, t, lang }) {
  const [righe, setRighe] = useState(null)
  useEffect(() => {
    let vivo = true
    setRighe(null)
    const q = new URLSearchParams({
      service: s.name,
      errorsOnly: 'true',
      skipHealth: 'true',
      minutes: '60',
      lang: lang ?? '',
    })
    if (s.account?.key) q.set('account', s.account.key)
    if (s.resourceId) q.set('resourceId', s.resourceId)
    fetch(`/api/logs?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => vivo && setRighe(d?.notApplicable || d?.error ? [] : (d?.events ?? []).slice(-5)))
      .catch(() => vivo && setRighe([]))
    return () => {
      vivo = false
    }
  }, [s.name, s.account?.key, s.resourceId, lang])
  if (righe == null || righe.length === 0) return null
  const ora = (ts) => (ts ? new Date(ts).toLocaleTimeString() : '')
  return (
    <section className="cs">
      <h4>
        {t('svc.log')} <small>{t('svc.logSotto')}</small>
        <button type="button" className="ui-kbd" onClick={onTutte}>
          {t('svc.logTutti')}
        </button>
      </h4>
      <pre className="sv-logs">{righe.map((e) => `${ora(e.ts)} ${rigaLeggibile(e.message)}`).join('\n')}</pre>
    </section>
  )
}
