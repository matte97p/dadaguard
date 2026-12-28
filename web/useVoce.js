import { useSearchParams } from 'react-router-dom'

// La voce aperta di una coda, nell'indirizzo (`?voce=`): il link a un budget o a un servizio lo apre gia' pronto, e si
// manda a un collega.
export function useVoce() {
  const [params, setParams] = useSearchParams()
  return {
    iniziale: params.get('voce'),
    onScelta: (k) =>
      setParams(
        (p) => {
          if (k) p.set('voce', k)
          else p.delete('voce')
          return p
        },
        { replace: true },
      ),
  }
}
