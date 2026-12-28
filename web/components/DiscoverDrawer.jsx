import { useEffect, useState } from 'react'
import { Drawer, Pill } from '../ui/index.js'
import './servizi.css'
import './pannelli.css'

// Cerca in un account le risorse che Dadaguard ancora non segue, e le aggiunge all'elenco. Solo in locale.
const CRON_RE = 'cron|scale|housekeeper'
const leggi = async (url, opzioni) => {
  const r = await fetch(url, opzioni)
  const b = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(b.error || `HTTP ${r.status}`)
  return b
}

export default function DiscoverDrawer({ open, onClose, existingNames = [], onAdded, t = (k) => k }) {
  const [accounts, setAccounts] = useState([])
  const [account, setAccount] = useState('')
  const [senzaCron, setSenzaCron] = useState(true)
  const [lavoro, setLavoro] = useState(null)
  const [trovati, setTrovati] = useState(null)
  const [scelti, setScelti] = useState([])
  const [errore, setErrore] = useState(null)
  const [fatto, setFatto] = useState(null)

  useEffect(() => {
    if (!open) return
    setErrore(null)
    setFatto(null)
    leggi('/api/accounts')
      .then((a) => {
        setAccounts(a)
        setAccount((prima) => prima || a[0]?.key || '')
      })
      .catch((e) => setErrore(e.message))
  }, [open])

  const prova = async (nome, fn) => {
    setLavoro(nome)
    setErrore(null)
    setFatto(null)
    try {
      await fn()
    } catch (e) {
      setErrore(e.message)
    } finally {
      setLavoro(null)
    }
  }
  const cerca = () =>
    prova('cerca', async () => {
      setTrovati(null)
      setScelti([])
      // L'account sta col risultato: cambiare la tendina dopo non deve aggiungere le risorse di uno sotto il nome di un altro.
      setTrovati({ account, ...(await leggi(`/api/discover?${new URLSearchParams({ account, ...(senzaCron ? { exclude: CRON_RE } : {}) })}`)) })
    })
  const aggiungi = () =>
    prova('aggiungi', async () => {
      const entries = trovati.candidates.filter((c) => scelti.includes(c.name)).map((c) => ({ name: c.name, account: trovati.account, aws: c.aws }))
      const { added } = await leggi('/api/watchlist/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) })
      setFatto(t('discover.added', { n: added }))
      setScelti([])
      onAdded?.()
    })

  const gia = new Set(existingNames)
  const candidati = trovati?.candidates ?? []
  const nuovi = candidati.filter((c) => !gia.has(c.name)).map((c) => c.name)
  const tutti = nuovi.length > 0 && scelti.length === nuovi.length
  const segna = (nome, si) => setScelti((s) => (si ? [...s, nome] : s.filter((n) => n !== nome)))

  return (
    <Drawer aperto={open} onChiudi={onClose} titolo={t('discover.title')} etichettaChiudi={t('ui.chiudi')}>
      <div className="pn-scelte">
        <select className="sv-search" value={account} onChange={(e) => setAccount(e.target.value)} aria-label={t('discover.account')}>
          {accounts.map((a) => (
            <option key={a.key} value={a.key}>
              {a.label}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={senzaCron} onChange={(e) => setSenzaCron(e.target.checked)} />
          {t('discover.hideCron')}
        </label>
        <div>
          <button type="button" className="ui-pieno" onClick={cerca} disabled={!account || Boolean(lavoro)}>
            {t(lavoro === 'cerca' ? 'discover.scanning' : 'discover.scan')}
          </button>
        </div>
      </div>
      {errore && <div className="ui-readwarn">{errore}</div>}
      {fatto && (
        <p className="ui-note" role="status">
          {fatto}
        </p>
      )}
      {trovati && (
        <>
          <p className="ui-mute">
            {t('discover.resources', { n: candidati.length })}
            {trovati.activeInfo ? t('discover.active', { kept: trovati.activeInfo.kept, total: trovati.activeInfo.total }) : ''}
            {trovati.tfState?.stateCount != null ? t('discover.unmanaged', { n: trovati.tfState.unmanaged }) : ''}
          </p>
          {!candidati.length && <p className="ui-note">{t('discover.empty')}</p>}
          <ul className="pn-trovati">
            {nuovi.length > 1 && (
              <li>
                <label>
                  <input type="checkbox" checked={tutti} onChange={() => setScelti(tutti ? [] : nuovi)} />
                  <b>{t('discover.all')}</b>
                </label>
              </li>
            )}
            {candidati.map((c) => (
              <li key={c.name} className={gia.has(c.name) ? 'pn-gia' : undefined}>
                <label>
                  <input type="checkbox" disabled={gia.has(c.name)} checked={scelti.includes(c.name)} onChange={(e) => segna(c.name, e.target.checked)} />
                  <span>{c.name}</span>
                  <small>{gia.has(c.name) ? t('discover.already') : c.kind}</small>
                  {c.managed === false && <Pill livello="warn">{t('discover.notInTf')}</Pill>}
                </label>
              </li>
            ))}
          </ul>
          {nuovi.length > 0 && (
            <div>
              <button type="button" className="ui-pieno" disabled={!scelti.length || Boolean(lavoro)} onClick={aggiungi}>
                {t('discover.add')} {scelti.length || ''}
              </button>
            </div>
          )}
        </>
      )}
    </Drawer>
  )
}
