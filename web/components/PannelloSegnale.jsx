import { Drawer, Pill } from '../ui/index.js'
import SchedaCaso from './SchedaCaso.jsx'

// Il pannello di una cosa da fare che non ha un servizio dietro (un allarme, un budget, un deploy di qualcosa
// che Dadaguard non controlla), sugli schermi dove la scheda non sta accanto all'elenco.
export default function PannelloSegnale({ caso, onChiudi, onVai, t = (k) => k, lang }) {
  return (
    <Drawer
      aperto={Boolean(caso)}
      onChiudi={onChiudi}
      titolo={caso?.titolo}
      sopra={caso && <Pill livello={caso.livello}>{t(`home.liv.${caso.livello}`)}</Pill>}
      sotto={caso && [caso.accountLabel, t(`now.kind.${caso.righe[0].kind}`), t(`home.owner.${caso.righe[0].owner}`)].filter(Boolean).join(' · ')}
      etichettaChiudi={t('ui.chiudi')}
      livello={caso?.livello}
    >
      {caso && <SchedaCaso caso={caso} onVai={onVai} t={t} lang={lang} />}
    </Drawer>
  )
}
