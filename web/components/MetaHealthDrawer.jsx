import { Dot, Drawer, Pill } from '../ui/index.js'
import './pannelli.css'

// Dadaguard riesce a entrare in ogni account? E la sua porta pubblica ha un login davanti? Prima quello che non va.
const ESITO = { up: 'ok', down: 'crit' }

export default function MetaHealthDrawer({ open, onClose, health, accountLabels, t }) {
  const conti = (health?.accounts ?? []).filter((a) => !accountLabels || accountLabels.has(a.label)).sort((a, b) => Number(Boolean(a.ok)) - Number(Boolean(b.ok)))
  const porta = health?.exposure
  return (
    <Drawer aperto={open} onChiudi={onClose} titolo={t('health.title')} etichettaChiudi={t('ui.chiudi')}>
      <p className="ui-mute">{t('health.desc')}</p>
      {!conti.length && <p className="ui-note">{t('health.empty')}</p>}
      <ul className="pn-lista">
        {conti.map((a) => (
          <li key={a.account ?? a.label}>
            <Dot livello={a.ok ? 'ok' : 'crit'} />
            <div>
              <b>{a.label}</b>
              <Pill livello={a.ok ? 'ok' : 'crit'}>{t(a.ok ? 'health.ok' : 'health.fail')}</Pill>
              {a.ok ? <small className="ui-mono">{[a.account, a.arn].filter(Boolean).join(' · ')}</small> : <p>{a.error}</p>}
            </div>
          </li>
        ))}
        {porta && (
          <li>
            <Dot livello={ESITO[porta.status] ?? 'off'} />
            <div>
              <b>{t('exposure.title')}</b>
              <Pill livello={ESITO[porta.status] ?? 'off'}>{t(`exposure.${porta.status}`)}</Pill>
              {porta.status !== 'up' && porta.summary && <p>{porta.summary}</p>}
            </div>
          </li>
        )}
      </ul>
    </Drawer>
  )
}
