import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { NonLetto, Verdetto, seTuttoLetto, useSchermoLargo } from '../ui/index.js'
import ElencoServizi from '../components/ElencoServizi.jsx'
import FilterBar from '../components/FilterBar.jsx'
import { matchesAny } from '../filters.js'
import { livelloConCaso } from '../casi.js'
import { quanteTendine } from '../servizi.js'
import { COLONNE_ORDINE, FINESTRE, righeServizi } from '../elencoServizi.js'
import { usePoll } from '../usePoll.js'
import { fmtAgo } from '../format.js'

// Tutti i servizi in una tabella: come stanno, quanto traffico hanno, quanti errori, quanto ci mettono e quando e'
// uscito l'ultimo rilascio. Dal piu' grave, oppure ordinati per un numero. Il clic apre la pagina del servizio.
//
// I servizi arrivano gia' filtrati da App, che tiene TUTTI i filtri: restano nell'URL e nei preset. Stanno chiusi
// dietro un bottone: servono di rado.

// Il ritmo segue la cache del server: rileggere prima non porta un punto nuovo.
const RITMO = { 24: 5 * 60_000, 168: 30 * 60_000, 720: 30 * 60_000 }

// L'avviso di una lettura fallita non si chiude: un account che non si e' potuto leggere non e' un account vuoto.
// Sul telefono resta la frase, e l'elenco si apre con un tocco.
function NonLetti({ problemi = [], t }) {
  const largo = useSchermoLargo()
  if (!problemi.length) return null
  const errori = problemi.flatMap((p) => (p.problems ?? []).filter((x) => x.err).map((x) => ({ k: `${p.account}/${p.region}/${x.what}`, testo: `${p.account} · ${x.what}: ${x.err}` })))
  const dettaglio = (
    <>
      {problemi.map((p) => `${p.account}${p.region ? ` (${p.region})` : ''}: ${(p.problems ?? []).map((x) => x.what).join(', ')}`).join(' · ')}. {t('svc.nonLeggibiliSotto')}
      {errori.length > 0 && (
        <details>
          <summary>{t('svc.nonLeggibiliErrori')}</summary>
          {errori.map((e) => (
            <div key={e.k} className="ui-mono ui-mute">
              {e.testo}
            </div>
          ))}
        </details>
      )}
    </>
  )
  const titolo = <b>{t('svc.nonLeggibili', { n: problemi.length })}</b>
  return (
    <div className="ui-readwarn" role="status">
      {largo ? (
        <>
          {titolo} {dettaglio}
        </>
      ) : (
        <details>
          <summary>
            {titolo} {[...new Set(problemi.map((p) => p.account))].join(', ')}
          </summary>
          {dettaglio}
        </details>
      )}
    </div>
  )
}

export default function ServiziPage({ data, servizi = [], flotta = [], deploys, casi = [], accountFilter = [], ambienteLabel, filtri = {}, error, onOpen, t, lang }) {
  const [params, setParams] = useSearchParams()
  const [tendine, setTendine] = useState(false)
  const ore = FINESTRE.includes(Number(params.get('ore'))) ? Number(params.get('ore')) : 24
  const colonna = params.get('ordina')
  const ordine = COLONNE_ORDINE.includes(colonna) ? { colonna, verso: params.get('verso') === 'su' ? 'su' : 'giu' } : null
  const scrivi = (cambia) =>
    setParams(
      (p) => {
        cambia(p)
        return p
      },
      { replace: true },
    )
  const conti = accountFilter?.length ? `&account=${encodeURIComponent([...accountFilter].join(','))}` : ''
  const { data: andamento, error: errMetriche } = usePoll(`/api/servizi/andamento?ore=${ore}&lang=${lang}${conti}`, { intervalMs: RITMO[ore] })

  const righe = useMemo(() => righeServizi({ services: servizi, andamento, deploys, casi }), [servizi, andamento, deploys, casi])
  const ambiente = useMemo(() => flotta.filter((s) => matchesAny(s.account?.key ?? '__none__', accountFilter)), [flotta, accountFilter])

  if (!data && error) return <NonLetto cosa="servizi" errore={error} t={t} />
  if (!data) return <Verdetto resto={t('home.v.attesa')} />

  // I conteggi sono sulla flotta dell'ambiente e non sul filtrato: la frase deve dire la verita' anche con una ricerca
  // dimenticata nel campo.
  const livelli = ambiente.map((s) => livelloConCaso(s, casi))
  const c = { crit: livelli.filter((l) => l === 'crit').length, warn: livelli.filter((l) => l === 'warn').length }
  // Un job schedulato con l'ultima corsa fallita e' giallo: «niente di rotto» sopra il suo nome suonerebbe falso.
  const falliti = ambiente.filter((s, i) => s.overall === 'down' && livelli[i] === 'warn').length
  const dove = ambienteLabel ?? t('svc.tuttiAmbienti')
  const manca = Boolean(error || data.discoveryProblems?.length)
  const verdetto = !ambiente.length
    ? { forte: t('home.v.nessuno'), dettaglio: t('home.v.nessunoSotto') }
    : {
        ...(c.crit
          ? { livello: 'crit', forte: t('svc.v.rotti', { n: c.crit }), resto: c.warn ? t('svc.v.eDaGuardare', { n: c.warn }) : null }
          : c.warn
            ? { livello: 'warn', forte: t('svc.v.daGuardare', { n: c.warn }), resto: falliti ? t('svc.v.eFalliti', { n: falliti }) : t('svc.v.nienteRotto') }
            : seTuttoLetto({ livello: 'ok', forte: t('svc.v.tuttiOk') }, manca, t)),
        dettaglio: servizi.length === ambiente.length ? t('svc.v.in', { tot: ambiente.length, dove }) : t('svc.v.mostrati', { n: servizi.length, tot: ambiente.length, dove }),
      }
  const nonLette = Object.values(andamento?.account ?? {}).filter((a) => a?.error)
  const b = andamento?.bersagli
  const nTendine = quanteTendine({ ...filtri, accountFilter: [] })

  return (
    <>
      <Verdetto {...verdetto} />
      <NonLetti problemi={data.discoveryProblems} t={t} />
      {error && <div className="ui-readwarn">{`${t('content.errorPrefix')} ${error}`}</div>}
      {(errMetriche || nonLette.length > 0) && <div className="ui-readwarn">{t('sl.nonLette', { errore: errMetriche ?? nonLette.map((a) => `${a.label}: ${a.error}`).join(' · ') })}</div>}

      <div className="sl-comandi">
        <input type="search" className="sv-search" value={filtri.nameQuery ?? ''} onChange={(e) => filtri.setNameQuery?.(e.target.value)} placeholder={t('svc.cerca')} aria-label={t('svc.cerca')} />
        <button type="button" className="ui-kbd sv-filtri-btn" aria-expanded={tendine} onClick={() => setTendine((v) => !v)}>
          {nTendine ? t('svc.filtri.n', { n: nTendine }) : t('svc.filtri')}
        </button>
        {filtri.filtersActive && (
          <button type="button" className="ui-kbd" onClick={filtri.resetFilters}>
            {t('sl.togli')}
          </button>
        )}
        <div className={`ui-seg ${tendine ? '' : 'sl-periodo'}`} role="group" aria-label={t('sl.finestra')}>
          {FINESTRE.map((o) => (
            <button key={o} type="button" aria-pressed={ore === o} onClick={() => scrivi((p) => (o === 24 ? p.delete('ore') : p.set('ore', String(o))))}>
              {t(`sl.finestra.${o}`)}
            </button>
          ))}
        </div>
      </div>
      {tendine && <FilterBar {...filtri} />}

      <ElencoServizi
        righe={righe}
        ordine={ordine}
        onOrdine={(o) =>
          scrivi((p) => {
            p.delete('ordina')
            p.delete('verso')
            if (o) p.set('ordina', o.colonna)
            if (o?.verso === 'su') p.set('verso', 'su')
          })
        }
        onApri={onOpen}
        quando={(ts) => fmtAgo(ts, t)}
        vuoto={t('svc.vuoto')}
        t={t}
        lang={lang}
      />
      {b && b.trovati > b.mostrati && <p className="ui-note">{t('sl.tetto', { n: b.mostrati, tot: b.trovati })}</p>}
      {data.discovered && <p className="ui-note">{t('discover.autoDesc', { n: data.discovered.count })}</p>}
    </>
  )
}
