import { Drawer, Pill, Rimedio } from '../ui/index.js'
import { vociDi } from '../casi.js'
import CosaSuccede from './CosaSuccede.jsx'
import './servizi.css'

// Il pannello di una cosa da fare che non ha un servizio dietro: un allarme, un budget, un deploy di
// qualcosa che Dadaguard non controlla. Stessa forma di quello dei servizi: cosa succede, cosa fare.
export default function PannelloSegnale({ caso, onChiudi, onVai, t = (k) => k }) {
  const r = caso?.righe[0]
  return (
    <Drawer
      aperto={Boolean(caso)}
      onChiudi={onChiudi}
      titolo={caso?.titolo}
      sopra={caso && <Pill livello={caso.livello}>{t(`home.liv.${caso.livello}`)}</Pill>}
      sotto={caso && [caso.accountLabel, t(`now.kind.${r.kind}`), t(`home.tocca.${r.owner}`)].filter(Boolean).join(' · ')}
      etichettaChiudi={t('ui.chiudi')}
    >
      {caso && (
        <>
          <CosaSuccede voci={vociDi(caso)} t={t} />
          <CosaFare righe={caso.righe} livello={caso.livello} onVai={onVai} t={t} />
        </>
      )}
    </Drawer>
  )
}

const PAGINA = new Set(['deploy', 'slow-build', 'restart', 'cron'])
// «Cosa fare adesso» per un segnale: a chi tocca e il bottone che porta dove si legge il resto.
export function CosaFare({ righe, livello, comando, testo, onVai, onLog, t }) {
  const r = righe?.[0]
  const dove = r?.to && r.to !== '/servizi' ? r.to : null
  const kind = PAGINA.has(r?.kind) ? r.kind : r?.kind === 'alarm' ? 'alarm' : null
  return (
    <Rimedio
      livello={livello}
      titolo={t('svc.cosaFare')}
      testo={testo ?? (kind === 'alarm' ? t('alarm.passi') : kind ? t(`fare.${kind}`) : t(`fare.tocca.${r?.owner ?? 'dev'}`))}
      comando={comando}
      t={t}
    >
      {dove && (
        <button type="button" className="ui-pieno" onClick={() => onVai?.(dove)}>
          {t(PAGINA.has(kind) ? `fare.apri.${kind}` : 'home.apriPagina')}
        </button>
      )}
      {onLog && (
        <button type="button" className="ui-pieno" onClick={onLog}>
          {t('fare.apri.log')}
        </button>
      )}
    </Rimedio>
  )
}
