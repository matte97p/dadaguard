import { useMemo, useState } from 'react'
import { Lista, NonLetto, Verdetto, Vista } from '../ui/index.js'
import ServiceCard from '../components/ServiceCard.jsx'
import ServicesTable, { famigliePerAccount, perGravita } from '../components/ServicesTable.jsx'
import StatusSummary from '../components/StatusSummary.jsx'
import ServiziAndamento from './ServiziAndamento.jsx'
import FiltroServizi, { FILTER_FIELDS_SERVIZI } from '../components/FiltroServizi.jsx'
import { Arriva, pigra } from '../pigra.jsx'
import { matchesAny } from '../filters.js'
import { serviceKey } from '../serviceName.js'
import { vociChip, chipAttivo, premiChip, quanteTendine } from '../servizi.js'

// Pagina Servizi: il verdetto in una frase, l'avviso se qualche account non si e' potuto leggere,
// la ricerca coi chip di stato, le tendine (tipo, stato, account, regione, cron, Terraform, preset)
// e la lista dal piu' grave. Ogni riga apre il pannello del servizio, dove stanno cosa fare, i
// controlli spiegati, i log e i link alle console.
//
// I servizi arrivano gia' filtrati da App, che tiene TUTTI i filtri: chip e tendine scrivono lo
// stesso stato, cosi' non possono dire due cose diverse e restano nell'URL e nei preset. Il redesign
// aveva tenuto qui solo ricerca e tre chip, e chi cercava i modelli Bedrock non aveva piu' il Tipo.
// Le tendine arrivano quando si aprono i filtri: portano antd, che pesa piu' della pagina.
const FilterBar = pigra(() => import('../components/FilterBar.jsx'))

const leggi = (k, d) => {
  try {
    return localStorage.getItem(k) ?? d
  } catch {
    return d
  }
}
const scrivi = (k, v) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* senza storage la scelta vale per questa visita */
  }
}

export default function DashboardPage({
  data,
  groups,
  perConteggi = [],
  allServices = [],
  accountFilter = [],
  ambienteLabel,
  filtri = {},
  loading,
  error,
  onOpen,
  t,
  lang,
  refreshKey,
}) {
  // Lista o card. Oltre la ventina di servizi la lista vince; le card restano per le flotte piccole
  // e per chi le preferisce. La scelta si ricorda, come prima. La terza vista, l'andamento, e' la
  // dashboard del tempo di risposta e degli errori dei servizi web (vedi ServiziAndamento.jsx).
  const [view, setView] = useState(() => leggi('dadaguard-view', 'table'))
  const pickView = (v) => (scrivi('dadaguard-view', v), setView(v))
  // Le tendine sul telefono: chiuse finche' non le apri, perche' sette controlli uno sotto l'altro
  // spingono la lista fuori dal primo schermo. Sopra i 720px questo stato non conta (servizi.css).
  const [tendine, setTendine] = useState(false)

  const visibili = useMemo(() => groups.flatMap((g) => g.services), [groups])
  const stato = { statusFilter: filtri.statusFilter, problemsOnly: filtri.problemsOnly }
  // La flotta dell'ambiente, senza ricerca: e' il totale vero contro cui leggere il filtrato.
  const ambiente = useMemo(
    () => allServices.filter((s) => matchesAny(s.account?.key ?? '__none__', accountFilter)),
    [allServices, accountFilter],
  )
  const famiglie = useMemo(() => famigliePerAccount(visibili), [visibili])

  const vista = (
    <Vista
      nome={t('svc.vista')}
      ancora="view-switch"
      voci={['table', 'cards', 'andamento'].map((k) => ({ key: k, label: t(`svc.vista.${k}`) }))}
      attiva={view}
      onCambia={pickView}
    />
  )

  // L'andamento ha il suo verdetto e i suoi filtri (finestra e servizio): i chip e le tendine della
  // lista filtrano lo STATO dei servizi, e lasciarli in pagina senza che contino direbbe una cosa falsa.
  // L'ambiente in alto invece vale anche qui.
  if (view === 'andamento') {
    return <ServiziAndamento t={t} lang={lang} refreshKey={refreshKey} accountFilter={accountFilter} extra={vista} />
  }

  return (
    <>
      <div data-view="summary">
        {data ? (
          <StatusSummary services={visibili} all={ambiente} ambiente={ambienteLabel} manca={Boolean(error || data.discoveryProblems?.length)} extra={vista} t={t} />
        ) : error ? (
          <NonLetto cosa="servizi" errore={error} t={t} />
        ) : (
          <Verdetto resto={t('home.v.attesa')} />
        )}
      </div>

      {/* Account in cui una lettura e' FALLITA. In pagina quell'account sembrava semplicemente vuoto,
          e «non c'e' niente» e' l'opposto di «non sono riuscito a guardare». Non si chiude: un
          avviso che si fa sparire su un dato che manca torna a essere una bugia comoda. */}
      {data?.discoveryProblems?.length > 0 && (
        <div className="ui-readwarn" role="status">
          <b>{t('svc.nonLeggibili', { n: data.discoveryProblems.length })}</b>{' '}
          {data.discoveryProblems
            .map((p) => `${p.account}${p.region ? ` (${p.region})` : ''}: ${(p.problems ?? []).map((x) => x.what).join(', ')}`)
            .join(' · ')}
          . {t('svc.nonLeggibiliSotto')}
          {data.discoveryProblems.some((p) => p.problems?.some((x) => x.err)) && (
            <details>
              <summary>{t('svc.nonLeggibiliErrori')}</summary>
              {data.discoveryProblems.flatMap((p) =>
                (p.problems ?? []).map((x, i) => (
                  <div key={`${p.account}/${p.region}/${i}`} className="ui-mono ui-mute">
                    {p.account} · {x.what}: {x.err}
                  </div>
                )),
              )}
            </details>
          )}
        </div>
      )}
      {data?.discovered && <p className="ui-note">{t('discover.autoDesc', { n: data.discovered.count })}</p>}
      {data && error && <div className="ui-readwarn">{`${t('content.errorPrefix')} ${error}`}</div>}

      {data && (
        <>
          <FiltroServizi
            query={filtri.nameQuery ?? ''}
            onQuery={(v) => filtri.setNameQuery?.(v)}
            voci={vociChip(perConteggi, t)}
            attiva={chipAttivo(stato)}
            onChip={(k) => {
              const p = premiChip(k, stato)
              filtri.setStatusFilter?.(p.statusFilter)
              filtri.setProblemsOnly?.(p.problemsOnly)
            }}
            nTendine={quanteTendine(filtri)}
            aperti={tendine}
            onApri={() => setTendine((v) => !v)}
            t={t}
          >
            {tendine && (
              <Arriva t={t} attesa={<span className="ui-note">{t('ui.arriva')}</span>}>
                <FilterBar {...filtri} fields={FILTER_FIELDS_SERVIZI} vista="filtri-servizi" />
              </Arriva>
            )}
          </FiltroServizi>
        </>
      )}

      {!error && !data && <Lista vuoto={t('home.inLettura')} />}
      {data && view === 'table' && <ServicesTable services={visibili} onOpen={onOpen} t={t} />}
      {data &&
        view === 'cards' &&
        (visibili.length ? (
          <div className="sv-grid">
            {[...visibili].sort(perGravita).map((s) => (
              <ServiceCard key={serviceKey(s)} service={s} famiglie={famiglie.get(s.account?.key ?? '-')} onOpen={onOpen} t={t} />
            ))}
          </div>
        ) : (
          <Lista vuoto={t('svc.vuoto')} />
        ))}
    </>
  )
}
