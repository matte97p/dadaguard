// Un nome lungo diviso in testa di famiglia (muta) e coda (quella che distingue una riga dall'altra).
// Nelle liste compatte il nome sta su una riga sola: tagliato in fondo, come fa `text-overflow`,
// sparisce proprio la coda, e dieci righe che iniziano tutte con la stessa testa diventano dieci
// righe uguali. Qui si stringe prima la testa, e la coda si taglia solo quando da sola non ci sta.
// Il nome intero resta nel `title`. Fuori dalle liste compatte le due parti scorrono come testo.
export default function NomeLungo({ famiglia, coda, title }) {
  return (
    <span className="ui-nome" title={title}>
      {famiglia && <span className="ui-nome-testa">{famiglia}</span>}
      <span className="ui-nome-coda">{coda}</span>
    </span>
  )
}
