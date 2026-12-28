// Lo stesso argomento visto in due modi (elenco o andamento, muro o lista): sta nella fascia del
// verdetto, a destra della frase, perche' cambia tutta la pagina e non un pezzo. `data-tab` e' l'ancora
// del video demo.
export default function Vista({ voci = [], attiva, onCambia, nome, ancora }) {
  return (
    <div className="ui-seg" role="group" aria-label={nome} data-view={ancora}>
      {voci.map((v) => (
        <button key={v.key} type="button" data-tab={v.key} aria-pressed={attiva === v.key} onClick={() => onCambia?.(v.key)}>
          {v.label}
        </button>
      ))}
    </div>
  )
}
