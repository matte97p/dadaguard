// Le colonne di una griglia come variabili CSS, non come `gridTemplateColumns`: uno stile in linea
// vince su qualsiasi media query, e su un telefono le righe restavano a cinque colonne (nomi spezzati
// una lettera per riga). `desktop` vale sopra gli 860px, `mobile` sotto; senza `mobile` vale quella
// di ui.css (pillola, poi il resto). `initial` svuota la variabile, cosi' una lista dentro un'altra non
// eredita le colonne di quella fuori.
export function stileGriglia(desktop, mobile) {
  return { '--ui-cols': desktop ?? 'initial', '--ui-cols-m': mobile ?? 'initial' }
}

// Contenitore delle righe, con un'intestazione di colonne opzionale e il messaggio da mostrare quando
// e' vuota: una lista vuota senza parole si legge «non funziona», non «niente da fare».
// `griglia` e `grigliaMobile` arrivano a intestazione e righe per eredita': le righe non le ripetono.
// `compatta`: righe su due linee, coi nomi lunghi tagliati dai puntini (vedi «vista compatta» in
// ui.css). Si accende lista per lista, solo dove le colonne del nome sono `fr`: in una colonna `auto`
// un nome che non va più a capo non ha larghezza minima, e la colonna si stringe fino a sparire.
// `nuda`: senza bordo ne' fondo, per una lista che sta gia' dentro una card.
export default function Lista({ colonne, griglia, grigliaMobile, vuoto, compatta = false, nuda = false, children }) {
  const righe = Array.isArray(children) ? children.filter(Boolean) : children
  const vuota = righe == null || (Array.isArray(righe) && righe.length === 0)
  return (
    <div className={['ui-lista', compatta && 'ui-lista-compatta', nuda && 'ui-lista-nuda'].filter(Boolean).join(' ')} style={stileGriglia(griglia, grigliaMobile)}>
      {colonne && !vuota && (
        <div className="ui-thead">
          {colonne.map((c, i) => (
            <span key={i}>{c}</span>
          ))}
        </div>
      )}
      {vuota ? <div className="ui-vuoto">{vuoto}</div> : righe}
    </div>
  )
}

// Sezione con titolino e sottotitolo, come nel mockup: «Da sistemare · dal piu' grave».
export function Sezione({ titolo, sotto, children, extra }) {
  return (
    <section className="ui-sezione">
      <h2>
        {titolo}
        {sotto && <small>{sotto}</small>}
        {extra && <span className="ui-sezione-extra">{extra}</span>}
      </h2>
      {children}
    </section>
  )
}
