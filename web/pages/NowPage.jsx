import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRightOutlined, DownOutlined } from '@ant-design/icons'
import { Verdetto, NonLetto, Pill, seTuttoLetto, IconaTipo, Piega, useSchermoLargo } from '../ui/index.js'
import { fmtAgo } from '../format.js'
import { detailTabs } from '../format.js'
import { buildRecenti, teamServizio } from '../adattatori.js'
import { ORE_HOME as ORE } from '../home.js'
import { cambiatoPrima, restoDellaFlotta, righeCambiamenti, vociDi } from '../casi.js'
import { rimedioDi } from '../rimedi.js'
import { fraseVoce } from '../components/CosaSuccede.jsx'
import { useDipendenze } from '../components/ChiNeSoffre.jsx'
import PannelloSegnale from '../components/PannelloSegnale.jsx'
import SchedaCaso from '../components/SchedaCaso.jsx'
import { Arriva, pigra } from '../pigra.jsx'
import { tipoLabel } from '../components/tipoLabel.js'
import '../components/coda.css'
import './now.css'

// Pagina «Adesso»: cosa c'e' da sistemare, in fila, dal piu' grave. Ogni riga dice da sola le tre cose che
// servono: dove, cosa succede, cosa fare (sul telefono le prime due: il resto e' a un tocco). Sullo schermo largo accanto c'e' sempre la scheda di quella scelta
// (all'inizio la prima), cosi' non si apre e chiude niente; sul telefono un tocco la apre a tutto schermo.
// Il resto (spesa, quello che funziona) sta sotto in una riga sola, che si apre se serve.
//
// Le cose da sistemare le calcola App (web/home.js), che le usa anche per il menu. Una fonte che manca toglie
// il suo pezzo e lo dice, senza spegnere le altre.

// I grafici arrivano dopo l'elenco: la prima cosa da leggere non deve aspettare il loro codice.
const Polso = pigra(() => import('../components/Polso.jsx'))
// I tipi che possono avere un load balancer davanti: senza nemmeno uno, i grafici non si chiedono.
const WEB = new Set(['ecs', 'alb'])

// Quante righe prima di «mostra tutte»: oltre, un elenco non si legge, si scorre.
const QUANTE = 8

export default function NowPage({
  services = [],
  statusReady = false,
  statusLoading,
  statusError,
  accountFilter = [],
  deploys = null,
  // La lettura caduta, non «nessun rilascio»: senza, la home era verde anche coi rilasci non letti.
  deploysErrore = null,
  scopertaParziale = false,
  storico = null,
  ambienti = [],
  onAmbiente,
  onApriServizio,
  casi,
  // Le fonti non lette: senza dirlo, la home sarebbe verde su qualcosa che non ha guardato.
  fonteErrori = [],
  // Le aree che il server non apre a questo login: quello che ci sta dentro qui non compare, e va detto.
  areeChiuse = [],
  t = (k) => k,
  lang,
}) {
  const navigate = useNavigate()
  // La riga scelta. Sullo schermo largo la sua scheda sta accanto; sotto, il pannello.
  const [scelta, setScelta] = useState(null)
  const largo = useSchermoLargo('(min-width: 1101px)')
  const medio = useSchermoLargo('(min-width: 861px)')

  const { gruppi, tutti } = casi

  const resto = useMemo(() => restoDellaFlotta({ ambienti, services, accountFilter, casi: tutti }), [ambienti, services, accountFilter, tutti])
  const cambiamenti = useMemo(() => righeCambiamenti({ build: buildRecenti(deploys ?? {}, { ore: ORE, accountKeys: accountFilter }), storico, accountFilter }), [deploys, storico, accountFilter])

  const { rotti, guardare } = gruppi
  const nonLette = [...fonteErrori, ...(deploysErrore ? [t('home.depNonLetti')] : [])]
  const vuota = statusReady && !services.length && !tutti.length && !scopertaParziale
  const cieca = Boolean(statusError && !statusReady)
  const verdetto = (() => {
    if (!statusReady) return { forte: null, resto: t('home.v.attesa') }
    if (vuota) return { forte: t('home.v.nessuno'), dettaglio: t('home.v.nessunoSotto') }
    if (rotti.length) return { livello: 'crit', forte: t('home.v.rotte', { n: rotti.length }), resto: guardare.length ? t('home.v.eDaGuardare', { n: guardare.length }) : '' }
    if (guardare.length) return { livello: 'warn', forte: t('home.v.nienteRotto'), resto: t('home.v.eDaGuardare', { n: guardare.length }) }
    return seTuttoLetto({ livello: 'ok', forte: t('home.v.tuttoOk'), resto: '', dettaglio: t('home.v.nienteDaFare') }, statusError || nonLette.length || scopertaParziale, t)
  })()

  const casoAperto = tutti.find((c) => c.key === scelta) ?? (largo ? rotti[0] ?? guardare[0] ?? null : null)
  const edges = useDipendenze(Boolean(largo && casoAperto?.servizio), lang)
  const apri = (c) => (!largo && c.servizio ? onApriServizio?.(c.servizio) : setScelta(c.key))
  const riga = (c) => <Cosa key={c.key} caso={c} scelta={largo && casoAperto?.key === c.key} onApri={() => apri(c)} t={t} />
  const s = casoAperto?.servizio ?? null

  const polso = services.some((x) => WEB.has(x.type)) && (
    <Arriva t={t} attesa={<div className="po-posto" aria-hidden="true" />}>
      <Polso accountFilter={accountFilter} cambiamenti={cambiamenti} services={services} onApriServizio={onApriServizio} t={t} lang={lang} />
    </Arriva>
  )

  return (
    <>
      {cieca ? <NonLetto cosa="servizi" errore={statusError} t={t} /> : <Verdetto {...verdetto} />}

      {!cieca && statusError && <div className="ui-readwarn">{statusError}</div>}
      {!cieca && nonLette.length > 0 && <div className="ui-readwarn">{t('now.partial')} {nonLette.join(' · ')}</div>}

      {medio && polso}

      <div className={`no ${largo && casoAperto ? 'no-due' : ''}`} data-view="cose">
        <div className="no-elenco">
        {!statusReady && !cieca && <div className="no-attesa" aria-hidden="true" />}
        <Gruppo livello="crit" titolo={t('home.g.rotti')} casi={rotti} riga={riga} t={t} />
        {/* Sul telefono, se c'e' qualcosa di rotto, il resto aspetta chiuso: prima si vede quello. */}
        <Gruppo livello="warn" titolo={t('home.g.guardare')} casi={guardare} riga={riga} piegato={!medio && rotti.length > 0} t={t} />

        {statusReady && !statusLoading && !rotti.length && !guardare.length && cambiamenti.length > 0 && <Cambiato eventi={cambiamenti.slice(0, 6)} onTempo={() => navigate('/tempo')} t={t} />}

        {(gruppi.spesa.length > 0 || gruppi.rilasciati.length > 0 || resto.length > 0 || areeChiuse.length > 0) && (
          <section className="no-resto">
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
            {areeChiuse.length > 0 && <p className="no-chiuse">{t('home.g.chiuse', { aree: areeChiuse.map((a) => t(`posto.${a}`)).join(', ') })}</p>}
          </section>
        )}
        </div>
        {largo && casoAperto && (
          <aside key={casoAperto.key} className={`ca ca-${casoAperto.livello}`} data-view="scheda" aria-label={casoAperto.titolo}>
            <header>
              <div className="ca-riga">
                <Pill livello={casoAperto.livello}>{t(`home.liv.${casoAperto.livello}`)}</Pill>
              </div>
              <h2>{casoAperto.titolo}</h2>
              <p>{[casoAperto.accountLabel ?? s?.account?.label, s ? tipoLabel(s.type, t) : t(`now.kind.${casoAperto.righe[0].kind}`), diChiE(casoAperto, t)].filter(Boolean).join(' · ')}</p>
            </header>
            <div className="ca-corpo">
              <SchedaCaso
                caso={casoAperto}
                services={services}
                edges={edges}
                prima={cambiatoPrima({ caso: casoAperto, cambiamenti, services, edges: edges || null })}
                onVai={navigate}
                onLog={() => onApriServizio?.(s, 'logs')}
                onServizio={onApriServizio}
                t={t}
                lang={lang}
              />
              {s && (
                <button type="button" className="no-dettagli" onClick={() => onApriServizio?.(s)}>
                  {t('svc.dettagli')}
                </button>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Sul telefono i grafici stanno dopo e chiusi: si scaricano solo se qualcuno li apre. */}
      {!medio && polso && <Piega titolo={t('home.grafici')}>{polso}</Piega>}

      <PannelloSegnale caso={largo ? null : casoAperto} onChiudi={() => setScelta(null)} onVai={navigate} t={t} lang={lang} />
    </>
  )
}

// Di chi e': il team, se la risorsa lo dichiara; se no il mestiere.
const diChiE = (caso, t) => (caso.servizio && teamServizio(caso.servizio) ? t('home.team', { team: teamServizio(caso.servizio) }) : t(`home.owner.${caso.righe[0].owner}`))

// Una cosa da fare: dove, cosa succede, cosa fare. Il nome sempre intero (a capo se serve): un nome tagliato
// non si puo' cercare.
function Cosa({ caso, scelta, onApri, t }) {
  const v = vociDi(caso)[0]
  const s = caso.servizio
  const rimedio = rimedioDi(v, { haLog: Boolean(s && detailTabs(s).logs), tipo: s?.type })
  return (
    <li>
      <button type="button" className={`no-cosa no-${caso.livello}`} data-signal={caso.righe[0].kind} data-service={s?.name} aria-pressed={scelta} onClick={onApri}>
        <IconaTipo tipo={s?.type ?? caso.righe[0].kind} />
        <span className="no-testo">
          <b>{caso.titolo}</b>
          <span className="no-frase">
            {fraseVoce(v, t)}
            {v.when && <small> {fmtAgo(v.when, t)}</small>}
          </span>
          <span className="no-fare">
            <ArrowRightOutlined aria-hidden="true" /> {t(rimedio.azione)}
          </span>
        </span>
        <span className="no-dove">
          <span>{caso.accountLabel ?? s?.account?.label}</span>
          <span>{diChiE(caso, t)}</span>
        </span>
      </button>
    </li>
  )
}

function Gruppo({ livello, titolo, casi, riga, piegato = false, t }) {
  const [tutte, setTutte] = useState(false)
  if (!casi.length) return null
  const visti = tutte ? casi : casi.slice(0, QUANTE)
  if (piegato)
    return (
      <section className={`no-gruppo no-g-${livello}`} data-gruppo={livello}>
        <Chiuso titolo={`${casi.length} ${titolo.toLowerCase()}`} casi={casi} riga={riga} ancora={livello} />
      </section>
    )
  return (
    <section className={`no-gruppo no-g-${livello}`} data-gruppo={livello}>
      <h2>{titolo}</h2>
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
