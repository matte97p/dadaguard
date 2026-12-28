import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RightOutlined } from '@ant-design/icons'
import { NonLetto, Sparkline, Strisce, Verdetto } from '../ui/index.js'
import { percorso, ultimoPezzo } from '../elencoTempo.js'
import { usePoll } from '../usePoll.js'
import { durata, fmtAgo } from '../format.js'
import { etichettaFascia, numero } from '../grafici.js'
import { prossimoOrdine } from '../elencoServizi.js'
import { matchesAny } from '../filters.js'
import { griglia } from '../../shared/tempiSerie.js'
import { GIORNI, andamentoCron, andamentoRilasci, ordinaAndamento, percento } from '../andamentoTempo.js'
import '../components/andamentotempo.css'

// «Nel tempo»: quanti rilasci o corse, quanti falliti, quanto ci mettono, e chi e' il peggiore. Una vista sola per i
// rilasci e per i cron: cambiano le serie, non il modo di leggerle.
const COLORE = { ci: 'var(--chart-1)', attese: 'var(--chart-neutro)', build: 'var(--chart-2)', deploy: 'var(--chart-3)' }
const FASCIA = [
  { k: 'p90', forma: 'fascia', sotto: 'p50', colore: 'var(--chart-1)' },
  { k: 'p50', forma: 'linea', colore: 'var(--chart-1)' },
]
// L'articolo davanti alla percentuale: «il 75%», «l'81%», «lo 0%». Solo in italiano; in inglese non si usa.
const articolo = (n) => (n === 0 ? 'lo ' : n === 1 || n === 8 || n === 11 || (n >= 80 && n <= 89) ? "l'" : 'il ')

function fuso() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {
    return ''
  }
}

const barre = (k, colore, valori) => ({ k, forma: 'barre', colore, valori })

function strisceRilasci(a, t, d) {
  const { serie, kpi, campo } = a
  const pezzi = Object.fromEntries(serie.pezzi.map((p) => [p.k, p.valori]))
  const f = kpi.falliti
  return [
    {
      k: 'quanti',
      titolo: t('ta.rilasci'),
      serie: [barre('ok', 'var(--ok)', serie.riusciti), barre('ko', 'var(--crit-pieno)', serie.falliti)],
      nomi: { ok: t('tempi.riuscite'), ko: t('tempi.fallite') },
      somma: true,
      formato: (v) => String(v ?? 0),
      numero: String(f?.tot ?? 0),
      sotto: f?.n ? t('ta.falliti', { n: f.n, pct: percento(f.n, f.tot) }) : t('ta.nessunFallito'),
      tono: f?.tasso >= 0.25 ? 'crit' : f?.tasso > 0.1 ? 'warn' : null,
    },
    {
      k: 'durata',
      titolo: t(`ta.durata.${campo}`),
      serie: FASCIA.map((x) => ({ ...x, valori: serie[campo][x.k] })),
      nomi: { p50: t('ta.solito'), p90: t('ta.lenti') },
      guida: 'p50',
      formato: d,
      numero: d(kpi[campo]?.p50),
      sotto: kpi[campo] ? t('tempi.lentiBreve', { d: d(kpi[campo].p90) }) : null,
    },
    {
      k: 'fasi',
      titolo: t('tempi.pila.titolo'),
      serie: a.pezzi.filter((k) => pezzi[k].some((v) => v != null)).map((k) => ({ ...barre(k, COLORE[k], pezzi[k]), modo: 'max' })),
      nomi: Object.fromEntries(a.pezzi.map((k) => [k, t(`tempi.pezzo.${k}`)])),
      somma: true,
      formato: d,
      numero: null,
      sotto: null,
    },
  ]
}

function strisceCron(a, t, d) {
  const { serie, kpi } = a
  const tasso = kpi.tassoFallite
  return [
    {
      k: 'quanti',
      titolo: t('cronStorico.t.corse'),
      serie: [
        barre('riuscite', 'var(--ok)', serie.riuscite),
        ...(kpi.nonLette ? [barre('nonLette', 'var(--chart-neutro)', serie.nonLette)] : []),
        barre('saltate', 'var(--warn-pieno)', serie.saltate),
        barre('fallite', 'var(--crit-pieno)', serie.fallite),
      ],
      nomi: Object.fromEntries(['riuscite', 'fallite', 'saltate', 'nonLette'].map((k) => [k, t(`cronStorico.${k}`)])),
      somma: true,
      formato: (v) => String(v ?? 0),
      numero: String(kpi.corse),
      sotto: kpi.fallite || kpi.saltate ? t('ta.corseMale', { f: kpi.fallite, s: kpi.saltate }) : t('ta.nessunaMale'),
      tono: tasso >= 0.1 ? 'crit' : kpi.fallite || kpi.saltate ? 'warn' : null,
    },
    {
      k: 'durata',
      titolo: t('cronStorico.t.durata'),
      serie: FASCIA.map((x) => ({ ...x, valori: serie[x.k] })),
      nomi: { p50: t('ta.solito'), p90: t('ta.lenti') },
      guida: 'p50',
      formato: d,
      numero: d(kpi.durata?.p50),
      sotto: kpi.durata?.p90 != null ? t('cronStorico.t.lenti', { d: d(kpi.durata.p90) }) : null,
    },
  ]
}

const Num = ({ et, valore, sotto, livello, className = '' }) => (
  <span className={`ta-num ${className}`} data-et={et}>
    <b className={livello ? `ui-t-${livello}` : undefined}>{valore ?? '-'}</b>
    {sotto && <small>{sotto}</small>}
  </span>
)

function Tabella({ tipo, righe, passoMs, onApri, t, lang }) {
  const [ordine, setOrdine] = useState(null)
  const d = (ms) => durata(ms, t)
  const cron = tipo === 'cron'
  const giorno = (ms) => new Date(ms).toLocaleDateString(lang === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'short' })
  const testa = (c, testo) => (
    <button type="button" aria-pressed={ordine?.colonna === c} title={t('sl.ordina')} onClick={() => setOrdine(prossimoOrdine(ordine, c))}>
      {testo}
      {ordine?.colonna === c && <i aria-hidden="true">{ordine.verso === 'giu' ? ' ↓' : ' ↑'}</i>}
    </button>
  )
  return (
    <div className={`ta ta-${tipo}`} data-view="andamento-tabella">
      <div className="ta-testa">
        <span>{t(cron ? 'cronStorico.tab.cron' : 'tempi.tab.servizio')}</span>
        {testa('n', t(cron ? 'cronStorico.tab.corse' : 'ta.rilasci'))}
        {testa('ko', t(cron ? 'cronStorico.tab.fallite' : 'tempi.tab.falliti'))}
        {cron && testa('saltate', t('cronStorico.tab.saltate'))}
        {testa('p50', t('cronStorico.tab.solito'))}
        {cron ? (
          <span className="ta-dx">{t('cronStorico.tab.ultima')}</span>
        ) : (
          <>
            <span className="ta-dx">{t('tempi.tab.fase')}</span>
            {testa('verde', t('tempi.tab.verde'))}
            <span className="ta-dx">{t('tempi.tab.daStaging')}</span>
          </>
        )}
        <span />
      </div>
      {ordinaAndamento(righe, ordine).map((r) => {
        const quota = r.conEsito && r.ko != null ? r.ko / r.conEsito : null
        return (
          <button key={r.k} type="button" className="ta-riga" onClick={() => onApri(r)}>
            <span className="ta-nome">
              <b>
                {ultimoPezzo(r.nome)}
              </b>
              <small>{[r.conto, cron && t(`runs.type.${r.tipo === 'lambda' ? 'lambda' : 'ecs'}`), cron && !r.acceso && t('cronStorico.spento'), percorso(r.nome)].filter(Boolean).join(' · ')}</small>
              {r.errore && <small className="ui-t-crit">{r.errore}</small>}
              {r.lento && <small className="ui-t-warn">{t(cron ? 'cronStorico.lentoTip' : 'ta.lentaTip', { dopo: d(r.lento.dopo), prima: d(r.lento.prima) })}</small>}
            </span>
            <Num et={t(cron ? 'cronStorico.tab.corse' : 'ta.rilasci')} valore={r.n} sotto={r.copertoDa ? t('cronStorico.storicoDa', { quando: giorno(r.copertoDa) }) : null} />
            <Num
              et={t(cron ? 'cronStorico.tab.fallite' : 'tempi.tab.falliti')}
              valore={r.ko}
              sotto={r.ko ? percento(r.ko, r.conEsito) : r.ko == null && !r.errore ? t('cronStorico.nonLetto') : null}
              livello={!r.ko ? null : quota >= (cron ? 0.1 : 0.25) ? 'crit' : 'warn'}
            />
            {cron && <Num et={t('cronStorico.tab.saltate')} valore={r.saltate} sotto={r.saltate == null && !r.errore && r.acceso ? t('cronStorico.nonCalcolabile') : null} livello={r.saltate ? 'warn' : null} />}
            <span className="ta-num ta-durata" data-et={t('cronStorico.tab.solito')}>
              <Sparkline valori={r.valori} livello={r.lento ? 'warn' : 'info'} larghezza={80} altezza={26} />
              <span>
                <b>{r.p50 != null ? d(r.p50) : '-'}</b>
                {r.p90 != null && <small>{t('sl.lenti', { v: d(r.p90) })}</small>}
              </span>
            </span>
            {cron ? (
              // Dalle metriche di Lambda si sa la FASCIA dell'ultima corsa, non l'ora: si dice quella.
              <Num et={t('cronStorico.tab.ultima')} valore={!r.ultima ? null : r.ultima.esatta ? fmtAgo(r.ultima.t, t) : etichettaFascia(r.ultima.t, passoMs, lang)} />
            ) : (
              <>
                <Num et={t('tempi.tab.fase')} valore={r.fase ? t(`tempi.fase.${r.fase.k}`) : null} sotto={r.fase ? d(r.fase.p50) : null} />
                <Num et={t('tempi.tab.verde')} valore={r.verde ? d(r.verde.p50) : null} sotto={r.verde ? t('tempi.volte', { n: r.verde.n }) : null} />
                {/* Un merge commit ha un altro sha: dove l'abbinamento non c'e' si dice, invece di inventarlo. */}
                <Num et={t('tempi.tab.daStaging')} valore={r.daStaging ? d(r.daStaging.p50) : null} sotto={r.daStaging ? t('tempi.daStagingSotto', { n: r.daStaging.n }) : r.nonAbbinato ? t('tempi.nonAbbinato') : null} />
              </>
            )}
            <RightOutlined className="ta-freccia" aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}

export default function AndamentoTempo({ tipo, params, scrivi, accountFilter = [], refreshKey, extra, t, lang }) {
  const navigate = useNavigate()
  const cron = tipo === 'cron'
  const chiesti = Number(params.get('giorni'))
  const giorni = GIORNI[tipo].includes(chiesti) ? chiesti : 7
  const q = params.get('q') ?? ''
  const servizi = useMemo(() => (params.get('service') ?? '').split(',').filter(Boolean), [params])
  const tz = useMemo(fuso, [])
  const { data, error, refresh } = usePoll(cron ? `/api/runs/storico?giorni=${giorni}&tz=${encodeURIComponent(tz)}&lang=${lang}` : `/api/deploys/storico?giorni=${giorni}&lang=${lang}`, { intervalMs: 600_000 })
  const visto = useRef(refreshKey)
  useEffect(() => {
    if (visto.current === refreshKey) return
    visto.current = refreshKey
    refresh()
  })

  const d = (ms) => durata(ms, t)
  const g = useMemo(() => (cron ? { inizio: data?.inizio, passoMs: data?.passoMs, punti: data?.punti ?? 0 } : griglia({ giorni: data?.giorni ?? giorni })), [cron, data, giorni])
  const a = useMemo(
    () => (!data ? null : cron ? andamentoCron(data, { conti: accountFilter, q }) : andamentoRilasci(data, g, { giorni, conti: accountFilter, servizi, q })),
    [data, cron, g, giorni, accountFilter, servizi, q],
  )
  if (error && !data) return <NonLetto cosa={cron ? 'cron' : 'deploy'} errore={error} extra={extra} t={t} />

  const finestra = t(`tempi.finestra.${giorni}`)
  const kpi = a?.kpi
  const misura = cron ? null : kpi?.[a?.campo]
  const verdetto = !a
    ? { resto: t(cron ? 'cronStorico.v.attesa' : 'rilasci.dep.v.attesa') }
    : cron
      ? kpi.noti
        ? {
            forte: t(`cronStorico.v.forte${a.uno ? 'Uno' : ''}${kpi.nonLette ? 'Noti' : ''}`, { nome: a.uno?.nome, pct: kpi.quotaBene, art: articolo(kpi.quotaBene) }),
            resto: t(`cronStorico.v.${kpi.fallite && kpi.saltate ? 'resto' : kpi.fallite ? 'restoF' : kpi.saltate ? 'restoS' : 'restoPulito'}`, { f: kpi.fallite, s: kpi.saltate, finestra }),
            dettaglio: t(kpi.nonLette ? 'cronStorico.v.dettaglioNonLette' : 'cronStorico.v.dettaglio', { n: kpi.corse, c: a.righe.length, x: kpi.nonLette }),
          }
        : { resto: t('cronStorico.v.vuoto', { finestra }) }
      : misura
        ? { forte: t('tempi.v.forte', { d: d(misura.p50) }), resto: t(`tempi.v.resto.${a.campo}`, { lenti: d(misura.p90) }), dettaglio: [t('tempi.v.dettaglio', { finestra, n: misura.n }), t('ta.alGiorno', { n: numero(kpi.alGiorno, lang) })].join(', ') }
        : { resto: t('tempi.v.vuoto', { finestra }) }
  const strisce = !a ? [] : (cron ? strisceCron(a, t, d) : strisceRilasci(a, t, d)).filter((r) => r.serie?.length)

  return (
    <>
      <Verdetto {...verdetto} extra={extra} />
      {error && <div className="ui-readwarn">{error}</div>}
      {Object.entries(data?.account ?? {})
        .filter(([k, x]) => x.error && matchesAny(k, accountFilter))
        .map(([k, x]) => (
          <div key={k} className="ui-readwarn">
            {t('rilasci.nonLeggibile', { conto: x.label ?? k, errore: x.error })}
          </div>
        ))}
      {data?.ciNota === 'parziale' && <div className="ui-readwarn">{t('rilasci.dep.tempi.parziale', { repo: (data.nonLetti ?? []).join(', ') })}</div>}

      <div className="tl-comandi">
        <input type="search" className="tl-campo" value={q} placeholder={t(cron ? 'ta.cercaCron' : 'ta.cercaServizio')} aria-label={t(cron ? 'ta.cercaCron' : 'ta.cercaServizio')} onChange={(e) => scrivi((p) => (e.target.value ? p.set('q', e.target.value) : p.delete('q')))} />
        {servizi.map((s) => (
          <button key={s} type="button" className="ui-kbd tl-chip" title={t('rilasci.togliFiltro')} onClick={() => scrivi((p) => p.delete('service'))}>
            {s} <span aria-hidden="true">×</span>
          </button>
        ))}
        <div className="ui-seg tl-periodo" role="group" aria-label={t('rilasci.finestra')}>
          {GIORNI[tipo].map((n) => (
            <button key={n} type="button" aria-pressed={giorni === n} onClick={() => scrivi((p) => (n === 7 ? p.delete('giorni') : p.set('giorni', String(n))))}>
              {t(`tempi.finestraBreve.${n}`)}
            </button>
          ))}
        </div>
      </div>

      {a && g.punti > 0 && a.righe.length > 0 && <Strisce griglia={g} righe={strisce} lang={lang} etichetta={t('sv.strisce')} vuoto={t('sv.nonLette')} />}
      {a &&
        (a.righe.length ? (
          <Tabella
            tipo={tipo}
            righe={a.righe}
            passoMs={g.passoMs}
            onApri={(r) => navigate(cron ? `/cron?cron=${encodeURIComponent(r.k)}` : `/deploy?service=${encodeURIComponent(r.nome)}`)}
            t={t}
            lang={lang}
          />
        ) : (
          <div className="ta">
            <p className="ui-vuoto">{t(cron ? 'cronStorico.vuoto' : 'rilasci.dep.tempi.vuoto')}</p>
          </div>
        ))}
      {data?.ciNota === 'senza-app' && <p className="ui-note">{t('rilasci.dep.tempi.senzaApp')}</p>}
      {data?.ciNota === 'job-in-arrivo' && <p className="ui-note">{t('tempi.jobInArrivo')}</p>}
      {cron && a && <p className="ui-note">{t('cronStorico.notaFonti')}</p>}
    </>
  )
}
