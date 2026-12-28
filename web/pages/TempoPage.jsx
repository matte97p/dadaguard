import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { NonLetto, Tabs, Verdetto, Vista, seTuttoLetto } from '../ui/index.js'
import ElencoTempo from '../components/ElencoTempo.jsx'
import DettaglioTempo from '../components/DettaglioTempo.jsx'
import AndamentoTempo from './AndamentoTempo.jsx'
import { usePoll } from '../usePoll.js'
import { queryCerca } from '../filters.js'
import { filtriTagDaUrl } from '../rilasci.js'
import { indirizzoServizio, trovaServizio } from '../servizioVista.js'
import { MOSTRA, ORE, contaMostra, filtraVoci, mostraDaIndirizzo, passaMostra, prefectComeCron, verdettoTempo, voceDaIndirizzo, vociCron, vociRilasci } from '../elencoTempo.js'

// Il posto «Tempo»: cosa si e' mosso, com'e' finito, e cosa e' rimasto rotto. Una pagina sola per i suoi tre indirizzi:
// `/tempo` (tutto), `/deploy` (i rilasci) e `/cron`. Tutto quello che si sceglie sta nell'indirizzo, cosi' una riga
// aperta o un filtro si mandano a un collega.
const AVANTI = { 24: 3, 168: 0, 720: 0 }
// Una build dura un minuto: dove si guarda uscire un rilascio si rilegge spesso.
const RITMO = { deploy: 15_000, tutto: 60_000 }
// La ricerca va anche al server: si aspetta che chi scrive si fermi.
const ATTESA_CERCA = 400

function useFermo(valore, ms) {
  const [fermo, setFermo] = useState(valore)
  useEffect(() => {
    const timer = setTimeout(() => setFermo(valore), ms)
    return () => clearTimeout(timer)
  }, [valore, ms])
  return fermo
}

// Un orologio che batte solo con qualcosa in corso: su una pagina di cose finite i numeri sono fermi.
function useAdesso(vivo) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), vivo ? 1000 : 30_000)
    return () => clearInterval(timer)
  }, [vivo])
  return now
}

const chiaveTag = (f) => f.slice(0, f.lastIndexOf(':')).toLowerCase()

// Un menu per ogni chiave di tag scelta da chi installa; un tag arrivato da un link che non ha un menu resta visibile
// e si toglie: un filtro attivo che non si vede e' il primo motivo per cui «la pagina e' vuota».
function Tag({ menu, attivi, scrivi, t }) {
  const scegli = (chiave, valore) =>
    scrivi((p) => {
      p.delete('tag')
      for (const f of attivi) if (chiaveTag(f) !== chiave.toLowerCase()) p.append('tag', f)
      if (valore) p.append('tag', `${chiave}:${valore}`)
    })
  return (
    <>
      {Object.entries(menu).map(([chiave, valori]) => {
        const attivo = attivi.find((f) => chiaveTag(f) === chiave.toLowerCase())
        const scelto = attivo ? attivo.slice(attivo.lastIndexOf(':') + 1) : ''
        const uguale = (v) => v.toLowerCase() === scelto.toLowerCase()
        const lista = scelto && !valori.some(uguale) ? [...valori, scelto] : valori
        return (
          <select key={chiave} className="ui-select" aria-label={chiave} value={lista.find(uguale) ?? ''} onChange={(e) => scegli(chiave, e.target.value)}>
            <option value="">{t('runs.tagTutti', { chiave })}</option>
            {lista.map((v) => (
              <option key={v} value={v}>
                {chiave}: {v}
              </option>
            ))}
          </select>
        )
      })}
      {attivi
        .filter((f) => !Object.keys(menu).some((k) => k.toLowerCase() === chiaveTag(f)))
        .map((f) => (
          <button key={f} type="button" className="ui-kbd tl-chip" title={t('rilasci.togliFiltro')} onClick={() => scegli(chiaveTag(f), null)}>
            {f} <span aria-hidden="true">×</span>
          </button>
        ))}
    </>
  )
}

export default function TempoPage({ tipo = 'tutto', services = [], deploys = null, accountFilter = [], refreshKey, t = (k) => k, lang }) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const scrivi = (cambia) =>
    setParams(
      (p) => {
        cambia(p)
        return p
      },
      { replace: true },
    )
  // `mostra=deploy|cron` erano due filtri di `/tempo`: oggi sono le due viste accanto.
  const vecchio = tipo === 'tutto' && ['deploy', 'cron'].includes(params.get('mostra')) ? params.get('mostra') : null
  useEffect(() => {
    if (vecchio) navigate(`/${vecchio}`, { replace: true })
  }, [vecchio, navigate])

  const nelTempo = tipo !== 'tutto' && params.get('vista') === 'andamento'
  const extra =
    tipo === 'tutto' ? null : (
      <Vista
        nome={t('svc.vista')}
        voci={['elenco', 'andamento'].map((k) => ({ key: k, label: t(`tl.vista.${k}`) }))}
        attiva={nelTempo ? 'andamento' : 'elenco'}
        onCambia={(k) => scrivi((p) => (k === 'andamento' ? p.set('vista', k) : p.delete('vista')))}
      />
    )
  const comuni = { tipo, params, scrivi, accountFilter, refreshKey, extra, t, lang }
  return nelTempo ? <AndamentoTempo key={tipo} {...comuni} /> : <Elenco key={tipo} {...comuni} services={services} deploys={deploys} navigate={navigate} />
}

function Elenco({ tipo, params, scrivi, services, deploys, accountFilter, refreshKey, extra, navigate, t, lang }) {
  const conRilasci = tipo !== 'cron'
  const conCron = tipo !== 'deploy'
  const ore = ORE.includes(Number(params.get('ore'))) ? Number(params.get('ore')) : 24
  const mostra = mostraDaIndirizzo(params)
  const inOra = params.get('ordine') === 'tempo'
  const [comandi, setComandi] = useState(false)
  const q = params.get('q') ?? ''
  const cercata = useFermo(q, ATTESA_CERCA)
  const servizi = useMemo(() => (params.get('service') ?? '').split(',').filter(Boolean), [params])
  const tag = useMemo(() => filtriTagDaUrl(`?${params}`), [params])

  const dep = usePoll(`/api/deploys?lang=${lang}&ore=${ore}`, { intervalMs: RITMO[tipo] ?? RITMO.tutto, enabled: conRilasci })
  const cr = usePoll(`/api/runs?minutes=${ore * 60}&lang=${lang}${conCron ? queryCerca(cercata) : ''}${tag.map((f) => `&tag=${encodeURIComponent(f)}`).join('')}`, { intervalMs: 30_000, enabled: conCron })
  const visto = useRef(refreshKey)
  useEffect(() => {
    if (visto.current === refreshKey) return
    visto.current = refreshKey
    if (conRilasci) dep.refresh()
    if (conCron) cr.refresh()
  })

  // L'app ha gia' letto i rilasci di oggi per la home: si parte da quelli mentre arrivano i propri.
  const datiDep = conRilasci ? dep.data ?? deploys : null
  const crons = useMemo(() => {
    if (!cr.data) return []
    // L'orchestratore non ha un account AWS: con un ambiente scelto le sue corse non sono di nessuno di quelli.
    return [...cr.data.crons, ...(accountFilter?.length ? [] : prefectComeCron(cr.data.prefect))]
  }, [cr.data, accountFilter])
  const vivo = crons.some((c) => c.runs?.some((r) => r.running))
  const now = useAdesso(vivo)
  const avanti = AVANTI[ore]
  const asse = { da: now - ore * 3_600_000, fino: now + avanti * 3_600_000, now, ore }

  const tutte = useMemo(
    () => [
      ...vociRilasci(datiDep, { now, ore, conti: accountFilter, t }),
      ...(conCron ? vociCron(crons, { now, ore, avanti, conti: accountFilter, perCron: cr.data?.perCron, t }) : []),
    ],
    [datiDep, crons, conCron, cr.data, now, ore, avanti, accountFilter, t],
  )
  const cercate = useMemo(() => filtraVoci(tutte, { q, servizi }), [tutte, q, servizi])
  const conta = contaMostra(cercate)
  const viste = cercate.filter((v) => passaMostra(v, mostra))

  // ── La riga aperta ──
  const [chiusa, setChiusa] = useState(null)
  const [evento, setEvento] = useState(null)
  const chiave = voceDaIndirizzo(params, tutte)
  // Un cron che l'elenco non ha (ce ne sono troppi, o e' di un altro ambiente) si apre lo stesso: il pannello se lo legge.
  const daFuori = chiave?.startsWith('cron|') && cr.data && !tutte.some((v) => v.key === chiave) ? chiave.slice(5) : null
  const aperta = chiave === chiusa ? null : tutte.find((v) => v.key === chiave) ?? (daFuori ? vociCron([{ key: daFuori, name: daFuori.split('/').slice(1).join('/'), runs: [], corsaAttesa: false }], { now, ore, t })[0] : null)
  const apri = (v, id) => {
    setEvento(id)
    setChiusa(null)
    scrivi((p) => {
      p.delete('apri')
      p.delete('cron')
      if (v.tipo === 'cron') p.set('cron', v.cron.key)
      else p.set('apri', v.key)
    })
  }
  const chiudi = () => {
    // Con `service=` nell'indirizzo la riga si riaprirebbe da sola: si ricorda che e' stata chiusa.
    setChiusa(servizi.length === 1 && aperta?.nome === servizi[0] ? aperta.key : null)
    scrivi((p) => {
      p.delete('apri')
      p.delete('cron')
    })
  }
  const servizio = aperta && aperta.tipo !== 'porta' ? trovaServizio(services, { conto: aperta.account, nome: aperta.nome }) : null

  // ── Cosa non si e' letto ──
  const conti = Object.entries(datiDep ?? {}).filter(([k]) => !accountFilter?.length || accountFilter.includes(k))
  const nonLetti = [
    ...(dep.error ? [t('tl.rilasciNonLetti', { errore: dep.error })] : []),
    ...conti.filter(([, a]) => a.error).map(([k, a]) => t('rilasci.nonLeggibile', { conto: a.label ?? k, errore: a.error })),
    ...(cr.error ? [t('tl.cronNonLetti', { errore: cr.error })] : []),
    ...(conCron ? (cr.data?.problems ?? []).map((p) => t('rilasci.nonLeggibile', { conto: p.account, errore: p.error })) : []),
    ...(conCron && cr.data?.prefect?.error ? [t('rilasci.nonLeggibile', { conto: 'Prefect', errore: cr.data.prefect.error })] : []),
    ...(conCron && cr.data?.truncated ? [t('runs.tooMany', { n: cr.data.crons.length, tot: cr.data.total ?? '?' })] : []),
  ]
  const pronti = (!conRilasci || datiDep || dep.error) && (!conCron || cr.data || cr.error)
  if ((!conRilasci || (dep.error && !datiDep)) && (!conCron || (cr.error && !cr.data))) return <NonLetto cosa={{ tutto: 'tempo', deploy: 'deploy', cron: 'cron' }[tipo]} errore={dep.error ?? cr.error} extra={extra} t={t} />

  // Con una ricerca il server manda solo i cron trovati: il verdetto vale per quelli, e lo dice.
  const giudizio = verdettoTempo(tutte, tipo)
  const parziale = q || tag.length
  const verdetto = !pronti
    ? { resto: t(`tl.v.${{ tutto: 'tutto', deploy: 'dep', cron: 'cron' }[tipo]}.attesa`) }
    : {
        ...seTuttoLetto({ livello: giudizio.livello, forte: t(...giudizio.forte), resto: giudizio.resto ? t(...giudizio.resto) : null }, nonLetti.length, t),
        dettaglio: [t(`tl.finestra.${ore}`), parziale ? t('tl.v.filtrati', { n: cercate.length }) : null].filter(Boolean).join(' · '),
      }
  // Il server non ha ancora cercato questa parola: «niente» sarebbe falso per un cron oltre il tetto.
  const cerco = conCron && cr.data?.query !== undefined && queryCerca(q) && cr.data.query !== q.trim().toLowerCase().slice(0, 64)
  const vuoti = conti.filter(([, a]) => a.noProjects && !(a.builds ?? []).length).map(([k, a]) => a.label ?? k)

  return (
    <>
      <Verdetto {...verdetto} extra={extra} />
      {nonLetti.map((x) => (
        <div key={x} className="ui-readwarn" role="status">
          {x}
        </div>
      ))}
      <div className="tl-comandi">
        <Tabs voci={MOSTRA.filter((k) => k !== 'mano' || conRilasci).map((k) => ({ key: k, label: t(`tl.mostra.${k}`), n: pronti ? conta[k] : null }))} attiva={mostra} onCambia={(k) => scrivi((p) => (p.delete('problems'), p.delete('status'), k === 'tutto' ? p.delete('mostra') : p.set('mostra', k)))} />
        <input type="search" className="tl-campo" value={q} placeholder={t(`tl.cerca.${tipo}`)} aria-label={t(`tl.cerca.${tipo}`)} onChange={(e) => scrivi((p) => (e.target.value ? p.set('q', e.target.value) : p.delete('q')))} />
        {/* Solo sul telefono: ordine e periodo aspettano qui dietro, e l'elenco comincia subito. */}
        <button type="button" className="ui-kbd tl-filtri" aria-expanded={comandi} onClick={() => setComandi((v) => !v)}>
          {inOra || ore !== 24 ? t('svc.filtri.n', { n: Number(inOra) + Number(ore !== 24) }) : t('svc.filtri')}
        </button>
        {servizi.map((s) => (
          <button key={s} type="button" className="ui-kbd tl-chip" title={t('rilasci.togliFiltro')} onClick={() => scrivi((p) => (servizi.length > 1 ? p.set('service', servizi.filter((x) => x !== s).join(',')) : p.delete('service')))}>
            {s} <span aria-hidden="true">×</span>
          </button>
        ))}
        {conCron && <Tag menu={cr.data?.filtriTag ?? {}} attivi={tag} scrivi={scrivi} t={t} />}
        <div className={`ui-seg tl-periodo ${comandi ? '' : 'tl-dietro'}`} role="group" aria-label={t('tl.ordine')}>
          {[false, true].map((x) => (
            <button key={String(x)} type="button" aria-pressed={inOra === x} onClick={() => scrivi((p) => (x ? p.set('ordine', 'tempo') : p.delete('ordine')))}>
              {t(x ? 'tl.ordine.tempo' : 'tl.ordine.stato')}
            </button>
          ))}
        </div>
        <div className={`ui-seg ${comandi ? '' : 'tl-dietro'}`} role="group" aria-label={t('rilasci.finestra')}>
          {ORE.map((o) => (
            <button key={o} type="button" aria-pressed={ore === o} onClick={() => scrivi((p) => (o === 24 ? p.delete('ore') : p.set('ore', String(o))))}>
              {t(`sl.finestra.${o}`)}
            </button>
          ))}
        </div>
      </div>

      {(pronti || tutte.length > 0) && (
        <ElencoTempo
          voci={viste}
          mostra={mostra}
          inOraDiTempo={inOra}
          asse={asse}
          scelta={aperta?.key}
          onApri={apri}
          perCron={cr.data?.perCron}
          vuoto={cerco ? t('runs.cerco', { q: q.trim() }) : t(tutte.length ? 'tempo.vuoto' : 'tl.vuoto')}
          t={t}
          lang={lang}
        />
      )}
      {vuoti.length > 0 && <p className="ui-note">{t('rilasci.dep.senzaProgetti', { conti: vuoti.join(', ') })}</p>}

      <DettaglioTempo
        key={aperta?.key ?? ''}
        voce={aperta}
        evento={evento}
        onEvento={setEvento}
        onChiudi={chiudi}
        onServizio={servizio ? () => navigate(indirizzoServizio(servizio, { tra: services })) : null}
        ore={ore}
        t={t}
        lang={lang}
      />
    </>
  )
}
