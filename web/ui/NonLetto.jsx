import Verdetto from './Verdetto.jsx'

// La fascia di una pagina che non e' riuscita a leggere i suoi dati. «Non letto» non e' «a posto» e non
// e' «vuoto»: senza questa, con il server in errore, una pagina contava zero guasti e diventava verde.
// `cosa` e' la chiave di cio' che manca (`nonLetto.<cosa>`), `errore` la risposta del server cosi' com'e'.
export default function NonLetto({ cosa, errore, extra, t = (k) => k }) {
  return <Verdetto livello="warn" forte={t(`nonLetto.${cosa}`)} dettaglio={t('nonLetto.dettaglio', { e: String(errore) })} extra={extra} />
}
