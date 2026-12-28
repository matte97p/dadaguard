// Il posto delle righe che stanno arrivando: la forma della lista, senza testo finto. La frase che dice
// cosa si sta leggendo sta nella fascia in cima, e qui non si ripete.
export default function Attesa({ righe = 4 }) {
  return (
    <div className="ui-attesa" aria-hidden="true">
      {Array.from({ length: righe }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  )
}
