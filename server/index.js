import express from 'express'
import compression from 'compression'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { getStatus, resolveServices, invalidateServicesCache, findService } from './status.js'
import { discover } from './discover.js'
import { loadConfig } from './config.js'
import { addServices, removeService } from './watchlist.js'
import { findWaste } from './waste.js'
import { efficienza } from './efficienza/index.js'
import { getCosts, monthEndProjection, getCostTrend, getCostByComponent, getCostByCategory, getCostDaily, giorniSpesa, getCostCategoryNames, ordinaCategorie, scegliCategoria, COMPONENT_TAG, COST_CATEGORY } from './costs.js'
import { cached } from './util/ttlcache.js'
import { isQueryable, accessoDi } from './accounts.js'
import { linkAws } from '../shared/accessoAws.js'
import { listDeploys, storicoBuilds } from './deploys.js'
import { tabellaRilasci, daRilasciare, testoRilasci } from './rilasci.js'
import { tempiPerServizio, repoDelleBuild, runDaLeggere, puntiBuild } from './tempiDeploy.js'
import { githubConfig, nuovoGithub } from './notify/github.js'
import { attesaConfig, calcolaAttesa, repoDaGuardare, startAttesa, testoAttesa } from './attesa.js'
import { cloudflareDeploysAccount } from './cloudflare.js'
import { WAF_TTL_MS, wafOverview } from './waf.js'
import { BUDGETS_TTL_MS, budgetsOverview } from './budgets.js'
import { getFreeTierUsage } from './freetier.js'
import { deduceTopology } from './topology/deduce.js'
import { raggruppaLetture } from '../shared/letture.js'
import { networkTopology } from './topology/network.js'
import { renderMetrics } from './metrics.js'
import { recentLogs } from './logs.js'
import { runsOverview } from './runsOverview.js'
import { storicoCron, giorniStorico } from './cronStorico.js'
import { listCrons } from './crons.js'
import { cronRunLogs } from './runs.js'
import { prefectRunLogs } from './prefect.js'
import { taskMetrics } from './taskMetrics.js'
import { recentEvents } from './events.js'
import { recentChanges } from './changes.js'
import { nearLimitQuotas } from './quotas.js'
import { selfCheck } from './selfcheck.js'
import { publicUrlFromHeaders } from './exposure.js'
import { listLayers, startPlan, getJob } from './driftFull.js'
import { isCloud, MODE, isDemo } from './mode.js'
import { cleanAwsReason } from './runtime/awsClient.js'
import { makeT } from './i18n.js'
import { demoMappaAccessi } from './demo.js'
import { demoStatus, demoCosts, demoMeseChiuso, demoCostTrend, demoCostComponents, demoCostCategories, demoApplyType, demoApplyTypeComponents, demoQuotas, demoFreeTier, demoLogs, demoEvents, demoSelfcheck, demoTopology, demoIamPolicies, demoIamPolicy, demoIamAccess, demoSecurity, demoSsoAccess, demoDeploys, demoTaskMetrics, demoWaf, demoBudgets, demoWaste, demoRuns, demoRunLogs, demoNetwork, demoTeleport, demoFlotta, demoEfficienza, demoMetricheServizio } from './demo.js'
import { listPolicies, policyDetail, accessToResource } from './iam.js'
import * as teleport from './teleport.js'
import { collectFindings } from './security.js'
import { ssoAccess, ssoAccessToResource } from './sso.js'
import { log } from './log.js'
import { startWatcher } from './notify/watch.js'
import { startAllarmi } from './notify/allarmi.js'
import { quadro, canvasDaScrivere, listeDaScrivere, quadroConfig, startQuadro } from './notify/quadro.js'
import { statoLeggero } from './quadroStato.js'
import { startCorse, corseConfig, conInfra } from './notify/corse.js'
import { statusFor, warmStatus } from './statusCache.js'
import { statoPubblico } from './statoPubblico.js'
import { creaPronto } from './util/pronto.js'
import { swrMemo } from './util/swr.js'
import { leggiAccessi, statoAccessi } from './accessi.js'
import { statoFlotta } from './flotta.js'
import { proteggi } from './permessi.js'
import { chiHaPermesso, lettorePermessi } from './permessiAws.js'
import { entroLimiti, elenco as elencoFinestre } from './finestre.js'
import { mappaAccessi } from './mappaAccessi.js'
import { storicoFlotta } from './storicoAws.js'
import { demoHistory, demoStoricoDeploy, demoStoricoCron, demoCostDaily, demoAndamentoServizi } from './demo.js'
import { metricheServizio, oreServizio, chiaveMetriche } from './metricheServizio.js'
import { andamentoServizi, oreAndamento, payloadAndamento } from './andamentoServizi.js'
// rd-server-meta: metadati della UI nuova
import { spesaGiornaliera } from './meta/spesa.js'
import { riepilogoLogin } from './meta/accessi.js'
import { conDurataTipica } from './meta/cron.js'
import { conFiltriTag, filtriTag, chiaviFiltro } from '../shared/tagFiltro.js'
import { demoSpesaGiornaliera } from './demo.js'

const PORT = process.env.PORT ?? 3001
const app = express()
// Le risposte escono compresse: il pacchetto della pagina e i JSON (lo stato di una flotta e' testo che si
// ripete) scendono a un quinto. Un proxy davanti spesso lo fa gia', ma chi apre DadaGuard in locale, da un
// tunnel o dietro un bilanciatore scaricava tutto per intero.
app.use(compression())
app.use(express.json())

// Guard per le funzioni SOLO local-first (scrivono file o usano il repo Terraform locale).
// In cloud (read-only) rispondono 409 con messaggio chiaro, invece di fallire in modo opaco.
const requireLocal = (feature) => (_req, res, next) => {
  if (isCloud) return res.status(409).json({ error: `"${feature}" è disponibile solo in modalità local-first` })
  next()
}

// Prima di ogni rotta: Soldi e Accessi solo a chi puo' vederli (vedi permessi.js). In demo non c'e' niente di vero.
const conPermesso = lettorePermessi({
  leggi: async (nomi) => {
    const mappa = await chiHaPermesso(loadConfig().accounts, nomi)
    for (const n of nomi) if (!mappa.has(n)) log.warn('permessi: questo permission set non esiste in AWS, quindi non apre niente', { nome: n })
    return mappa
  },
  onErrore: (err) => log.error('permessi: chi ha i permessi AWS non si legge', { err: err.message }),
})
proteggi(app, () => (isDemo ? null : loadConfig().permessi), { conPermesso })

// Liveness dell'app (container/orchestratori): NON chiama AWS, conferma solo che il server è su.
app.get('/healthz', (_req, res) => res.json({ ok: true, mode: MODE }))

// Readiness: 200 quando le cache che una pagina chiede all'apertura sono già piene (vedi util/pronto.js).
// È l'health check del container: un rilascio a rotazione tiene il task vecchio finché questo non
// risponde 200. Non chiama AWS nemmeno lui.
const pronto = creaPronto({
  attesi: isDemo ? [] : ['status', 'runs', 'history', 'cron-storico'],
  maxMs: Number(process.env.DADAGUARD_READY_MAX_MS) || 240_000,
})
app.get('/readyz', (_req, res) => {
  const stato = pronto.stato()
  res.status(stato.pronto ? 200 : 503).json(stato)
})

// Esposizione Prometheus: severità per servizio/check → Grafana/Alertmanager fanno alert e storico,
// senza che Dadaguard diventi un servizio.
//
// Legge la STESSA cache della dashboard. Prima aveva la sua, di 30 secondi, e sopra un `getStatus`
// tutto suo: era un secondo percorso che ricalcolava lo stato del mondo per conto proprio, quindi uno
// scrape capitato a cache scaduta pagava lo stesso giro da 8 a 28 secondi e nessuno se ne accorgeva,
// perché a scrapare è una macchina. Un esportatore che consegna l'ultimo campione invece di calcolarne
// uno nuovo a comando è anche il comportamento normale per Prometheus.
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', 'text/plain; version=0.0.4')
  try {
    const stato = isDemo ? demoStatus('en') : (await statusFor('en')).value
    // I tempi dei deploy si aggiungono se sono pronti entro due secondi: a cache fredda il primo giro
    // legge CodeBuild e GitHub, e uno scrape non deve aspettarlo. Lo scrape dopo li trova.
    const tempi = await Promise.race([tempiCached('en').then((r) => r.value.righe), new Promise((ok) => setTimeout(() => ok([]), 2000))]).catch(() => [])
    res.send(renderMetrics(stato, tempi))
  } catch (err) {
    res.status(500).send(`# scrape failed: ${err.message}\ndadaguard_scrape_success 0\n`)
  }
})

// Lo stato della flotta: la cache sta in `statusCache.js`, che la condivide col watchdog e consegna il
// dato vecchio SUBITO rinfrescando dietro. Il perché, coi numeri misurati, è scritto là: qui basta
// sapere che un giro completo costa fra 7,6 e 28,2 secondi su 113 servizi, che questo endpoint lo
// chiede il guscio dell'app (quindi lo pagava ogni pagina) e che ora nessuno lo aspetta.
// `?fresh=1` aspetta il giro nuovo: il bottone «Aggiorna» deve poter dire la verità.
app.get('/api/status', async (req, res) => {
  try {
    if (isDemo) return res.json(demoStatus(req.query.lang))
    const lang = req.query.lang ?? 'it'
    const { value, stale, computed } = await statusFor(lang, { fresh: req.query.fresh === '1' })
    // `cached`/`stale` dichiarati: chi legge l'API sa se è un giro nuovo, e se dietro ne sta partendo
    // un altro. L'età del dato è `generatedAt`, che c'era già ed è quella che la pagina mostra.
    res.json({ ...value, cached: !computed, stale })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Il riepilogo per una status page pubblica: per ogni componente dichiarato in `statusPage` il suo id
// e uno stato, nient'altro (server/statoPubblico.js). Legge la stessa cache della dashboard, quindi
// non costa un giro in più. 404 quando la config non dichiara componenti. Davanti a un'istanza in
// cloud va messo un accesso a solo token di servizio: è pensato per essere letto da una macchina.
app.get('/api/public-status', async (_req, res) => {
  try {
    const { statusPage } = loadConfig()
    const status = isDemo ? demoStatus('it') : (await statusFor('it')).value
    const out = statoPubblico(status, statusPage)
    res.set('Cache-Control', 'no-store')
    if (!out) return res.status(404).json({ error: 'statusPage non configurata' })
    res.json(out)
  } catch (err) {
    log.error('public-status: riepilogo non calcolabile', { err: err.message })
    res.status(500).json({ error: 'non disponibile' })
  }
})

// #6 meta-salute: Dadaguard riesce a raggiungere/assumere ogni account? (STS, read-only)
app.get('/api/selfcheck', async (req, res) => {
  try {
    if (isDemo) return res.json(demoSelfcheck())
    const cfg = loadConfig()
    // Guardiano esposizione SOLO in cloud: in locale l'app gira su localhost senza Access davanti,
    // sondarla darebbe un falso "ESPOSTA". URL pubblico dedotto dall'header (via Cloudflare) →
    // zero-config; override opzionale da config/env se servisse forzarlo.
    const publicUrl = isCloud
      ? publicUrlFromHeaders(req.headers, cfg.publicUrl ?? process.env.DADAGUARD_PUBLIC_URL ?? null)
      : null
    res.json(await selfCheck(cfg.accounts, makeT(req.query.lang), publicUrl))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/accounts', (_req, res) => {
  const { accounts } = loadConfig()
  res.json(
    Object.entries(accounts).map(([key, a]) => ({
      key,
      label: a.label ?? key,
      color: a.color ?? null,
    })),
  )
})

// Discovery: lista le risorse di un account. Local-first (a valle alimenta la watchlist su file).
app.get('/api/discover', requireLocal('Scopri servizi'), async (req, res) => {
  try {
    const { accounts } = loadConfig()
    const accountKey = req.query.account
    const acct = accountKey ? accounts[accountKey] : null
    const profile = req.query.profile || acct?.profile
    const region = req.query.region || acct?.region
    const stateBucket = acct?.terraform?.stateBucket
    if (!profile && !acct?.roleArn) return res.status(400).json({ error: 'account/profile mancante' })

    const result = await discover({
      profile,
      roleArn: acct?.roleArn,
      externalId: acct?.externalId,
      region,
      stateBucket,
      activeDays: req.query.activeDays ? Number(req.query.activeDays) : 30,
      exclude: req.query.exclude || undefined,
      all: req.query.all === 'true',
    })
    res.json({ account: accountKey ?? null, ...result })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// #10 Sprechi: risorse orfane costose per ambiente (read-only EC2). On-demand.
app.get('/api/waste', async (req, res) => {
  try {
    if (isDemo) return res.json(demoWaste())
    const { value, at, stale } = await wasteCached(linguaDi(req))
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Efficienza: capacità pagata contro capacità usata, costo per unità di lavoro e leve di risparmio,
// per calcolo (ECS Fargate) e database (RDS). Le serie orarie di CloudWatch si pagano a metrica e
// cambiano lentamente: un quarto d'ora di cache per finestra.
app.get('/api/efficienza', async (req, res) => {
  try {
    const giorni = [7, 30, 90].includes(Number(req.query.giorni)) ? Number(req.query.giorni) : 30
    if (isDemo) return res.json(demoEfficienza(giorni))
    const { value, at, stale } = await efficienzaCached(giorni, linguaDi(req))
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Cost Explorer si paga a chiamata e si aggiorna poche volte al giorno: un'ora di cache non perde
// niente di reale e evita di ripagare la stessa risposta a ogni apertura della pagina.
const COSTS_TTL = 60 * 60 * 1000

// Le Cost Category si deducono da Cost Explorer, non da una lista in config: una chiamata per account
// ogni sei ore, perché cambiano quando qualcuno ne crea una, non a ogni apertura della pagina. Un
// account senza `ce:GetCostCategories` non toglie le category viste dagli altri; se nessuno risponde
// resta la sola predefinita, cioè la pagina com'era prima del menu.
const CATEGORIE_TTL = 6 * 60 * 60 * 1000
function nomiCategorie() {
  if (isDemo) return Promise.resolve(ordinaCategorie([]))
  const { accounts } = loadConfig()
  return cached('cost-category-names', CATEGORIE_TTL, async () => {
    const nomi = new Set()
    await Promise.all(
      Object.values(accounts)
        .filter(isQueryable)
        .map(async (a) => {
          try {
            for (const n of await getCostCategoryNames({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId })) nomi.add(n)
          } catch {
            // Permesso mancante o Cost Explorer giù su un account: contano gli altri.
          }
        }),
    )
    return ordinaCategorie([...nomi])
  })
}
// Senza scelta, o con la predefinita, non si legge l'elenco: chi non apre il menu non paga la discovery.
const categoriaDi = async (req) => {
  const chiesta = req.query.category
  if (!chiesta || chiesta === COST_CATEGORY) return COST_CATEGORY
  return scegliCategoria(chiesta, await nomiCategorie())
}

// L'elenco per il menu della category: la predefinita per prima.
app.get('/api/costs/category-names', async (req, res) => {
  try {
    res.json({ names: await nomiCategorie(), default: COST_CATEGORY })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Costi: spesa MTD per servizio AWS, per account. On-demand (Cost Explorer è a pagamento).
app.get('/api/costs', async (req, res) => {
  try {
    if (isDemo) return res.json(demoApplyType(demoMeseChiuso(demoCosts(), req.query.month), req.query.type))
    const t = makeT(req.query.lang)
    const { accounts } = loadConfig()
    const month = req.query.month // 'YYYY-MM' opzionale (default: mese corrente)
    const type = req.query.type // filtro Cost Category (es. 'database'); assente/'all' = tutto
    const categoryName = await categoriaDi(req)
    const out = {}
    await Promise.all(
      Object.entries(accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          const cost = await cached(`costs:${key}:${month ?? 'now'}:${categoryName}:${type ?? 'all'}`, COSTS_TTL, () =>
            getCosts({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, month, accountId: a.accountId, type, categoryName }),
          )
          // Proiezione di fine mese: run-rate deterministico sui giorni trascorsi (niente ML/GetCostForecast,
          // niente chiamata extra a pagamento né permesso in più). `null` per un mese già chiuso → la UI la
          // mostra solo sul mese corrente.
          out[key] = { label: a.label ?? key, color: a.color ?? null, ...cost, projection: monthEndProjection(cost) }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t) }
        }
      }),
    )
    res.json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Trend costi: 13 mesi, consumo a listino vs fatturato (dopo crediti e tasse). Una chiamata a Cost
// Explorer per account copre tutti i mesi. Non dipende dal mese selezionato → cache a parte.
app.get('/api/costs/trend', async (req, res) => {
  try {
    if (isDemo) return res.json(demoCostTrend())
    const t = makeT(req.query.lang)
    const { accounts } = loadConfig()
    const months = Math.min(24, Math.max(3, Number(req.query.months) || 13))
    const type = req.query.type
    const categoryName = await categoriaDi(req)
    const out = {}
    await Promise.all(
      Object.entries(accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          const trend = await cached(`trend:${key}:${months}:${categoryName}:${type ?? 'all'}`, COSTS_TTL, () =>
            getCostTrend({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, accountId: a.accountId, months, type, categoryName }),
          )
          out[key] = { label: a.label ?? key, color: a.color ?? null, ...trend }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t) }
        }
      }),
    )
    res.json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Costi per COMPONENTE (tag di allocazione costi): "di chi è questa spesa", non solo "quale servizio
// AWS". Se il tag non è attivato in Billing, Cost Explorer risponde tutto non-taggato: lo diciamo.
app.get('/api/costs/components', async (req, res) => {
  try {
    if (isDemo) return res.json(demoApplyTypeComponents(demoMeseChiuso(demoCostComponents(), req.query.month), req.query.type))
    const t = makeT(req.query.lang)
    const { accounts } = loadConfig()
    const month = req.query.month
    const type = req.query.type
    const categoryName = await categoriaDi(req)
    const out = {}
    await Promise.all(
      Object.entries(accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          const byComp = await cached(`components:${key}:${month ?? 'now'}:${categoryName}:${type ?? 'all'}`, COSTS_TTL, () =>
            getCostByComponent({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, accountId: a.accountId, month, type, categoryName }),
          )
          out[key] = { label: a.label ?? key, color: a.color ?? null, ...byComp }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t), tagKey: COMPONENT_TAG }
        }
      }),
    )
    res.json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Costi per LIVELLO (Cost Category): è il "type" della pagina di analytics. Doppio scopo — la
// ripartizione da mostrare e i valori per il menu del filtro, senza una chiamata in più solo per
// sapere quali livelli esistono.
app.get('/api/costs/categories', async (req, res) => {
  try {
    if (isDemo) return res.json(demoMeseChiuso(demoCostCategories(), req.query.month))
    const t = makeT(req.query.lang)
    const { accounts } = loadConfig()
    const month = req.query.month
    const categoryName = await categoriaDi(req)
    const out = {}
    await Promise.all(
      Object.entries(accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          const byCat = await cached(`categories:${key}:${month ?? 'now'}:${categoryName}`, COSTS_TTL, () =>
            getCostByCategory({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, accountId: a.accountId, month, categoryName }),
          )
          out[key] = { label: a.label ?? key, color: a.color ?? null, ...byCat }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t), categoryName }
        }
      }),
    )
    res.json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Spesa giorno per giorno (scheda Andamento): un valore al giorno per servizio, 30 o 90 giorni, per
// account. Una GetCostAndUsage per account copre la finestra (il conto dei costi e' in server/costs.js,
// sopra getCostDaily). Sei ore di cache, e a scadenza si consegna il dato vecchio e si rinfresca dietro
// (util/swr.js): Cost Explorer aggiorna la spesa poche volte al giorno, e rinfrescarla piu' spesso
// ripagherebbe lo stesso numero. L'eta' vera la dice l'header, come per gli altri dati in cache.
const spesaGiorniMemo = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_SPESA_GIORNI_TTL_MS) || 6 * 60 * 60 * 1000,
  onError: (err, key) => log.error('spesa giorno per giorno: rinfresco in background fallito', { key, err: err.message }),
})

const spesaGiorni = (key, a, { giorni, categoryName, type }) =>
  spesaGiorniMemo(`daily:${key}:${giorni}:${categoryName}:${type ?? 'all'}`, () =>
    getCostDaily({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, accountId: a.accountId, type, categoryName, giorni }),
  )

app.get('/api/costs/daily', async (req, res) => {
  try {
    const giorni = giorniSpesa(req.query.giorni)
    const type = req.query.type // filtro Livello, come per le altre viste dei costi
    if (isDemo) return res.json(demoCostDaily(giorni, type))
    const t = makeT(req.query.lang)
    const { accounts } = loadConfig()
    const categoryName = await categoriaDi(req)
    const out = {}
    const quando = []
    await Promise.all(
      Object.entries(accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          const { value, at } = await spesaGiorni(key, a, { giorni, categoryName, type })
          quando.push(at)
          out[key] = { label: a.label ?? key, color: a.color ?? null, ...value }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t) }
        }
      }),
    )
    // L'eta' del dato piu' vecchio: e' quella che conta per dire quanto e' fresco quello che si vede.
    conEta(res, quando.length ? Math.min(...quando) : null).json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Deploy: build CodeBuild dei progetti `acme-*-*-deploy` per account — cosa sta uscendo ORA + gli
// ultimi. On-demand, read-only. Stessa forma per-account di /api/costs (label/color + payload).
// I deploy per account, una volta sola: la usano sia `/api/deploys` (la vista) sia `/api/rilasci`
// (staging contro produzione). Estratta dall'handler perché due endpoint che rifanno lo stesso giro
// CodeBuild sono due giri di rete per lo stesso dato.
// Senza cache era rilanciato dalla pagina ogni 15 secondi e costava 5,2 secondi di media (Cloudflare,
// 7 giorni al 30/09/2026): chi apriva i Deploy aspettava il giro intero ogni volta. Venti secondi di
// TTL, a scadenza si consegna il dato vecchio e si rinfresca dietro (util/swr.js): una build in corso
// si vede avanzare lo stesso, con al massimo un giro di ritardo, e l'età vera la dice l'header.
const deploysMemo = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_DEPLOYS_TTL_MS) || 20_000,
  onError: (err, key) => log.error('deploy: rinfresco in background fallito', { key, err: err.message }),
})

// L'età del dato consegnato, in un header e non nel corpo: la forma di `/api/deploys` è una mappa per
// account, e una chiave in più lì dentro diventerebbe un account. La legge `usePoll` per «aggiornato
// Ns fa», che altrimenti direbbe l'ora del fetch su un dato calcolato prima.
const GENERATED_AT = 'X-Dadaguard-Generated-At'
// `stale`: dietro ne sta partendo uno nuovo, quindi la pagina lo richiede fra poco (web/rilettura.js).
const conEta = (res, at, stale = false) => {
  if (at) res.set(GENERATED_AT, String(at))
  if (stale) res.set('X-Dadaguard-Stale', '1')
  return res
}

// `fresh`: «Aggiorna» aspetta il giro nuovo invece di ricevere la copia vecchia, come fa `/api/status`.
function deploysCached(lang, ore = null, { fresh = false } = {}) {
  return deploysMemo(`deploys:${lang ?? ''}:${ore ?? 'tutti'}`, () => deploysPerAccount(makeT(lang), ore), { fresh })
}

async function deploysPerAccount(t, ore = null) {
  // Account EFFETTIVI (config + org auto-discovery), come le altre viste per-account — così i
  // deploy coprono TUTTI gli account risolti (management/security inclusi), senza elencarli a mano.
  const { accounts } = await resolveServices()
  const cfg = loadConfig()
  const out = {}
  await Promise.all(
    Object.entries(accounts).map(async ([key, a]) => {
      if (!isQueryable(a)) return
      // I link della build (log, storico CodeBuild) sulla strada d'accesso dell'installazione.
      const accesso = accessoDi(a, cfg)
      const viaAccesso = (b) => ({
        ...b,
        logsUrl: linkAws(b.logsUrl, accesso),
        altrove: (b.altrove ?? []).map((l) => ({ ...l, url: linkAws(l.url, accesso) })),
      })
      try {
        const { builds, noProjects } = await listDeploys(
          { profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, region: a.region },
          { ore },
        )
        out[key] = { label: a.label ?? key, color: a.color ?? null, builds: (builds ?? []).map(viaAccesso), noProjects: !!noProjects }
      } catch (err) {
        out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t) }
      }
    }),
  )
  // Cloudflare: se c'è un token (env o wrangler), aggiungi i deploy dei Worker come sezione a parte.
  // Nessun token → cloudflareDeploysAccount ritorna null e la sezione non compare.
  try {
    const cf = await cloudflareDeploysAccount()
    if (cf) out.cloudflare = cf
  } catch (err) {
    out.cloudflare = { label: 'Cloudflare', color: '#f6821f', provider: 'cloudflare', error: err.message }
  }
  return out
}

app.get('/api/deploys', async (req, res) => {
  try {
    if (isDemo) return res.json(demoDeploys())
    const { value, at } = await deploysCached(req.query.lang, entroLimiti('deploys', req.query.ore), { fresh: req.query.fresh === '1' })
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// «La mia modifica è già in produzione?». Riusa /api/deploys (stesso giro AWS, nessuna chiamata in
// più) e mette staging e produzione AFFIANCATI per servizio, più la coda del non rilasciato.
// `?format=testo` risponde in testo piatto: serve al terminale (`curl`) e a una skill, che con il JSON
// dovrebbero rifare a mano l'unica cosa che questa vista sa fare.
app.get('/api/rilasci', async (req, res) => {
  try {
    const perAccount = isDemo ? demoDeploys() : (await deploysCached(req.query.lang)).value
    const righe = tabellaRilasci(perAccount)
    if (req.query.format === 'testo') return res.type('text/plain').send(testoRilasci(righe))
    res.json({ righe, daRilasciare: daRilasciare(righe) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// «Cosa aspetta la produzione?»: per repository, i commit del ramo di staging che quello di produzione
// non ha, da quanto, di chi, con quali ticket, e i rami non usciti nel loro ambiente (server/attesa.js).
// È lo stesso dato del messaggio del mattino, ma con anche i repository allineati. Dieci minuti di cache:
// ogni giro costa qualche decina di richieste GitHub, e il dato cambia a ogni merge, non a ogni secondo.
const attesaMemo = swrMemo({
  ttlMs: 10 * 60_000,
  onError: (err, key) => log.error('attesa: rinfresco in background fallito', { key, err: err.message }),
})
// La stessa cache serve la pagina e le righe di produzione del quadro (vedi `datiQuadro`).
function attesaCached() {
  const cfg = attesaConfig()
  return attesaMemo('attesa', async () =>
    calcolaAttesa(
      repoDaGuardare((await deploysCached('it')).value, { extra: cfg.extra, esclusi: cfg.esclusi, org: githubTempi.org }),
      githubTempi,
      cfg,
    ),
  )
}
app.get('/api/attesa', async (req, res) => {
  try {
    if (!githubTempi) return res.status(503).json({ error: 'GitHub App non configurata: senza, i rami non si confrontano' })
    const { value: righe, at } = await attesaCached()
    if (req.query.format === 'testo') return conEta(res, at).type('text/plain').send(testoAttesa(righe))
    conEta(res, at).json({ righe })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// I tempi dei deploy per servizio (CI, coda, build, deploy) e la salute del canale di rilascio, vedi
// server/tempiDeploy.js. Le build sono quelle di /api/deploys SENZA finestra (le ultime per progetto,
// stesso giro AWS); i run GitHub servono solo alla colonna CI e al lead time, e arrivano dalla stessa
// GitHub App del quadro. Senza App, o con GitHub che non risponde, la colonna resta vuota e lo si dice
// in `ciNota`: il resto della tabella non dipende da GitHub.
const githubTempi = nuovoGithub(githubConfig())
// I job letti per giro, al massimo: su 90 giorni i run sono centinaia, e la prima apertura li
// chiederebbe tutti insieme. Quelli dei run finiti restano in memoria, quindi i giri dopo continuano da
// dove si era arrivati e in pochi giri la memoria è completa. Sotto la riserva di richieste dell'ora
// (vedi `jobsDi`) si smette prima.
const JOB_PER_GIRO = Number(process.env.DADAGUARD_TEMPI_JOB_PER_GIRO) || 150
const tempiMemo = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_TEMPI_TTL_MS) || 5 * 60_000,
  onError: (err, key) => log.error('tempi deploy: rinfresco in background fallito', { key, err: err.message }),
})

// I run GitHub dei repository delle build, e i job di quelli abbinati a una build riuscita. Non lancia:
// GitHub che non risponde vuol dire CI e attesa vuote, detto in `ciNota`, non una pagina rotta.
async function leggiGithub(perAccount) {
  if (!githubTempi) return { runs: null, jobs: null, ciNota: 'senza-app' }
  const runs = new Map()
  const nonLetti = []
  await Promise.all(
    repoDelleBuild(perAccount, { org: githubTempi.org }).map(async (r) => {
      try {
        runs.set(`${r.owner}/${r.repo}`.toLowerCase(), await githubTempi.runDi(r, { da: r.da }))
      } catch (err) {
        nonLetti.push(`${r.owner}/${r.repo}`)
        log.warn('tempi deploy: run GitHub non letti, CI vuota per il repository', { repo: `${r.owner}/${r.repo}`, err: err.message })
      }
    }),
  )
  // Prima i run già in memoria (gratis), poi i nuovi dal più recente: col tetto, restano senza job i
  // più vecchi, che sono anche quelli che pesano meno su «com'è adesso».
  const jobs = new Map()
  const daLeggere = runDaLeggere(perAccount, runs, githubTempi.rami).sort((a, b) => b.id - a.id)
  let letti = 0
  let incompleti = false
  for (const r of daLeggere) {
    const gia = githubTempi.mem.jobs.get(r.id)
    if (gia) {
      jobs.set(r.id, gia)
      continue
    }
    if (letti >= JOB_PER_GIRO) {
      incompleti = true
      continue
    }
    letti++
    try {
      jobs.set(r.id, await githubTempi.jobsDi(r))
    } catch (err) {
      incompleti = true
      if (err.riserva) break
      log.warn('tempi deploy: job GitHub non letti, CI senza attese', { repo: `${r.owner}/${r.repo}`, run: r.id, err: err.message })
    }
  }
  const ciNota = nonLetti.length ? 'parziale' : incompleti ? 'job-in-arrivo' : null
  return { runs, jobs, rami: githubTempi.rami, ciNota, nonLetti }
}

async function leggiTempi(lang) {
  const perAccount = (await deploysCached(lang)).value
  const { runs, jobs, rami, ciNota, nonLetti } = await leggiGithub(perAccount)
  return { righe: tempiPerServizio(perAccount, { runs, jobs, rami }), ciNota, nonLetti }
}

// Nel demo lo storico finto di 30 giorni (con run e job), cosi' /metrics e la dashboard Grafana hanno
// anche CI, attesa e push -> live.
const demoTempi = () => {
  const { perAccount, ...gh } = demoStoricoDeploy(30)
  return { righe: tempiPerServizio(perAccount, gh), ciNota: null }
}
const tempiCached = (lang) => (isDemo ? Promise.resolve({ value: demoTempi(), at: null }) : tempiMemo(`tempi:${lang ?? ''}`, () => leggiTempi(lang)))

app.get('/api/deploys/tempi', async (req, res) => {
  try {
    const { value, at } = await tempiCached(req.query.lang)
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Lo storico per la dashboard dei tempi: un punto per build negli ultimi 7, 30 o 90 giorni, più la
// tabella per servizio sulla stessa finestra. Le serie le fa la pagina (shared/tempiSerie.js), così
// cambiare servizio o ambiente non rifà il giro. Dieci minuti di cache: è uno storico, e un giro a
// 90 giorni legge qualche migliaio di build.
const GIORNI_STORICO = [7, 30, 90]
const storicoMemo = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_STORICO_TTL_MS) || 10 * 60_000,
  onError: (err, key) => log.error('storico deploy: rinfresco in background fallito', { key, err: err.message }),
})

async function leggiStorico(giorni, lang) {
  const t = makeT(lang)
  const { accounts } = await resolveServices()
  const perAccount = {}
  await Promise.all(
    Object.entries(accounts).map(async ([key, a]) => {
      if (!isQueryable(a)) return
      try {
        const { builds } = await storicoBuilds({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, region: a.region }, { giorni })
        perAccount[key] = { label: a.label ?? key, builds }
      } catch (err) {
        perAccount[key] = { label: a.label ?? key, error: cleanAwsReason(err, t), builds: [] }
      }
    }),
  )
  const { runs, jobs, rami, ciNota, nonLetti } = await leggiGithub(perAccount)
  return {
    giorni,
    punti: puntiBuild(perAccount, { runs, jobs, rami }),
    righe: tempiPerServizio(perAccount, { runs, jobs, rami }),
    account: Object.fromEntries(Object.entries(perAccount).map(([k, v]) => [k, { label: v.label, ...(v.error ? { error: v.error } : {}) }])),
    ciNota,
    nonLetti,
  }
}

app.get('/api/deploys/storico', async (req, res) => {
  try {
    const giorni = GIORNI_STORICO.includes(Number(req.query.giorni)) ? Number(req.query.giorni) : 30
    if (isDemo) {
      const { perAccount, ...gh } = demoStoricoDeploy(giorni)
      return res.json({ giorni, punti: puntiBuild(perAccount, gh), righe: tempiPerServizio(perAccount, gh), account: Object.fromEntries(Object.entries(perAccount).map(([k, v]) => [k, { label: v.label }])), ciNota: null })
    }
    // La chiave non porta la lingua: cambia solo il testo degli errori di un account, e un giro a 30
    // giorni su un'organizzazione con qualche migliaio di build costa minuti a cache fredda.
    // Una cache per lingua li farebbe pagare due volte, e la scaldata all'avvio ne copre una sola.
    const { value, at } = await storicoMemo(`storico:${giorni}`, () => leggiStorico(giorni, req.query.lang))
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// L'andamento dei servizi web: tempo di risposta ed errori nel tempo, dalle metriche degli ALB (vedi
// server/andamentoServizi.js, col conto di quanto costa). Due cache perche' due ritmi: sulle 24 ore
// cinque minuti (una fascia e' di cinque minuti, rileggere prima non aggiunge un punto), su 7 e 30
// giorni mezz'ora (le fasce sono di ore). `?account=a,b` restringe PRIMA del tetto dei servizi, cosi'
// chi sceglie un ambiente in alto vede tutti i suoi e non i primi trenta di tutti.
const andamentoBreve = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_ANDAMENTO_TTL_MS) || 5 * 60_000,
  onError: (err, key) => log.error('andamento servizi: rinfresco in background fallito', { key, err: err.message }),
})
const andamentoLungo = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_ANDAMENTO_LUNGO_TTL_MS) || 30 * 60_000,
  onError: (err, key) => log.error('andamento servizi: rinfresco in background fallito', { key, err: err.message }),
})

const andamentoCached = (ore, conti, t) =>
  (ore === 24 ? andamentoBreve : andamentoLungo)(`andamento:${ore}:${conti.join(',')}`, async () => {
    const { accounts, services } = await resolveServices()
    return andamentoServizi({ services, accounts, ore, conti, errore: (err) => cleanAwsReason(err, t) })
  })

app.get('/api/servizi/andamento', async (req, res) => {
  try {
    const ore = oreAndamento(req.query.ore)
    const conti = String(req.query.account ?? '').split(',').map((s) => s.trim()).filter(Boolean).sort()
    if (isDemo) return res.json(payloadAndamento(demoAndamentoServizi(ore, Date.now(), conti)))
    const { value, at } = await andamentoCached(ore, conti, makeT(req.query.lang))
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Le metriche di UN servizio per la sua pagina (server/metricheServizio.js, col conto di quanto costa).
// Sull'ultima ora un minuto di cache, sul resto cinque: una fascia e' di cinque minuti o piu'.
const metricheBrevi = swrMemo({ ttlMs: 60_000, onError: (err, key) => log.error('metriche servizio: rinfresco fallito', { key, err: err.message }) })
const metricheLunghe = swrMemo({ ttlMs: 5 * 60_000, onError: (err, key) => log.error('metriche servizio: rinfresco fallito', { key, err: err.message }) })

app.get('/api/servizio/metriche', async (req, res) => {
  const t = makeT(req.query.lang)
  try {
    const ore = oreServizio(req.query.ore)
    if (isDemo) return res.json(demoMetricheServizio(req.query.service, req.query.account, ore))
    const { accounts, services } = await resolveServices()
    const svc = findService(services, req.query)
    if (!svc) return res.status(404).json({ error: 'servizio non trovato' })
    const memo = ore === 1 ? metricheBrevi : metricheLunghe
    const { value, at } = await memo(chiaveMetriche(svc, ore), () => metricheServizio(svc, accounts, { ore, t }))
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: cleanAwsReason(err, t) })
  }
})

// Le due letture che il quadro unisce: i deploy (CodeBuild, dalla stessa cache della pagina) e cosa
// gira davvero, letto col lettore leggero (server/quadroStato.js) e NON con lo stato completo della
// dashboard, che legge metriche CloudWatch a pagamento e rifatto ogni 15 secondi costerebbe migliaia
// di dollari al mese. Sono tutte API gratuite.
// Con l'attesa (i commit di staging che la produzione non ha, vedi server/attesa.js) quando c'è la
// GitHub App. Non ferma mai il giro: un compare che non risponde vuol dire righe senza conto.
async function datiQuadro() {
  const leggiAttesa = githubTempi
    ? attesaCached()
        .then((r) => r.value)
        .catch((err) => (log.warn('quadro: attesa non letta, righe di produzione senza conto', { err: err.message }), null))
    : null
  const [deploys, servizi, attesa] = await Promise.all([deploysCached('it').then((r) => r.value), statoLeggero(), leggiAttesa])
  return { deploys, servizi, attesa }
}

// La lettura del canvas delle corse in Slack (vedi notify/corse.js): TUTTI i cron, non i primi 40 della
// pagina, ma a buon mercato. Il conto, per un giro:
//   · i cron sono ~75. Ognuno acceso costa sui log una `DescribeLogStreams` più una `FilterLogEvents`
//     (una Lambda con finestra corta salta la prima; un ECS cerca gli errori solo nell'ULTIMA corsa,
//     `scan: 1`, invece che nelle ultime 4). La task definition (1 h) e i task del cluster (30 s) sono
//     già in cache in runs.js, e gli schedule in crons.js. Uno spento non costa niente
//   · due corse per cron (`limit: 2`) e non sei: basta a dire com'è finita l'ultima e se ce n'è una in
//     corso, ed è quello che decide lo stato (`statoCron`). Per una Lambda la finestra letta si accorcia
//     di conseguenza (`windowForRuns`: cadenza × 3 invece che × 7)
//   · quindi ~150 chiamate a CloudWatch Logs ogni 5 minuti, mezza al secondo in media, e nessuna metrica
//     (quelle si pagano, vedi quadroStato.js). Concorrenza 3 e non 6: un giro dura qualche decina di
//     secondi in più ma resta sotto metà della quota (~10 richieste al secondo per account), e la pagina
//     aperta da qualcuno nello stesso momento non rallenta
// La cache è la stessa della pagina (runsOverview.js) con una chiave sua: il giro del canvas non sposta
// quello che la pagina vede. `fresh` perché la cache consegnerebbe il giro di 5 minuti prima.
// La finestra è quella della pagina (`finestre.conf`), così «non è partito» vuol dire la stessa cosa.
async function datiCorse() {
  const { accounts } = await resolveServices()
  const overview = await runsOverview(accounts, {
    minutes: entroLimiti('runs') * 60,
    limit: 2,
    max: Infinity,
    scan: 1,
    concorrenza: 3,
    fresh: true,
    prefect: false,
    // In inglese come il resto del canale: gli errori di lettura finiscono nel canvas delle corse.
    t: makeT('en'),
  })
  const etichette = Object.fromEntries(Object.entries(accounts ?? {}).map(([k, a]) => [k, a?.label ?? k]))
  return { overview, etichette }
}

// Il quadro dei deploy per Slack (vedi notify/quadro.js), SENZA mandarlo: lo stesso canvas che il giro
// riscriverebbe nel canale. Serve a provarlo prima di dargli un token, e a capire cosa dice il quadro
// quando in canale sembra strano. `?format=markdown` lo dà com'è, da leggere in terminale.
app.get('/api/quadro', async (req, res) => {
  try {
    const dati = isDemo ? { deploys: demoDeploys(), servizi: demoStatus('it').services ?? [] } : await datiQuadro()
    const cfg = quadroConfig()
    const q = quadro({ ...dati, persone: isDemo ? null : (loadConfig().people ?? null) }, cfg.ambienti)
    const canvas = Object.fromEntries(canvasDaScrivere(q, cfg).map((c) => [c.chiave, c]))
    if (req.query.format === 'markdown')
      return res.type('text/markdown').send(Object.values(canvas).map((c) => `# ${c.titolo}\n\n${c.markdown}`).join('\n\n---\n\n'))
    // Le righe che la Slack List di ogni area avrebbe, accanto ai canvas. `tieni` è un Set, che in JSON
    // diventerebbe `{}`: si manda come elenco.
    const liste = cfg.liste ? Object.fromEntries(listeDaScrivere(q, cfg).map((l) => [l.chiave, { ...l, tieni: [...l.tieni] }])) : {}
    res.json({ quadro: q, canvas, liste })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Free Tier: uso vs limite mensile (es. CodeBuild 100 build-min). Dato org-wide → una sola chiamata
// dal payer (identità `org` del config, o catena di default se Dadaguard gira nel payer). On-demand.
app.get('/api/freetier', async (req, res) => {
  if (isDemo) return res.json(demoFreeTier())
  const t = makeT(req.query.lang)
  try {
    const { value, at, stale } = await freeTierCached()
    conEta(res, at, stale).json(value)
  } catch (err) {
    // errore leggibile in-body (200), come le card per-account: la pagina mostra il motivo, non "HTTP 500"
    res.json({ items: [], error: cleanAwsReason(err, t) })
  }
})

// Budget AWS per account + anomalie di costo org-wide: se la spesa è dentro o fuori da quello che
// avevamo deciso, e cosa è cambiato di colpo. On-demand, read-only, cachato (dati che AWS aggiorna
// poche volte al giorno).
// I riassunti che la home chiede a ogni apertura e che a cache scaduta costavano da due a cinque secondi. Come
// lo stato: a scadenza si consegna il giro vecchio con la sua eta' e si rinfresca dietro (util/swr.js). I TTL
// sono quelli di prima, dichiarati nei due moduli.
const riassuntiMemo = (ttlMs, nome, incompleto) => swrMemo({ ttlMs, incompleto, aspettaDopoErrore: true, onError: (err, key) => log.error(`${nome}: rinfresco in background fallito`, { key, err: err.message }) })
// Le letture che le pagine Soldi, «Quanto si usa», Limiti e «Da chiudere» facevano mentre uno aspettava: da uno a dieci
// secondi a ogni apertura. Stessa regola delle altre: a scadenza il giro vecchio, con la sua eta', e uno nuovo dietro.
// Un giro con dentro un account non letto vale poco (`incompleto`): l'errore non deve restare a guasto risolto.
// La chiave ha la lingua, perche' i motivi degli errori sono gia' tradotti; solo le lingue che ci sono.
const linguaDi = (req) => (req.query.lang === 'en' ? 'en' : 'it')
const conErrore = (righe) => Object.values(righe ?? {}).some((a) => a?.error)
const QUARTO_DORA = 15 * 60_000
const wasteMemo = riassuntiMemo(QUARTO_DORA, 'sprechi', conErrore)
const efficienzaMemo = riassuntiMemo(QUARTO_DORA, 'efficienza', (v) => conErrore(v?.accounts))
const quoteMemo = riassuntiMemo(QUARTO_DORA, 'quote', (v) => conErrore(v?.accounts) || (v?.accounts ?? []).some((a) => a.nonLette?.length))
const freeTierMemo = riassuntiMemo(QUARTO_DORA, 'free tier')
const sicurezzaMemo = riassuntiMemo(5 * 60_000, 'sicurezza', (v) => v?.unread?.length > 0)
const policyMemo = riassuntiMemo(10 * 60_000, 'policy IAM', (v) => conErrore(v?.accounts))

const wasteCached = (lang) =>
  wasteMemo(`waste:${lang}`, async () => {
    const t = makeT(lang)
    const out = {}
    await Promise.all(
      Object.entries(loadConfig().accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          out[key] = {
            label: a.label ?? key,
            color: a.color ?? null,
            ...(await findWaste({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, region: a.region, ignore: a.wasteIgnore })),
          }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t) }
        }
      }),
    )
    return out
  })
const efficienzaCached = (giorni, lang) => efficienzaMemo(`efficienza:${giorni}:${lang}`, () => efficienza({ accounts: loadConfig().accounts, giorni, t: makeT(lang) }))
const quoteCached = (lang) => quoteMemo(`quote:${lang}`, () => nearLimitQuotas(loadConfig().accounts, makeT(lang)))
const freeTierCached = () =>
  freeTierMemo('freetier', async () => {
    const { accounts, org, freeTierAccount } = loadConfig()
    // Il Free Tier è org-wide, leggibile dal payer. Priorità creds: account indicato da `freeTierAccount`
    // (es. il payer, con il suo profilo/roleArn) → identità `org` → catena di default (in cloud = task role).
    const acct = freeTierAccount ? accounts[freeTierAccount] : null
    const creds = acct
      ? { profile: acct.profile, roleArn: acct.roleArn, externalId: acct.externalId }
      : org
        ? { profile: org.profile, roleArn: org.callerRoleArn, externalId: org.externalId }
        : {}
    // `conto`: la pagina compone comando e link sulla strada d'accesso di quell'account.
    return { ...(await getFreeTierUsage(creds)), conto: freeTierAccount ?? null }
  })
const sicurezzaCached = (lang) =>
  sicurezzaMemo(`sicurezza:${lang}`, async () => {
    const { accounts, services } = await resolveServices()
    return collectFindings(accounts, services, lang)
  })
const policyCached = (lang) =>
  policyMemo(`policy:${lang}`, async () => {
    const { accounts } = await resolveServices()
    return listPolicies(accounts, makeT(lang))
  })
const budgetsMemo = riassuntiMemo(BUDGETS_TTL_MS, 'budget')
const wafMemo = riassuntiMemo(WAF_TTL_MS, 'waf')

const budgetsCached = (lang) =>
  budgetsMemo(`budgets:${lang}`, async () => {
    const t = makeT(lang)
    const { accounts } = await resolveServices()
    const { org } = loadConfig()
    // Le anomalie sono org-wide e si chiedono dal payer, come il Free Tier: identità `org`, o la
    // catena di default (in cloud = task role, che gira nel payer).
    const orgCreds = org ? { profile: org.profile, roleArn: org.callerRoleArn, externalId: org.externalId } : {}
    return budgetsOverview(accounts, { orgCreds, isQueryable, cleanReason: (err) => cleanAwsReason(err, t), lang })
  })
const wafCached = (hours) => wafMemo(`waf:${hours}`, () => wafOverview({ hours }))

app.get('/api/budgets', async (req, res) => {
  if (isDemo) return res.json(demoBudgets())
  const t = makeT(req.query.lang)
  try {
    // Solo le lingue che ci sono: la chiave della cache non la decide chi scrive l'indirizzo.
    const { value, at, stale } = await budgetsCached(linguaDi(req))
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.json({ accounts: {}, anomalies: [], error: cleanAwsReason(err, t) })
  }
})

// Topologia: dipendenze DEDOTTE dai segnali AWS (env Lambda, event source, security group),
// senza config. On-demand (apertura del drawer) → non rallenta la dashboard. Read-only; i valori
// delle env var sono usati solo per il match e non escono mai dal server.
const topologyMemo = swrMemo({
  ttlMs: 600_000,
  onError: (err, key) => log.error('topologia: rinfresco in background fallito', { key, err: err.message }),
})

const topologyCached = (deboli) =>
  topologyMemo(deboli ? 'topology' : 'topology:veloce', async () => {
    const { accounts, services } = await resolveServices()
    const topologia = await deduceTopology(services, accounts, { deboli })
    for (const g of raggruppaLetture(topologia.unread)) {
      log.warn('topologia: lettura non riuscita, possono mancare degli archi', { ...g, services: g.services.slice(0, 5), quanti: g.services.length })
    }
    return topologia
  })

app.get('/api/topology', async (req, res) => {
  try {
    if (isDemo) return res.json(demoTopology())
    // DUE GIRI, non uno. Misurato sulla flotta vera: env+eventi 12,9s · load balancer 10,1s · IAM 43,2s ·
    // security group 17,5s. Le ultime due valgono 60 secondi su 84 e producono SOLO archi tratteggiati
    // («questo ruolo ha il permesso su quello»): veri, ma non sono un flusso, e non vale un minuto di
    // attesa prima di vedere qualcosa. La pagina chiede prima il giro veloce e poi, se serve, quello
    // completo: che intanto riempie la sua cache.
    const deboli = req.query.deboli !== '0'
    // Dieci minuti: la topologia cambia con un apply Terraform, non col traffico. E a scadenza non si
    // aspetta: il giro veloce misurato da Cloudflare costa 9,6 secondi, e con la cache che bloccava li
    // pagava chiunque aprisse la pagina dopo dieci minuti di silenzio, cioè quasi tutti.
    const { value, at } = await topologyCached(deboli)
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// La rete (VPC, subnet, peering) cambia con un apply, come la topologia: stessa cache, che a scadenza
// consegna il giro vecchio. Prima non ne aveva, e ogni apertura della pagina rifaceva il giro intero.
const networkMemo = swrMemo({
  ttlMs: 600_000,
  onError: (err, key) => log.error('rete: rinfresco in background fallito', { key, err: err.message }),
})
const networkCached = () =>
  networkMemo('network', async () => {
    const { accounts, services } = await resolveServices()
    const rete = await networkTopology(services, accounts)
    for (const g of raggruppaLetture(rete.unread)) {
      log.warn('rete: lettura non riuscita', { ...g, services: g.services.slice(0, 5), quanti: g.services.length })
    }
    return rete
  })

app.get('/api/network', async (_req, res) => {
  try {
    if (isDemo) return res.json(demoNetwork())
    const { value, at } = await networkCached()
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// IAM policy explorer (read-only, on-demand): elenco policy customer-managed per account…
// Superficie "Accessi": chi entra dove (audit del cluster Teleport) e chi ha il dev-env indietro
// (heartbeat). Due letture di log, read-only, e nessun nome cablato: log group e account arrivano
// dalla sezione `teleport:` della config. Senza quella, la pagina lo dice invece di mostrare il vuoto.
// Cache breve: e' una vista che si guarda durante un guasto, dove due minuti di ritardo sono tanti.
// Le finestre dichiarate, per la UI: il controllo che sta in cima a ogni pagina prende da qui i
// gradini e il default, invece di avere il suo elenco. Un elenco ricopiato in quattordici pagine
// diventa quattordici elenchi diversi al primo che ne cambia uno, ed e' esattamente il difetto che
// il catalogo esiste per togliere: prima erano sedici numeri sparsi nei file del server.
app.get('/api/finestre', (_req, res) => {
  res.json({ finestre: elencoFinestre() })
})

app.get('/api/teleport', async (req, res) => {
  try {
    if (isDemo) return res.json(demoTeleport(Math.min(168, Math.max(1, Number(req.query.ore) || 24))))
    // La composizione sta in `server/accessi.js`, condivisa col watchdog: una regola che deve parlare
    // su Slack ha bisogno esattamente di questi numeri, e riscriverli la' sarebbe la seconda verita'.
    const { value, at, stale } = await leggiAccessi({ ore: req.query.ore })
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// La FLOTTA dei dev-env: una card per Mac, con i problemi in ordine di gravita' e l'azione che li
// risolve, e l'andamento di sette giorni per il pannello di dettaglio. La composizione sta in
// `server/flotta.js`; le letture sono le stesse della pagina Accessi (l'heartbeat, con la sua cache)
// piu' sette giorni di salute in una query sola, con due minuti di cache.
app.get('/api/flotta', async (_req, res) => {
  try {
    if (isDemo) return res.json(demoFlotta())
    const { value, at, stale } = await statoFlotta()
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// La MAPPA degli accessi: per ogni persona i team GitHub (e quindi i ruoli Teleport) e i permission
// set di Identity Center, in una riga sola. Tre letture in sola lettura, gia' concesse: audit del
// cluster, il parametro SSM che lo script del connector scrive, e Identity Center. La finestra e' piu'
// larga di quella della pagina Accessi (7 giorni di default) perche' qui la domanda non e' «cosa sta
// succedendo adesso» ma «chi ha cosa», e una persona che non entra da tre giorni deve comparire.
app.get('/api/accessi/mappa', async (req, res) => {
  try {
    if (isDemo) return res.json(demoMappaAccessi())
    res.json(await mappaAccessi({ ore: entroLimiti('accessi-mappa', req.query.ore) }))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.get('/api/iam/policies', async (req, res) => {
  try {
    if (isDemo) return res.json(demoIamPolicies())
    const { value, at, stale } = await policyCached(linguaDi(req))
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// …e il dettaglio di una policy: chi la usa (ruoli/utenti/gruppi) + a cosa dà accesso.
app.get('/api/iam/policy', async (req, res) => {
  try {
    if (isDemo) return res.json(demoIamPolicy(req.query.arn))
    const { accounts } = await resolveServices()
    res.json(await policyDetail(accounts, req.query.account, req.query.arn))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Vista "per risorsa": chi accede a una risorsa (match sull'ARN) e con quali azioni.
app.get('/api/iam/access', async (req, res) => {
  try {
    if (isDemo) return res.json(demoIamAccess(req.query.needle))
    const { accounts } = await resolveServices()
    const [byPolicy, viaSso] = await Promise.all([
      accessToResource(accounts, req.query.account, req.query.needle),
      ssoAccessToResource(accounts, req.query.needle).then(
        (voci) => ({ voci }),
        // Il portale non letto non e' «nessuno ci arriva»: la pagina lo deve poter dire.
        (err) => ({ voci: [], errore: err.message }),
      ),
    ])
    res.json({ needle: byPolicy.needle, matches: byPolicy.matches, ssoMatches: viaSso.voci, ssoErrore: viaSso.errore ?? null })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Vista "Accesso SSO": Identity Center → permission set → utenti/gruppi assegnati, per account.
// Assegnazioni e permission set cambiano a mano, di rado: dieci minuti di cache, che a scadenza consegna
// il giro vecchio. Senza, ogni apertura rileggeva Identity Center account per account.
const ssoMemo = swrMemo({
  ttlMs: 600_000,
  onError: (err, key) => log.error('accesso SSO: rinfresco in background fallito', { key, err: err.message }),
})
const ssoCached = () =>
  ssoMemo('sso', async () => {
    const { accounts } = await resolveServices()
    return ssoAccess(accounts)
  })

app.get('/api/iam/sso', async (_req, res) => {
  try {
    if (isDemo) return res.json(demoSsoAccess())
    const { value, at, stale } = await ssoCached()
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Findings di sicurezza/governance aggregati (superficie pubblica, scadenze, secret, igiene IAM…).
app.get('/api/security', async (req, res) => {
  try {
    if (isDemo) return res.json(demoSecurity(req.query.lang))
    const { value, at, stale } = await sicurezzaCached(linguaDi(req))
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// WAF Cloudflare: richieste FERMATE dal firewall nelle ultime ore, per zona e per regola. È traffico
// che non arriva ai servizi e che quindi non compare in nessun log applicativo: senza questa vista
// un blocco sbagliato si scopre solo quando qualcuno segnala a voce che "non funziona".
app.get('/api/waf', async (req, res) => {
  try {
    if (isDemo) return res.json(demoWaf())
    const hours = Math.min(Number(req.query.hours) || 24, 24 * 7)
    const { value: out, at, stale } = await wafCached(hours)
    // Nessun token Cloudflare → integrazione spenta, non un errore: la UI non mostra la sezione.
    conEta(res, at, stale).json(out ?? { disabled: true, zones: [] })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Log recenti di un servizio (on-demand, read-only): il "perché è rosso". Lambda/ECS o logGroup.
app.get('/api/logs', async (req, res) => {
  try {
    if (isDemo) return res.json(demoLogs({ ...req.query, errorsOnly: req.query.errorsOnly === 'true', skipHealth: req.query.skipHealth !== 'false', minutes: Number(req.query.minutes) || 60, limit: Number(req.query.limit) || 100 }))
    const { accounts, services } = await resolveServices()
    const svc = findService(services, req.query)
    if (!svc) return res.status(404).json({ error: 'servizio non trovato' })
    res.json(
      await recentLogs(svc, accounts, {
        errorsOnly: req.query.errorsOnly === 'true',
        // Log di UNA esecuzione: stream esatto + intervallo (vedi server/runs.js). Il pannello delle
        // esecuzioni li passa, quello dei log di servizio no e continua a leggere la finestra recente.
        stream: req.query.stream || null,
        from: req.query.from || null,
        to: req.query.to || null,
        // Health-check scartati per default: su un servizio HTTP sano sono ~90% del log e da soli
        // esaurirebbero il tetto di righe. Il pannello li rimette con un interruttore.
        skipHealth: req.query.skipHealth !== 'false',
        q: typeof req.query.q === 'string' ? req.query.q : null, // testo cercato, dentro la finestra
        task: req.query.task || null, // una sola istanza (task ECS) invece di tutte
        // La pagina legge a pezzi: le prime righe subito, le più vecchie dopo. Chi non lo chiede (`pezzi`)
        // riceve come sempre la risposta intera.
        prima: req.query.prima || null,
        tempoMs: req.query.pezzi === '1' ? 1000 : Infinity,
        // Numeri non numerici (`?minutes=abc`) tornano al default: passandoli avanti la finestra
        // diventa NaN e il pannello risponde "nessun evento", che è la bugia peggiore possibile qui.
        minutes: Number.isFinite(Number(req.query.minutes)) ? Number(req.query.minutes) : 60,
        limit: Number.isFinite(Number(req.query.limit)) ? Number(req.query.limit) : 100,
        t: makeT(req.query.lang),
      }),
    )
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ESECUZIONI dei cron: quali stanno girando adesso e com'è andata ognuna di quelle finite.
// Senza `cron` = vista d'insieme (poche run per cron); con `cron=<account>/<nome>` = storico profondo
// di quello. Read-only, TTL breve lato server (vedi runsOverview.js).
app.get('/api/runs', async (req, res) => {
  try {
    if (isDemo) return res.json(demoRuns(req.query.lang, req.query.cron))
    const { accounts } = await resolveServices()
    const num = (v, d, max) => (Number.isFinite(Number(v)) ? Math.min(Number(v), max) : d)
    const overview = await runsOverview(accounts, {
      // La finestra la dichiara `finestre.conf` come per tutti gli altri: qui c'era l'ennesima
      // coppia default/massimo scritta a mano, e due posti che decidono la stessa cosa sono il
      // modo in cui uno dei due resta indietro senza che nessuno se ne accorga.
      minutes: entroLimiti('runs', req.query.minutes ? Number(req.query.minutes) / 60 : undefined) * 60,
      limit: num(req.query.limit, req.query.cron ? 25 : 6, 50),
      only: req.query.cron || null,
      // Ricerca per nome fatta dal server, PRIMA del tetto dei cron letti: vedi scegliCron.
      q: typeof req.query.q === 'string' ? req.query.q : '',
      t: makeT(req.query.lang),
    })
    // `infra: true` sui cron della squadra infra (DADAGUARD_CORSE_INFRA): la pagina li mette in fondo,
    // in una sezione loro, come il canvas delle corse. Le squadre le conosce solo il server.
    // `?tag=<chiave>:<valore>` (anche più volte, in AND) tiene i soli cron con quei tag, e i menu dei
    // filtri hanno le chiavi di DADAGUARD_FILTER_TAGS (shared/tagFiltro.js). Il filtro sta DOPO la
    // cache: la stessa lettura serve tutte le combinazioni di filtri.
    const filtrata = conFiltriTag(overview, { filtri: filtriTag(req.query.tag), chiavi: chiaviFiltro() })
    conEta(res, overview.generatedAt).json(conDurataTipica(conInfra(filtrata, corseConfig())))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Lo STORICO dei cron per la vista «Andamento»: per cron e per fascia corse, fallite, saltate e durata,
// negli ultimi 7 o 30 giorni. Dalle metriche di Lambda e dagli stream dei job ECS, senza leggere una
// riga di log: il conto di cosa costa sta in testa a server/cronStorico.js. `tz` e' il fuso del
// browser, perche' le fasce cadano sulla mezzanotte di chi guarda; dieci minuti di cache.
app.get('/api/runs/storico', async (req, res) => {
  try {
    const giorni = giorniStorico(req.query.giorni)
    const tz = typeof req.query.tz === 'string' ? req.query.tz.slice(0, 64) : null
    if (isDemo) return res.json(demoStoricoCron(giorni, Date.now(), tz))
    const { accounts } = await resolveServices()
    const { value, at } = await storicoCron(accounts, { giorni, tz, t: makeT(req.query.lang), lang: req.query.lang === 'en' ? 'en' : 'it' })
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// I log di UNA esecuzione. Il log group lo risolve il server dal cron: il client passa solo QUALE run.
app.get('/api/runs/logs', async (req, res) => {
  const t0 = Date.now()
  try {
    if (isDemo) return res.json(demoRunLogs(req.query))
    // Sorgente orchestratore: i log non stanno su CloudWatch (quel job può girare fuori da AWS).
    if (req.query.source === 'prefect') {
      const out = await prefectRunLogs(req.query.run, {})
      return res.json(out ?? { notApplicable: true })
    }
    const { accounts } = await resolveServices()
    const { crons } = await listCrons(accounts, { t: makeT(req.query.lang) })
    const cron = crons.find((c) => c.key === req.query.cron)
    if (!cron) return res.status(404).json({ error: 'cron non trovato' })
    const a = accounts[cron.account] ?? {}
    const aws = { profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, region: cron.region ?? a.region }
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null)
    const out = await cronRunLogs(cron, aws, {
      runId: req.query.run || null,
      stream: req.query.stream || null,
      // Senza `from` si leggerebbe dall'epoca: la finestra di una run la conosce chi ha la riga, e
      // in mancanza si ricade sull'ultima ora: non su «tutto».
      from: num(req.query.from) ?? Date.now() - 3600_000,
      to: num(req.query.to),
      limit: num(req.query.limit) ?? 300,
      errorsOnly: req.query.errorsOnly === 'true',
      t: makeT(req.query.lang),
    })
    // Quanto costa leggere i log di una corsa, e dove: senza questa riga «il pannello è lento» non
    // aveva un numero (09/10/2026), e AWS da solo risponde in meno di un secondo.
    log.info('runs: log di una corsa', { cron: cron.key, ms: Date.now() - t0, righe: out.events?.length ?? 0 })
    res.json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Metriche per ISTANZA di un servizio ECS (una riga per task), on-demand e read-only.
app.get('/api/task-metrics', async (req, res) => {
  try {
    if (isDemo) return res.json(demoTaskMetrics())
    const { accounts, services } = await resolveServices()
    const svc = findService(services, req.query)
    if (!svc) return res.status(404).json({ error: 'servizio non trovato' })
    res.json(
      await taskMetrics(svc, accounts, {
        minutes: Number.isFinite(Number(req.query.minutes)) ? Number(req.query.minutes) : 15,
        t: makeT(req.query.lang),
      }),
    )
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Service Quotas vicine al limite, per account (on-demand, read-only).
app.get('/api/quotas', async (req, res) => {
  try {
    if (isDemo) return res.json(demoQuotas())
    const { value, at, stale } = await quoteCached(linguaDi(req))
    conEta(res, at, stale).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ── Storico (/api/history) ────────────────────────────────────────────────────────────────────────
// Le ultime ore a semaforo per ambiente, i KPI oggi contro ieri e la cronologia di oggi, ricostruiti
// da cio' che AWS conserva gia' (storia allarmi, eventi ECS, deploy gia' letti): nessuno stato nostro.
// I deploy arrivano dalla stessa cache di /api/deploys, allargata a 48 ore perche' il confronto con
// ieri ne ha bisogno. Cinque minuti di cache: lo storico non cambia a ogni refresh, e GetMetricData si
// paga a metrica.
// A scadenza NON si aspetta: la chiede il guscio dell'app, quindi ogni pagina, e con una cache che
// bloccava il giro intero lo pagava chiunque arrivasse dopo cinque minuti di silenzio.
const historyMemo = swrMemo({
  ttlMs: Number(process.env.DADAGUARD_HISTORY_TTL_MS) || 5 * 60_000,
  onError: (err, key) => log.error('storico: rinfresco in background fallito', { key, err: err.message }),
})
const historyCached = (ore, lang) =>
  historyMemo(`history:${ore}`, async () => {
    const [{ accounts, services }, deploys] = await Promise.all([resolveServices(), deploysCached(lang, 48).then((r) => r.value)])
    const queryable = Object.fromEntries(Object.entries(accounts).filter(([, a]) => isQueryable(a)))
    return storicoFlotta({ accounts: queryable, services, deploys, ore })
  })
app.get('/api/history', async (req, res) => {
  try {
    const ore = entroLimiti('history', req.query.ore)
    if (isDemo) return res.json(demoHistory(ore))
    const { value, at } = await historyCached(ore, req.query.lang)
    conEta(res, at).json(value)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})
// ── fine Storico ─────────────────────────────────────────────────────────────────────────────────

// Eventi recenti di un servizio (on-demand, read-only): ECS/RDS/ASG — il "perché" testuale.
app.get('/api/events', async (req, res) => {
  try {
    if (isDemo) return res.json(demoEvents(req.query))
    const { accounts, services } = await resolveServices()
    const svc = findService(services, req.query)
    if (!svc) return res.status(404).json({ error: 'servizio non trovato' })
    // Eventi operativi (ECS/RDS/ASG) + modifiche CloudTrail (la "causa"), in parallelo.
    const t = makeT(req.query.lang)
    // Le modifiche seguono la finestra della pagina, fino a una settimana.
    const ore = Math.min(168, Math.max(24, Number(req.query.ore) || 24))
    const [evt, chg] = await Promise.all([recentEvents(svc, accounts, { t }), recentChanges(svc, accounts, { t, hours: ore, limit: ore > 24 ? 60 : 30 })])
    res.json({ ...evt, changes: chg.changes ?? null, changesError: chg.error, changesParziali: chg.parziale || undefined })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// #6 drift COMPLETO (on-demand, esegue `terragrunt plan`). Job async.
app.get('/api/drift/layers', requireLocal('Drift completo'), (req, res) => {
  try {
    const { accounts } = loadConfig()
    const acct = accounts[req.query.account]
    if (!acct?.terraform?.repoDir) return res.json({ layers: [] })
    res.json({ layers: listLayers(acct.terraform.repoDir, acct.terraform.env || req.query.account) })
  } catch (err) {
    // readdirSync/listLayers può lanciare (permessi, path sparito): 500 JSON, non crash.
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/drift/run', requireLocal('Drift completo'), (req, res) => {
  try {
    const { accounts } = loadConfig()
    const acct = accounts[req.body?.account]
    if (!acct?.terraform?.repoDir)
      return res.status(400).json({ error: 'repoDir non configurato per questo account' })
    const jobId = startPlan({
      repoDir: acct.terraform.repoDir,
      env: acct.terraform.env || req.body.account,
      layer: req.body.layer,
    })
    res.json({ jobId })
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

app.get('/api/drift/job/:id', (req, res) => {
  const job = getJob(req.params.id)
  if (!job) return res.status(404).json({ error: 'job non trovato' })
  res.json(job)
})

// Watchlist = services.yaml. Scrive SOLO il config locale, mai su AWS.
app.post('/api/watchlist/add', requireLocal('Watchlist'), (req, res) => {
  try {
    const added = addServices(req.body?.entries ?? [])
    invalidateServicesCache() // watchlist cambiata → ricalcola la lista al prossimo giro
    res.json({ added })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/watchlist/remove', requireLocal('Watchlist'), (req, res) => {
  try {
    // L'identità intera della riga cliccata, non il nome nudo: due voci omonime in services.yaml
    // (una ECS e il suo ALB, la stessa ECS in due cluster) sono cancellazioni diverse.
    const removed = removeService({
      name: req.body?.name,
      account: req.body?.account,
      resourceId: req.body?.resourceId,
    })
    invalidateServicesCache()
    res.json({ removed })
  } catch (err) {
    // Bersaglio ambiguo: è una richiesta che non si può servire, non un guasto del server. 409, così
    // la dashboard mostra il perché invece di un "errore interno" su una scrittura non fatta.
    const ambiguo = /combacia con \d+ voci/.test(err.message)
    res.status(ambiguo ? 409 : 500).json({ error: err.message })
  }
})

// ===== INIZIO rotte metadati (rd-server-meta) =====
// Metadati per la UI nuova che non stanno dentro lo stato dei servizi: spesa del giorno e login
// falliti per il riepilogo della home. Blocco separato apposta: altre rotte si aggiungono accanto.

// Spesa giornaliera, 30 giorni per account. Cache di 6 ore: Cost Explorer costa 0,01 $ a chiamata e
// il dato si aggiorna poche volte al giorno, quindi rinfrescarlo piu' spesso pagherebbe lo stesso numero.
const SPESA_TTL = 6 * 60 * 60 * 1000
app.get('/api/meta/spesa-giornaliera', async (req, res) => {
  try {
    if (isDemo) return res.json(demoSpesaGiornaliera())
    const t = makeT(req.query.lang)
    const { accounts } = loadConfig()
    const out = {}
    await Promise.all(
      Object.entries(accounts).map(async ([key, a]) => {
        if (!isQueryable(a)) return
        try {
          const spesa = await cached(`spesa-giornaliera:${key}`, SPESA_TTL, () => spesaGiornaliera(a))
          out[key] = { label: a.label ?? key, color: a.color ?? null, ...spesa }
        } catch (err) {
          out[key] = { label: a.label ?? key, error: cleanAwsReason(err, t) }
        }
      }),
    )
    res.json(out)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Login falliti per il riepilogo: lo stesso payload della pagina Accessi (che ha la sua cache),
// ridotto a un conteggio. `loginFalliti: null` = audit non configurato o non letto.
app.get('/api/meta/login-falliti', async (req, res) => {
  try {
    const ore = Math.min(168, Math.max(1, Number(req.query.ore) || 24))
    if (isDemo) return res.json(riepilogoLogin(demoTeleport(ore)))
    res.json(riepilogoLogin(await statoAccessi({ ore, fresh: true })))
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})
// ===== FINE rotte metadati (rd-server-meta) =====

// Frontend buildato: in container/prod Express serve dist/ sulla STESSA porta delle API.
// In dev non esiste (ci pensa Vite su :5173), quindi questo blocco è inerte.
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
if (existsSync(DIST)) {
  // SPA: gli asset hashati (dist/assets/*) sono immutabili → cache lunga; index.html MAI in cache,
  // altrimenti dopo un deploy il browser tiene la HTML vecchia che punta al bundle JS vecchio.
  app.use(
    express.static(DIST, {
      setHeaders: (res, p) => {
        if (p.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
        else if (/[\\/]assets[\\/]/.test(p)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      },
    }),
  )
  // Un file che non c'e' piu' (la pagina aperta da ieri, dopo un rilascio) e' un 404, non la pagina: con
  // l'HTML al posto del codice il browser dava un errore incomprensibile e il pezzo restava bianco.
  app.get('/assets/*', (_req, res) => res.status(404).set('Cache-Control', 'no-store').end())
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(join(DIST, 'index.html'))
  }) // SPA fallback
}

// Bind esplicito su IPv4 0.0.0.0: in container il default di Node può fare bind su
// :: (IPv6) non-dual-stack → un sidecar che chiama 127.0.0.1 non raggiunge l'app.
const server = app.listen(PORT, '0.0.0.0', () => {
  log.info('dadaguard up', { port: Number(PORT), mode: MODE })
  // Watchdog: guarda la flotta a intervalli e avvisa su Slack quando qualcosa attraversa il confine
  // problema/non-problema. Parte solo se il webhook è configurato — senza, non fa nemmeno una
  // chiamata AWS. In demo non parte: non c'è niente di vero da sorvegliare.
  //
  // Tutto quello che scrive su Slack parte solo a task PRONTO (vedi util/pronto.js). Durante un
  // rilascio il task vecchio resta acceso finché il nuovo non è pronto, e in quei minuti due giri
  // verso Slack insieme vorrebbero dire avvisi e righe del quadro doppi: così la sovrapposizione
  // resta quella fra «pronto» e lo spegnimento del vecchio, come prima della readiness.
  pronto.quando().then(() => {
    if (isDemo) return
    startWatcher()
    // Gli allarmi CloudWatch nel momento in cui cambiano stato, coi log nel thread: partono solo con la
    // loro coda (vedi server/notify/allarmi.js).
    startAllarmi()
    // Il quadro dei deploy in Slack: parte solo con token di un'app e i canali. Legge la stessa cache
    // della pagina Deploy, quindi non aggiunge giri CodeBuild a quelli che la pagina fa già.
    startQuadro(datiQuadro)
    // Il canvas delle corse dei cron: spento finché non c'è `DADAGUARD_CORSE_CANALI` (vedi notify/corse.js).
    startCorse(datiCorse)
    // Cosa aspetta la produzione, una volta al mattino nei giorni feriali: spento finché non c'è
    // `DADAGUARD_ATTESA_CANALE` (vedi server/attesa.js).
    startAttesa(async () => (await deploysCached('it')).value, githubTempi)
  })
  // Scaldata della cache dello stato, in background: senza, il PRIMO che apre una pagina dopo un
  // rilascio paga il giro intero (fra 7,6 e 28,2 secondi misurati), e un rilascio succede a ogni merge
  // su main. Non blocca l'avvio: se fallisce lo dice e la prima richiesta ricalcola come prima.
  const statoScaldato = isDemo ? null : warmStatus().finally(() => pronto.fatto('status'))
  // Chi ha i permessi AWS che aprono Soldi e Accessi: letto subito, o il primo che entra lo aspetta.
  if (!isDemo) {
    const daAws = Object.values(loadConfig().permessi?.aws ?? {}).flat()
    if (daAws.length) conPermesso([...new Set(daAws)]).catch(() => {})
  }
  // Stessa ragione per le due pagine più care dopo lo stato, con le chiavi che la pagina chiede
  // all'apertura (finestra e numero di run di default). Scalate: tre giri insieme all'avvio si
  // contenderebbero la quota di CloudWatch Logs (~10 richieste al secondo per account) e il primo
  // arriverebbe più tardi di quanto arrivava da solo.
  if (!isDemo) {
    setTimeout(() => {
      resolveServices()
        .then(({ accounts }) => runsOverview(accounts, { minutes: entroLimiti('runs') * 60, limit: 6, t: makeT('it') }))
        .then(() => log.info('runs: cache scaldata'))
        .catch((err) => log.error('runs: scaldata iniziale fallita', { err: err.message }))
        .finally(() => pronto.fatto('runs'))
    }, 30_000).unref()
    setTimeout(() => {
      deploysCached('it', entroLimiti('deploys'))
        .then(() => log.info('deploy: cache scaldata'))
        .catch((err) => log.error('deploy: scaldata iniziale fallita', { err: err.message }))
    }, 60_000).unref()
    // Le altre viste che a cache fredda costano decine di secondi o minuti, IN FILA e non insieme: si
    // contendono le stesse quote di CloudWatch, e insieme arriverebbero tutte piu' tardi. In testa le due
    // che chiede ogni apertura (lo storico sta nel guscio, l'andamento dei cron nella home) e che per
    // questo tengono chiuso `/readyz`; dopo, quelle che si aprono a richiesta. Ogni passo finito, bene o
    // male, passa al successivo: un errore lo ritenta la prima richiesta, come prima. Le cache sono
    // stale-while-revalidate, quindi una volta piene restano calde: a scadenza consegnano il giro vecchio
    // e rinfrescano dietro.
    //
    // La fila parte quando lo stato è finito, cioè appena le quote si liberano. Se tarda, parte lo stesso dopo
    // 90 secondi: un account lento non deve tenere fredde tutte le pagine.
    const alPiuTardi = new Promise((resolve) => setTimeout(resolve, 90_000).unref())
    Promise.race([statoScaldato.catch(() => {}), alPiuTardi]).then(() =>
      scaldaInFila([
        ['storico', () => historyCached(entroLimiti('history'), 'it'), 'history'],
        ['andamento cron 7 giorni', () => scaldaCronStorico(7), 'cron-storico'],
        // La Mappa, e «chi ne soffre» accanto a un guasto: in coda alle altre, dopo un rilascio aspettava un minuto.
        ['topologia veloce', () => topologyCached(false)],
        // Quello che la home chiede oltre allo stato: i grafici, il WAF, i budget e la spesa dei 30 giorni.
        ['servizi web 24 ore', () => andamentoCached(24, [], makeT('it'))],
        ['waf', () => wafCached(24)],
        ['budget', () => budgetsCached('it')],
        ['spesa 30 giorni', scaldaSpesa],
        // Le pagine Soldi e Accessi: senza, il primo che le apre dopo un rilascio aspetta fino a dieci secondi.
        ['accessi ultima ora', () => leggiAccessi({ ore: 1 })],
        ['accessi 24 ore', () => leggiAccessi({ ore: 24 })],
        ['flotta', () => statoFlotta()],
        ['sicurezza', () => sicurezzaCached('it')],
        ['sprechi', () => wasteCached('it')],
        ['efficienza', () => efficienzaCached(30, 'it')],
        ['quote', () => quoteCached('it')],
        ['free tier', () => freeTierCached()],
        ['topologia completa', () => topologyCached(true)],
        ['policy IAM', () => policyCached('it')],
        ['storico deploy 7 giorni', () => storicoMemo('storico:7', () => leggiStorico(7, 'it'))],
        ['andamento cron 30 giorni', () => scaldaCronStorico(30)],
        ['rete', () => networkCached()],
        ['accesso SSO', () => ssoCached()],
        ['storico deploy 30 giorni', () => storicoMemo('storico:30', () => leggiStorico(30, 'it'))],
      ]),
    )
  }
})

// L'andamento dei cron ha il fuso nella chiave (le fasce partono dalla mezzanotte di chi guarda): si
// scalda quello del team, `DADAGUARD_FUSO` (default Europe/Rome). Chi guarda da un altro fuso paga il
// primo giro come prima.
const FUSO_SCALDATA = process.env.DADAGUARD_FUSO || 'Europe/Rome'
async function scaldaCronStorico(giorni) {
  const { accounts } = await resolveServices()
  return storicoCron(accounts, { giorni, tz: FUSO_SCALDATA, t: makeT('it'), lang: 'it' })
}

// Un account che non si legge non deve togliere agli altri la loro cache.
async function scaldaSpesa() {
  const conti = Object.entries(loadConfig().accounts).filter(([, a]) => isQueryable(a))
  const esiti = await Promise.allSettled(conti.map(([key, a]) => spesaGiorni(key, a, { giorni: 30, categoryName: COST_CATEGORY })))
  const caduto = esiti.find((e) => e.status === 'rejected')
  if (caduto) throw caduto.reason
}

async function scaldaInFila(passi) {
  for (const [nome, scalda, segnale] of passi) {
    const t0 = Date.now()
    try {
      await scalda()
      log.info(`${nome}: cache scaldata`, { ms: Date.now() - t0 })
    } catch (err) {
      log.error(`${nome}: scaldata iniziale fallita`, { err: err.message })
    } finally {
      if (segnale) pronto.fatto(segnale)
    }
  }
}

// Keep-alive SOPRA quello del proxy davanti. Il default di Node chiude una connessione inattiva dopo 5
// secondi; cloudflared (il sidecar che porta il traffico qui) la tiene buona per 90 e la riusa. Quando
// la riusa nell'istante in cui Node l'ha chiusa, riceve un reset e al browser arriva un 502 senza che
// l'app abbia mai visto la richiesta: «read: connection reset by peer» nei log di cloudflared, a
// processo vivo (09/10/2026, sul pannello dei log di una corsa). `headersTimeout` deve stare sopra
// `keepAliveTimeout`, sennò Node taglia la richiesta successiva mentre ne aspetta ancora gli header.
server.keepAliveTimeout = 120_000
server.headersTimeout = 125_000
