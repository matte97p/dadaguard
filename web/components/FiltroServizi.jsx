import { Tabs } from '../ui/index.js'
import './servizi.css'

// Servizi: le tendine di prima, senza ricerca e senza il bottone «solo problemi», che sulla pagina
// sono il campo e il chip sopra la lista. Due controlli per la stessa cosa si contraddicono.
export const FILTER_FIELDS_SERVIZI = ['type', 'status', 'region', 'schedule', 'managed', 'presets']

// La riga sopra la lista di Servizi: la ricerca, le tendine (`children`, chiuse dietro un
// bottone) e, attaccati alla lista, i chip di stato col conteggio. I chip sono scorciatoie dei filtri
// di App (vedi `vociChip` in web/servizi.js), non uno stato della pagina: quello che premi qui lo
// ritrovi scelto nella tendina Stato, e viceversa.
export default function FiltroServizi({ query, onQuery, voci, attiva, onChip, nTendine = 0, aperti, onApri, children, t }) {
  return (
    <>
      <div className="sv-barra">
        <input
          className="sv-search"
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={t('svc.cerca')}
          aria-label={t('svc.cerca')}
        />
        {/* Il numero dice quante tendine sono scelte, perche' chiuse non si vedono. */}
        <button type="button" className="ui-kbd sv-filtri-btn" aria-expanded={Boolean(aperti)} onClick={onApri}>
          {nTendine ? t('svc.filtri.n', { n: nTendine }) : t('svc.filtri')}
        </button>
        {children}
      </div>
      <Tabs voci={voci} attiva={attiva} onCambia={onChip} />
    </>
  )
}
