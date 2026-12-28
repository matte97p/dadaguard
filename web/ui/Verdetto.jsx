import Dada from './Dada.jsx'

// Il verdetto in cima a ogni pagina: una frase sola che risponde «devo preoccuparmi?». La fascia e'
// tinta dello stato e il cane da guardia prende la stessa tinta, cosi' la risposta arriva prima di
// leggere: rossa c'e' qualcosa di rotto, ambra da guardare, verde tutto a posto, blu qualcosa in
// corso, notte quando la pagina non da' un giudizio (o non l'ha ancora). Il colore non e' mai solo:
// la frase dice la stessa cosa a parole.
//
// Dentro la fascia i token di colore cambiano valore (`.ui-verdetto` in ui.css): un comando messo in
// `extra` si adatta da se' e non serve scriverne una versione «chiara su scuro».
export default function Verdetto({ livello, forte, resto, dettaglio, parti, extra }) {
  return (
    <section className={`ui-verdetto ui-v-${livello ?? 'neutro'}`}>
      <Dada taglio="sguardo" className="ui-verdetto-dada" />
      <div className="ui-verdetto-testo">
        <h1>
          {forte && <b>{forte}</b>}
          {resto}
        </h1>
        {dettaglio && <p>{dettaglio}</p>}
        {parti}
      </div>
      {extra && <div className="ui-verdetto-extra">{extra}</div>}
    </section>
  )
}
