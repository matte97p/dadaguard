import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DownOutlined, RightOutlined } from '@ant-design/icons'
import { Verdetto, NonLetto, seTuttoLetto, IconaTipo } from '../ui/index.js'
import { buildSignals } from '../nowSignals.js'
import { displayName } from '../serviceName.js'
import { fmtAgo } from '../format.js'
import { matchesAny } from '../filters.js'
import { livelloSegnale, ownerSegnale, comandoServizio, rangoLivello, buildRecenti } from '../adattatori.js'
import { casiDi, dividiCasi, restoDellaFlotta, righeCambiamenti, vociDi } from '../casi.js'
import { fraseVoce, maiuscola } from '../components/CosaSuccede.jsx'
import PannelloSegnale from '../components/PannelloSegnale.jsx'
import './now.css'

// Pagina «Adesso»: cosa c'e' da sistemare, in fila, dal piu' grave. Due elenchi e basta: quello che e'
// rotto e quello che e' da guardare. Una riga dice il nome, cosa succede in parole semplici e da quando;
// un clic apre UN pannello, con cosa fare. Tutto il resto (cose di DevOps, spesa, quello che funziona) sta
// sotto in una riga sola, che si apre se serve.
//
// Lo stato della flotta arriva da App (/api/status), i deploy anche; il resto lo legge questa pagina. Ogni
// fonte che manca toglie il suo pezzo e lo dice, senza spegnere le altre.

const ORE = 24
// Quante righe prima di «mostra tutte»: oltre, un elenco non si legge, si scorre.
const QUANTE = 8

export default function NowPage({
  services = [],
  alarmiOrfani,
  statusReady = false,
  statusLoading,
  statusError,
  refreshKey,
  accountFilter = [],
  deploys = null,
  // La lettura caduta, non «nessun rilascio»: senza, la home era verde anche coi rilasci non letti.
  deploysErrore = null,
  scopertaParziale = false,
  storico = null,
  ruolo = 'dev',
  ambienti = [],
  onAmbiente,
  onApriServizio,
  onCasi,
  t = (k) => k,
  lang,
}) {
  const navigate = useNavigate()
  const [waf, setWaf] = useState(null)
  const [budgets, setBudgets] = useState(null)
  const [tempi, setTempi] = useState(null)
  // I segnali delle viste «Andamento»: cron, servizi web, spesa. In silenzio come quella dei tempi, e non
  // bloccano niente: le righe arrivano quando arrivano.
  const [cron, setCron] = useState(null)
  const [web, setWeb] = useState(null)
  const [spesa, setSpesa] = useState(null)
  const [errori, setErrori] = useState([])
  // Una cosa senza un servizio dietro (un allarme, un budget): il suo pannello lo tiene la pagina.
  const [aperto, setAperto] = useState(null)

  useEffect(() => {
    let vivo = true
    // Due fonti indipendenti: una che non risponde non deve spegnere l'altra, e mostrarne meta' e'
    // meglio che mostrare un errore solo.
    const prendi = (url, set) =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${url}: HTTP ${r.status}`))))
        .then((j) => vivo && set(j))
        .catch((e) => vivo && setErrori((p) => [...p, e.message]))
    setErrori([])
    prendi(`/api/waf?hours=${ORE}`, setWaf)
    prendi(`/api/budgets?lang=${lang ?? ''}`, setBudgets)
    // Queste in silenzio se non rispondono: sono gialli in piu', non fonti senza le quali la home dice il
    // falso, e un avviso rosso per loro spaventerebbe per niente.
    const zitto = (url, set) =>
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => vivo && set(j))
        .catch(() => {})
    let tz = ''
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
    } catch {
      /* fuso del server */
    }
    zitto(`/api/deploys/tempi?lang=${lang ?? ''}`, setTempi)
    zitto(`/api/runs/storico?giorni=7&tz=${encodeURIComponent(tz)}&lang=${lang ?? ''}`, setCron)
    zitto(`/api/servizi/andamento?ore=24&lang=${lang ?? ''}`, setWeb)
    zitto(`/api/costs/daily?giorni=30&lang=${lang ?? ''}`, setSpesa)
    return () => {
      vivo = false
    }
  }, [lang, refreshKey])

  // I segnali che chiedono qualcosa (rossi e arancio) e i fallimenti gia' rilasciati che aspettano il giro
  // dopo (`fixed`). Quelli informativi (un deploy in corso, un riavvio) stanno in «Tempo».
  const righe = useMemo(() => {
    const perChiave = new Map(services.map((s) => [`svc:${s.account?.key ?? '-'}:${s.resourceId ?? s.name}`, s]))
    return buildSignals({ services, deploys: deploys ?? {}, waf, budgets, alarmi: alarmiOrfani, tempi, cron, web, spesa, hours: ORE, t, nameOf: displayName })
      .filter((s) => s.accountKey == null || matchesAny(s.accountKey, accountFilter))
      .map((s) => {
        const servizio = s.kind === 'service' ? perChiave.get(s.id) : null
        return { ...s, servizio, livello: livelloSegnale(s), owner: ownerSegnale(s, servizio), comando: s.comando ?? (servizio ? comandoServizio(servizio) : null) }
      })
      .filter((r) => r.livello === 'crit' || r.livello === 'warn' || r.level === 'fixed')
      .sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
  }, [services, deploys, waf, budgets, alarmiOrfani, tempi, cron, web, spesa, accountFilter, t])

  // Chi sviluppa vede in fila le sue; quelle di DevOps ci sono, contate, e si aprono se servono: nasconderle
  // del tutto farebbe leggere «niente di rotto» con la produzione giu'.
  const { gruppi, altrui, tutti } = useMemo(() => {
    const miei = casiDi({ righe: righe.filter((r) => ruolo === 'ops' || r.owner === 'dev'), services })
    const presi = new Set(miei.map((c) => c.key))
    const loro = casiDi({ righe: righe.filter((r) => ruolo !== 'ops' && r.owner !== 'dev'), services }).filter((c) => !presi.has(c.key) && !c.key.startsWith('spesa|'))
    return { gruppi: dividiCasi(miei), altrui: loro, tutti: [...miei, ...loro] }
  }, [righe, services, ruolo])
  // App li usa per il numero accanto a «Adesso» e per il pannello del servizio: stessi casi, stesse parole.
  useEffect(() => {
    onCasi?.({ casi: tutti, rotti: gruppi.rotti.length, guardare: gruppi.guardare.length })
  }, [tutti, gruppi, onCasi])
  useEffect(() => () => onCasi?.(null), [onCasi])

  const resto = useMemo(() => restoDellaFlotta({ ambienti, services, accountFilter }), [ambienti, services, accountFilter])
  const cambiamenti = useMemo(() => righeCambiamenti({ build: buildRecenti(deploys ?? {}, { ore: ORE, accountKeys: accountFilter }), storico, accountFilter }), [deploys, storico, accountFilter])

  const { rotti, guardare } = gruppi
  const nonLette = [...errori, ...(deploysErrore ? [t('home.depNonLetti')] : [])]
  const vuota = statusReady && !services.length && !righe.length && !scopertaParziale
  const cieca = Boolean(statusError && !statusReady)
  const verdetto = (() => {
    if (!statusReady) return { forte: null, resto: t('home.v.attesa') }
    if (vuota) return { forte: t('home.v.nessuno'), dettaglio: t('home.v.nessunoSotto') }
    if (rotti.length) return { livello: 'crit', forte: t('home.v.rotte', { n: rotti.length }), resto: guardare.length ? t('home.v.eDaGuardare', { n: guardare.length }) : '', dettaglio: t('home.v.parti') }
    if (guardare.length) return { livello: 'warn', forte: t('home.v.nienteRotto'), resto: t('home.v.eDaGuardare', { n: guardare.length }), dettaglio: t('home.v.parti') }
    return seTuttoLetto({ livello: 'ok', forte: t('home.v.tuttoOk'), resto: '', dettaglio: t('home.v.nienteDaFare') }, statusError || nonLette.length || scopertaParziale, t)
  })()

  const apri = (c) => (c.servizio ? onApriServizio?.(c.servizio) : setAperto(c.key))
  const casoAperto = tutti.find((c) => c.key === aperto) ?? null
  const riga = (c) => <Cosa key={c.key} caso={c} onApri={() => apri(c)} t={t} />

  return (
    <>
      {cieca ? <NonLetto cosa="servizi" errore={statusError} t={t} /> : <Verdetto {...verdetto} />}

      {!cieca && statusError && <div className="ui-readwarn">{statusError}</div>}
      {!cieca && nonLette.length > 0 && <div className="ui-readwarn">{t('now.partial')} {nonLette.join(' · ')}</div>}

      <div className="no" data-view="cose">
        {!statusReady && !cieca && <div className="no-attesa" aria-hidden="true" />}
        <Gruppo livello="crit" titolo={t('home.g.rotti')} casi={rotti} riga={riga} t={t} />
        <Gruppo livello="warn" titolo={t('home.g.guardare')} casi={guardare} riga={riga} t={t} />

        {statusReady && !statusLoading && !rotti.length && !guardare.length && cambiamenti.length > 0 && <Cambiato eventi={cambiamenti.slice(0, 6)} onTempo={() => navigate('/tempo')} t={t} />}

        {(altrui.length > 0 || gruppi.spesa.length > 0 || gruppi.rilasciati.length > 0 || resto.length > 0) && (
          <section className="no-resto">
            <Chiuso titolo={t('home.g.altrui', { n: altrui.length })} casi={altrui} riga={riga} ancora="altrui" />
            <Chiuso titolo={t('home.g.spesa', { n: gruppi.spesa.length })} casi={gruppi.spesa} riga={riga} ancora="spesa" />
            <Chiuso titolo={t('home.g.rilasciati', { n: gruppi.rilasciati.length })} casi={gruppi.rilasciati} riga={riga} ancora="rilasciati" />
            {resto.length > 0 && (
              <div className="no-sani">
                <h2>{t('home.g.sani')}</h2>
                {resto.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    title={t('home.g.apriServizi', { env: a.label })}
                    onClick={() => {
                      onAmbiente?.(a.key)
                      navigate('/servizi')
                    }}
                  >
                    <span>{a.label}</span>
                    <b>{t('home.g.aPosto', { n: a.ok })}</b>
                    {a.spenti > 0 && <small>{t('home.g.spenti', { n: a.spenti })}</small>}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      <PannelloSegnale caso={casoAperto} onChiudi={() => setAperto(null)} onVai={navigate} t={t} />
    </>
  )
}

// Una cosa da fare. Il nome sempre intero (a capo se serve): un nome tagliato non si puo' cercare.
function Cosa({ caso, onApri, t }) {
  const voci = vociDi(caso)
  const v = voci[0]
  const s = caso.servizio
  return (
    <li>
      <button type="button" className={`no-cosa no-${caso.livello}`} data-signal={caso.righe[0].kind} data-service={s?.name} onClick={onApri}>
        <IconaTipo tipo={s?.type ?? caso.righe[0].kind} />
        <span className="no-nome">
          {caso.titolo}
          <small>{caso.accountLabel ?? s?.account?.label}</small>
        </span>
        <span className="no-cosa-succede">
          <b>{fraseVoce(v, t)}</b>
          {voci.length > 1 && <em>{t('home.g.eAltro', { n: voci.length - 1 })}</em>}
          {v.testo && <small>{maiuscola(v.testo)}</small>}
        </span>
        <span className="no-quando">{v.when ? fmtAgo(v.when, t) : t('home.g.adesso')}</span>
        <RightOutlined className="no-freccia" aria-hidden="true" />
      </button>
    </li>
  )
}

function Gruppo({ livello, titolo, casi, riga, t }) {
  const [tutte, setTutte] = useState(false)
  if (!casi.length) return null
  const visti = tutte ? casi : casi.slice(0, QUANTE)
  return (
    <section className={`no-gruppo no-g-${livello}`} data-gruppo={livello}>
      <h2>
        {titolo} <b>{casi.length}</b>
      </h2>
      <ul>{visti.map(riga)}</ul>
      {casi.length > visti.length && (
        <button type="button" className="no-tutte" onClick={() => setTutte(true)}>
          {t('home.g.mostraTutte', { n: casi.length })}
        </button>
      )}
    </section>
  )
}

// Un gruppo che non e' il motivo per cui si apre la pagina: una riga col numero, e si apre li' sotto.
function Chiuso({ titolo, casi, riga, ancora }) {
  if (!casi.length) return null
  return (
    <details data-view={ancora}>
      <summary>
        {titolo}
        <DownOutlined aria-hidden="true" />
      </summary>
      <ul>{casi.map(riga)}</ul>
    </details>
  )
}

// Niente da sistemare: la pagina dice cosa e' cambiato oggi. E' la prima cosa che si guarda quando tutto e'
// verde e qualcuno chiede «ma avete rilasciato?».
function Cambiato({ eventi, onTempo, t }) {
  return (
    <section className="no-gruppo no-g-ok">
      <h2>{t('home.cambiato')}</h2>
      <ul className="no-eventi">
        {eventi.map((e) => (
          <li key={e.key}>
            <time>{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
            <b className={`ui-t-${e.livello}`}>{t(`home.ev.${e.etichetta}`)}</b>
            <span>
              {e.servizio} <small>{e.env}</small>
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="no-tutte" onClick={onTempo}>
        {t('striscia.apri')}
      </button>
    </section>
  )
}
