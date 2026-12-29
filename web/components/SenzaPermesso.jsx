import { useNavigate } from 'react-router-dom'
import { Verdetto } from '../ui/index.js'

// Chi apre da un link un'area che il server non gli apre: glielo si dice, con l'email che il server ha visto.
// Rimandarlo alla home senza una parola sembrerebbe un link rotto.
export default function SenzaPermesso({ area, io, t }) {
  const navigate = useNavigate()
  const permessi = io.serve?.[area] ?? []
  const perche = !io.email
    ? t(`area.${io.motivo === 'loginNonLetto' ? 'loginNonLetto' : 'senzaLogin'}`)
    : io.motivo === 'permessiNonLetti' && permessi.length
      ? t('area.permessiNonLetti', { email: io.email })
      : permessi.length
        ? t('area.servePermesso', { email: io.email, permessi: permessi.join(t('area.oppure')) })
        : t('area.nonInElenco', { email: io.email })
  return (
    <div data-view="senza-permesso">
      <Verdetto livello="off" forte={t('area.chiusa', { area: t(`posto.${area}`) })} dettaglio={perche} />
      <button type="button" className="ui-pieno" onClick={() => navigate('/')}>
        {t('area.torna')}
      </button>
    </div>
  )
}
