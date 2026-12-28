import { useEffect, useMemo, useRef, useState } from 'react'
import { SearchOutlined, CloseOutlined, RightOutlined } from '@ant-design/icons'
import { taskOfStream } from '../format.js'
import { rigaLog, unisciPezzi, valoreCorto } from '../servizioVista.js'
import './esploralog.css'

// I log di un servizio, sotto i suoi grafici: la finestra e' quella dei grafici, e si stringe trascinando li'
// sopra o scegliendo una corsa. Qui restano due cose da fare: cercare un testo e tenere i soli errori.
//
// Non e' mai un riquadro vuoto. Se nella finestra non c'e' niente si mostrano le ultime righe scritte, dicendo
// di quando sono: «nessun evento» su un cron che gira una volta alla settimana era vero e non serviva a niente.
const QUANTE = 200

const quando = (ts, lang, conGiorno) =>
  new Date(ts).toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB', {
    ...(conGiorno ? { day: 'numeric', month: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    ...(conGiorno ? {} : { second: '2-digit' }),
  })

// Oltre questi giri qualcosa non va avanti: meglio dirlo tagliato che chiedere per sempre.
const GIRI = 20

// Le righe arrivano a pezzi, dalle piu' recenti: le prime si leggono mentre il server cerca piu' indietro.
// `cercando` = l'istante a cui si e' arrivati, finche' non e' finita.
function useLog(url) {
  const [stato, setStato] = useState({ url: null, data: null, errore: null, cercando: null })
  useEffect(() => {
    if (!url) return undefined
    const c = new AbortController()
    const leggi = async () => {
      let dati = null
      let riprendi = null
      for (let giro = 0; giro < GIRI; giro++) {
        const r = await fetch(`${url}&limit=${QUANTE - (dati?.events.length ?? 0)}${riprendi == null ? '' : `&prima=${riprendi}`}`, { signal: c.signal })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        ;({ dati, riprendi } = unisciPezzi(dati, await r.json(), QUANTE))
        if (riprendi != null && giro === GIRI - 1) {
          riprendi = null
          dati.truncated = true
        }
        setStato({ url, data: dati, errore: dati.error ?? null, cercando: riprendi })
        if (riprendi == null) return
      }
    }
    // Se cade a meta' restano le righe gia' arrivate, con l'errore scritto sopra.
    leggi().catch((e) => e.name !== 'AbortError' && setStato((x) => ({ url, data: x.url === url ? x.data : null, errore: e.message, cercando: null })))
    return () => c.abort()
  }, [url])
  // Finche' arriva la risposta nuova restano le righe di prima, attenuate: sparire e ricomparire fa perdere il segno.
  return { ...stato, attesa: Boolean(url) && stato.url !== url }
}

export default function EsploraLog({ servizio: s, ore, scelta = null, corsa = null, onTogli, ultima = null, maiDaTempo = false, aggiorna = 0, soloErrori, onSoloErrori, istanza, onIstanza, t = (k) => k, lang }) {
  const [testo, setTesto] = useState('')
  const [cerca, setCerca] = useState('')
  const [salute, setSalute] = useState(false)
  const [contorno, setContorno] = useState(false)
  const [istanze, setIstanze] = useState([])
  const campo = useRef(null)
  useEffect(() => {
    const id = setTimeout(() => setCerca(testo.trim()), 400)
    return () => clearTimeout(id)
  }, [testo])

  const base = useMemo(() => {
    const q = new URLSearchParams({ service: s.name, errorsOnly: String(soloErrori), skipHealth: String(!salute), lang: lang ?? '' })
    if (s.account?.key) q.set('account', s.account.key)
    if (s.resourceId) q.set('resourceId', s.resourceId)
    if (cerca) q.set('q', cerca)
    if (istanza) q.set('task', istanza)
    if (aggiorna) q.set('giro', String(aggiorna))
    return q
  }, [s, soloErrori, salute, cerca, istanza, aggiorna, lang])
  const conTempo = (extra) => {
    const q = new URLSearchParams(base)
    for (const [k, v] of Object.entries(extra)) if (v != null) q.set(k, String(v))
    return q
  }
  const url = corsa
    ? `/api/runs/logs?${conTempo({ cron: corsa.cron, run: corsa.id, stream: corsa.stream, from: corsa.da, to: corsa.a })}`
    : `/api/logs?${scelta ? conTempo({ from: scelta.da, to: scelta.a }) : conTempo({ minutes: ore * 60, pezzi: 1 })}`
  const primo = useLog(url)
  const vuota = !primo.attesa && primo.cercando == null && !primo.errore && primo.data && !primo.data.notApplicable && !(primo.data.events ?? []).length
  const nessunFiltro = !scelta && !corsa && !cerca && !istanza
  // Le ultime righe che ci sono, quando qui non ce n'e'.
  const vecchie = useLog(vuota && nessunFiltro && ultima ? `/api/logs?${conTempo({ from: ultima.da, to: ultima.a })}` : null)
  const mostraVecchie = vuota && nessunFiltro && Boolean(ultima)
  const { data, errore, attesa, cercando } = mostraVecchie ? vecchie : primo

  useEffect(() => {
    const viste = (data?.streams ?? []).map(taskOfStream).filter(Boolean)
    if (s.type === 'ecs' && viste.length) setIstanze((x) => [...new Set([...x, ...viste])].sort())
  }, [data, s.type])

  const righe = useMemo(() => (data?.events ?? []).map(rigaLog).reverse(), [data])
  const nascoste = contorno ? 0 : righe.filter((r) => r.contorno).length
  const visibili = contorno ? righe : righe.filter((r) => !r.contorno)
  const errori = visibili.filter((r) => r.livello === 'errore').length
  if (primo.data?.notApplicable) return null

  const finestra = corsa
    ? t('sv.log.corsa', { quando: quando(corsa.da, lang, true) })
    : scelta
      ? t('sv.log.scelta', { da: quando(scelta.da, lang, true), a: quando(scelta.a, lang, false).slice(0, 5) })
      : t(`sv.finestra.${ore}`)
  const giorni = mostraVecchie || (visibili.length > 1 && new Date(visibili[0].ts).toDateString() !== new Date(visibili.at(-1).ts).toDateString())

  return (
    <section className="el" data-view="log" id="log">
      <header>
        <h2>{t('sv.log')}</h2>
        {scelta || corsa ? (
          <button type="button" className="el-gettone" onClick={onTogli} title={t('sv.log.togli')}>
            {finestra} <CloseOutlined aria-hidden="true" />
          </button>
        ) : (
          <span className="ui-mute">{finestra}</span>
        )}
        <label className="el-cerca">
          <SearchOutlined aria-hidden="true" />
          <input ref={campo} type="search" value={testo} onChange={(e) => setTesto(e.target.value)} placeholder={t('sv.log.cerca')} aria-label={t('sv.log.cerca')} />
        </label>
        <div className="ui-seg" role="group" aria-label={t('sv.log.quali')}>
          <button type="button" aria-pressed={!soloErrori} onClick={() => onSoloErrori(false)}>
            {t('sv.log.tutte')}
          </button>
          <button type="button" aria-pressed={soloErrori} onClick={() => onSoloErrori(true)}>
            {t('sv.log.errori')}
          </button>
        </div>
        {(istanze.length > 1 || istanza) && (
          <select className="ui-select" value={istanza ?? ''} onChange={(e) => onIstanza(e.target.value || null)} aria-label={t('sv.log.istanza')}>
            <option value="">{t('sv.log.tutteIstanze')}</option>
            {[...new Set([...istanze, istanza].filter(Boolean))].map((x) => (
              <option key={x} value={x}>
                {x.slice(0, 8)}
              </option>
            ))}
          </select>
        )}
      </header>

      {mostraVecchie && data && !errore && <p className="el-nota">{t('sv.log.vecchie', { finestra: t(`sv.finestra.${ore}`), quando: quando(visibili[0]?.ts ?? ultima.da, lang, true) })}</p>}
      {errore && <div className="ui-readwarn">{t('sv.log.nonLetti', { errore })}</div>}

      {!errore && (!data || (cercando != null && !visibili.length)) ? (
        <div className="el-attesa" aria-label={t('sv.log.attesa')} role="status" />
      ) : visibili.length ? (
        <ol className={`el-righe ${attesa ? 'el-vecchie' : ''}`} aria-busy={attesa}>
          {visibili.map((r, i) => (
            <Riga key={`${r.ts}-${i}`} r={r} giorni={giorni} t={t} lang={lang} />
          ))}
        </ol>
      ) : (
        !errore && (
          <p className="el-niente">
            {t(cerca ? 'sv.log.nienteCerca' : soloErrori ? 'sv.log.nienteErrori' : maiDaTempo && !scelta && !corsa && !istanza ? 'sv.log.nienteDaTempo' : 'sv.log.niente', { q: cerca, finestra })}
            {(cerca || soloErrori) && (
              <button
                type="button"
                className="el-testo"
                onClick={() => {
                  setTesto('')
                  setCerca('')
                  onSoloErrori(false)
                }}
              >
                {t('sv.log.tutteRighe')}
              </button>
            )}
          </p>
        )
      )}

      {data && !errore && (
        <footer>
          {visibili.length > 0 && <span>{t('sv.log.conto', { n: visibili.length, errori })}</span>}
          {cercando != null && <span role="status">{t('sv.log.cercando', { quando: quando(cercando, lang, true) })}</span>}
          {data.truncated && cercando == null && <span>{t('sv.log.tagliate')}</span>}
          {(data.healthSkipped > 0 || salute) && (
            <button type="button" className="el-testo" onClick={() => setSalute((x) => !x)}>
              {salute ? t('sv.log.nascondiSalute') : t('sv.log.mostraSalute', { n: valoreCorto(data.healthSkipped, 'n', lang) })}
            </button>
          )}
          {(nascoste > 0 || contorno) && (
            <button type="button" className="el-testo" onClick={() => setContorno((x) => !x)}>
              {contorno ? t('sv.log.nascondiContorno') : t('sv.log.mostraContorno', { n: nascoste })}
            </button>
          )}
          {data.logGroup && <span className="ui-mono el-gruppo">{data.logGroup}</span>}
        </footer>
      )}
    </section>
  )
}

function Riga({ r, giorni, t, lang }) {
  const [aperta, setAperta] = useState(false)
  return (
    <li className={`el-riga el-${r.livello}`}>
      <button type="button" aria-expanded={aperta} onClick={() => !window.getSelection()?.toString() && setAperta((x) => !x)}>
        <RightOutlined aria-hidden="true" />
        <time>{giorni ? `${new Date(r.ts).toLocaleDateString(lang === 'it' ? 'it-IT' : 'en-GB', { day: '2-digit', month: '2-digit' })} ` : ''}{quando(r.ts, lang, false)}</time>
        <span className="el-livello">{r.livello === 'errore' || r.livello === 'avviso' ? t(`sv.log.l.${r.livello}`) : ''}</span>
        <span className="el-frase">
          {r.testo}
          {r.campi.slice(0, 4).map(([k, v]) => (
            <small key={k}>
              {k}=<b>{v.length > 60 ? `${v.slice(0, 60)}…` : v}</b>
            </small>
          ))}
        </span>
      </button>
      {aperta && (
        <div className="el-aperta">
          {r.campi.length > 0 ? (
            <dl>
              {r.campi.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <pre>{r.grezzo}</pre>
          {r.stream && <small>{r.stream}</small>}
        </div>
      )}
    </li>
  )
}
