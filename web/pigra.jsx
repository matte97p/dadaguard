import { Component, Suspense, createContext, lazy, useContext } from 'react'

// Le pagine e i pannelli che non servono alla prima schermata arrivano quando si aprono. Chi apre la home
// scarica la home: prima scaricava anche la mappa, le tabelle e i drawer di tutte le altre pagine.
//
// `precarica()` scarica il pezzo senza mostrarlo: App lo fa a pagina ferma (vedi `aRiposo`), quindi il primo
// clic su una pagina non aspetta la rete.
export function pigra(carica) {
  const C = lazy(carica)
  C.precarica = () => carica().catch(() => {})
  return C
}

// Quando il browser non ha altro da fare. Non parte con il risparmio dati acceso: li' si scarica solo
// quello che si apre.
export function aRiposo(fn) {
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return () => {}
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout: 5000 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(fn, 2000)
  return () => clearTimeout(id)
}

class Rete extends Component {
  state = { errore: null }

  static getDerivedStateFromError(errore) {
    return { errore }
  }

  componentDidUpdate(prima) {
    if (this.state.errore && prima.chiave !== this.props.chiave) this.setState({ errore: null })
  }

  render() {
    const { t, children } = this.props
    if (!this.state.errore) return children
    return (
      <div className="ui-readwarn" role="alert">
        {t('ui.pezzoNonArrivato')}{' '}
        <button type="button" className="ui-kbd" onClick={() => location.reload()}>
          {t('ui.ricarica')}
        </button>
      </div>
    )
  }
}

// Il posto di una pagina o di un pannello pigro: `attesa` mentre arriva, una frase col bottone se non arriva.
// `chiave` e' cio' che lo identifica (il percorso, la scheda): cambiandola si riprova.
export function Arriva({ attesa = null, chiave, t, children }) {
  return (
    <Rete t={t} chiave={chiave}>
      <Suspense fallback={attesa}>{children}</Suspense>
    </Rete>
  )
}

// Il tema scuro o chiaro per chi sta sotto e usa ancora antd (vedi components/conAntd.jsx).
export const Scuro = createContext(false)
export const useScuro = () => useContext(Scuro)
