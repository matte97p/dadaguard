import { useEffect, useState } from 'react'
import { linkPer } from '../accesso.js'
import { vociDi } from '../casi.js'
import { detailTabs } from '../format.js'
import { rimedioDi } from '../rimedi.js'
import { linkAltrove, rigaLeggibile } from '../servizi.js'
import CosaSuccede from './CosaSuccede.jsx'
import ChiNeSoffre from './ChiNeSoffre.jsx'
import './servizi.css'

// Una cosa da sistemare, aperta. La stessa ovunque (accanto all'elenco della home, nel pannello di un
// servizio, in quello di un allarme), nell'ordine in cui chi ha un guaio davanti si fa le domande: cosa
// succede, cosa faccio, cosa dice l'errore, chi ne soffre, cosa e' cambiato prima. Una parte che non ha
// niente da dire non c'e': «nessun dipendente noto» era una riga da leggere per non sapere niente.
export default function SchedaCaso({ caso, servizio = caso?.servizio ?? null, services = [], edges = null, prima = [], onVai, onLog, onServizio, t = (k) => k, lang }) {
  const voci = vociDi(caso, servizio)
  const haLog = Boolean(servizio && onLog && detailTabs(servizio).logs)
  const opz = { haLog, altrove: servizio ? linkAltrove(servizio, t) : [], nome: servizio?.name ?? caso?.nome, tipo: servizio?.type }
  const rimedi = voci.map((v) => rimedioDi(v, opz))
  const primo = rimedi[0]
  // Gli altri problemi della stessa cosa: solo la loro azione, senza ripetere quella gia' scritta.
  const altri = [...new Set(rimedi.slice(1).map((r) => r.azione))].filter((a) => a !== primo?.azione)
  return (
    <>
      <CosaSuccede voci={voci} t={t} />
      {primo && (
        <section className="cs cs-fare">
          <h4>{t('svc.cosaFare')}</h4>
          <b>{t(primo.azione)}</b>
          {primo.passi && <p>{t(primo.passi)}</p>}
          <Bottone b={primo.bottone} conto={caso?.accountKey} onVai={onVai} onLog={onLog} t={t} />
          {altri.length > 0 && <p>{t('fare.poi', { cosa: altri.map((a) => t(a)).map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join(' · ') })}</p>}
        </section>
      )}
      {primo?.bottone?.tipo === 'log' && <UltimoErrore s={servizio} t={t} lang={lang} />}
      {servizio && <ChiNeSoffre key={servizio.resourceId ?? servizio.name} servizio={servizio} services={services} edges={edges} problema onServizio={onServizio} t={t} />}
      {prima.length > 0 && (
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
    </>
  )
}

function Bottone({ b, conto, onVai, onLog, t }) {
  if (!b) return null
  if (b.tipo === 'link')
    return (
      <a className="ui-pieno" href={linkPer(b.href, conto)} target="_blank" rel="noopener noreferrer">
        {t(b.testo)}
      </a>
    )
  return (
    <button type="button" className="ui-pieno" onClick={() => (b.tipo === 'log' ? onLog?.() : onVai?.(b.to))}>
      {t(b.testo)}
    </button>
  )
}

// L'ultima riga di errore dell'ultima ora: la domanda «cosa dice?» ha quasi sempre risposta li'. Una sola:
// tutte le altre sono dietro il bottone. Si chiede solo quando il rimedio e' leggere i log.
function UltimoErrore({ s, t, lang }) {
  const [riga, setRiga] = useState(null)
  useEffect(() => {
    let vivo = true
    setRiga(null)
    const q = new URLSearchParams({ service: s.name, errorsOnly: 'true', skipHealth: 'true', minutes: '60', lang: lang ?? '' })
    if (s.account?.key) q.set('account', s.account.key)
    if (s.resourceId) q.set('resourceId', s.resourceId)
    fetch(`/api/logs?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => vivo && setRiga(d?.notApplicable || d?.error ? null : (d?.events ?? []).at(-1) ?? null))
      .catch(() => {})
    return () => {
      vivo = false
    }
  }, [s.name, s.account?.key, s.resourceId, lang])
  if (!riga) return null
  return (
    <section className="cs">
      <h4>
        {t('svc.log')}
        {riga.ts && <small>{new Date(riga.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</small>}
      </h4>
      <pre className="sv-logs">{rigaLeggibile(riga.message)}</pre>
    </section>
  )
}
