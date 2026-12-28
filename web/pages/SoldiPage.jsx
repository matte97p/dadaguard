import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Attesa, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { budgetDaGuardare } from '../components/BudgetsPanel.jsx'
import { doveVanno, nomeServizioAws, viciniAlTetto, vociRecupero } from '../recupero.js'
import { comandoAws } from '../../shared/accessoAws.js'
import { accessoPer } from '../accesso.js'
import { leggi, meseCorrente, soldi, LIVELLO_BUDGET } from './spesaKit.js'

// Il posto «Soldi»: quanto si puo' smettere di pagare, da cosa cominciare, e cosa sta uscendo dal
// previsto. Le pagine Spesa, Efficienza e Limiti restano accanto per chi vuole i dettagli; qui c'e' una
// coda sola, dalla voce che vale di piu'.
//
// Sei letture indipendenti: una che non risponde toglie le sue voci e lo dice, non spegne la pagina.
const NIENTE = {}

export default function SoldiPage({ accountLabels, concessa = () => true, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [r, setR] = useState(NIENTE)
  const costi = concessa(['costs'])
  const sprechi = concessa(['waste'])
  const efficienza = concessa(['efficiency'])
  const quote = concessa(['quotas'])
  const freetier = concessa(['freetier'])

  useEffect(() => {
    let vivo = true
    setR(NIENTE)
    const prendi = (k, url) => leggi(url).then((x) => vivo && setR((p) => ({ ...p, [k]: x })))
    if (costi) {
      prendi('costi', `/api/costs?month=${meseCorrente()}&type=all&lang=${lang}`)
      prendi('budgets', `/api/budgets?lang=${lang ?? ''}`)
    }
    if (sprechi) prendi('sprechi', `/api/waste?lang=${lang}`)
    if (efficienza) prendi('efficienza', '/api/efficienza?giorni=30')
    if (quote) prendi('quote', `/api/quotas?lang=${lang}`)
    if (freetier) prendi('freetier', `/api/freetier?lang=${lang}`)
    return () => {
      vivo = false
    }
  }, [lang, costi, sprechi, efficienza, quote, freetier])

  const attese = [costi && 'costi', costi && 'budgets', sprechi && 'sprechi', efficienza && 'efficienza', quote && 'quote', freetier && 'freetier'].filter(Boolean)
  const lette = attese.filter((k) => r[k])
  const errori = attese.filter((k) => r[k]?.errore)
  const pronta = lette.length === attese.length
  // Interi da dieci dollari in su: in una colonna di cifre i centesimi sono rumore.
  const usd = (v) => soldi(Math.abs(v) >= 10 ? Math.round(v) : v, lang).replace(/[.,]00 /, ' ')

  const rec = vociRecupero({ sprechi: r.sprechi?.dati, efficienza: r.efficienza?.dati, accountLabels, t })
  const dove = doveVanno(r.costi?.dati, { accountLabels, quanti: 4 })
  const conti = Object.values(r.costi?.dati ?? {}).filter((a) => a && !a.error && (!accountLabels || accountLabels.has(a.label)))
  const previsione = conti.reduce((s, a) => s + (a.projection?.net ?? a.total ?? a.gross ?? 0), 0)
  const { budget, anomalie } = budgetDaGuardare(r.budgets?.dati, accountLabels)
  const tetti = viciniAlTetto({ quote: r.quote?.dati, freetier: r.freetier?.dati, accountLabels })

  const massimo = rec.voci[0]?.usd ?? 1
  const comando = (v) => (v.comando ? comandoAws(v.comando, accessoPer(v.conto, v.contoLabel), { region: v.region }) : null)
  const daRecuperare = rec.voci.map((v) => ({
    key: v.key,
    livello: 'ok',
    etichetta: t('soldi.siRecupera', { usd: usd(v.usd) }),
    icona: v.fonte === 'spreco' ? 'spesa' : v.tipo === 'rds' ? 'rds' : 'ecs',
    nome: v.titolo,
    sotto: v.contoLabel,
    cifra: usd(v.usd),
    cifraSotto: t('eff.per.mese'),
    quota: (v.usd / massimo) * 100,
    cosa: v.ora,
    fare: v.fare ?? t('soldi.fare.spreco'),
    comando: comando(v),
    risorse: v.risorse,
    link: v.fonte === 'spreco' ? { label: t('soldi.vaiSprechi'), to: '/spesa?tab=sprechi' } : { label: t('soldi.vaiEfficienza'), to: '/efficienza' },
  }))
  const daVerificare = rec.daVerificare.map((v) => ({
    key: v.key,
    livello: 'info',
    etichetta: t('waste.level.check'),
    icona: 'spesa',
    nome: v.titolo,
    sotto: v.contoLabel,
    cosa: v.ora,
    fare: t('soldi.fare.verifica'),
    comando: comando(v),
    risorse: v.risorse,
    link: { label: t('soldi.vaiSprechi'), to: '/spesa?tab=sprechi' },
  }))
  const fuori = [
    ...budget.map((b) => {
      const cifra = (v) => (b.unit && b.unit !== 'USD' ? `${Math.round(v ?? 0).toLocaleString()} ${b.unit}` : usd(v))
      return {
        key: `budget:${b.account}:${b.name}`,
        // Un budget sforato e' una decisione da prendere, non qualcosa di fermo: arancio, mai rosso.
        livello: 'warn',
        etichetta: t(`soldi.budget.${b.level}`),
        icona: 'budget',
        nome: b.name,
        sotto: b.account,
        cifra: `${Math.round(b.level === 'over' ? b.actualPct : (b.forecastPct ?? b.actualPct))}%`,
        cifraSotto: t(b.level === 'over' ? 'soldi.delBudget' : 'soldi.previstoBudget'),
        quota: b.level === 'over' ? b.actualPct : (b.forecastPct ?? b.actualPct),
        cosa: t('soldi.budget.cosa', { speso: cifra(b.actual), tetto: cifra(b.limit) }),
        perche: b.forecast != null ? t('soldi.budget.previsto', { v: cifra(b.forecast) }) : null,
        fare: t('soldi.fare.budget'),
        link: { label: t('soldi.vaiBudget'), to: '/spesa?tab=budget' },
      }
    }),
    ...anomalie.map((a) => ({
      key: `anomalia:${a.id}`,
      livello: 'warn',
      etichetta: t('soldi.anomalia'),
      icona: 'anomaly',
      nome: nomeServizioAws(a.service),
      sotto: [a.account, a.region].filter(Boolean).join(' · '),
      cifra: `+${usd(a.impact)}`,
      cifraSotto: t('soldi.sulPrevisto'),
      cosa: t('soldi.anomaliaCosa', { v: usd(a.actual), atteso: usd(a.expected) }),
      perche: a.usageType,
      fare: t('soldi.fare.anomalia'),
      link: { label: t('soldi.vaiBudget'), to: '/spesa?tab=budget' },
    })),
  ]
  // Le barre su una scala sola: tagliate a 100, 104% e 108% erano lunghe uguali.
  const cima = Math.max(100, ...fuori.map((v) => v.quota ?? 0))
  for (const v of fuori) if (Number.isFinite(v.quota)) v.quota = (v.quota / cima) * 100
  const vicini = tetti.map((x) => ({
    key: x.key,
    livello: 'warn',
    etichetta: t(`soldi.tetto.${x.tipo}`),
    icona: 'alarm',
    nome: x.nome,
    sotto: x.conto ?? t('limits.tab.freetier'),
    cifra: `${Math.round(x.pct)}%`,
    cifraSotto: t('soldi.delTetto'),
    quota: x.pct,
    cosa: t('soldi.tetto.cosa', { usato: x.usato.toLocaleString(), tetto: x.tetto.toLocaleString(), unita: x.unita ?? '' }).trim(),
    fare: t(`soldi.fare.${x.tipo}`),
    link: { label: t('soldi.vaiLimiti'), to: x.tipo === 'freetier' ? '/limiti?tab=freetier' : '/limiti' },
  }))
  const gruppi = [
    { key: 'recuperare', titolo: t('soldi.g.recuperare'), sotto: t('soldi.g.recuperareSotto'), voci: daRecuperare, altre: (x) => t('soldi.altreVoci', { n: x.length, usd: usd(rec.voci.slice(-x.length).reduce((a, v) => a + v.usd, 0)) }) },
    { key: 'fuori', titolo: t('soldi.g.fuori'), voci: fuori },
    { key: 'vicini', titolo: t('soldi.g.vicini'), sotto: t('soldi.g.viciniSotto'), voci: vicini },
    { key: 'verificare', titolo: t('soldi.g.verificare'), sotto: t('soldi.g.verificareSotto'), voci: daVerificare },
  ]
  const nFuori = fuori.length + vicini.length

  const verdetto = (() => {
    if (!attese.length) return { resto: t('soldi.v.negato') }
    if (!pronta && !rec.voci.length) return { resto: t('soldi.v.attesa') }
    if (rec.totale > 0) {
      return {
        livello: nFuori ? 'warn' : 'ok',
        forte: t('soldi.v.recuperi', { usd: usd(rec.totale) }),
        resto: previsione > 0 ? ` ${t('soldi.v.suPrevisti', { usd: usd(previsione) })}` : null,
      }
    }
    // Con una fonte che non risponde non si puo' dire «niente da recuperare».
    if (errori.length) return { livello: 'warn', forte: t('soldi.v.nonLetto') }
    return nFuori ? { livello: 'warn', forte: t('soldi.v.soloFuori', { n: nFuori }) } : { livello: 'ok', forte: t('soldi.v.niente') }
  })()

  return (
    <div className="sp-col">
      <Verdetto {...verdetto} dettaglio={rec.totale > 0 ? [nFuori ? t('soldi.v.fuori', { n: nFuori }) : null, t('soldi.v.listino')].filter(Boolean).join(' ') : null} />
      {errori.length > 0 && <div className="ui-readwarn">{t('soldi.errori', { cosa: errori.map((k) => `${t(`soldi.fonte.${k}`)} (${r[k].errore})`).join(', ') })}</div>}
      {dove.totale > 0 && (
        <section className="so-dove ui-sezione">
          <h2>
            {t('soldi.dove', { usd: usd(dove.totale) })} <small>{t('soldi.doveSotto')}</small>
          </h2>
          <div className="so-barra">
            {dove.primi.map((x) => (
              <div key={x.nome} style={{ flex: `${x.usd} 1 0` }} title={`${x.nome}: ${usd(x.usd)}`}>
                <b>{usd(x.usd)}</b>
                <span>{nomeServizioAws(x.nome)}</span>
              </div>
            ))}
            {dove.altri.quanti > 0 && (
              <div style={{ flex: `${Math.max(dove.altri.usd, dove.totale * 0.1)} 1 0` }}>
                <b>{usd(dove.altri.usd)}</b>
                <span>{t('soldi.altri', { n: dove.altri.quanti })}</span>
              </div>
            )}
          </div>
        </section>
      )}
      {!lette.length && <Attesa />}
      <Coda gruppi={gruppi} onVai={navigate} t={t} vuoto={pronta && !errori.length ? <p className="ui-note">{t('soldi.vuoto')}</p> : null} />
    </div>
  )
}
