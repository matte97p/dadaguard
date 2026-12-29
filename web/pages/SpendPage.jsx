import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CloseOutlined } from '@ant-design/icons'
import { Attesa, Card, GraficoEventi, Legenda, NonLetto, Sezione, Tabs, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { etichettaFascia, numero } from '../grafici.js'
import { mergeTrend } from '../format.js'
import { nomeServizioAws } from '../recupero.js'
import { useVoce } from '../useVoce.js'
import { useSchermoPieno } from '../ui/useSchermoPieno.js'
import { PER, contoMese, cresce, giornaliera, iconaSpesa, mesePrima, mesiSpesi, nonLetti, soloMese, statoSpesa, stessiGiorni, unaTantum, vecchiaScheda, vociSpesa } from '../spesaVista.js'
import { coloriServizi, grigliaGiorni, mezzanotte, seriePila } from '../../shared/spesaSerie.js'
import { leggi, meseCorrente, parametroCategoria, soldi } from './spesaKit.js'
import './spesa.css'

// Quanto si spende, se cresce e dove va. Un periodo solo per tutta la pagina: il mese scelto dalla fila in alto.
//
// I grafici e l'elenco sono a LISTINO, perche' un credito e' una riga del conto e non si divide per servizio; il titolo e'
// quello che si PAGA davvero, e la riga del mese scrive il passaggio dall'uno all'altro.
const GIORNO = 86_400_000
const loc = (lang) => (lang === 'en' ? 'en-GB' : 'it-IT')
const dataMese = (m) => new Date(`${m}-15T12:00:00Z`)
const nomeMese = (m, lang, opz = { month: 'long' }) => dataMese(m).toLocaleDateString(loc(lang), { ...opz, timeZone: 'UTC' })

// Una lettura a pagamento: si rifa' solo se cambia l'indirizzo, e i numeri di prima non restano mai sotto il titolo di adesso.
function useLettura(url) {
  const [r, setR] = useState({ url: null, x: null })
  useEffect(() => {
    if (!url) return undefined
    let vivo = true
    leggi(url, (x) => vivo && (setR({ url, x }), true))
    return () => {
      vivo = false
    }
  }, [url])
  return url && r.url === url ? r.x : null
}

// I mesi: ognuno e' un bottone alto quanto la sua spesa, ed e' cosi' che si sceglie il mese.
function Mesi({ mesi, scelto, corrente, onScegli, t, lang }) {
  const cima = Math.max(1, ...mesi.map((m) => m.usage))
  return (
    <div className="sp-mesi" role="group" aria-label={t('sp.mesi')}>
      {mesi.map((m) => {
        const nome = nomeMese(m.month, lang, { month: 'long', year: 'numeric' })
        return (
          <button key={m.month} type="button" aria-pressed={m.month === scelto} data-mese={m.month} title={`${nome}: ${soldi(m.usage, lang)}`} aria-label={`${nome}: ${soldi(m.usage, lang)}`} onClick={() => onScegli(m.month)}>
            <span className="sp-mese-cifra">{m.usage >= 1000 ? `${numero(m.usage / 1000, lang, 1)}k` : numero(Math.round(m.usage), lang)}</span>
            <span className="sp-mese-colonna">
              <i className={m.month === corrente ? 'sp-incorso' : undefined} style={{ height: `${Math.max(1, (m.usage / cima) * 100)}%` }} />
            </span>
            <span className="sp-mese-nome">{nomeMese(m.month, lang, { month: 'short' }).replace('.', '')}</span>
          </button>
        )
      })}
    </div>
  )
}

export default function SpendPage({ accountLabels, t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const voce = useVoce()
  useSchermoPieno()
  const vecchio = vecchiaScheda('/spesa', params)
  useEffect(() => {
    if (vecchio) navigate(vecchio, { replace: true })
  }, [vecchio, navigate])

  const corrente = meseCorrente()
  const { mese, per, livello, categoria } = statoSpesa(params, corrente)
  const cambia = (diff) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(diff)) v ? p.set(k, v) : p.delete(k)
        p.delete('voce')
        return p
      },
      { replace: true },
    )

  const filtro = `&type=${encodeURIComponent(livello ?? 'all')}${parametroCategoria(categoria)}&lang=${lang}`
  const oggi = useLettura(vecchio ? null : `/api/costs?month=${corrente}${filtro}`)
  const altroMese = useLettura(vecchio || mese === corrente ? null : `/api/costs?month=${mese}${filtro}`)
  const costi = mese === corrente ? oggi : altroMese
  const andamento = useLettura(vecchio ? null : `/api/costs/trend?${filtro.slice(1)}`)
  const giorni = useLettura(vecchio ? null : `/api/costs/daily?giorni=90${filtro}`)
  const categorie = useLettura(per === 'livello' ? `/api/costs/categories?month=${mese}${parametroCategoria(categoria)}&lang=${lang}` : null)
  const nomi = useLettura(per === 'livello' ? '/api/costs/category-names' : null)
  const componenti = useLettura(per === 'componente' ? `/api/costs/components?month=${mese}${filtro}` : null)

  const S = (v) => soldi(v, lang)
  const conto = contoMese(costi?.dati, accountLabels)
  const contoOggi = contoMese(oggi?.dati, accountLabels)
  const giornata = useMemo(() => giornaliera(giorni?.dati, accountLabels), [giorni, accountLabels])
  // I colori da tutti i giorni letti: cambiando mese un servizio tiene il suo.
  const colori = useMemo(() => (giornata ? coloriServizi(giornata) : new Map()), [giornata])
  const delMese = useMemo(() => (giornata ? soloMese(giornata, mese) : null), [giornata, mese])
  const mesi = useMemo(() => mesiSpesi(mergeTrend(Object.values(andamento?.dati ?? {}).filter((a) => !a.error && (!accountLabels || accountLabels.has(a.label))))), [andamento, accountLabels])
  const passo = (c) => (!c ? null : c.nuovo ? t('sp.c.nuovo') : c.variazione == null ? null : Math.abs(c.variazione) < 0.005 ? t('sp.c.pari') : t(c.variazione > 0 ? 'sp.c.su' : 'sp.c.giu', { p: Math.round(Math.abs(c.variazione) * 100) }))
  const prima = nomeMese(mesePrima(mese), lang)
  // «+6% su novembre», ma «in novembre non c'era»: una voce nuova o ferma non ha una percentuale da confrontare.
  const rispetto = (c) => {
    const x = passo(c)
    if (!x) return null
    return x === t('sp.c.nuovo') || x === t('sp.c.pari') ? t(c.nuovo ? 'sp.rispettoNuovo' : 'sp.rispettoPari', { m: prima }) : t('sp.rispetto', { x, m: prima })
  }
  const tutto = giornata ? stessiGiorni(giornata, corrente, giornata.totali) : null

  const fonte = { servizio: costi, ambiente: costi, livello: categorie, componente: componenti }[per]
  const elenco = vociSpesa({ per, costi: costi?.dati, categorie: categorie?.dati, componenti: componenti?.dati, accountLabels })
  const perNome = new Map((giornata?.servizi ?? []).map((s) => [s.servizio, s.valori]))
  // Tutto in un'unica voce senza tag vuol dire quasi sempre tag non attivo: si dice il sospetto, non una riga sola.
  const senzaTag = per === 'componente' && elenco.voci.length === 1 && elenco.voci[0].nome == null
  const tag = Object.values(componenti?.dati ?? {}).find((a) => a.tagKey)?.tagKey ?? 'Component'
  const quando = nomeMese(mese, lang, mese.slice(0, 4) === corrente.slice(0, 4) ? { month: 'long' } : { month: 'long', year: 'numeric' })

  const inCoda = elenco.voci.map((v) => {
    const valori = per === 'servizio' ? perNome.get(v.nome) : null
    const c = valori ? stessiGiorni(giornata, mese, valori) : null
    const sale = cresce(c)
    const ultimi = valori && giornata ? { inizio: mezzanotte(giornata.giorni[0]), passoMs: GIORNO, punti: giornata.giorni.length } : null
    const nome = v.nome == null ? t(per === 'componente' ? 'sp.senzaTag' : 'sp.senzaLivello') : per === 'servizio' ? nomeServizioAws(v.nome) : v.nome
    return {
      key: v.key,
      livello: sale ? 'warn' : 'info',
      etichetta: sale ? t('sp.cresce') : t('sp.delMese', { p: numero(v.quota ?? 0, lang, v.quota < 10 ? 1 : 0) }),
      icona: per === 'servizio' ? iconaSpesa(v.nome) : 'spesa',
      nome,
      sotto: rispetto(c) ?? (v.conti.length > 1 ? t('sp.inConti', { n: v.conti.length }) : per === 'ambiente' ? t('sp.nServizi', { n: v.parti.length }) : v.conti[0]?.nome),
      cifra: S(v.usd),
      cifraSotto: t('sp.delMese', { p: numero(v.quota ?? 0, lang, v.quota < 10 ? 1 : 0) }),
      quota: v.quota,
      senzaTitolo: true,
      cosa: t(mese === corrente ? 'sp.speso.finora' : 'sp.speso', { v: S(v.usd), m: quando }),
      perche: c && passo(c) ? t('sp.confronto', { a: S(c.ora), b: S(c.prima), n: c.giorni, m: prima }) : null,
      grafico: ultimi && (
        <section>
          <h3>{t('sp.ultimi90')}</h3>
          <GraficoEventi andamento={ultimi} serie={[{ k: 'v', etichetta: nome, colore: colori.get(v.nome) ?? 'var(--chart-1)', valori }]} lang={lang} t={t} aria={t('sp.ultimi90')} formato={S} formatoAsse={(x) => (x >= 1000 ? `${numero(x / 1000, lang)}k` : numero(x, lang, x < 10 ? 1 : 0))} titolo={(i) => etichettaFascia(mezzanotte(giornata.giorni[i]), GIORNO, lang)} extra={() => []} />
        </section>
      ),
      elenchi: [
        ...(v.parti.length ? [{ titolo: t('sp.dentro'), righe: v.parti.map((x) => ({ id: nomeServizioAws(x.nome), meta: S(x.usd) })) }] : []),
        ...(per !== 'ambiente' && v.conti.length > 1 ? [{ titolo: t('sp.doveConti'), righe: v.conti.map((x) => ({ id: x.nome, meta: S(x.usd) })) }] : []),
      ],
      link: per === 'livello' && v.nome && !livello ? { label: t('sp.soloQuesto'), to: `/spesa?${new URLSearchParams({ ...(mese !== corrente && { mese }), livello: v.nome, ...(categoria && { categoria }) })}` } : null,
    }
  })

  const persi = nonLetti(costi?.dati, accountLabels)
  const mancano = Object.keys(costi?.dati ?? {}).length > 0 && !conto && !persi.length

  return (
    <div className="so-col">
      {contoOggi ? (
        <Verdetto
          livello={cresce(tutto) ? 'warn' : undefined}
          forte={S(contoOggi.pagato)}
          resto={` ${contoOggi.previsto != null ? t('sp.v.previsti', { v: S(contoOggi.previsto) }) : t('sp.v.finora')}`}
          dettaglio={passo(tutto) ? t('sp.v.confronto', { x: passo(tutto), m: nomeMese(mesePrima(corrente), lang) }) : t('sp.v.ritardo')}
        />
      ) : oggi?.errore ? (
        <NonLetto cosa="spesa" errore={oggi.errore} t={t} />
      ) : (
        <Verdetto resto={oggi ? t(mancano ? 'costs.allFiltered' : 'costs.noAccounts') : t('sp.v.attesa')} />
      )}
      {persi.map((a) => (
        <div key={a.conto} className="ui-readwarn">
          {t('spesa.g.nonLeggibile', { conto: a.conto, errore: a.errore })}
        </div>
      ))}
      {livello && (
        <button type="button" className="ui-kbd sp-chip" onClick={() => cambia({ livello: null })}>
          {t('sp.solo', { x: livello })} <CloseOutlined aria-label={t('rilasci.togliFiltro')} />
        </button>
      )}

      <div className="sp-grafici">
        <Card titolo={t('sp.mesi.titolo')} nota={t('sp.listino')}>
          {mesi.length ? <Mesi mesi={mesi} scelto={mese} corrente={corrente} onScegli={(m) => cambia({ mese: m === corrente ? null : m })} t={t} lang={lang} /> : <p className="ui-mute">{andamento?.errore ?? t(andamento ? 'costs.noAccounts' : 'spend.carico')}</p>}
        </Card>
        <Card titolo={t('sp.giorni.titolo', { m: quando })} nota={t('sp.listino')}>
          {delMese ? (
            <Giorni dati={delMese} colori={colori} t={t} lang={lang} S={S} />
          ) : (
            <p className="ui-mute">{giorni?.errore ?? t(giorni ? 'sp.giorni.fuori' : 'spend.carico')}</p>
          )}
        </Card>
      </div>

      <Sezione titolo={t('sp.dove', { m: quando })}>
        {conto && (
          <p className="sp-conto">
            {t('sp.conto.listino', { v: S(conto.listino) })}
            {Math.abs(conto.crediti) > 0.005 && t('sp.conto.crediti', { v: S(Math.abs(conto.crediti)) })}
            {Math.abs(conto.tasse) > 0.005 && t('sp.conto.tasse', { v: S(conto.tasse) })}
            {Math.abs(conto.pagato - conto.listino) > 0.005 && <b>{t('sp.conto.pagato', { v: S(conto.pagato) })}</b>}
            {conto.ai > 0.005 && t('sp.conto.ai', { v: S(conto.ai), p: Math.round((conto.ai / (conto.listino || 1)) * 100) })}
          </p>
        )}
        <div className="sp-per">
          <Tabs voci={PER.map((k) => ({ key: k, label: t(`sp.per.${k}`) }))} attiva={per} onCambia={(k) => cambia({ per: k === 'servizio' ? null : k })} />
          {per === 'livello' && (nomi?.dati?.names?.length ?? 0) > 1 && (
            <select className="ui-select" aria-label={t('costs.categoria')} value={categoria || nomi.dati.default} onChange={(e) => cambia({ categoria: e.target.value === nomi.dati.default ? null : e.target.value, livello: null })}>
              {nomi.dati.names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          )}
        </div>
      </Sezione>
      {!fonte && <Attesa />}
      {fonte?.errore && <div className="ui-readwarn">{t('sp.nonLetta', { e: fonte.errore })}</div>}
      {senzaTag ? (
        <div className="ui-readwarn">{t('costs.comp.allUntagged', { tag })}</div>
      ) : (
        <Coda key={`${per}:${mese}:${livello}`} {...voce} gruppi={[{ key: 'voci', quante: 10, voci: inCoda }]} onVai={navigate} t={t} vuoto={fonte && !fonte.errore ? <p className="ui-note">{t('sp.vuoto')}</p> : null} />
      )}
    </div>
  )
}

function Giorni({ dati: tutti, colori, t, lang, S }) {
  const { acquisti, dati } = unaTantum(tutti)
  // Un colore si prende sui 90 giorni: chi nel mese scelto non ha speso niente non va nella legenda.
  const pezzi = seriePila(dati, colori).filter((p) => p.valori.some((v) => v > 0.005))
  const etichetta = (p) => (p.servizio ? nomeServizioAws(p.servizio) : t('spesa.g.altri', { n: p.quanti }))
  // I giorni che devono ancora venire restano vuoti: seriePila li somma, e una somma di niente farebbe zero.
  const vuoto = dati.giorni.map((g) => dati.oggi && g > dati.oggi)
  const serie = pezzi.map((p) => ({ k: p.k, etichetta: etichetta(p), colore: p.colore, valori: p.valori.map((v, i) => (vuoto[i] ? null : v)) }))
  const totale = (i) => (vuoto[i] ? '-' : S(serie.reduce((s, p) => s + (p.valori[i] ?? 0), 0)))
  return (
    <>
      <Legenda voci={serie.map((p) => ({ etichetta: p.etichetta, colore: p.colore }))} />
      <GraficoEventi
        andamento={grigliaGiorni(dati.giorni)}
        serie={serie}
        lang={lang}
        t={t}
        aria={t('sp.giorni.aria')}
        formato={S}
        formatoAsse={(v) => (v >= 1000 ? `${numero(v / 1000, lang)}k` : numero(v, lang, v < 10 ? 1 : 0))}
        titolo={(i) => `${etichettaFascia(mezzanotte(dati.giorni[i]), GIORNO, lang)}${dati.giorni[i] === dati.oggi ? ` · ${t('spesa.g.oggiParziale')}` : ''}`}
        extra={(i) => [{ etichetta: t('spesa.g.totale'), valore: totale(i) }]}
      />
      {acquisti.map((a) => (
        <p key={a.servizio} className="ui-mute sp-tantum">
          {t('sp.unaTantum', { s: nomeServizioAws(a.servizio), v: S(a.usd), g: new Date(`${a.giorno}T12:00:00Z`).toLocaleDateString(loc(lang), { day: 'numeric', month: 'long', timeZone: 'UTC' }) })}
        </p>
      ))}
    </>
  )
}
