import { useNavigate } from 'react-router-dom'
import { Verdetto } from '../ui/index.js'

// Chi apre da un link un'area che il server non gli apre: glielo si dice, con l'email che il server ha visto.
// Rimandarlo alla home senza una parola sembrerebbe un link rotto.
export default function SenzaPermesso({ area, io, t }) {
  const navigate = useNavigate()
  const perche = io.email ? t('area.nonInElenco', { email: io.email }) : t(`area.${io.motivo === 'loginNonLetto' ? 'loginNonLetto' : 'senzaLogin'}`)
  return (
    <div data-view="senza-permesso">
      <Verdetto livello="off" forte={t('area.chiusa', { area: t(`posto.${area}`) })} dettaglio={perche} />
      <button type="button" className="ui-pieno" onClick={() => navigate('/')}>
        {t('area.torna')}
      </button>
    </div>
  )
}
