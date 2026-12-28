import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { makeT, resolveLang } from './i18n.jsx'
import Testata from './components/Testata.jsx'
import { vistaDi, vistaAttiva, postiVisibili } from './posti.js'
import { Arriva, Scuro, aRiposo, pigra } from './pigra.jsx'
import { Attesa, Modale } from './ui/index.js'
import { asList, matchesAny, isFiltering, listaDaUrl, potaSconosciuti, filtriDaUrl, filtriInUrl } from './filters.js'
import { passaFiltri, opzioniTipo, opzioniStato, apriSuProblemi } from './servizi.js'
import CommandPalette from './components/CommandPalette.jsx'
import ServiceDetailDrawer from './components/ServiceDetailDrawer.jsx'
import { displayName, serviceKey } from './serviceName.js'
import { ambienti as raggruppaAmbienti, livelloServizio, peggiore } from './adattatori.js'
import { casoDelServizio } from './casi.js'
import { casiDellaHome } from './home.js'
import { useFontiHome } from './useFontiHome.js'
import NowPage from './pages/NowPage.jsx'
import { impostaAccessi } from './accesso.js'

// La home sta nel pacchetto che si scarica subito, il resto arriva aprendolo (vedi pigra.jsx).
const DashboardPage = pigra(() => import('./pages/DashboardPage.jsx'))
const RunsPage = pigra(() => import('./pages/RunsPage.jsx'))
const SpendPage = pigra(() => import('./pages/SpendPage.jsx'))
const LimitsPage = pigra(() => import('./pages/LimitsPage.jsx'))
const DeploysPage = pigra(() => import('./pages/DeploysPage.jsx'))
const TopologyPage = pigra(() => import('./pages/TopologyPage.jsx'))
const IamPage = pigra(() => import('./pages/IamPage.jsx'))
const AccessiPage = pigra(() => import('./pages/AccessiPage.jsx'))
const FlottaPage = pigra(() => import('./pages/FlottaPage.jsx'))
const EfficienzaPage = pigra(() => import('./pages/EfficienzaPage.jsx'))
const SecurityPage = pigra(() => import('./pages/SecurityPage.jsx'))
const TempoPage = pigra(() => import('./pages/TempoPage.jsx'))
const SoldiPage = pigra(() => import('./pages/SoldiPage.jsx'))
const PortePage = pigra(() => import('./pages/PortePage.jsx'))
const DiscoverDrawer = pigra(() => import('./components/DiscoverDrawer.jsx'))
const DriftDrawer = pigra(() => import('./components/DriftDrawer.jsx'))
const MetaHealthDrawer = pigra(() => import('./components/MetaHealthDrawer.jsx'))
const PAGINE = [DashboardPage, RunsPage, SpendPage, LimitsPage, DeploysPage, TopologyPage, IamPage, AccessiPage, FlottaPage, EfficienzaPage, SecurityPage, TempoPage, SoldiPage, PortePage]

// Preset rapidi predefiniti: combinazioni comuni applicabili con un clic (oltre a quelli salvati).
const QUICK_PRESETS = [
  { key: 'problems', labelKey: 'filter.problemsOnly', filters: { problemsOnly: true } },
  { key: 'cron', labelKey: 'filter.schedule.cron', filters: { scheduleFilter: 'cron' } },
  { key: 'ondemand', labelKey: 'filter.schedule.ondemand', filters: { scheduleFilter: 'ondemand' } },
  { key: 'idle', labelKey: 'preset.quick.idle', filters: { statusFilter: ['idle'] } },
  { key: 'untracked', labelKey: 'filter.tf.unmanaged', filters: { managedFilter: 'unmanaged' } },
]

// I percorsi di prima continuano a funzionare: link salvati, segnalibri e i deep-link che le pagine
// si scambiano. Una riorganizzazione che rompe gli URL fa sembrare rotta l'applicazione.
const REDIRECTS = {
  '/costi': '/spesa',
  '/sprechi': '/spesa?tab=sprechi',
  '/quote': '/limiti',
  '/freetier': '/limiti?tab=freetier',
  '/esecuzioni': '/cron',
  // La pagina Tempi e' diventata la vista «Andamento» della pagina Deploy.
  '/tempi': '/deploy?vista=andamento',
}

// Il redirect tiene la query del link vecchio (`/esecuzioni?cron=x` deve aprire quel cron, non
// l'elenco): quella della destinazione, se c'e', vince sulle chiavi uguali.
function Rimanda({ to }) {
  const { search, hash } = useLocation()
  const [path, q = ''] = to.split('?')
  const p = new URLSearchParams(search)
  for (const [k, v] of new URLSearchParams(q)) p.set(k, v)
  const qs = p.toString()
  return <Navigate to={`${path}${qs ? `?${qs}` : ''}${hash}`} replace />
}

// Vero da quando `aperto` e' stato vero una volta.
function useVisto(aperto) {
  const visto = useRef(false)
  if (aperto) visto.current = true
  return visto.current
}

// Preferenze di chi guarda, in localStorage. Sempre dentro un try: in una finestra privata o con i
// dati del sito bloccati l'accesso lancia, e una preferenza che non si salva non deve rompere la pagina.
function leggi(chiave) {
  try {
    return localStorage.getItem(chiave)
  } catch {
    return null
  }
}
function scrivi(chiave, valore) {
  try {
    localStorage.setItem(chiave, valore)
  } catch {
    /* preferenza non salvata: si riparte dal default alla prossima apertura */
  }
}

// Tema iniziale: la scelta salvata, altrimenti quella del sistema. Prima si partiva sempre in chiaro,
// che alle dieci di sera e' un flash bianco in faccia a chi ha il Mac in scuro.
function temaIniziale() {
  const salvato = leggi('opsdash-dark')
  if (salvato === '1') return true
  if (salvato === '0') return false
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
}

export default function App() {
  const location = useLocation()
  const navigate = useNavigate()

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0) // +1 a ogni "Aggiorna": forza il refresh delle pagine con fetch proprio (Deploy)
  const [discoverOpen, setDiscoverOpen] = useState(false)
  const [driftOpen, setDriftOpen] = useState(false)
  const [healthOpen, setHealthOpen] = useState(false)
  // Un pannello si scarica la prima volta che si apre e poi resta montato, cosi' si chiude con la sua animazione.
  const scopriVisto = useVisto(discoverOpen)
  const driftVisto = useVisto(driftOpen)
  const saluteVista = useVisto(healthOpen)
  const [health, setHealth] = useState(null) // #6 meta-salute (raggiungibilità account)
  // Una superficie sola per servizio: il nome + QUALE scheda mostrare (panoramica/log/eventi). Le
  // icone in tabella e nelle card non aprono più un secondo drawer sopra il primo: aprono questo,
  // già sulla scheda giusta.
  const [detailTab, setDetailTab] = useState('overview')
  const [paletteOpen, setPaletteOpen] = useState(false) // ⌘K ricerca globale servizi
  // Servizio aperto nel pannello: identificato da account+nome (serviceKey), non dal nome. `tab`
  // omesso = lascia la scheda dov'era (aprire una riga non ti riporta in Panoramica).
  const [detailKey, setDetailKey] = useState(null)
  const openDetail = (service, tab) => {
    if (tab) setDetailTab(tab)
    setDetailKey(service ? serviceKey(service) : null)
  }
  const [dark, setDark] = useState(temaIniziale)
  // Chi sta guardando: «dev» vede quello che si sistema col codice, «ops» anche infrastruttura e
  // accessi. Ricordato, perche' chi fa un mestiere lo fa anche domani.
  const [ruolo, setRuolo] = useState(() => (leggi('dadaguard-ruolo') === 'ops' ? 'ops' : 'dev'))
  // preferenza lingua salvata (it|en|null); se null → default per modalità (vedi resolveLang)
  const [langPref, setLangPref] = useState(() => leggi('dadaguard-lang'))
  // Quando sono arrivati gli ultimi dati: lo mostra la barra in alto.
  const [aggiornato, setAggiornato] = useState(null)
  // Deploy e storico letti qui e non nelle pagine: servono anche ai badge del menu, e due letture
  // dello stesso endpoint a pochi millisecondi sono solo carico in piu' sul server.
  const [deploys, setDeploys] = useState(null)
  const [deploysErrore, setDeploysErrore] = useState(null)
  const [storico, setStorico] = useState(null)

  // Filtri: account singolo (switch) + region/type/status multi. Lo stato vive qui e persiste
  // mentre si naviga tra le pagine; ogni pagina mostra solo il sottoinsieme di controlli sensato.
  // Elenco, non un valore singolo: «vuoto = tutti» (vedi web/filters.js). Regione, tipo e stato erano
  // già così; l'account no, ed era l'unico filtro che non si potesse aprire su due ambienti insieme —
  // che è la domanda normale qui (staging E produzione, non uno dei due).
  // Filtro iniziale da `?account=`: lo usano i link che arrivano da fuori, cioe' le notifiche di
  // #aws-deploy, che dicono gia' di quale ambiente parlano. Senza, il link atterrava sul servizio nei
  // due account insieme e la meta' della pagina non c'entrava niente col messaggio.
  //
  // ⚠️ Non su `/iam`: li' `account` e' gia' un parametro SUO (lo scrive SecurityPage per aprire un
  // ruolo preciso), e quella pagina non mostra la barra dei filtri, quindi il filtro globale si
  // accenderebbe invisibile e si scoprirebbe pagine dopo, con la flotta tagliata a un account che
  // nessuno ha scelto.
  const [accountFilter, setAccountFilter] = useState(() =>
    typeof window === 'undefined' || window.location.pathname.startsWith('/iam')
      ? []
      : listaDaUrl(window.location.search, 'account'),
  )
  // Le tendine di Servizi partono dall'URL (`?type=bedrock&status=down`), ma solo su quella pagina:
  // altrove `status` o `type` potrebbero essere parametri di qualcun altro, e un filtro acceso da un
  // parametro che non era suo si scoprirebbe arrivando su Servizi con mezza flotta sparita.
  const [daUrl] = useState(() =>
    typeof window !== 'undefined' && window.location.pathname.startsWith('/servizi') ? filtriDaUrl(window.location.search) : {},
  )
  const [regionFilter, setRegionFilter] = useState(daUrl.regionFilter ?? [])
  const [typeFilter, setTypeFilter] = useState(daUrl.typeFilter ?? [])
  const [statusFilter, setStatusFilter] = useState(daUrl.statusFilter ?? []) // multi: up/degraded/down/idle/disabled…
  const [scheduleFilter, setScheduleFilter] = useState(daUrl.scheduleFilter ?? 'all') // all | cron | ondemand
  const [managedFilter, setManagedFilter] = useState(daUrl.managedFilter ?? 'all') // all | managed | unmanaged (Terraform)
  // Filtro iniziale da `?q=`, per la stessa ragione di `?account=`: il quadro dei deploy in Slack linka
  // qui le risorse di una sua riga (le Lambda aggiornate insieme, i servizi di un'immagine condivisa),
  // e senza arriveresti sull'intera flotta da cercare a mano.
  const [nameQuery, setNameQuery] = useState(() =>
    typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('q') ?? ''),
  )
  const [problemsOnly, setProblemsOnly] = useState(daUrl.problemsOnly ?? false) // scorciatoia: rossi e arancio (conProblemi)

  useEffect(() => {
    scrivi('opsdash-dark', dark ? '1' : '0')
    // `data-theme` decide i token CSS (web/app.css); la classe `dg-dark` resta per le regole delle
    // pagine di prima che la usano ancora. Senza tutti e due, meta' dell'app cambia tema e meta' no.
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.classList.toggle('dg-dark', dark)
  }, [dark])

  useEffect(() => {
    scrivi('dadaguard-ruolo', ruolo)
  }, [ruolo])

  // ⌘K / Ctrl+K → apre la palette di ricerca globale dei servizi.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])


  // Lingua effettiva: preferenza salvata, altrimenti IT in locale / lingua browser in cloud.
  const lang = resolveLang(langPref, data?.mode)
  const t = useMemo(() => makeT(lang), [lang])
  const setLang = useCallback((l) => {
    scrivi('dadaguard-lang', l)
    setLangPref(l)
  }, [])

  // `fresh`: il bottone «Aggiorna» salta la cache breve del server. Un aggiornamento che restituisce
  // la risposta di prima non è un aggiornamento.
  const load = useCallback(
    async (signal, { fresh = false } = {}) => {
      setLoading(true)
      try {
        const res = await fetch(`/api/status?lang=${lang}${fresh ? '&fresh=1' : ''}`, { signal })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const stato = await res.json()
        // Prima del render: i pannelli che compongono comandi e link la leggono gia' al primo giro.
        impostaAccessi(stato?.accounts)
        setData(stato)
        // Solo adesso, non all'inizio del giro: azzerarlo prima faceva lampeggiare l'avviso ogni 30 secondi.
        setError(null)
        setAggiornato(Date.now())
      } catch (err) {
        if (err.name === 'AbortError') return // risposta stale (lingua cambiata): scartala
        setError(err.message)
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [lang],
  )

  // #6 meta-salute: una sonda STS per account (raggiungibilità). On-mount + a ogni refresh.
  const loadHealth = useCallback(async () => {
    try {
      const r = await fetch(`/api/selfcheck?lang=${lang}`)
      if (r.ok) setHealth(await r.json())
    } catch {
      /* il pallino resta neutro: non è un errore della dashboard */
    }
  }, [lang])

  useEffect(() => {
    loadHealth()
  }, [loadHealth])

  // Deploy (per «Adesso» e per il badge del menu). Si rileggono nello stesso giro di 30 secondi dello
  // stato dei servizi: prima si leggevano solo all'apertura, e una scheda aperta da ore teneva in cima
  // fallimenti gia' superati da un rilascio riuscito, mentre servizi e allarmi intorno erano freschi.
  const loadDeploys = useCallback(
    ({ fresh = false } = {}) =>
      fetch(`/api/deploys?lang=${lang}${fresh ? '&fresh=1' : ''}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((j) => {
          setDeploys(j)
          setDeploysErrore(null)
        })
        .catch((e) => setDeploysErrore(e.message)),
    [lang],
  )
  useEffect(() => {
    loadDeploys()
  }, [loadDeploys])

  // Storico della disponibilita'. Arriva da un endpoint che il server puo' non avere ancora: un 404
  // non e' un errore da mostrare, vuol dire solo che la pagina ripiega su quello che sa di adesso
  // (vedi web/adattatori.js).
  useEffect(() => {
    let vivo = true
    fetch('/api/history')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => vivo && setStorico(j))
      .catch(() => {})
    return () => {
      vivo = false
    }
  }, [lang, refreshKey])

  // Riceve il SERVIZIO, non il suo nome: la voce di services.yaml da cancellare si sceglie con
  // l'identità della risorsa, perché due voci omonime sono due monitoraggi diversi e cancellare
  // quella sbagliata è una scrittura che dalla dashboard non si annulla.
  const removeService = useCallback(
    async (service) => {
      const target = typeof service === 'string' ? { name: service } : service
      try {
        const res = await fetch('/api/watchlist/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: target?.name,
            account: target?.account?.key ?? target?.account,
            resourceId: target?.resourceId,
          }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body.error || `HTTP ${res.status}`)
        }
        load()
      } catch (err) {
        import('antd').then(({ message }) => message.error(err.message))
      }
    },
    [load],
  )

  useEffect(() => {
    // un fetch per lingua: al cambio di `lang` (o unmount) annulla il precedente → niente race
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load])

  // Auto-refresh della Dashboard (stato servizi) ogni 30s, SOLO quando sei sulla "/": in pausa a tab
  // nascosto, fetch immediato al rientro/focus. Le altre viste hanno il proprio polling (Deploy, 15s) o
  // restano manuali (Costi/Quote: chiamate care, es. Cost Explorer a pagamento).
  useEffect(() => {
    // Le due viste che vivono dello stato della flotta: "Adesso" (che lo mostra insieme al resto) e
    // "Servizi". Altrove le chiamate sono care o hanno un polling proprio (Deploy, 15s).
    if (location.pathname !== '/' && location.pathname !== '/servizi') return undefined
    const tick = () => {
      if (!document.hidden) {
        load()
        loadHealth()
        loadDeploys()
      }
    }
    const timer = setInterval(tick, 30000)
    const onVisibility = () => {
      if (!document.hidden) tick()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', tick)
    }
  }, [location.pathname, load, loadHealth, loadDeploys])

  const services = data?.services ?? []

  // Prima volta su Servizi con la flotta letta: parte da «Con problemi» (servizi.js).
  const servizioProposto = useRef(false)
  useEffect(() => {
    if (servizioProposto.current || !data || !location.pathname.startsWith('/servizi')) return
    servizioProposto.current = true
    if (apriSuProblemi({ daUrl, nameQuery, filtri: { regionFilter, typeFilter, statusFilter, scheduleFilter, managedFilter, problemsOnly }, servizi: data.services ?? [] })) {
      setProblemsOnly(true)
    }
    // Una volta sola: dopo, il filtro e' di chi guarda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, location.pathname])
  const detailService = detailKey ? services.find((s) => serviceKey(s) === detailKey) : null
  const isCloud = data?.mode === 'cloud'
  const caps = data?.capabilities ?? { watchlist: !isCloud, discover: !isCloud, fullDrift: !isCloud }

  const accountOptions = useMemo(() => {
    const seen = new Map()
    // Prima dagli account risolti dal server: un account può avere spesa/quote e ZERO servizi
    // monitorati (il payer, dove vivono Bedrock e CodeBuild). Ricavando le opzioni dai soli servizi
    // quell'account non era selezionabile — e sulle pagine per-account spariva senza dirlo.
    for (const a of data?.accounts ?? []) seen.set(a.key, a.label)
    for (const s of services) {
      const key = s.account?.key ?? '__none__'
      if (!seen.has(key)) seen.set(key, s.account?.label ?? t('filter.noAccount'))
    }
    return [
      // Niente voce «Tutti»: in una select multipla sarebbe un valore selezionabile accanto agli altri
      // («Tutti + Staging» non significa niente). Vuoto = tutti, e lo dice il placeholder.
      ...[...seen].map(([value, label]) => ({ value, label })),
    ]
  }, [services, t])

  const regionOptions = useMemo(
    () =>
      [...new Set(services.map((s) => s.region).filter(Boolean))].sort().map((r) => ({ value: r, label: r })),
    [services],
  )

  const typeOptions = useMemo(() => opzioniTipo(services, t), [services, t])
  const statusOptions = useMemo(() => opzioniStato(services, t), [services, t])

  // Default del drawer log per il servizio selezionato: un cron gira di rado → apri con finestra
  // ampia (48h) e, se è rosso, già filtrato sugli errori → risponde subito a "perché è fallito?".
  const isCronSvc = Boolean(detailService && (detailService.checks?.runtime?.schedule || detailService.type === 'ecs-scheduled'))
  const logsDefaultMinutes = isCronSvc ? 2880 : 60
  const logsDefaultErrorsOnly = isCronSvc && detailService?.overall === 'down'

  const filtri = useMemo(
    () => ({ accountFilter, regionFilter, typeFilter, statusFilter, scheduleFilter, managedFilter, nameQuery, problemsOnly }),
    [accountFilter, regionFilter, typeFilter, statusFilter, scheduleFilter, managedFilter, nameQuery, problemsOnly],
  )
  // La flotta con tutti i filtri tranne stato e «con problemi»: e' la base dei conteggi dei chip di
  // Servizi (vedi `passaFiltri` in web/servizi.js).
  const perConteggi = useMemo(() => services.filter((s) => passaFiltri(s, filtri, { conStato: false })), [services, filtri])

  const groups = useMemo(() => {
    const filtered = perConteggi.filter((s) => passaFiltri(s, filtri))
    const m = new Map()
    for (const s of filtered) {
      const key = s.account?.key ?? '__none__'
      if (!m.has(key)) {
        m.set(key, { key, label: s.account?.label ?? t('filter.noAccount'), color: s.account?.color, services: [] })
      }
      m.get(key).services.push(s)
    }
    return [...m.values()]
  }, [perConteggi, filtri, t])

  // La lista piatta dei servizi filtrati, con identità STABILE. Ricrearla inline a ogni render
  // (`groups.flatMap(...)`) invalidava i `useMemo` di chi la riceve: la Topologia rifaceva il layout
  // del grafo a ogni battuta nel campo di ricerca, perdendo zoom e trascinamenti.
  const flatServices = useMemo(() => groups.flatMap((g) => g.services), [groups])

  // Una chiave d'account arrivata da un URL puo' non esistere (rinominata, sbagliata, di un'altra
  // installazione): non filtrerebbe «niente», filtrerebbe TUTTO VIA, e le pagine per-account
  // direbbero «nessun account configurato» su dati che ci sono. Appena la lista vera arriva, le
  // scelte che non esistono si potano: meglio nessun filtro che una pagina vuota senza spiegazione.
  useEffect(() => {
    const note = (data?.accounts ?? []).map((a) => a.key)
    if (note.length === 0) return
    setAccountFilter((scelte) => {
      const potato = potaSconosciuti(scelte, note)
      return potato.length === asList(scelte).length ? scelte : potato
    })
  }, [data])

  // Account (per label) dopo il filtro servizi completo → per la Topologia (che filtra i servizi).
  const visibleLabels = useMemo(() => new Set(groups.map((g) => g.label)), [groups])

  // Account visibili sulle pagine per-account (Costi/Sprechi/Quote): si applica SOLO il filtro
  // Account. Non il tipo/stato/schedule (sono filtri di servizi, non di account) e nemmeno la
  // REGIONE: quelle pagine non sono per-regione — i costi di Cost Explorer sono globali — e
  // filtrarle per regione faceva sparire l'intero account, non le sue righe di una certa regione.
  //
  // La lista parte dagli ACCOUNT risolti, non dai servizi: un account con spesa e zero servizi
  // monitorati (il payer) altrimenti non compariva affatto, senza un messaggio che lo dicesse.
  const aggregateLabels = useMemo(() => {
    // `null` = NON filtrare. Va distinto da "un insieme vuoto", che invece nasconde tutto: finché lo
    // stato della flotta non è arrivato (e con decine di servizi da controllare sono secondi) la lista
    // degli account è vuota, e un filtro vuoto faceva scrivere «Nessun account configurato» sulla
    // pagina Costi — una bugia, mentre i costi erano già lì. Stesso principio del resto: assente e
    // vuoto sono cose diverse, e confonderle fa affermare il falso.
    if (!data) return null
    const all = data.accounts?.length
      ? data.accounts.map((a) => ({ key: a.key, label: a.label }))
      : services.map((svc) => ({ key: svc.account?.key ?? '__none__', label: svc.account?.label ?? t('filter.noAccount') }))
    if (all.length === 0) return null // nessuna lista da cui filtrare: meglio mostrare tutto che niente
    const out = new Set()
    for (const a of all) {
      if (!matchesAny(a.key, accountFilter)) continue
      out.add(a.label)
    }
    return out
  }, [services, data, accountFilter, t])

  const filtersActive =
    isFiltering(accountFilter) ||
    regionFilter.length > 0 ||
    typeFilter.length > 0 ||
    statusFilter.length > 0 ||
    scheduleFilter !== 'all' ||
    managedFilter !== 'all' ||
    nameQuery.trim() !== '' ||
    problemsOnly
  const resetFilters = useCallback(() => {
    setAccountFilter([])
    setRegionFilter([])
    setTypeFilter([])
    setStatusFilter([])
    setScheduleFilter('all')
    setManagedFilter('all')
    setNameQuery('')
    setProblemsOnly(false)
  }, [])

  // Filtri preimpostati: combinazioni salvate in locale, richiamabili con un clic.
  const [presets, setPresets] = useState(() => {
    try {
      return JSON.parse(leggi('dadaguard-presets') || '[]')
    } catch {
      return []
    }
  })
  const [savePresetOpen, setSavePresetOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const persistPresets = (next) => {
    setPresets(next)
    scrivi('dadaguard-presets', JSON.stringify(next))
  }
  // L'account si tocca solo se il preset lo dice: i rapidi («Solo cron», «A riposo») non lo nominano,
  // e applicarli riportava l'ambiente in alto su «Tutti» senza che nessuno l'avesse chiesto.
  const applyPreset = (f) => {
    if ('accountFilter' in f) setAccountFilter(asList(f.accountFilter))
    setRegionFilter(asList(f.regionFilter))
    setTypeFilter(asList(f.typeFilter))
    setStatusFilter(asList(f.statusFilter))
    setScheduleFilter(f.scheduleFilter ?? 'all')
    setManagedFilter(f.managedFilter ?? 'all')
    setNameQuery(f.nameQuery ?? '')
    setProblemsOnly(Boolean(f.problemsOnly))
  }
  const saveCurrentPreset = () => {
    const n = presetName.trim()
    if (!n) return
    const filters = { accountFilter, regionFilter, typeFilter, statusFilter, scheduleFilter, managedFilter, nameQuery, problemsOnly }
    persistPresets([...presets.filter((p) => p.name !== n), { name: n, filters }])
    setSavePresetOpen(false)
    setPresetName('')
  }
  const deletePreset = (name) => persistPresets(presets.filter((p) => p.name !== name))

  // «Azzera filtri» su Servizi lascia stare l'account: l'ambiente si sceglie in alto e vale per tutte
  // le pagine, e azzerare una tendina non deve spostare chi stava guardando Staging su tutta la flotta.
  // La tendina Account ha la sua crocetta per chi vuole toglierlo.
  const filtriServiziAttivi =
    regionFilter.length > 0 ||
    typeFilter.length > 0 ||
    statusFilter.length > 0 ||
    scheduleFilter !== 'all' ||
    managedFilter !== 'all' ||
    nameQuery.trim() !== '' ||
    problemsOnly
  const resetFiltriServizi = useCallback(() => {
    setRegionFilter([])
    setTypeFilter([])
    setStatusFilter([])
    setScheduleFilter('all')
    setManagedFilter('all')
    setNameQuery('')
    setProblemsOnly(false)
  }, [])

  // Su Servizi l'indirizzo segue i filtri: si copia e si manda, e un ricarica della pagina ritrova la
  // stessa vista. `replace` e non una voce nuova di storia per ogni lettera scritta nella ricerca,
  // sennò «indietro» diventerebbe cancellare un carattere alla volta. Solo su Servizi: le altre pagine
  // hanno parametri loro (`tab`, `view`, `account` di IAM) che qui non si devono toccare.
  useEffect(() => {
    if (location.pathname !== '/servizi') return
    const voluta = filtriInUrl(location.search, filtri)
    if (voluta !== location.search.replace(/^\?/, '')) {
      navigate({ pathname: location.pathname, search: voluta ? `?${voluta}` : '', hash: location.hash }, { replace: true })
    }
  }, [location.pathname, location.search, location.hash, filtri, navigate])

  // Le altre pagine si scaricano a pagina ferma, quando la flotta e' gia' a schermo: il primo clic non aspetta.
  const pronta = Boolean(data)
  useEffect(() => (pronta ? aRiposo(() => PAGINE.forEach((p) => p.precarica())) : undefined), [pronta])

  const activeNav = vistaAttiva(location.pathname)
  const vai = (v) => v && navigate(v.to)
  // La navigazione nasconde le superfici a cui il ruolo assunto non ha accesso (deciso lato server via
  // SimulatePrincipalPolicy → health.surfaces): 'denied' = negato in tutti gli account → via.
  // 'allowed'/'unknown'/assente (selfcheck non ancora arrivato) → mostra: default sicuro, mai una
  // sidebar vuota. Le rotte restano montate: un deep-link a una pagina nascosta funziona comunque.
  const surfaces = health?.surfaces
  const allowed = useCallback((keys = []) => keys.length === 0 || keys.some((k) => surfaces?.[k] !== 'denied'), [surfaces])
  // Una pagina fusa resta visibile se almeno una scheda è concessa; le schede negate non compaiono.
  const tabsOf = useCallback((item) => Object.keys(item.tabs ?? {}).filter((k) => surfaces?.[item.tabs[k]] !== 'denied'), [surfaces])

  // Ambienti per il selettore in alto: gli account raggruppati, ognuno col pallino del suo servizio
  // messo peggio. Scegliere un ambiente vuol dire filtrare per i suoi account: lo stesso filtro di
  // prima, cosi' le pagine che lo leggono non cambiano.
  const listaAmbienti = useMemo(() => {
    const acc = data?.accounts?.length ? data.accounts : accountOptions.map((o) => ({ key: o.value, label: o.label }))
    return raggruppaAmbienti(acc).map((g) => ({
      ...g,
      livello: peggiore(services.filter((s) => g.accounts.includes(s.account?.key)).map(livelloServizio)),
    }))
  }, [data, accountOptions, services])
  // Un account scelto dalla tendina di Servizi che non e' un ambiente intero: in alto non va premuto
  // nessun ambiente, nemmeno «Tutti», che direbbe il contrario di quello che la lista mostra.
  const ambienteParziale = asList(accountFilter).length > 0
  const ambienteAttivo = useMemo(() => {
    const scelti = asList(accountFilter)
    if (!scelti.length) return null
    const g = listaAmbienti.find((a) => a.accounts.length === scelti.length && a.accounts.every((k) => scelti.includes(k)))
    return g?.key ?? null
  }, [accountFilter, listaAmbienti])
  const scegliAmbiente = useCallback(
    (key) => setAccountFilter(key == null ? [] : listaAmbienti.find((a) => a.key === key)?.accounts ?? []),
    [listaAmbienti],
  )

  // Le cose da sistemare (web/home.js), le stesse per la home, per il menu e per il pannello di un servizio.
  const { fonti, errori: erroriFonti } = useFontiHome({ lang, refreshKey })
  const cose = useMemo(
    () => casiDellaHome({ services, deploys, alarmi: data?.alarmiOrfani, fonti, accountFilter, ruolo, t }),
    [services, deploys, data, fonti, accountFilter, ruolo, t],
  )
  const casi = cose.tutti
  const nRotti = cose.gruppi.rotti.length
  const nGuardare = cose.gruppi.guardare.length

  // Un numero solo nel menu, accanto a «Adesso», uguale a quello che la home scrive in cima: i rotti, o se non
  // ce ne sono quelli da guardare.
  const badge = useMemo(() => ({ now: { n: nRotti || nGuardare, livello: nRotti ? 'crit' : 'warn' } }), [nRotti, nGuardare])

  const posti = useMemo(
    () => postiVisibili({ ruolo, concessa: allowed, aperto: activeNav.posto }).map((p) => ({ ...p, ...(badge[p.key] ?? {}) })),
    [ruolo, allowed, badge, activeNav.posto],
  )

  // Passando a «Sviluppo» da una pagina solo DevOps si torna alla home: restare su una pagina che il
  // menu non mostra piu' lascia senza sapere dove si e'. Solo al cambio: un link diretto funziona.
  const cambiaRuolo = (r) => {
    setRuolo(r)
    if (r === 'dev' && activeNav.ops) navigate('/')
  }

  const filterProps = {
    nameQuery,
    setNameQuery,
    accountFilter,
    setAccountFilter,
    typeFilter,
    setTypeFilter,
    statusFilter,
    setStatusFilter,
    regionFilter,
    setRegionFilter,
    scheduleFilter,
    setScheduleFilter,
    managedFilter,
    setManagedFilter,
    problemsOnly,
    setProblemsOnly,
    accountOptions,
    typeOptions,
    statusOptions,
    regionOptions,
    filtersActive,
    resetFilters,
    presets,
    quickPresets: QUICK_PRESETS,
    applyPreset,
    deletePreset,
    onSavePreset: () => setSavePresetOpen(true),
    t,
  }

  const azioni = [
    caps.fullDrift && { key: 'drift', label: t('btn.drift'), title: t('btn.drift'), onClick: () => setDriftOpen(true) },
    caps.discover && { key: 'discover', label: t('btn.discover'), title: t('btn.discover'), onClick: () => setDiscoverOpen(true) },
  ].filter(Boolean)
  const home = location.pathname === '/'

  return (
    <Scuro.Provider value={dark}>
      <div className="ui-shell">
        {/* Una riga sottile e non un riquadro: chi guarda la demo deve saperlo, ma non deve pagarlo
            con mezzo schermo su ogni pagina. */}
        {data?.mode === 'demo' && <div className="ui-demo">{t('shell.demo')}</div>}
        <Testata
          posti={posti}
          posto={activeNav.posto}
          vista={activeNav.key}
          onVai={vai}
          ambienti={listaAmbienti}
          ambiente={ambienteAttivo}
          parziale={ambienteParziale && ambienteAttivo == null}
          onAmbiente={scegliAmbiente}
          onCerca={() => setPaletteOpen(true)}
          aggiornato={aggiornato}
          inCorso={loading}
          onAggiorna={() => {
            load(undefined, { fresh: true })
            loadHealth()
            loadDeploys({ fresh: true })
            setRefreshKey((k) => k + 1)
          }}
          ruolo={ruolo}
          onRuolo={cambiaRuolo}
          dark={dark}
          onDark={() => setDark((d) => !d)}
          lang={lang}
          onLang={setLang}
          salute={health?.status}
          onSalute={() => setHealthOpen(true)}
          azioni={azioni}
          t={t}
        />
        <div className="ui-body">
          <main className={`ui-main ${home ? 'ui-main-home' : ''}`}>
            <Arriva t={t} chiave={location.pathname} attesa={<Attesa />}>
              <Routes>
                <Route
                  path="/"
                  element={
                    <NowPage
                      services={services}
                      // `data` presente = la flotta è stata letta almeno una volta. Il flag `loading`
                      // non basta: parte da `false`, e in quella finestra "vuoto" e "non guardato"
                      // sarebbero indistinguibili.
                      statusReady={Boolean(data)}
                      statusLoading={loading}
                      statusError={error}
                      accountFilter={accountFilter}
                      deploys={deploys}
                      deploysErrore={deploysErrore}
                      scopertaParziale={(data?.discoveryProblems ?? []).length > 0}
                      storico={storico}
                      ambienti={listaAmbienti}
                      onAmbiente={scegliAmbiente}
                      onApriServizio={(svc, scheda = 'overview') => openDetail(svc, scheda)}
                      casi={cose}
                      fonteErrori={erroriFonti}
                      t={t}
                      lang={lang}
                    />
                  }
                />
                <Route
                  path="/servizi"
                  element={
                    <DashboardPage
                      data={data}
                      groups={groups}
                      perConteggi={perConteggi}
                      allServices={services}
                      accountFilter={accountFilter}
                      ambienteLabel={listaAmbienti.find((a) => a.key === ambienteAttivo)?.label}
                      filtri={{ ...filterProps, filtersActive: filtriServiziAttivi, resetFilters: resetFiltriServizi }}
                      loading={loading}
                      error={error}
                      onOpen={(s) => openDetail(s)}
                      t={t}
                      lang={lang}
                      refreshKey={refreshKey}
                    />
                  }
                />
                <Route
                  path="/cron"
                  element={<RunsPage t={t} lang={lang} refreshKey={refreshKey} accountFilter={accountFilter} />}
                />
                <Route path="/deploy" element={<DeploysPage t={t} lang={lang} refreshKey={refreshKey} accountFilter={accountFilter} />} />
                <Route
                  path="/spesa"
                  element={<SpendPage accountLabels={aggregateLabels} tabs={tabsOf(vistaDi('spend'))} t={t} lang={lang} />}
                />
                <Route
                  path="/limiti"
                  element={<LimitsPage accountLabels={aggregateLabels} tabs={tabsOf(vistaDi('limits'))} t={t} lang={lang} />}
                />
                <Route
                  path="/topologia"
                  element={
                    <TopologyPage
                      // La flotta INTERA, non quella filtrata dalla barra. La mappa disegna comunque tutto
                      // l'ambiente (i nodi arrivano dal grafo), quindi passandole la lista filtrata i
                      // servizi esclusi restavano sul disegno SENZA stato: pallino grigio e «stato non
                      // letto», che si legge «non lo guardiamo» mentre la verità era «l'hai filtrato via».
                      services={services}
                      filtriAttivi={filtersActive}
                      accountLabels={visibleLabels}
                      dark={dark}
                      // `data` presente = la flotta è stata letta almeno una volta. Serve a non scrivere
                      // «Nessun servizio» mentre i check sono ancora in volo: è una bugia, e su questa
                      // pagina si legge come «la topologia è vuota».
                      statusReady={Boolean(data)}
                      statusErrore={error}
                      // Dalla mappa al servizio: la topologia dice DOVE guardare, e il passo dopo è
                      // guardarci. Senza questo salto si finiva a ricopiare il nome nella pagina Servizi.
                      onApriServizio={(s) => openDetail(s)}
                      t={t}
                    />
                  }
                />
                <Route path="/tempo" element={<TempoPage deploys={deploys} deploysErrore={deploysErrore} accountFilter={accountFilter} refreshKey={refreshKey} t={t} lang={lang} />} />
                <Route path="/soldi" element={<SoldiPage accountLabels={aggregateLabels} concessa={allowed} t={t} lang={lang} />} />
                <Route path="/porte" element={<PortePage accountFilter={accountFilter} concessa={allowed} t={t} lang={lang} />} />
                <Route path="/efficienza" element={<EfficienzaPage t={t} lang={lang} accountFilter={accountFilter} />} />
                <Route path="/iam" element={<IamPage services={services} t={t} lang={lang} />} />
                <Route path="/accessi" element={<AccessiPage t={t} lang={lang} />} />
                <Route path="/flotta" element={<FlottaPage t={t} lang={lang} />} />
                <Route path="/sicurezza" element={<SecurityPage t={t} lang={lang} />} />
                {/* I percorsi vecchi non muoiono: reindirizzano alla scheda giusta della pagina fusa. */}
                {Object.entries(REDIRECTS).map(([from, to]) => (
                  <Route key={from} path={from} element={<Rimanda to={to} />} />
                ))}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Arriva>
          </main>
        </div>

        {/* Popup (azioni contestuali), montati una volta a livello app */}
        <Arriva t={t} chiave={`${discoverOpen}${driftOpen}${healthOpen}`}>
          {scopriVisto && (
            <DiscoverDrawer
              open={discoverOpen}
              onClose={() => setDiscoverOpen(false)}
              existingNames={services.map((s) => s.name)}
              onAdded={load}
              t={t}
            />
          )}
          {driftVisto && <DriftDrawer open={driftOpen} onClose={() => setDriftOpen(false)} t={t} />}
          {saluteVista && (
            <MetaHealthDrawer
              open={healthOpen}
              onClose={() => setHealthOpen(false)}
              health={health}
              accountLabels={aggregateLabels}
              t={t}
            />
          )}
        </Arriva>
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          services={flatServices}
          pagine={posti.flatMap((p) => p.viste)}
          onPagina={vai}
          onPick={(svc) => openDetail(svc, 'overview')}
          t={t}
        />
        <ServiceDetailDrawer
          service={detailService}
          tab={detailTab}
          onTab={setDetailTab}
          logsDefaultMinutes={logsDefaultMinutes}
          logsDefaultErrorsOnly={logsDefaultErrorsOnly}
          onClose={() => setDetailKey(null)}
          caso={casoDelServizio(casi, detailService)}
          services={services}
          deploys={deploys}
          storico={storico}
          onServizio={(s) => openDetail(s, 'overview')}
          onNavigate={navigate}
          onDrift={caps.fullDrift ? () => (setDetailKey(null), setDriftOpen(true)) : undefined}
          onRemove={caps.watchlist ? (s) => (removeService(s), setDetailKey(null)) : undefined}
          t={t}
          lang={lang}
        />

        <Modale
          aperto={savePresetOpen}
          titolo={t('preset.saveTitle')}
          onChiudi={() => setSavePresetOpen(false)}
          etichettaChiudi={t('ui.chiudi')}
        >
          <form
            className="ui-modulo"
            onSubmit={(e) => {
              e.preventDefault()
              saveCurrentPreset()
            }}
          >
            <input
              placeholder={t('preset.namePlaceholder')}
              aria-label={t('preset.namePlaceholder')}
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
            />
            <button type="submit" className="ui-pieno" disabled={!presetName.trim()}>
              {t('preset.saveOk')}
            </button>
          </form>
        </Modale>
      </div>
    </Scuro.Provider>
  )
}
