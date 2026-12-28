import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Attesa, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { GRUPPI_TETTI, cimaTetti, tettiNonLetti, vociTetti } from '../tetti.js'
import { voceTetto } from '../vociTetti.js'
import { useVoce } from '../useVoce.js'
import { vecchiaScheda } from '../spesaVista.js'
import { leggi } from './spesaKit.js'

// Quanto manca ai tetti: budget, quote AWS e piano gratuito in un elenco solo, dal piu' vicino.
export default function LimitsPage({ accountLabels, concessa = () => true, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const voce = useVoce()
  const [r, setR] = useState({})
  const vecchio = vecchiaScheda('/limiti', params)
  const costi = concessa(['costs'])
  const quote = concessa(['quotas'])
  const freetier = concessa(['freetier'])

  useEffect(() => {
    if (vecchio) navigate(vecchio, { replace: true })
  }, [vecchio, navigate])
  useEffect(() => {
    let vivo = true
    setR({})
    const prendi = (k, url) => leggi(url, (x) => vivo && (setR((p) => ({ ...p, [k]: x })), true))
    if (costi) prendi('budgets', `/api/budgets?lang=${lang}`)
    if (quote) prendi('quote', `/api/quotas?lang=${lang}`)
    if (freetier) prendi('freetier', `/api/freetier?lang=${lang}`)
    return () => {
      vivo = false
    }
  }, [lang, costi, quote, freetier])

  const attese = [costi && 'budgets', quote && 'quote', freetier && 'freetier'].filter(Boolean)
  const pronta = attese.every((k) => r[k])
  const fonti = { budgets: r.budgets?.dati, quote: r.quote?.dati, freetier: r.freetier?.dati, accountLabels }
  const tetti = vociTetti(fonti)
  const errori = [...attese.filter((k) => r[k]?.errore).map((k) => ({ cosa: k, errore: r[k].errore })), ...tettiNonLetti(fonti)]
  const massimo = cimaTetti(tetti)
  const conta = (g) => tetti.filter((x) => x.gruppo === g).length
  const oltre = conta('oltre')
  const vicini = conta('vicini')
  const peggio = tetti.some((x) => x.livello === 'crit') ? 'crit' : oltre + vicini ? 'warn' : errori.length ? 'warn' : 'ok'

  return (
    <div className="so-col">
      {!pronta && !tetti.length ? (
        <Verdetto resto={t('lm.v.attesa')} />
      ) : (
        <Verdetto
          livello={peggio}
          forte={oltre ? t('lm.v.oltre', { n: oltre }) : vicini ? t('lm.v.vicini', { n: vicini }) : errori.length ? t('soldi.v.nonLetto') : t('lm.v.ok')}
          resto={oltre && vicini ? t('lm.v.eVicini', { n: vicini }) : null}
          dettaglio={t('lm.v.dettaglio')}
        />
      )}
      {errori.length > 0 && <div className="ui-readwarn">{t('soldi.errori', { cosa: errori.map((e) => `${t(`soldi.fonte.${e.cosa}`)}${e.conto ? ` ${e.conto}` : ''} (${e.errore})`).join(', ') })}</div>}
      {!pronta && <Attesa />}
      <Coda
        {...voce}
        gruppi={GRUPPI_TETTI.map((g) => ({ key: g, titolo: t(`lm.g.${g}`), voci: tetti.filter((x) => x.gruppo === g).map((x) => voceTetto(x, { t, lang, massimo })) }))}
        onVai={navigate}
        t={t}
        vuoto={pronta && !errori.length ? <p className="ui-note">{t('lm.vuoto')}</p> : null}
      />
    </div>
  )
}
