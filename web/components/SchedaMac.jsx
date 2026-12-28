import { ComandoInline, Dot, Legenda, ListaLink, PiccoliMultipli } from '../ui/index.js'
import { fmtAgo, fmtMs } from '../format.js'
import { digestCorto } from '../../shared/devEnv.js'
import { linkAudit } from '../accessi.js'
import { fraseAzione, fraseProblema, legendaProcessi, pesoMb, rigaCopie, righeProcessi, storiaImmagini } from '../flotta.js'
import { numero } from '../grafici.js'
import { Elenco } from './Coda.jsx'
import './mac.css'

// Il resto della scheda di un Mac, sotto «cosa succede» e «cosa fare»: gli altri problemi, sette giorni di memoria, cosa
// gira adesso e, chiusi, avvii e uso. Read-only: le azioni sono frasi e comandi da copiare, mai eseguiti da qui.

// Le quattro serie, ognuna con la SCALA della grandezza vera (la memoria della VM, la RAM del Mac, i core): una curva
// piatta resta piatta invece di essere stirata da bordo a bordo.
const SERIE = [
  { k: 'mem', unita: 'GB', colore: 'var(--chart-1)', forma: 'linea', dominio: (m) => [0, m.vm?.gb ?? null] },
  { k: 'oom', unita: '', colore: 'var(--crit)', forma: 'barre', dominio: () => [0, 1] },
  { k: 'swap', unita: 'GB', colore: 'var(--chart-1)', forma: 'linea', dominio: (m) => [0, m.vm?.ramMacGb ?? null] },
  { k: 'cpu', unita: '%', colore: 'var(--chart-1)', forma: 'linea', dominio: (m) => [0, m.vm?.cpu ? m.vm.cpu * 100 : null] },
]

const dataCorta = (ts, lang) => new Date(ts).toLocaleDateString(lang === 'it' ? 'it-IT' : 'en-GB')

export default function SchedaMac({ m, altri = [], dati, t, lang }) {
  const gb = (x) => numero(x, lang)
  const ssh = dati.sshCommand && m.host ? dati.sshCommand.replace('{macchina}', m.macchina) : null
  const audit = linkAudit(dati.auditNodeUrl, 'macchina', m.macchina)
  const primo = m.problemi?.[0]
  const vmMb = (m.vm?.gb ?? 0) * 1024
  const contenitori = m.contenitori ?? []
  return (
    <>
      {primo?.azione?.poi && <Passo azione={primo.azione.poi} t={t} lang={lang} />}
      {altri.length > 0 && (
        <section>
          <h3>{t('flotta.altriProblemi')}</h3>
          <ul className="mc-problemi">
            {altri.map((p) => {
              // Due problemi con la stessa azione (la VM piccola e i processi uccisi che causa) la dicono una volta.
              const ripetuta = m.problemi.slice(0, m.problemi.indexOf(p)).some((q) => q.azione?.k === p.azione?.k && q.azione?.comando === p.azione?.comando)
              return (
                <li key={p.tipo}>
                  <Dot livello={p.livello} />
                  <div>
                    <b>{fraseProblema(p, t, lang)}</b>
                    {ripetuta ? <span>{t('flotta.stessaAzione')}</span> : <Passo azione={p.azione} t={t} lang={lang} />}
                    {!ripetuta && p.azione?.poi && <Passo azione={p.azione.poi} t={t} lang={lang} />}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {m.saluteAssente && <p className="ca-anche">{t('flotta.saluteAssente')}</p>}
      {!m.saluteAssente && !m.vm?.gb && m.saluteUltima && <p className="ca-anche">{t('flotta.saluteVecchia', { quando: fmtAgo(m.saluteUltima, t) })}</p>}
      {m.serie && dati.serie && (
        <section>
          <h3>{t('flotta.andamento')}</h3>
          <PiccoliMultipli
            serie={dati.serie}
            lang={lang}
            t={t}
            righe={SERIE.map((s) => ({
              k: s.k,
              etichetta: t(`flotta.serie.${s.k}`),
              valori: m.serie[s.k] ?? [],
              forma: s.forma,
              colore: s.colore,
              dominio: s.dominio(m),
              // Dei processi uccisi conta quanti in tutto: l'ultima ora da sola direbbe quasi sempre zero.
              aRiposo: s.k === 'oom' ? t('flotta.serie.oomTot', { n: (m.serie.oom ?? []).reduce((x, y) => x + (y ?? 0), 0) }) : null,
              formato: (v) => (s.k === 'oom' ? String(v) : `${s.k === 'cpu' ? Math.round(v) : gb(v)}${s.unita ? ` ${s.unita}` : ''}`),
            }))}
          />
        </section>
      )}
      <CosaGira m={m} vmMb={vmMb} t={t} lang={lang} />
      {contenitori.length > 0 && (
        <section>
          <h3>{t('flotta.contenitori')}</h3>
          {contenitori.map((c) => {
            const quota = vmMb > 0 && c.memMb != null ? c.memMb / vmMb : null
            return (
              <Barra key={c.nome} nome={c.nome} valore={c.memMb != null ? `${gb(c.memMb / 1024)} GB` : '-'} nota={c.cpuPct != null ? `CPU ${Math.round(c.cpuPct)}%` : null}>
                {quota != null && <i className={quota > 0.35 ? 'mc-pesante' : undefined} style={{ width: `${Math.min(100, quota * 100)}%` }} />}
              </Barra>
            )
          })}
        </section>
      )}
      <Dettagli m={m} t={t} lang={lang} />
      {(ssh || audit) && (
        <section>
          <h3>{t('flotta.entrare')}</h3>
          <p className="ca-anche">{t('flotta.entrareSotto')}</p>
          {ssh && (
            <p className="ca-anche">
              <ComandoInline comando={ssh} t={t} />
            </p>
          )}
          <ListaLink link={[{ label: t('flotta.audit'), href: audit }]} />
        </section>
      )}
    </>
  )
}

function Passo({ azione, t, lang }) {
  if (!azione) return null
  return (
    <span className="mc-passo">
      {fraseAzione(azione, t, lang)} <ComandoInline comando={azione.comando} t={t} />
    </span>
  )
}

function Barra({ nome, valore, nota, titolo, children }) {
  return (
    <div className="mc-riga">
      <span className="ui-mono">{nome}</span>
      <span className="mc-valore">
        {valore}
        {nota && <small>{nota}</small>}
      </span>
      <span className="mc-barra" role="img" aria-label={`${nome}: ${titolo ?? valore}`} title={titolo}>
        {children}
      </span>
    </div>
  )
}

// Una riga per app, con la barra a pezzi: uno per tipo di processo, nei colori fissi di `GRUPPI_CATEGORIE`, sulla scala
// della memoria della VM. Un Mac che manda solo il totale per app ha la barra grigia e lo dice.
function CosaGira({ m, vmMb, t, lang }) {
  const righe = righeProcessi(m.app ?? [], vmMb > 0 ? vmMb : null)
  const run = rigaCopie(m.copie, t)
  if (!righe.length && !run) return null
  const senzaCat = righe.length > 0 && righe.every((r) => !r.conCategorie)
  return (
    <section>
      <h3>{t('flotta.processi')}</h3>
      {senzaCat && <p className="ca-anche">{t('flotta.processiSenzaCat')}</p>}
      <Legenda voci={legendaProcessi(righe, t).map((v) => ({ etichetta: v.etichetta, colore: v.colore, forma: 'quadro' }))} />
      {righe.map((r) => (
        <Barra
          key={r.nome}
          nome={r.nome}
          valore={`${numero(r.mb / 1024, lang)} GB`}
          nota={r.processi != null ? t('flotta.processiN', { n: r.processi }) : null}
          titolo={r.conCategorie ? r.pezzi.map((p) => `${p.cat} ${pesoMb(p.mb, lang)}${p.n > 1 ? ` (${p.n})` : ''}`).join(' · ') : undefined}
        >
          {r.pezzi.map((p, i) => (
            <i key={p.cat ?? i} style={{ width: `${Math.max(0.6, p.pct)}%`, background: p.colore }} />
          ))}
        </Barra>
      ))}
      {run && <p className="ca-anche">{run}</p>}
    </section>
  )
}

// Avvii, immagini e uso: servono a chi indaga, quindi stanno chiusi.
function Dettagli({ m, t, lang }) {
  const uso = m.uso ?? {}
  const fa = (iso) => fmtAgo(Date.parse(iso), t)
  const righeUso = [
    uso.ultimoUp && [t('flotta.uso.ultimoUp'), fa(uso.ultimoUp)],
    uso.ultimoUpdate && [t('flotta.uso.ultimoUpdate'), fa(uso.ultimoUpdate)],
    uso.doctor && [
      t('flotta.uso.doctor'),
      [
        t('flotta.uso.doctorEsito', { ok: uso.doctor.ok ?? '?', warn: uso.doctor.warn ?? 0, ko: uso.doctor.ko ?? 0 }),
        uso.doctor.quando ? fa(uso.doctor.quando) : null,
        uso.doctor.falliti?.length ? uso.doctor.falliti.join(', ') : null,
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    uso.optOut?.length > 0 && [t('flotta.uso.optOut'), uso.optOut.join(', ')],
    uso.sulMac > 0 && [t('flotta.uso.sulMac'), t('flotta.uso.sulMacN', { b: uso.bloccati, f: uso.forzati })],
    m.host?.toolMancantiNomi?.length > 0 && [t('flotta.uso.tool'), m.host.toolMancantiNomi.join(', ')],
    (m.motore || m.motoreIncerto) && [t('flotta.uso.motore'), m.motore ?? t('flotta.motoreIncerto')],
    m.vm?.cpu != null && [t('flotta.uso.cpu'), String(m.vm.cpu)],
    // Lo swap ha la sua curva qui sopra: in tabella solo quando la curva non c'e'.
    !m.serie && m.swapGb != null && [t('flotta.uso.swap'), `${numero(m.swapGb, lang)} GB`],
    (m.alias ?? []).length > 0 && [t('flotta.anche'), m.alias.join(', '), t(m.unitoPer === 'id' ? 'flotta.ancheId' : 'flotta.ancheEuristica')],
  ].filter(Boolean)
  const avvii = (m.storia ?? []).map((a, i) => ({
    key: `${a.quando}-${i}`,
    id: [a.esito && a.esito !== 'ok' ? a.esito : null, fmtAgo(a.quando, t), a.lato].filter(Boolean).join(' · '),
    meta: [a.durata != null ? fmtMs(a.durata * 1000) : null, a.passo && t('flotta.passo', { passo: a.passo }), a.classe, a.primaRiga].filter(Boolean).join(' · '),
  }))
  const immagini = storiaImmagini(m.storia ?? []).map((im) => ({
    key: `${im.immagine}-${im.dal}`,
    id: digestCorto(im.immagine) || t('flotta.nonDichiarata'),
    meta: [im.creata ? t('flotta.costruita', { data: dataCorta(Date.parse(im.creata), lang) }) : null, t('flotta.inUsoDa', { quando: fmtAgo(im.dal, t) })].filter(Boolean).join(' · '),
  }))
  if (!righeUso.length && !avvii.length) return null
  return (
    <details className="mc-dettagli">
      <summary>{t('flotta.dettagli')}</summary>
      {righeUso.length > 0 && (
        <dl>
          {righeUso.map(([k, v, titolo]) => (
            <div key={k} title={titolo}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <Elenco titolo={t('flotta.avvii')} righe={avvii} t={t} />
      <Elenco titolo={t('flotta.immagini')} righe={immagini} mono t={t} />
    </details>
  )
}
