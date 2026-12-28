import { useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Attesa, GraficoEventi, Legenda, NonLetto, seTuttoLetto, Sezione, Tessera, Tessere, Verdetto } from '../ui/index.js'
import { usePoll } from '../usePoll.js'
import Coda from '../components/Coda.jsx'
import PollStatus from '../components/PollStatus.jsx'
import { fmtAgo } from '../format.js'
import { daSistemare, destinazioneVista, numeriAccessi, passoDetto, proprietariMacchine } from '../accessi.js'
import { cercaNeiGruppi, gruppiAccessi, voceDaAprire } from '../vociAccessi.js'
import './accessi.css'

// «Chi e' entrato»: chi e' entrato dove nella finestra scelta, prima quello che non torna. Le regole stanno in
// web/accessi.js, le righe in web/vociAccessi.js.
//
// ⚠️ Read-only per costruzione: i bottoni che AGISCONO stanno nella Web UI di Teleport, che ha l'audit e il replay, e
// qui ci sono i link. Una piattaforma che osserva e puo' anche scrivere diventa una via d'accesso.

// I gradini della finestra li dichiara `server/finestre.conf` e li serve `/api/finestre`. Il ripiego serve al primo
// caricamento e al caso in cui quella chiamata non risponda.
const FINESTRE_RIPIEGO = [1, 6, 24, 168]

export default function AccessiPage({ t, lang }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { hash } = useLocation()
  // I link di prima (`?vista=persone`, `#scritture`, quelli dei messaggi Slack gia' nel canale) portano ancora nel
  // posto giusto: una voce dell'elenco, «Chi puo' entrare», o i Mac.
  const destinazione = destinazioneVista(params.get('vista'), hash)
  const altrove = destinazione.pagina
  // ⚠️ Parte da UN'ORA: si apre durante un guasto, e la finestra larga costa attesa. Un link a una voce arriva da un
  // elenco di 24 ore, e in un'ora quella voce potrebbe non esserci.
  const chieste = Number(params.get('ore'))
  const ore = FINESTRE_RIPIEGO.includes(chieste) ? chieste : destinazione.ancora ? 24 : 1
  const [gradini, setGradini] = useState(FINESTRE_RIPIEGO)
  const [query, setQuery] = useState('')
  useEffect(() => {
    fetch('/api/finestre')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const f = d?.finestre?.find((x) => x.chiave === 'teleport')
        if (f?.max) setGradini(FINESTRE_RIPIEGO.filter((g) => g <= f.max))
      })
      .catch(() => {})
  }, [])

  const { data: dati, refreshing, error: errore, lastUpdated, vecchio } = usePoll(`/api/teleport?ore=${ore}`, { intervalMs: 20000, enabled: !altrove })
  const audit = dati?.audit ?? {}
  const battito = dati?.heartbeat
  const voci = useMemo(() => daSistemare(audit, { proprietari: proprietariMacchine(battito) }), [audit, battito])
  const gruppi = useMemo(() => gruppiAccessi({ audit, voci, link: dati ?? {}, quando: (ts) => fmtAgo(ts, t), t }), [audit, voci, dati, t])

  if (altrove) return <Navigate to={altrove} replace />
  if (!dati)
    return (
      <div className="so-col">
        {errore ? <NonLetto cosa="accessi" errore={errore} t={t} /> : <Verdetto resto={t('accessi.caricamento')} dettaglio={t('accessi.desc')} />}
        {!errore && <Attesa />}
      </div>
    )
  // Senza la sezione `teleport:` nella config non si mostra un vuoto che sembra un guasto.
  if (!dati.configurato)
    return (
      <div className="so-col">
        <Verdetto resto={t('accessi.nonLegge')} dettaglio={t('accessi.nonConfigurato')} />
      </div>
    )

  const metti = (k, v) =>
    setParams(
      (p) => {
        // La finestra resta quella che si sta guardando, anche se veniva da un link e non dall'indirizzo.
        p.set('ore', String(ore))
        p.delete('vista')
        if (v) p.set(k, v)
        else p.delete(k)
        return p
      },
      { replace: true },
    )
  const ultime = (n) => (n === 1 ? t('accessi.ultimaOra') : t('accessi.ultimeOre', { n }))
  const finestraDetta = audit.ore && audit.ore !== ore ? `${ultime(audit.ore)} · ${t('accessi.inAggiornamento')}` : ultime(audit.ore ?? ore)
  const urgenti = voci.filter((v) => v.livello === 'crit').length
  // Un dato di ore fa si mostra, ma non regge un verdetto.
  const verdetto = vecchio
    ? { resto: t('dato.vecchio', { quando: fmtAgo(lastUpdated, t) }) }
    : voci.length
    ? { livello: urgenti ? 'crit' : 'warn', forte: t('accessi.v.daSistemare', { n: voci.length }), resto: urgenti && urgenti < voci.length ? `, ${t('accessi.v.diCuiUrgenti', { n: urgenti })}` : null }
    : seTuttoLetto({ livello: 'ok', forte: t('accessi.v.tuttoInOrdine') }, audit.errore || errore, t)
  const viste = cercaNeiGruppi(gruppi, query)

  return (
    <div className="so-col">
      <Verdetto {...verdetto} dettaglio={`${finestraDetta} · ${t('accessi.v.fonti')}`} extra={<PollStatus lastUpdated={lastUpdated} refreshing={refreshing} t={t} />} />
      <div className="ac-filtri">
        {gradini.length > 1 && (
          <div className="ui-seg" role="group" aria-label={t('finestra.label')}>
            {gradini.map((h) => (
              <button key={h} type="button" aria-pressed={ore === h} onClick={() => metti('ore', String(h))}>
                {h < 24 ? `${h}h` : t('finestra.giorni', { n: Math.round(h / 24) })}
              </button>
            ))}
          </div>
        )}
        <input type="search" className="ui-campo" placeholder={t('accessi.search')} aria-label={t('accessi.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {audit.errore && <div className="ui-readwarn">{audit.errore}</div>}
      {/* ⚠️ Un campione spacciato per totale e' peggio di nessun numero. */}
      {audit.troncato && <div className="ui-readwarn">{t('accessi.troncato')}</div>}

      {!audit.errore && <NumeriAccessi audit={audit} voci={voci} t={t} />}
      <Coda
        key={ore}
        gruppi={viste}
        iniziale={voceDaAprire(voci, { voce: params.get('voce'), ancora: destinazione.ancora })}
        onScelta={(k) => metti('voce', k)}
        onVai={navigate}
        vuoto={<p className="ui-note">{query.trim() ? t('accessi.nessunRisultato') : t('accessi.nessuno', { finestra: finestraDetta })}</p>}
        t={t}
      />
      {audit.andamento && <GraficoAccessi andamento={audit.andamento} t={t} lang={lang} />}
    </div>
  )
}

function NumeriAccessi({ audit, voci, t }) {
  const passo = passoDetto(audit.andamento?.passoMs, t)
  const sotto = (n) => {
    if (n.k === 'ssh') return n.chi != null ? t('accessi.kpi.sshSotto', { n: n.chi }) : null
    if (n.k === 'persone') return t('accessi.kpi.personeSotto', { n: n.chi ?? 0 })
    if (!n.valore) return t('accessi.kpi.nessuna')
    return t(`accessi.kpi.${n.k}Sotto`, { n: n.chi ?? 0 })
  }
  return (
    <Tessere etichetta={t('accessi.kpi.aria')}>
      {numeriAccessi(audit, voci).map((n) => (
        <Tessera
          key={n.k}
          etichetta={t(`accessi.kpi.${n.k}`)}
          valore={n.valore}
          livello={n.valore > 0 ? n.livello : null}
          sotto={sotto(n)}
          trend={n.serie && { valori: n.serie, forma: n.forma, dominio: [0, 1], descrizione: t('accessi.kpi.trend', { passo, valori: n.serie.map((v) => (v == null ? '-' : v)).join(', ') }) }}
        />
      ))}
    </Tessere>
  )
}

// Quattro tipi, ciascuno col suo posto fisso nella palette dei grafici: il colore segue il tipo, quindi un tipo a zero
// non fa cambiare colore agli altri. Senza nessun evento il grafico non c'e': i numeri in cima lo dicono gia'.
const SERIE_EVENTI = [
  { k: 'loginFallite', colore: 'var(--chart-1)' },
  { k: 'negati', colore: 'var(--chart-2)' },
  { k: 'scrittureProd', colore: 'var(--chart-3)' },
  { k: 'ssh', colore: 'var(--chart-4)' },
]

function GraficoAccessi({ andamento, t, lang }) {
  const serie = SERIE_EVENTI.map((s) => ({ ...s, etichetta: t(`accessi.serie.${s.k}`), valori: andamento[s.k] ?? [] }))
  const totale = (s) => s.valori.reduce((n, v) => n + (v ?? 0), 0)
  if (serie.every((s) => totale(s) === 0)) return null
  const fasce = Array.from({ length: andamento.punti }, (_, i) => i).filter((i) => serie.some((s) => s.valori[i] > 0))
  const quando = (i) =>
    new Date(andamento.inizio + i * andamento.passoMs).toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return (
    <Sezione titolo={t('accessi.grafico')} sotto={t('accessi.graficoSotto', { passo: passoDetto(andamento.passoMs, t) })}>
      <div className="ac-grafico">
        <Legenda voci={serie.map((s) => ({ etichetta: s.etichetta, colore: s.colore, valore: totale(s), spenta: totale(s) === 0 }))} />
        <GraficoEventi andamento={andamento} serie={serie} t={t} lang={lang} />
        <details className="ui-tabella-grafico">
          <summary>{t('grafico.tabella')}</summary>
          <table>
            <thead>
              <tr>
                <th>{t('accessi.tab.fascia')}</th>
                {serie.map((s) => (
                  <th key={s.k}>{s.etichetta}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fasce.map((i) => (
                <tr key={i}>
                  <td>{quando(i)}</td>
                  {serie.map((s) => (
                    <td key={s.k}>{s.valori[i] ?? '-'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </Sezione>
  )
}
