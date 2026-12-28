import { useState } from 'react'
import { RightOutlined } from '@ant-design/icons'
import { IconaTipo, Pill, NomeLungo } from '../ui/index.js'
import { fmtSchedule } from '../format.js'
import { prettyBedrock, splitFamily, familyPrefixes, serviceKey, isNonEuInference, omonimiVisibili, chiaveVisibile, distintivo } from '../serviceName.js'
import { teamServizio } from '../adattatori.js'
import { cosaSuccede } from '../servizi.js'
import { fraseControllo } from '../casi.js'
import { quotaCorta, valoreCorto } from '../servizioVista.js'
import { gruppiServizi, ordinaServizi, prossimoOrdine, serieCorta, COLONNE_ORDINE } from '../elencoServizi.js'
import { fraseVoce, maiuscola } from './CosaSuccede.jsx'
import { tipoLabel } from './tipoLabel.js'
import './elencoservizi.css'

// Il nome come si mostra: testa di famiglia muta e coda in evidenza; i Bedrock col loro nome parlante e il
// profilo di inferenza, in rosso quando puo' uscire dall'UE (e' un vincolo di contratto).
function Nome({ s, famiglie, t }) {
  const bedrock = s.type === 'bedrock' ? prettyBedrock(s.name) : null
  const { family, tail } = bedrock ? { family: null, tail: bedrock.name ?? s.name } : splitFamily(s.name, famiglie)
  return (
    <span title={s.name}>
      <NomeLungo famiglia={family} coda={tail} />
      {bedrock?.scope && (
        <>
          {' '}
          <Pill livello={isNonEuInference(s) ? 'crit' : 'off'} title={isNonEuInference(s) ? t('bedrock.nonEuHint') : s.name}>
            {bedrock.scope}
          </Pill>
        </>
      )}
    </span>
  )
}

// Il prefisso comune si calcola per account: mescolandoli si riduce al minimo e non compatta piu' niente.
function famigliePerAccount(services) {
  const m = new Map()
  for (const s of services) {
    const k = s.account?.key ?? '-'
    if (!m.has(k)) m.set(k, [])
    if (s.type !== 'bedrock') m.get(k).push(s.name)
  }
  for (const [k, nomi] of m) m.set(k, familyPrefixes(nomi))
  return m
}

function Colonnine({ valori, className = '' }) {
  const v = serieCorta(valori)
  const max = Math.max(...v, 0)
  if (!max) return <span className="sl-serie" aria-hidden="true" />
  return (
    <svg className={`sl-serie ${className}`} viewBox={`0 0 ${v.length} 24`} preserveAspectRatio="none" aria-hidden="true">
      {v.map((x, i) => (x ? <rect key={i} x={i + 0.12} width="0.76" y={24 - Math.max(1.5, (x / max) * 24)} height={Math.max(1.5, (x / max) * 24)} /> : null))}
    </svg>
  )
}

function Riga({ r, famiglie, ambigue, onApri, quando, t, lang }) {
  const { s, livello, traffico: m, rilascio } = r
  const guaio = livello === 'crit' || livello === 'warn'
  // Il guaio puo' venire da fuori dai controlli (un deploy, le richieste in errore): vince quello che dice la home.
  const [voce, ...altre] = r.voci
  const testo = voce ? voce.testo : cosaSuccede(s)
  const cadenza = s.checks?.runtime?.schedule ? fmtSchedule(s.checks.runtime.schedule, t) : null
  const sotto = [s.account?.label, tipoLabel(s.type, t), ambigue.has(chiaveVisibile(s)) ? distintivo(s) : null, cadenza, teamServizio(s)].filter(Boolean).join(' · ')
  return (
    <button type="button" className={`sl-riga sl-${r.gruppo} ${m ? '' : 'sl-senza'}`} data-service={s.name} onClick={() => onApri?.(s)}>
      <span className="sl-nome">
        <IconaTipo tipo={s.type} />
        <span>
          <b>
            <Nome s={s} famiglie={famiglie.get(s.account?.key ?? '-')} t={t} />
          </b>
          <small>{sotto}</small>
        </span>
      </span>
      <span className="sl-cosa">
        {guaio && <b>{voce ? fraseVoce(voce, t) : t(`frase.${fraseControllo(s.cause, livello, { schedulato: s.type === 'ecs-scheduled' || Boolean(s.checks?.runtime?.schedule), tipo: s.type })}`)}</b>}
        <span>
          {testo ? maiuscola(testo) : guaio ? null : t('svc.nienteDaDire')}
          {altre.length > 0 && ` · ${t('svc.altriControlli', { n: altre.length })}`}
        </span>
      </span>
      {m && (
        <>
          <span className="sl-num sl-richieste" data-et={t('sl.richieste')}>
            <Colonnine valori={m.serie} />
            <b>{valoreCorto(m.richieste, 'n', lang)}</b>
          </span>
          <span className={`sl-num ${m.livello ? 'sl-alti' : ''}`} data-et={t('sl.errori')}>
            <b className={m.livello ? `ui-t-${m.livello}` : undefined}>{m.tasso == null ? '-' : quotaCorta(m.tasso, lang)}</b>
            {m.errori > 0 && <small>{valoreCorto(m.errori, 'n', lang)}</small>}
          </span>
          <span className="sl-num" data-et={t('sl.tempo')}>
            <b>{valoreCorto(m.p50, 'ms', lang)}</b>
            {m.p90 != null && <small>{t('sl.lenti', { v: valoreCorto(m.p90, 'ms', lang) })}</small>}
          </span>
        </>
      )}
      <span className="sl-num sl-rilascio" data-et={t('sl.rilascio')}>
        {rilascio && (
          <>
            <b className={rilascio.esito === 'crit' ? 'ui-t-crit' : undefined}>{quando(rilascio.at)}</b>
            {rilascio.esito !== 'ok' && <small>{t(`sl.esito.${rilascio.esito}`)}</small>}
          </>
        )}
      </span>
      <RightOutlined className="sl-freccia" aria-hidden="true" />
    </button>
  )
}

// La flotta in una tabella: divisa per gravita', oppure in fila sola quando si ordina per un numero.
export default function ElencoServizi({ righe, ordine, onOrdine, onApri, quando, vuoto, t, lang }) {
  const [aperti, setAperti] = useState([])
  const servizi = righe.map((r) => r.s)
  const famiglie = famigliePerAccount(servizi)
  const ambigue = omonimiVisibili(servizi)
  const disegna = (r) => <Riga key={serviceKey(r.s)} r={r} famiglie={famiglie} ambigue={ambigue} onApri={onApri} quando={quando} t={t} lang={lang} />
  if (!righe.length) return <div className="sl"><p className="ui-vuoto">{vuoto}</p></div>
  return (
    <div className="sl" data-view="servizi">
      <div className="sl-testa">
        <span>{t('svc.col.servizio')}</span>
        <span>{t('sl.come')}</span>
        {COLONNE_ORDINE.map((c) => (
          <button key={c} type="button" aria-pressed={ordine?.colonna === c} title={t('sl.ordina')} onClick={() => onOrdine(prossimoOrdine(ordine, c))}>
            {t(`sl.${c}`)}
            {ordine?.colonna === c && <i aria-hidden="true">{ordine.verso === 'giu' ? ' ↓' : ' ↑'}</i>}
          </button>
        ))}
        <span />
      </div>
      {ordine
        ? ordinaServizi(righe, ordine.colonna, ordine.verso).map(disegna)
        : gruppiServizi(righe, { aperti }).map((g) => (
            <section key={g.k} data-gruppo={g.k}>
              <h2 className={`sl-gruppo sl-${g.k}`}>
                {t(`sl.gruppo.${g.k}`)} <span>{g.n}</span>
              </h2>
              {g.righe.map(disegna)}
              {g.altre > 0 && (
                <button type="button" className="sl-altre" onClick={() => setAperti((x) => [...x, g.k])}>
                  {t('sl.altri', { n: g.altre })}
                </button>
              )}
            </section>
          ))}
    </div>
  )
}
