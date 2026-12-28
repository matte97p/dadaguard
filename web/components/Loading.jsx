// Caricamento con una FRASE: dire COSA si sta leggendo e' meta' dell'attesa. Su questa app un giro puo' essere
// di secondi, e una rotella senza spiegazione si legge come «e' bloccato».
export default function Loading({ text, minHeight = 160 }) {
  return (
    <div className="ui-carico" style={{ minHeight }} role="status">
      <i aria-hidden="true" />
      {text && <span>{text}</span>}
    </div>
  )
}
