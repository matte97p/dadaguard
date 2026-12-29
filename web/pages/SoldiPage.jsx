import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Attesa, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { nomeServizioAws, vociRecupero } from '../recupero.js'
import { anomaliaPassata, anomalieAperte, cimaTetti, nomeConsumo, tettiNonLetti, vociTetti } from '../tetti.js'
import { voceTetto } from '../vociTetti.js'
import { useVoce } from '../useVoce.js'
import { comandoAws } from '../../shared/accessoAws.js'
import { accessoPer } from '../accesso.js'
import { leggi, meseCorrente, soldi } from './spesaKit.js'

// Il posto «Soldi»: quanto si puo' smettere di pagare, da cosa cominciare, e cosa sta uscendo dal
// previsto: una coda sola, dalla voce che vale di piu'. Le viste accanto (Spesa, Uso, Limiti) mostrano i numeri da cui
// vengono queste voci, e non le ripetono.
//
// Sei letture indipendenti: una che non risponde toglie le sue voci e lo dice, non spegne la pagina.
const NIENTE = {}
// Le leve che si capiscono dal grafico d'uso di quella risorsa: le altre valgono per tutto un ambiente.
const LEVE_USO = new Set(['taglia', 'rds-taglia', 'minimo', 'spot'])

export default function SoldiPage({ accountLabels, concessa = () => true, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const voce = useVoce()
  const [r, setR] = useState(NIENTE)
  const costi = concessa(['costs'])
  const sprechi = concessa(['waste'])
  const efficienza = concessa(['efficiency'])
  const quote = concessa(['quotas'])
  const freetier = concessa(['freetier'])

  useEffect(() => {
    let vivo = true
    setR(NIENTE)
    const prendi = (k, url) => leggi(url, (x) => vivo && (setR((p) => ({ ...p, [k]: x })), true))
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
  const conti = Object.values(r.costi?.dati ?? {}).filter((a) => a && !a.error && (!accountLabels || accountLabels.has(a.label)))
  const previsione = conti.reduce((s, a) => s + (a.projection?.net ?? a.total ?? a.gross ?? 0), 0)
  const fonti = { budgets: r.budgets?.dati, quote: r.quote?.dati, freetier: r.freetier?.dati, accountLabels }
  const tetti = vociTetti(fonti).filter((x) => x.gruppo !== 'lontani')
  const mancano = [
    ...errori.map((k) => ({ cosa: k, errore: r[k].errore })),
    ...tettiNonLetti(fonti),
    ...['costi', 'sprechi'].flatMap((k) => Object.values(r[k]?.dati ?? {}).filter((a) => a?.error && (!accountLabels || accountLabels.has(a.label))).map((a) => ({ cosa: k, conto: a.label, errore: a.error }))),
  ]

  const massimo = rec.voci[0]?.usd ?? 1
  const comando = (v) => (v.comando ? comandoAws(v.comando, accessoPer(v.conto, v.contoLabel), { region: v.region }) : null)
  const elenchi = (v) => (v.risorse?.length ? [{ titolo: t('coda.risorse'), righe: v.risorse, mono: true }] : [])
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
    elenchi: elenchi(v),
    link: v.fonte === 'leva' && v.oggetto && LEVE_USO.has(v.leva) ? { label: t('soldi.vaiUso'), to: `/efficienza?voce=${encodeURIComponent(`uso:${v.conto}:${v.oggetto}`)}` } : null,
  }))
  const ferme = (voci, livello, etichetta, fare) => voci.map((v) => ({
    key: v.key,
    livello,
    etichetta: t(etichetta),
    icona: 'spesa',
    nome: v.titolo,
    sotto: v.contoLabel,
    cosa: v.ora,
    fare: t(fare),
    comando: comando(v),
    elenchi: elenchi(v),
  }))
  // I giorni in UTC, come li conta la fattura.
  const giorno = (d) => new Date(d).toLocaleDateString(lang === 'en' ? 'en-GB' : 'it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const periodo = (a) => {
    if (!a.start) return null
    if (!a.end) return t('soldi.dal', { da: giorno(a.start) })
    return giorno(a.start) === giorno(a.end) ? giorno(a.start) : `${giorno(a.start)} - ${giorno(a.end)}`
  }
  const voceAnomalia = (a) => {
    const passata = anomaliaPassata(a)
    return {
      key: `anomalia:${a.id}`,
      livello: passata ? 'off' : 'warn',
      etichetta: t(passata ? 'soldi.anomaliaFinita' : 'soldi.anomalia'),
      icona: 'anomaly',
      nome: nomeServizioAws(a.service ?? t('now.anomaly')),
      sotto: [a.account, nomeConsumo(a.usageType), periodo(a)].filter(Boolean).join(' · '),
      dove: [a.account, a.region, periodo(a)].filter(Boolean).join(' · '),
      cifra: `+${usd(a.impact)}`,
      cifraSotto: t('soldi.sulPrevisto'),
      cosa: t('soldi.anomaliaCosa', { v: usd(a.actual), atteso: usd(a.expected) }),
      perche: a.usageType ? t('soldi.anomaliaTipo', { tipo: a.usageType }) : null,
      fare: t(passata ? 'soldi.fare.anomaliaFinita' : 'soldi.fare.anomalia'),
      link: a.service ? { label: t('soldi.vaiSpesa'), to: `/spesa?voce=${encodeURIComponent(`servizio:${a.service}`)}` } : null,
    }
  }
  const tutteAnomalie = anomalieAperte(fonti.budgets, accountLabels)
  const anomalie = tutteAnomalie.filter((a) => !anomaliaPassata(a)).map(voceAnomalia)
  const passate = tutteAnomalie.filter((a) => anomaliaPassata(a)).map(voceAnomalia)
  const cima = cimaTetti(tetti)
  const vicini = tetti.map((x) => voceTetto(x, { t, lang, massimo: cima }))
  const gruppi = [
    { key: 'recuperare', titolo: t('soldi.g.recuperare'), sotto: t('soldi.g.recuperareSotto'), voci: daRecuperare, altre: (x) => t('soldi.altreVoci', { n: x.length, usd: usd(rec.voci.slice(-x.length).reduce((a, v) => a + v.usd, 0)) }) },
    { key: 'fuori', titolo: t('soldi.g.fuori'), voci: anomalie },
    { key: 'vicini', titolo: t('soldi.g.tetti'), sotto: t('soldi.g.viciniSotto'), voci: vicini },
    { key: 'verificare', titolo: t('soldi.g.verificare'), sotto: t('soldi.g.verificareSotto'), voci: ferme(rec.daVerificare, 'info', 'waste.level.check', 'soldi.fare.verifica') },
    { key: 'riserve', titolo: t('soldi.g.riserve'), sotto: t('soldi.g.riserveSotto'), voci: ferme(rec.riserve, 'off', 'waste.level.standby', 'soldi.fare.riserva') },
    { key: 'passate', titolo: t('soldi.g.passate'), sotto: t('soldi.g.passateSotto'), voci: passate, quante: 3 },
  ]
  const nFuori = anomalie.length + vicini.length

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
    if (mancano.length) return { livello: 'warn', forte: t('soldi.v.nonLetto') }
    return nFuori ? { livello: 'warn', forte: t('soldi.v.soloFuori', { n: nFuori }) } : { livello: 'ok', forte: t('soldi.v.niente') }
  })()

  return (
    <div className="so-col">
      <Verdetto {...verdetto} dettaglio={rec.totale > 0 ? [nFuori ? t('soldi.v.fuori', { n: nFuori }) : null, t('soldi.v.listino')].filter(Boolean).join(' ') : null} />
      {mancano.length > 0 && <div className="ui-readwarn">{t('soldi.errori', { cosa: mancano.map((e) => `${t(`soldi.fonte.${e.cosa}`)}${e.conto ? ` ${e.conto}` : ''} (${e.errore})`).join(', ') })}</div>}
      {!lette.length && <Attesa />}
      <Coda {...voce} gruppi={gruppi} onVai={navigate} t={t} vuoto={pronta && !mancano.length ? <p className="ui-note">{t('soldi.vuoto')}</p> : null} />
    </div>
  )
}
