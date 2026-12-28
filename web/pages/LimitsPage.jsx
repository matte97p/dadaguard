import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Verdetto, Sezione } from '../ui/index.js'
import QuotasPage, { quoteVisibili } from './QuotasPage.jsx'
import FreeTierPage from './FreeTierPage.jsx'
import { leggi, livelloTetto, parolaFree } from './spesaKit.js'
import './spesa.css'

// "Limiti" = Quote di servizio + Free Tier.
//
// Perché fondere: sono due muri diversi con lo stesso significato operativo, «quanto manca prima
// che qualcosa smetta di funzionare o inizi a costare». Le quote AWS bloccano (non puoi creare la
// risorsa), il free tier no (paghi), ma la domanda che porta qui è la stessa, e come due voci di menu
// separate nessuna delle due si guardava mai.
//
// Stanno una sotto l'altra e non in due schede: sono poche righe ciascuna, e una scheda nascondeva
// proprio quella che il verdetto rosso stava contando. `?tab=freetier` porta alla sua sezione.
export default function LimitsPage({ accountLabels, tabs = ['quotas', 'freetier'], t = (k) => k, lang }) {
  const [params] = useSearchParams()
  const versoFree = params.get('tab') === 'freetier'
  const sezioneFree = useRef(null)
  const [quote, setQuote] = useState(null)
  const [free, setFree] = useState(null)

  useEffect(() => {
    let vivo = true
    if (tabs.includes('quotas')) leggi(`/api/quotas?lang=${lang}`).then((r) => vivo && setQuote(r))
    if (tabs.includes('freetier')) leggi(`/api/freetier?lang=${lang}`).then((r) => vivo && setFree(r))
    return () => {
      vivo = false
    }
  }, [lang, tabs.join(',')])

  // Una quota oltre il 90% blocca a breve, un'offerta gratuita oltre il 100% sta gia' costando: le due
  // cose da guardare per prime. Rossa pero' e' solo la quota, che ferma qualcosa: la seconda e' un conto.
  const q = quoteVisibili(quote?.dati, accountLabels)
  const f = free?.dati?.items ?? []
  const livelliQ = q.map((x) => livelloTetto(x.pct, 90, 80))
  const livelliF = f.map((x) => parolaFree(x.pct))
  const quoteAlTetto = livelliQ.filter((l) => l === 'crit').length
  const finite = livelliF.filter((l) => l === 'crit').length
  const arancio = [...livelliQ, ...livelliF].filter((l) => l === 'warn').length
  // Un account o una lettura che non rispondono non sono «lontani dal tetto»: la fascia non diventa verde.
  const nonLetto = Boolean(quote?.errore || free?.errore || free?.dati?.error || (quote?.dati?.accounts ?? []).some((a) => a.error && (!accountLabels || accountLabels.has(a.label))))
  const pronti = (!tabs.includes('quotas') || quote) && (!tabs.includes('freetier') || free)

  useEffect(() => {
    if (versoFree && pronti) sezioneFree.current?.scrollIntoView({ block: 'start' })
  }, [versoFree, pronti])

  return (
    <div className="sp-col">
      {!pronti ? (
        <Verdetto resto={t('limits.title')} dettaglio={t('spend.carico')} />
      ) : quoteAlTetto ? (
        <Verdetto livello="crit" forte={t('lim.v.quote', { n: quoteAlTetto })} resto={finite ? `, ${t('lim.v.finite', { n: finite })}` : null} dettaglio={t('lim.v.dettaglio')} />
      ) : finite ? (
        <Verdetto livello="warn" forte={t('lim.v.finite', { n: finite })} dettaglio={t('lim.v.dettaglio')} />
      ) : arancio ? (
        <Verdetto livello="warn" forte={t('lim.v.vicini', { n: arancio })} resto={` ${t('lim.v.alTetto')}`} dettaglio={t('lim.v.dettaglio')} />
      ) : nonLetto ? (
        <Verdetto livello="warn" forte={t('lim.v.nonLetto')} dettaglio={t('lim.v.dettaglio')} />
      ) : (
        <Verdetto livello="ok" forte={t('lim.v.ok')} dettaglio={t('lim.v.dettaglio')} />
      )}
      {tabs.includes('quotas') && (
        <Sezione titolo={t('limits.tab.quotas')} sotto={t('quotas.desc')}>
          <QuotasPage accountLabels={accountLabels} t={t} risposta={quote} />
        </Sezione>
      )}
      {tabs.includes('freetier') && (
        <div ref={sezioneFree}>
          <Sezione titolo={t('limits.tab.freetier')} sotto={t('freetier.desc')}>
            <FreeTierPage t={t} risposta={free} />
          </Sezione>
        </div>
      )}
    </div>
  )
}
