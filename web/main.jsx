import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import 'antd/dist/reset.css'
// I caratteri arrivano dal pacchetto, non da un CDN: la dashboard gira anche dove la rete esterna
// non c'e', e una pagina che aspetta un font da fuori parte con il testo che salta.
// Atkinson Hyperlegible e' disegnato per non confondere i caratteri simili (I l 1, O 0): qui si leggono
// nomi di servizi, commit e ARN, dove scambiarne uno porta sul servizio sbagliato.
import '@fontsource-variable/atkinson-hyperlegible-next'
import '@fontsource-variable/atkinson-hyperlegible-mono'
import './app.css'
import './ui/ui.css'
import App from './App.jsx'
import { ricaricaSeVecchia } from './versione.js'

// Un pezzo che non si trova piu' (la versione e' cambiata a pagina aperta): si riparte da quella nuova.
window.addEventListener('vite:preloadError', (e) => {
  if (ricaricaSeVecchia()) e.preventDefault()
})

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
