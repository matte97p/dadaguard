import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { impila, percorso, percorsoBanda, percorsoPonti, tacche, tondo, fasceLarghe, riduci } from '../grafici.js'
import './strisce.css'

// LE STRISCE: piu' misure della stessa cosa, una sotto l'altra, sulla STESSA linea del tempo. Il mirino le
// attraversa tutte e i numeri a sinistra diventano quelli di quell'istante: e' cosi' che si vede che gli errori
// sono saliti nel minuto del rilascio. Due misure con scale diverse non stanno mai nello stesso riquadro.
//
// Il mirino e la selezione vivono in un foglio trasparente steso sopra i grafici: muovendo il mouse si sposta
// una riga, i disegni sotto non si rifanno.

function useLarghezza(iniziale = 800) {
  const ref = useRef(null)
  const [w, setW] = useState(iniziale)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    setW(el.clientWidth || iniziale)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width) || iniziale))
    ro.observe(el)
    return () => ro.disconnect()
  }, [iniziale])
  return [ref, w]
}

const Disegno = memo(function Disegno({ g, serie, w, h, formato, massimoFisso }) {
  const barre = serie.filter((s) => s.forma === 'barre')
  // Una colonna sotto i quattro pixel e' un pettine: le fasce si sommano a due a due, a tre a tre
  // (`modo: 'max'` per una durata, che non si somma).
  const gruppo = barre.length ? Math.max(1, Math.ceil(4 / (w / g.punti))) : 1
  const larghe = fasceLarghe(g, gruppo)
  const pile = barre.length ? impila(barre.map((s) => ({ k: s.k, valori: riduci(s.valori, gruppo, s.modo ?? 'somma') })), larghe.punti) : []
  const linee = serie.filter((s) => s.forma !== 'barre')
  const alto = Math.max(0, ...pile.map((p) => p.totale ?? 0), ...linee.flatMap((s) => s.valori.filter((v) => v != null)))
  const hi = massimoFisso ? Math.max(massimoFisso, alto) : tondo(alto || 1)
  const su = 8
  const y = (v) => h - (v / hi) * (h - su)
  const x = (i) => ((i + 0.5) * w) / g.punti
  const xt = (t) => ((t - g.inizio) / (g.passoMs * g.punti)) * w
  const banda = (larghe.passoMs / (g.passoMs * g.punti)) * w
  const lb = Math.max(1, banda - (banda > 5 ? 2 : 1))
  return (
    <svg width={w} height={h} aria-hidden="true">
      <line x1="0" x2={w} y1={su} y2={su} className="gx-griglia" />
      <line x1="0" x2={w} y1={(h + su) / 2} y2={(h + su) / 2} className="gx-griglia" />
      {pile.map((p) =>
        p.pezzi.map((q) => {
          if (!q.v) return null
          const x0 = Math.max(0, xt(larghe.inizio + p.i * larghe.passoMs))
          const alta = Math.max(2, y(q.da) - y(q.a))
          return <rect key={`${p.i}${q.k}`} x={x0} y={y(q.da) - alta} width={lb} height={alta} rx={lb > 6 ? 2 : 0} fill={barre.find((s) => s.k === q.k).colore} />
        }),
      )}
      {linee
        .filter((s) => s.forma === 'fascia')
        .map((s) => (
          <g key={s.k}>
            <path d={percorsoBanda(s.valori, serie.find((q) => q.k === s.sotto)?.valori ?? [], x, y)} fill={s.colore} className="gx-fascia" />
            <path d={percorso(s.valori, x, y)} stroke={s.colore} className="gx-linea gx-linea-alta" />
          </g>
        ))}
      {linee
        .filter((s) => s.forma === 'linea')
        .map((s) => (
          <g key={s.k}>
            <path d={percorsoPonti(s.valori, x, y)} stroke={s.colore} className="gx-linea gx-ponte" />
            <path d={percorso(s.valori, x, y)} stroke={s.colore} className="gx-linea" />
          </g>
        ))}
      <line x1="0" x2={w} y1={h - 0.5} y2={h - 0.5} className="gx-base" />
      <text x="0" y={su - 1} dy="10" className="gx-max">
        {formato(hi)}
      </text>
    </svg>
  )
})

const ora = (t, lang, giorno) =>
  new Date(t).toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB', { ...(giorno ? { weekday: 'short', day: 'numeric' } : {}), hour: '2-digit', minute: '2-digit' })

// Una riga `ferma` (tutta a zero) sta in una striscia bassa: un riquadro vuoto grande quanto un grafico vero
// ruba il posto alle misure che dicono qualcosa.
// `righe`: { k, titolo, serie, formato, numero, sotto, tono, nomi, massimoFisso, ferma }. `corsie`: righe sottili di cose
// che succedono (rilasci, esecuzioni), { k, titolo, numero, segni: [{ k, da, a, tono, testo, onScegli }] }.
// `scelta`: { da, a } o null; `onScelta` la riceve quando si trascina o si fa clic su una fascia.
export default function Strisce({ griglia: g, righe = [], corsie = [], scelta = null, onScelta, lang = 'it', etichetta, allinea, vuoto }) {
  const [ref, w] = useLarghezza()
  const [i, setI] = useState(null)
  const [trascina, setTrascina] = useState(null)
  const durata = g.passoMs * g.punti
  const xt = (t) => ((t - g.inizio) / durata) * w
  const giorno = durata > 24 * 3_600_000
  const tacc = useMemo(() => tacche(g, lang, { max: w < 480 ? 4 : 8 }), [g, lang, w])
  const daEvento = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(g.punti - 1, Math.floor(((e.clientX - r.left) / r.width) * g.punti)))
  }
  const tempo = (k) => g.inizio + k * g.passoMs
  const scegli = (a, b) => onScelta?.(allinea(g, tempo(Math.min(a, b)), tempo(Math.max(a, b))))
  const [xa, xb] = trascina ? [tempo(Math.min(trascina.da, trascina.a)), tempo(Math.max(trascina.da, trascina.a) + 1)] : scelta ? [scelta.da, scelta.a] : [null, null]
  const linee = corsie.flatMap((c) => c.segni.filter((s) => s.linea))
  // Un segno fra le ore, cliccabile, sta sopra il foglio del mirino.
  const foglio = {
    onPointerMove: (e) => {
      const k = daEvento(e)
      setI(k)
      if (trascina) setTrascina((x) => ({ ...x, a: k }))
    },
    onPointerDown: (e) => {
      if (e.button !== 0 || e.pointerType === 'touch') return
      e.currentTarget.setPointerCapture?.(e.pointerId)
      const k = daEvento(e)
      setTrascina({ da: k, a: k })
    },
    onPointerUp: (e) => {
      if (!trascina) return
      const k = daEvento(e)
      setTrascina(null)
      scegli(trascina.da, k)
    },
    onClick: (e) => {
      // Col dito non si trascina (serve a scorrere la pagina): un tocco sceglie la fascia.
      if (e.nativeEvent.pointerType === 'touch') scegli(daEvento(e), daEvento(e))
    },
    onPointerLeave: () => setI(null),
    onPointerCancel: () => setTrascina(null),
    onKeyDown: (e) => {
      const passo = e.shiftKey ? 10 : 1
      if (e.key === 'ArrowRight') setI((x) => Math.min(g.punti - 1, x == null ? g.punti - 1 : x + passo))
      else if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x == null ? g.punti - 1 : x - passo))
      else if (e.key === 'Enter' && i != null) scegli(i, i)
      else if (e.key === 'Escape') {
        setI(null)
        onScelta?.(null)
      } else return
      e.preventDefault()
    },
    onBlur: () => setI(null),
  }
  return (
    <div className="gx" data-view="strisce">
      <div className="gx-testi">
        {corsie.map((c) => (
          <div key={c.k} className="gx-testo gx-testo-corsia">
            <h3>{c.titolo}</h3>
            {c.numero && <span>{c.numero}</span>}
          </div>
        ))}
        {righe.map((r) => (
          <div key={r.k} className={`gx-testo ${r.ferma ? 'gx-ferma' : ''}`} data-striscia={r.k}>
            <h3>{r.titolo}</h3>
            <b className={r.tono && i == null ? `ui-t-${r.tono}` : undefined}>{i == null ? r.numero : r.formato(valoreGuida(r, i))}</b>
            {r.serie.length > 1 && !r.ferma ? (
              <ul>
                {r.serie.map((s) => (
                  <li key={s.k}>
                    <i className={`gx-segno-${s.forma}`} style={{ '--c': s.colore }} />
                    {r.nomi[s.k]}
                    {i != null && <em>{r.formato(s.valori[i])}</em>}
                  </li>
                ))}
              </ul>
            ) : null}
            {i == null && r.sotto && <small className={r.tono ? `ui-t-${r.tono}` : undefined}>{r.sotto}</small>}
          </div>
        ))}
      </div>
      <div className="gx-disegni" ref={ref}>
        {corsie.map((c) => (
          <div key={c.k} className="gx-corsia">
            {c.segni.map((s) => {
              const a = Math.max(0, xt(s.da))
              const lungo = s.a != null ? Math.max(5, Math.min(w, xt(s.a)) - a) : null
              const Che = s.onScegli ? 'button' : 'span'
              return (
                <Che
                  key={s.k}
                  type={s.onScegli ? 'button' : undefined}
                  className={`gx-evento gx-e-${s.tono}${lungo == null ? ' gx-punto' : ''}${s.scelto ? ' gx-scelto' : ''}`}
                  style={{ left: a, width: lungo ?? undefined }}
                  title={s.testo}
                  aria-label={s.testo}
                  onClick={s.onScegli}
                />
              )
            })}
            {!c.segni.length && <span className="gx-niente">{c.vuoto}</span>}
          </div>
        ))}
        <div className="gx-pila">
          {righe.map((r) => (
            <div key={r.k} className={`gx-riga ${r.ferma ? 'gx-ferma' : ''}`}>
              {r.ferma ? null : r.serie.every((s) => s.nonLetta) ? <span className="gx-niente">{vuoto}</span> : <Disegno g={g} serie={r.serie} w={w} h={72} formato={r.formato} massimoFisso={r.massimoFisso} />}
            </div>
          ))}
          {linee.map((s) => (
            <i key={s.k} className={`gx-linea-evento gx-e-${s.tono}`} style={{ left: xt(s.da) }} />
          ))}
          {xa != null && <i className="gx-scelta" style={{ left: xt(xa), width: Math.max(2, xt(xb) - xt(xa)) }} />}
          {i != null && (
            <i className="gx-mirino" style={{ left: xt(tempo(i) + g.passoMs / 2) }}>
              <span className={i > g.punti / 2 ? 'gx-sinistra' : undefined}>{ora(tempo(i), lang, giorno)}</span>
            </i>
          )}
          <div className="gx-foglio" tabIndex={0} role="group" aria-label={etichetta} {...foglio} />
        </div>
        <div className="gx-asse">
          {tacc.map((k) => (
            <span key={k.t} className={xt(k.t) > w - 30 ? 'gx-ultima' : xt(k.t) < 30 ? 'gx-prima' : undefined} style={{ left: xt(k.t) }}>
              {k.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

const valoreGuida = (r, i) => {
  if (r.somma) return r.serie.reduce((a, s) => (s.valori[i] == null ? a : (a ?? 0) + s.valori[i]), null)
  return (r.serie.find((s) => s.k === r.guida) ?? r.serie[0]).valori[i]
}
