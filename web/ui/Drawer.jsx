import { useEffect, useRef } from 'react'
import { CloseOutlined } from '@ant-design/icons'

// Il pannello aperto adesso. Ne sta aperto UNO: aprirne un altro (un clic su un'altra riga, ora che
// sullo schermo largo la pagina resta cliccabile) chiude quello di prima, invece di impilarli.
let corrente = null
let contatore = 0

const FOCUSABILI = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
// Da questa larghezza il pannello sta ACCANTO alla pagina, che resta usabile (ui.css): li' non e' una
// finestra modale, e Tab deve poterne uscire.
const ACCANTO = '(min-width: 1700px)'
// Quello che si vede davvero: `offsetParent` da solo prende per visibili anche i bottoni dentro un <details>
// chiuso, e Tab usciva dal pannello passando da li'.
const siVede = (el) => (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null)
const accanto = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(ACCANTO).matches)

// Pannello di dettaglio a destra. Esc e il clic sul fondo lo chiudono: sono i due gesti che la gente
// prova prima di cercare la crocetta. `nome`: come si chiama a voce, quando `titolo` non e' testo. `livello` tinge la testata (crit o warn). `nudo`: il contenuto porta la sua testata con la sua crocetta.
export default function Drawer({ aperto, onChiudi, titolo, sopra, sotto, children, etichettaChiudi = 'Chiudi', nudo = false, livello = null, nome = null }) {
  const pannello = useRef(null)
  const chiudiRef = useRef(onChiudi)
  chiudiRef.current = onChiudi
  useEffect(() => {
    if (!aperto) return undefined
    const mio = { id: ++contatore, chiudi: () => chiudiRef.current?.() }
    if (corrente) corrente.chiudi()
    corrente = mio
    // Sullo schermo largo il pannello si aggancia accanto alla pagina (ui.css): la classe sulla radice
    // dice alla pagina di lasciargli il posto. La toglie solo chi e' ancora quello corrente: il
    // pannello chiuso da un altro si pulisce DOPO che l'altro ha gia' messo la sua.
    document.documentElement.classList.add('ui-drawer-aperto')
    return () => {
      if (corrente !== mio) return
      corrente = null
      document.documentElement.classList.remove('ui-drawer-aperto')
    }
  }, [aperto])
  useEffect(() => {
    if (!aperto) return undefined
    const onKey = (e) => e.key === 'Escape' && onChiudi?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [aperto, onChiudi])
  // Il cursore da tastiera entra nel pannello, ci resta finche' copre la pagina, e alla chiusura torna sulla
  // riga da cui si era partiti: senza, ripartiva ogni volta dall'inizio della pagina.
  useEffect(() => {
    if (!aperto) return undefined
    const prima = document.activeElement
    pannello.current?.focus({ preventScroll: true })
    const onTab = (e) => {
      const p = pannello.current
      const qui = document.activeElement
      if (e.key !== 'Tab' || !p || accanto() || (qui !== document.body && !p.contains(qui))) return
      const voci = [...p.querySelectorAll(FOCUSABILI)].filter(siVede)
      const bordo = e.shiftKey ? voci[0] : voci.at(-1)
      if (voci.length && qui !== document.body && qui !== bordo && !(e.shiftKey && qui === p)) return
      e.preventDefault()
      ;(e.shiftKey ? voci.at(-1) : voci[0])?.focus()
    }
    document.addEventListener('keydown', onTab, true)
    return () => {
      document.removeEventListener('keydown', onTab, true)
      const qui = document.activeElement
      if (qui && qui !== document.body && !pannello.current?.contains(qui) && document.contains(qui)) return
      if (prima && document.contains(prima)) prima.focus?.({ preventScroll: true })
    }
  }, [aperto])
  // Dentro lo stesso pannello si passa a un'altra cosa (un nome di «Chi ne soffre»): il bottone premuto
  // sparisce, e il cursore resta nel pannello invece di cadere sulla pagina.
  useEffect(() => {
    if (aperto && document.activeElement === document.body) pannello.current?.focus({ preventScroll: true })
  }, [aperto, nome ?? titolo])
  if (!aperto) return null
  return (
    <>
      <div className="ui-scrim" onClick={onChiudi} />
      <aside ref={pannello} tabIndex={-1} className={`ui-drawer${nudo ? ' ui-drawer-nudo' : ''}${livello === 'crit' || livello === 'warn' ? ` ui-drawer-${livello}` : ''}`} role="dialog" aria-modal={!accanto()} aria-label={nome ?? (typeof titolo === 'string' ? titolo : undefined)}>
        {!nudo && (
          <header>
            <div>
              {sopra}
              <h3>{titolo}</h3>
              {sotto && <span className="ui-mute">{sotto}</span>}
            </div>
            <button type="button" className="ui-x" onClick={onChiudi} aria-label={etichettaChiudi}>
              <CloseOutlined />
            </button>
          </header>
        )}
        {children}
      </aside>
    </>
  )
}
