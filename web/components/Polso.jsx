import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { fasceLarghe, impila, percorso, percorsoBanda, percorsoPonti, riduci, tacche } from '../grafici.js'
import { istantePolso, polsoFlotta } from '../polso.js'
import { quotaCorta, valoreCorto } from '../servizioVista.js'
import { usePoll } from '../usePoll.js'
import './polso.css'

// Il polso della flotta in cima alla home: richieste, errori e tempo di risposta delle ultime 24 ore, affiancati
// e con lo stesso mirino. Passando su un picco di errori si leggono l'ora, il servizio che li ha fatti e se in
// quel momento e' uscito un rilascio. Le regole stanno in web/polso.js.

const ALTO = 64

const Disegno = memo(function Disegno({ g, w, barre, linea, fascia, colore }) {
  // Tre pixel per colonna: sotto, le fasce si sommano a due a due.
  const gruppo = barre ? Math.max(1, Math.ceil(3 / (w / g.punti))) : 1
  const larghe = fasceLarghe(g, gruppo)
  const colonne = barre ? impila([{ k: 'v', valori: riduci(barre, gruppo, 'somma') }], larghe.punti) : []
  // Senza numeri sull'asse la cima e' il massimo vero: arrotondarla lascerebbe mezzo grafico vuoto.
  const hi = Math.max(0, ...colonne.map((c) => c.totale ?? 0), ...(linea ?? []).filter((v) => v != null), ...(fascia ?? []).filter((v) => v != null)) || 1
  const y = (v) => ALTO - (v / hi) * (ALTO - 4)
  const x = (i) => ((i + 0.5) * w) / g.punti
  const largo = w / larghe.punti
  return (
    <svg width={w} height={ALTO} aria-hidden="true">
      {colonne.map((c) => (c.totale ? <rect key={c.i} x={c.i * largo} y={Math.min(ALTO - 2, y(c.totale))} width={Math.max(1, largo - 1)} height={Math.max(2, ALTO - y(c.totale))} fill={colore} /> : null))}
      {fascia && <path d={percorsoBanda(fascia, linea, x, y)} fill={colore} className="po-fascia" />}
      {linea && !fascia && <path d={percorsoBanda(linea, linea.map((v) => (v == null ? null : 0)), x, y)} fill={colore} className="po-fascia" />}
      {linea && <path d={percorsoPonti(linea, x, y)} stroke={colore} className="po-linea po-ponte" />}
      {linea && <path d={percorso(linea, x, y)} stroke={colore} className="po-linea" />}
      <line x1="0" x2={w} y1={ALTO - 0.5} y2={ALTO - 0.5} className="po-base" />
    </svg>
  )
})

// La larghezza del primo grafico (sono tutti uguali). Il ref e' una funzione: il grafico compare solo quando
// arrivano i dati, e un effetto al montaggio misurerebbe qualcosa che non c'e' ancora.
function useLarghezza() {
  const [w, setW] = useState(0)
  const osserva = useRef(null)
  const ref = useCallback((el) => {
    osserva.current?.disconnect()
    if (!el) return
    setW(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    osserva.current = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    osserva.current.observe(el)
  }, [])
  return [ref, w]
}

export default function Polso({ accountFilter = [], cambiamenti = [], services = [], onApriServizio, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const conti = accountFilter?.length ? `&account=${encodeURIComponent([...accountFilter].join(','))}` : ''
  // Lo stesso indirizzo della vista «Andamento»: stessa cache sul server, nessuna metrica pagata due volte.
  const { data, error } = usePoll(`/api/servizi/andamento?ore=24&lang=${lang}${conti}`, { intervalMs: 5 * 60_000 })
  const p = useMemo(() => polsoFlotta(data, { accountFilter, cambiamenti }), [data, accountFilter, cambiamenti])
  const [i, setI] = useState(null)
  const [ref, w] = useLarghezza()

  if (error && !data) return <div className="ui-readwarn">{t('polso.nonLetto', { errore: error })}</div>
  if (!data) return <div className="po po-attesa" role="status" aria-label={t('ui.arriva')} />
  if (!p) return null

  const { griglia: g, serie, totale } = p
  const qui = istantePolso(p, i)
  const n = (v) => valoreCorto(v, 'n', lang)
  const ms = (v) => valoreCorto(v, 'ms', lang)
  const xt = (ts) => ((ts - g.inizio) / (g.passoMs * g.punti)) * w
  const ora = (ts) => new Date(ts).toLocaleTimeString(lang === 'it' ? 'it-IT' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
  const chi = (s) => {
    const svc = services.find((x) => x.name === s.servizio && x.account?.key === s.account)
    const nome = `${s.servizio} (${p.etichette[s.account] ?? s.account})`
    return svc && onApriServizio ? (
      <button type="button" onClick={() => onApriServizio(svc)}>
        {nome}
      </button>
    ) : (
      <b>{nome}</b>
    )
  }
  const sbaglia = qui ? qui.chi : p.colpevoli[0]
  const carte = p.servizi.length
    ? [
        {
          k: 'richieste',
          titolo: t('andamento.richieste'),
          numero: n(qui ? qui.richieste : totale.richieste),
          sotto: qui?.rilascio ? t('polso.rilascio', { servizio: qui.rilascio.servizio }) : t('polso.servizi', { n: p.servizi.length }),
          disegno: { linea: serie.richieste, colore: 'var(--chart-1)' },
        },
        {
          k: 'errori',
          titolo: t('andamento.errori'),
          numero: n(qui ? qui.errori : totale.errori),
          accanto: qui ? null : totale.errori > 0 ? quotaCorta(totale.tasso, lang) : null,
          livello: qui ? null : p.livello,
          sotto: sbaglia ? (
            <>
              {t(qui || p.colpevoli.length === 1 ? 'polso.da' : 'polso.soprattutto')} {chi(sbaglia)}
            </>
          ) : (
            t('polso.nessunErrore')
          ),
          disegno: { barre: serie.errori, colore: 'var(--crit-pieno)' },
        },
        {
          k: 'tempo',
          titolo: t('polso.tempo'),
          numero: ms(qui ? qui.p50 : totale.p50),
          accanto: t('polso.lenti', { v: ms(qui ? qui.p90 : totale.p90) }),
          sotto: !qui && p.lento && p.servizi.length > 1 ? <>{t('polso.piuLento')} {chi(p.lento)}</> : null,
          disegno: { linea: serie.p50, fascia: serie.p90, colore: 'var(--chart-1)' },
        },
      ]
    : []

  const daEvento = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(g.punti - 1, Math.floor(((e.clientX - r.left) / r.width) * g.punti)))
  }
  const tasti = (e) => {
    const passo = e.shiftKey ? 12 : 1
    if (e.key === 'ArrowRight') setI((v) => Math.min(g.punti - 1, v == null ? g.punti - 1 : v + passo))
    else if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v == null ? g.punti - 1 : v - passo))
    else if (e.key === 'Escape') setI(null)
    else return
    e.preventDefault()
  }
  const apriTutti = () => {
    try {
      localStorage.setItem('dadaguard-view', 'andamento')
    } catch {
      /* senza memoria del browser si apre l'elenco */
    }
    navigate('/servizi')
  }
  // Un'ora a ridosso del bordo uscirebbe dalla scheda.
  const segni = tacche(g, lang, { max: 4 }).filter((s) => xt(s.t) > 18 && xt(s.t) < w - 18)

  return (
    <section className="po" data-view="polso" aria-label={t('polso.titolo')}>
      <header>
        <h2>{t('polso.titolo')}</h2>
        <span>{qui ? ora(qui.t) : t('polso.finestra')}</span>
        {p.servizi.length > 0 && (
          <button type="button" onClick={apriTutti}>
            {t('polso.tutti')}
          </button>
        )}
      </header>
      {p.nonLetti.length > 0 && <div className="ui-readwarn">{p.nonLetti.map((a) => t('polso.contoNonLetto', { conto: a.label, errore: a.errore })).join(' · ')}</div>}
      {p.tagliati && <p className="po-nota">{t('polso.tagliati', p.tagliati)}</p>}
      <div className="po-carte">
        {carte.map((c, k) => (
          <div key={c.k} className="po-carta" data-misura={c.k}>
            <h3>{c.titolo}</h3>
            <p className="po-numero">
              <b className={c.livello ? `ui-t-${c.livello}` : undefined}>{c.numero}</b>
              {c.accanto && <span>{c.accanto}</span>}
            </p>
            <p className="po-sotto">{c.sotto}</p>
            <div
              className="po-grafico"
              ref={k === 0 ? ref : undefined}
              role="img"
              tabIndex={0}
              aria-label={`${c.titolo}: ${c.numero}. ${t('polso.tastiera')}`}
              onPointerMove={(e) => setI(daEvento(e))}
              onPointerDown={(e) => setI(daEvento(e))}
              onPointerLeave={() => setI(null)}
              onKeyDown={tasti}
              onBlur={() => setI(null)}
            >
              {w > 0 && <Disegno g={g} w={w} {...c.disegno} />}
              {p.rilasci.map((r) => (
                <i key={r.key} className={`po-rilascio ${r.etichetta === 'fallito' ? 'po-fallito' : ''} ${qui?.rilascio === r ? 'po-questo' : ''}`} style={{ left: xt(r.ts) }} />
              ))}
              {i != null && <i className="po-mirino" style={{ left: xt(g.inizio + (i + 0.5) * g.passoMs) }} />}
            </div>
            <div className="po-asse" aria-hidden="true">
              {segni.map((s) => (
                <span key={s.t} style={{ left: xt(s.t) }}>
                  {s.label}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      {p.rilasci.length > 0 && (
        <p className="po-legenda">
          <i className="po-segno" /> {t('polso.legenda', { n: p.rilasci.length })}
        </p>
      )}
    </section>
  )
}
