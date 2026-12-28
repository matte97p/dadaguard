import { ConfigProvider, theme } from 'antd'
import { antdTheme } from '../theme.js'
import { useScuro } from '../pigra.jsx'

// antd pesa piu' di tutto il resto della pagina messo insieme, e lo usano solo le tendine dei filtri, i log,
// gli eventi, le istanze e due pannelli. Il suo tema sta qui, attaccato a loro, e non intorno all'app: cosi'
// antd si scarica quando uno di questi si apre, non per mostrare la home.
export function conAntd(Pezzo) {
  return function ConAntd(props) {
    const scuro = useScuro()
    return (
      <ConfigProvider theme={antdTheme(scuro ? theme.darkAlgorithm : theme.defaultAlgorithm, scuro)}>
        <Pezzo {...props} />
      </ConfigProvider>
    )
  }
}
