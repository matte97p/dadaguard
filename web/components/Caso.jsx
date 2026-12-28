import { useState } from 'react'
import { ArrowRightOutlined, CloseOutlined } from '@ant-design/icons'
import { BloccoComando, IconaTipo, Pill } from '../ui/index.js'
import { UltimeRighe } from './ServiceDetailDrawer.jsx'
import { detailTabs, fmtAgo } from '../format.js'
import { comandoServizio, livelloServizio, ownerServizio } from '../adattatori.js'
import { cosaSuccede } from '../servizi.js'

const QUANTI = 6

// Il caso aperto, accanto al muro: le quattro domande di chi ha un guaio davanti, nell'ordine in cui se
// le fa. Cosa succede, chi ne soffre, cosa e' cambiato prima, cosa faccio. Il resto (controlli uno per
// uno, istanze, log interi) sta nella scheda completa, a un clic.
export default function Caso({ caso, tessera, soffrono, prima = [], etichetta, sottotitolo, onChiudi, onServizio, onScheda, onVai, t = (k) => k, lang }) {
  const [tutti, setTutti] = useState(false)
  const s = caso?.servizio ?? tessera?.servizio ?? null
  const righe = caso?.righe ?? []
  const r = righe[0] ?? null
  const livello = caso?.livello ?? tessera?.livello ?? 'off'
  const guaio = livello === 'crit' || livello === 'warn'
  const comando = r?.comando ?? (s ? comandoServizio(s) : null)
  const visti = tutti ? soffrono ?? [] : (soffrono ?? []).slice(0, QUANTI)
  const cosa = r ? r.detail || etichetta(r) : (s && cosaSuccede(s)) || t(livello === 'off' ? 'svc.spentoSpiega' : 'svc.tuttoVerde')
  const vaiPagina = r?.to && !(s && r.to === '/servizi')
  return (
    <aside className={`ca ca-${livello}`} data-view="caso" aria-live="polite">
      <header>
        <div className="ca-riga">
          <Pill livello={livello}>{r ? etichetta(r) : t(`home.liv.${livello}`)}</Pill>
          {r?.when && <span>{t('home.da', { quando: fmtAgo(r.when, t) })}</span>}
          {onChiudi && (
            <button type="button" className="ca-x" onClick={onChiudi} aria-label={t('ui.chiudi')}>
              <CloseOutlined />
            </button>
          )}
        </div>
        <h2>
          <IconaTipo tipo={s?.type ?? r?.kind} />
          {caso?.titolo ?? tessera?.nome}
        </h2>
        <p>{sottotitolo}</p>
      </header>
      <div className="ca-corpo">
        <section>
          <h3>{t('svc.cosaSucede')}</h3>
          <p className="ca-cosa">{cosa}</p>
          {righe.slice(1).map((x) => (
            <p key={x.id} className="ca-anche">
              <Pill livello={x.livello}>{etichetta(x)}</Pill> {x.detail}
            </p>
          ))}
          {r?.full && r.full !== r.detail && <p className="ca-anche ui-mono">{r.full}</p>}
        </section>

        {s && (
          <section>
            <h3>{t(guaio ? 'caso.soffre' : 'caso.soffrirebbe')}</h3>
            {soffrono == null ? (
              <p className="ca-anche">{t('caso.nonLette')}</p>
            ) : soffrono.length === 0 ? (
              <p className="ca-anche">{t('caso.nessuno')}</p>
            ) : (
              <ul className="ca-vittime">
                {visti.map((v) => (
                  <li key={v.chiave}>
                    <button type="button" disabled={!v.servizio} onClick={() => onServizio(v.servizio)} title={[v.diretto ? t('caso.diretto') : t('caso.rimbalzo'), v.probabile ? t('caso.probabile') : null].filter(Boolean).join(' · ')}>
                      {v.nome}
                      {!v.diretto && <small>{t('caso.rimbalzo')}</small>}
                    </button>
                  </li>
                ))}
                {soffrono.length > visti.length && (
                  <li>
                    <button type="button" className="ca-altri" onClick={() => setTutti(true)}>
                      {t('caso.altri', { n: soffrono.length - visti.length })}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </section>
        )}

        {guaio && prima.length > 0 && (
          <section>
            <h3>{t('caso.prima')}</h3>
            <ul className="ca-prima">
              {prima.map((e) => (
                <li key={e.key}>
                  <time>{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
                  <span>
                    <b className={`ui-t-${e.livello}`}>{t(`home.ev.${e.etichetta}`)}</b> {e.servizio}
                    {!e.suo && <small> {t('caso.daCuiDipende')}</small>}
                    {(e.chi || e.commit) && <small className="ui-mono"> {[e.chi, e.commit].filter(Boolean).join(' · ')}</small>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {guaio && (s || comando || r?.kind === 'alarm') && (
          <section>
            <h3>{comando || !s ? t('svc.cosaFare') : t('svc.cosaFareSenzaComando')}</h3>
            {r?.kind === 'alarm' && !s && <p className="ca-anche">{t('alarm.passi')}</p>}
            {s && <p className="ca-anche">{t(`caso.tocca.${ownerServizio(s)}`)} {t(comando ? 'caso.parti' : 'caso.partiScheda')}</p>}
            <BloccoComando comando={comando} t={t} />
          </section>
        )}

        {s && guaio && livelloServizio(s) !== 'ok' && detailTabs(s).logs && <UltimeRighe s={s} onTutte={() => onScheda(s, 'logs')} t={t} lang={lang} />}
      </div>
      {(s || vaiPagina) && <footer>
        {s && (
          <button type="button" className="ca-pieno" data-view="scheda" onClick={() => onScheda(s, 'overview')}>
            {t('caso.scheda')} <ArrowRightOutlined />
          </button>
        )}
        {vaiPagina && (
          <button type="button" className={s ? 'ui-kbd' : 'ca-pieno'} onClick={() => onVai(r.to)}>
            {t('home.apriPagina')}
          </button>
        )}
      </footer>}
    </aside>
  )
}
