import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Attesa, GraficoMemoria, Legenda, NonLetto, seTuttoLetto, Sezione, Tessera, Tessere, Verdetto } from '../ui/index.js'
import { usePoll } from '../usePoll.js'
import Coda from '../components/Coda.jsx'
import PollStatus from '../components/PollStatus.jsx'
import SchedaMac from '../components/SchedaMac.jsx'
import { fmtAgo } from '../format.js'
import { gruppiFlotta, trovaMac } from '../flotta.js'
import { numero } from '../grafici.js'
import './accessi.css'

// «Mac del team»: quale Mac sta male, e cosa fare. Una riga per Mac con la cosa peggiore a parole e la memoria libera
// della VM; accanto la scheda, coi comandi da copiare. Le regole (cosa e' un problema, quanto e' grave, quale azione)
// le compone il server (`server/flotta.js`).
//
// ⚠️ Read-only come tutto il resto: niente si esegue da qui.
export default function FlottaPage({ t, lang }) {
  const { data, refreshing, error, lastUpdated, vecchio } = usePoll('/api/flotta', { intervalMs: 60000 })
  const [params, setParams] = useSearchParams()

  const macchine = data?.macchine ?? []
  const nonViste = data?.nonViste ?? []
  // Il Mac aperto sta nell'indirizzo (`?mac=`): «guarda il Mac di kim» si manda come link, ed e' dove portano i
  // messaggi del canale.
  const aperto = trovaMac([...macchine, ...nonViste], params.get('mac'))
  const scegli = useCallback(
    (key) => {
      const m = key ? [...macchine, ...nonViste].find((x) => (x.chiave ?? x.macchina) === key) : null
      setParams(m ? { mac: m.macchina } : {}, { replace: true })
    },
    [macchine, nonViste, setParams],
  )
  const gruppi = useMemo(
    () =>
      gruppiFlotta({
        macchine: data?.macchine ?? [],
        nonViste: data?.nonViste ?? [],
        giorni: data?.nonVistiDopoGiorni ?? 3,
        corpo: (m, altri) => <SchedaMac m={m} altri={altri} dati={data} t={t} lang={lang} />,
        quando: (ts) => fmtAgo(ts, t),
        t,
        lang,
      }),
    [data, t, lang],
  )

  if (!data)
    return (
      <div className="so-col">
        {error ? <NonLetto cosa="flotta" errore={error} t={t} /> : <Verdetto resto={t('flotta.caricamento')} dettaglio={t('flotta.desc')} />}
        {!error && <Attesa />}
      </div>
    )
  if (!data.configurato)
    return (
      <div className="so-col">
        <Verdetto resto={t('flotta.nonConfigurata')} dettaglio={t('accessi.nonConfigurato')} />
      </div>
    )

  const male = gruppi[0].voci
  // Un dato di ore fa si mostra, ma non regge un verdetto.
  const verdetto = vecchio
    ? { resto: t('dato.vecchio', { quando: fmtAgo(lastUpdated, t) }) }
    : !macchine.length
    ? { resto: t('flotta.nessuno') }
    : male.length
      ? { livello: male[0].livello, forte: t('flotta.v.daSistemare', { n: male.length }), resto: ` ${t('flotta.v.mac', { n: data.totale ?? macchine.length })}` }
      : seTuttoLetto({ livello: 'ok', forte: t('flotta.v.tuttiInOrdine') }, error || (data.errori ?? []).length || !data.saluteConfigurata, t)
  const avvisi = [...(data.errori ?? []), data.tuttiIndietro && t('flotta.tuttiIndietro'), !data.saluteConfigurata && t('flotta.senzaSalute'), data.troncato && t('flotta.troncato')].filter(Boolean)

  return (
    <div className="so-col">
      <Verdetto {...verdetto} dettaglio={t('flotta.v.fonti')} extra={<PollStatus lastUpdated={lastUpdated} refreshing={refreshing} t={t} />} />
      {avvisi.map((e) => (
        <div key={e} className="ui-readwarn">
          {e}
        </div>
      ))}
      {macchine.length > 0 && <NumeriFlotta dati={data} t={t} lang={lang} />}
      <Coda gruppi={gruppi} iniziale={aperto ? (aperto.chiave ?? aperto.macchina) : null} onScelta={scegli} vuoto={<p className="ui-note">{t('accessi.nessunAvvio')}</p>} t={t} />
      {macchine.length + nonViste.length > 0 && data.andamento && <GraficoFlotta andamento={data.andamento} t={t} lang={lang} />}
    </div>
  )
}

// I conti li fa il server (`riepilogo`, `andamento.giorni`): qui si sceglie solo cosa colorare. Quanti Mac sono da
// sistemare lo dice gia' la frase in cima.
function NumeriFlotta({ dati, t, lang }) {
  const r = dati.riepilogo ?? {}
  const g = dati.andamento?.giorni ?? null
  const totale = dati.totale ?? dati.macchine?.length ?? 0
  const elenco = (xs, f = (x) => x) => (xs ?? []).map((x) => (x == null ? '-' : f(x))).join(', ')
  const pct = r.conImmagine ? Math.round((r.inPari / r.conImmagine) * 100) : null
  const pctGiorni = g ? g.inPari.map((v, i) => (v == null || !g.conImmagine[i] ? null : Math.round((v / g.conImmagine[i]) * 100))) : null
  return (
    <Tessere etichetta={t('flotta.kpi.aria')}>
      <Tessera
        etichetta={t('flotta.kpi.mem')}
        valore={r.memMinima ? numero(r.memMinima.gb, lang) : null}
        unita="GB"
        livello={r.memMinima?.bassa ? 'warn' : null}
        title={t('flotta.kpi.memTitolo')}
        sotto={r.memMinima?.macchina ? t('flotta.kpi.memSotto', { mac: r.memMinima.macchina }) : null}
        trend={g && { valori: g.memMin, forma: 'linea', dominio: [0, null], descrizione: t('flotta.kpi.memTrend', { valori: elenco(g.memMin, (v) => numero(v, lang)) }) }}
      />
      <Tessera
        etichetta={t('flotta.kpi.oom')}
        valore={r.oom24h}
        livello={r.oom24h > 0 ? 'crit' : null}
        sotto={r.oom24h > 0 ? t('flotta.kpi.oomSotto', { n: r.conOom24h }) : r.oom24h === 0 ? t('flotta.kpi.oomNessuno') : null}
        trend={g && { valori: g.oom, forma: 'barre', dominio: [0, 1], descrizione: t('flotta.kpi.oomTrend', { valori: elenco(g.oom) }) }}
      />
      <Tessera
        etichetta={t('flotta.kpi.immagine')}
        valore={pct}
        unita="%"
        livello={pct != null && pct < 100 ? 'warn' : null}
        sotto={r.conImmagine ? t('flotta.kpi.immagineSotto', { n: r.inPari, tot: r.conImmagine }) : null}
        title={t('flotta.kpi.immagineTitolo', { g: dati.soglie?.giorniIndietro ?? 7 })}
        trend={pctGiorni && { valori: pctGiorni, forma: 'linea', dominio: [0, 100], descrizione: t('flotta.kpi.immagineTrend', { valori: elenco(pctGiorni, (v) => `${v}%`) }) }}
      />
      <Tessera
        etichetta={t('flotta.kpi.attivi')}
        valore={r.attivi24h}
        sotto={t('flotta.kpi.attiviSotto', { n: totale })}
        trend={g && { valori: g.attivi, forma: 'linea', dominio: [0, totale], descrizione: t('flotta.kpi.attiviTrend', { valori: elenco(g.attivi) }) }}
      />
    </Tessere>
  )
}

function GraficoFlotta({ andamento, t, lang }) {
  const g = andamento.giorni
  return (
    <Sezione titolo={t('flotta.grafico')} sotto={t('flotta.graficoSotto')}>
      <div className="ac-grafico">
        <Legenda
          voci={[
            { etichetta: t('flotta.grafico.legMinimo'), colore: 'var(--chart-1)', forma: 'linea' },
            { etichetta: t('flotta.grafico.legMediana'), colore: 'var(--chart-neutro)', forma: 'linea' },
            { etichetta: t('flotta.grafico.legOom'), colore: 'var(--crit)', forma: 'quadro' },
          ]}
        />
        <GraficoMemoria andamento={andamento} t={t} lang={lang} formatoGb={(v) => numero(v, lang)} />
        {g?.punti > 0 && (
          <details className="ui-tabella-grafico">
            <summary>{t('grafico.tabella')}</summary>
            <table>
              <thead>
                <tr>
                  {['giorno', 'accesi', 'minimo', 'oom', 'inPari'].map((k) => (
                    <th key={k}>{t(`flotta.tab.${k}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {g.attivi.map((_, i) => (
                  <tr key={i}>
                    <td>{new Date(g.inizio + i * g.passoMs).toLocaleDateString(lang === 'it' ? 'it-IT' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                    <td>{g.attivi[i]}</td>
                    <td>{g.memMin[i] == null ? '-' : `${numero(g.memMin[i], lang)} GB`}</td>
                    <td>{g.oom[i] ?? '-'}</td>
                    <td>{g.inPari[i] == null ? '-' : `${g.inPari[i]}/${g.conImmagine[i]}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </div>
    </Sezione>
  )
}
