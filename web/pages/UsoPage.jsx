import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Attesa, NonLetto, PiccoliMultipli, Verdetto } from '../ui/index.js'
import Coda from '../components/Coda.jsx'
import { usePoll } from '../usePoll.js'
import { useVoce } from '../useVoce.js'
import { fraseLeva, tagliaLeggibile } from '../recupero.js'
import { vecchiaScheda } from '../spesaVista.js'
import { AL_LIMITE, GRUPPI_USO, avvisiUso, piuUsata, serieUso, vociUso } from '../uso.js'
import { numero } from '../grafici.js'
import { soldi } from './spesaKit.js'

// Quanto si usa di quello che paghiamo: servizi e database insieme, prima chi non ha piu' margine, poi chi e' piu' grande
// del necessario. Quanto si recupera in tutto sta in «Da fare»; qui si guarda la misura che lo dimostra.
const LIVELLO = { limite: 'warn', grandi: 'info', giuste: 'ok', senzaMisure: 'off' }

const byte = (b, lang) => {
  const gb = (b ?? 0) / 1024 ** 3
  return gb >= 1 ? `${numero(gb, lang, 1)} GB` : `${numero((b ?? 0) / 1024 ** 2, lang)} MB`
}

export default function UsoPage({ accountFilter = [], t = (k) => k, lang }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const voce = useVoce()
  const vecchio = vecchiaScheda('/efficienza', params)
  useEffect(() => {
    if (vecchio) navigate(vecchio, { replace: true })
  }, [vecchio, navigate])
  const { data, error } = usePoll(`/api/efficienza?giorni=30&lang=${lang}`, { intervalMs: 15 * 60_000 })
  if (!data) return error ? <NonLetto cosa="efficienza" errore={error} t={t} /> : <><Verdetto resto={t('us.v.attesa')} /><Attesa /></>

  const voci = vociUso(data, accountFilter)
  const conto = (k) => data.accounts?.[k]?.label ?? k
  const usd = (v) => soldi(v, lang)
  const avvisi = avvisiUso(data, accountFilter)
  const persi = avvisi.filter((a) => a.cosa !== 'containerInsights')
  const stimati = avvisi.filter((a) => a.cosa === 'containerInsights').reduce((s, a) => s + (a.n ?? 0), 0)
  const n = (g) => voci.filter((v) => v.gruppo === g).length
  const limite = n('limite')
  const grandi = n('grandi')

  const inCoda = (v) => {
    const alto = v.motivo === 'memDb' ? { k: 'mem', v: v.mem } : v.motivo ? { k: v.motivo, v: v.valore } : piuUsata(v)
    const serie = serieUso(v.oraria)
    const leva = v.leve.find((l) => l.tipo === 'taglia' || l.tipo === 'rds-taglia')
    const altre = v.leve.filter((l) => l !== leva).map((l) => ({ id: fraseLeva(l, { t }).fare, meta: t('us.alMese', { v: usd(l.usdMese) }) }))
    const pct = (x) => `${Math.round(x)}%`
    const dentro = v.interno
    const elenchi = [
      { titolo: t('us.anche'), righe: altre },
      dentro && {
        titolo: t('us.pg.titolo'),
        mono: true,
        righe: dentro.voci.map((x) => ({ key: `${x.tipo}:${x.nome}`, id: x.nome, meta: t(`us.pg.${x.tipo}`, { n: numero(x.n ?? 0, lang), gb: byte(x.byte, lang) }) })),
        nota: dentro.errore
          ? t('us.pg.errore', { e: dentro.errore })
          : [dentro.inAttesa ? t('us.pg.attesa', { n: dentro.inAttesa }) : null, dentro.voci.length ? null : t('us.pg.niente'), dentro.voci.some((x) => x.tipo === 'indice') && !dentro.tuttiINodi ? t('us.pg.nodo') : null].filter(Boolean).join(' '),
      },
    ].filter((e) => e && (e.righe.length || e.nota))
    return {
      key: v.key,
      livello: LIVELLO[v.gruppo],
      etichetta: t(`us.stato.${v.gruppo}`),
      icona: v.tipo === 'db' ? 'rds' : 'ecs',
      nome: v.nome,
      sotto: [conto(v.account), tagliaLeggibile(v.taglia)].filter(Boolean).join(' · '),
      cifra: alto ? pct(alto.v) : '-',
      cifraSotto: alto ? t(`us.picco.${alto.k}`) : t('us.stato.senzaMisure'),
      linea: serie?.[alto?.k] ?? null,
      dominio: [0, 100],
      quota: alto?.v,
      cosa: v.motivo ? t(`us.cosa.${v.motivo}`, { v: Math.round(v.valore) }) : v.gruppo === 'grandi' ? t('us.cosa.grande', { v: pct(alto?.v ?? 0) }) : t(`us.cosa.${v.gruppo}`),
      perche: v.usdMese != null ? t('us.costa', { v: usd(v.usdMese) }) : null,
      fare: v.motivo ? t(v.tipo === 'db' ? 'us.fare.dbGrande' : 'us.fare.piuGrande') : leva ? `${fraseLeva(leva, { t }).fare} ${t('us.recuperi', { v: usd(leva.usdMese) })}` : v.gruppo === 'senzaMisure' ? t('us.fare.senzaMisure') : null,
      grafico: serie && (
        <section>
          <h3>{t('us.grafico')}</h3>
          <PiccoliMultipli
            serie={serie}
            lang={lang}
            t={t}
            aria={t('us.grafico')}
            ultimoTesto={t('us.ultima')}
            righe={[
              serie.cpu && { k: 'cpu', etichetta: t('us.riga.cpu', { v: AL_LIMITE.cpu }), valori: serie.cpu, dominio: [0, 100], colore: 'var(--chart-1)', ponti: true, formato: pct },
              serie.mem && { k: 'mem', etichetta: t('us.riga.mem', { v: v.tipo === 'db' ? 100 - AL_LIMITE.memLibera : AL_LIMITE.mem }), valori: serie.mem, dominio: [0, 100], colore: 'var(--chart-3)', ponti: true, formato: pct },
              serie.copie && { k: 'copie', etichetta: t('us.riga.copie'), valori: serie.copie, dominio: [0, Math.max(2, ...serie.copie.filter((x) => x != null))], colore: 'var(--chart-neutro)', ponti: true, formato: (x) => String(Math.round(x)) },
            ].filter(Boolean)}
          />
        </section>
      ),
      elenchi,
    }
  }

  return (
    <div className="so-col">
      <Verdetto
        livello={limite ? 'warn' : persi.length ? 'warn' : grandi ? undefined : 'ok'}
        forte={limite ? t('us.v.limite', { n: limite }) : grandi ? t('us.v.grandi', { n: grandi }) : persi.length ? t('soldi.v.nonLetto') : t('us.v.ok')}
        resto={limite && grandi ? t('us.v.eGrandi', { n: grandi }) : null}
        dettaglio={[t('us.v.dettaglio'), stimati ? t('us.stimati', { n: stimati }) : null].filter(Boolean).join(' ')}
      />
      {persi.map((a) => (
        <div key={`${a.conto}:${a.cosa}`} className="ui-readwarn">
          {t(`eff.avviso.${a.cosa}`, { a: a.conto, perche: a.perche })}
        </div>
      ))}
      <Coda
        {...voce}
        gruppi={GRUPPI_USO.map((g) => ({ key: g, titolo: t(`us.g.${g}`), sotto: g === 'giuste' || g === 'senzaMisure' ? null : t(`us.gs.${g}`), quante: g === 'limite' ? 8 : g === 'grandi' ? 10 : 5, voci: voci.filter((v) => v.gruppo === g).map(inCoda) }))}
        onVai={navigate}
        t={t}
        vuoto={persi.length ? null : <p className="ui-note">{t('us.vuoto')}</p>}
      />
    </div>
  )
}
