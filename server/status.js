import { loadConfig } from './config.js'
import { accountsSummary, accessoDi } from './accounts.js'
import { linkAws } from '../shared/accessoAws.js'
import { autoDiscoverServices, mergeServices, resourceId, qualifier } from './autodiscover.js'
import { resolveOrgAccounts } from './org.js'
import { discoverProfileAccounts } from './awsProfiles.js'
import { cloudflareWorkersStatus, CF_COLOR, shortId } from './cloudflare.js'
import { consoleUrl } from './console.js'
import { MODE, capabilities, autoDiscover, isLocal } from './mode.js'
import { makeT, fmtAgo } from './i18n.js'
import { mapLimit } from './util/pool.js'
import { log } from './log.js'
import { managedResources } from './terraform/state.js'
import { traceReset, traceReport } from './runtime/awsClient.js'
import { loadSecretsIndex } from './secrets/ssmIndex.js'
import * as liveness from './checks/liveness.js'
import * as version from './checks/version.js'
import * as runtime from './checks/runtime.js'
import * as drift from './checks/drift.js'
import * as secrets from './checks/secrets.js'
import * as security from './checks/security.js'
import * as alarms from './checks/alarms.js'
import * as backups from './checks/backups.js'
import { arricchisciServizio } from './meta/stato.js'
import { fetchMetaTags, tagsDelServizio, metaDaTags, CHIAVI } from './meta/tags.js'
import { budgetErrore, conteggiDaRuntime } from './meta/budget.js'
import { linkServizio } from './meta/link.js'

// Registro dei check attivi. Aggiungere un segnale = importare il modulo
// e aggiungerlo qui. Ogni modulo espone { key, run(service, ctx) }.
// run() può ritornare null se il segnale non si applica al servizio.
export const CHECKS = [liveness, version, runtime, drift, secrets, security, alarms, backups]

// Endpoint pubblico del servizio: l'ORIGINE dell'`healthUrl` dichiarato in config
// (https://api.x.com/health → https://api.x.com). È già in config (il check liveness lo usa) → zero
// chiamate extra. Nessun healthUrl (o URL malformato) → null: l'endpoint si mostra solo "dove possibile".
export function endpointFromHealth(healthUrl) {
  if (!healthUrl) return null
  try {
    return new URL(healthUrl).origin
  } catch {
    return null
  }
}

// Lookup nelle mappe di config indicizzate per NOME servizio (`urls`, `health`): cerca prima
// `<account>/<nome>` (per distinguere staging da prod a parità di nome), poi `<nome>` secco. Null se
// non mappato. Puro/testabile.
export function byServiceName(map, account, name) {
  if (!map || !name) return null
  return map[`${account}/${name}`] ?? map[name] ?? null
}

// Nome storico dello stesso lookup, usato per l'endpoint mostrato in card.
export const urlForService = byServiceName

// `expectedHealthy` ai servizi SCOPERTI, che non hanno un posto dove dichiararlo. Serve al caso del
// writer di un Postgres in replica: lo standby registrato risponde «non sono il primario», quindi resta
// `unhealthy` per costruzione e lo stato di regime e' 1 sano su 2. Il load balancer lo scopre la
// discovery, quindi senza questa mappa la config non arriverebbe mai al provider e il servizio suonerebbe
// giallo ogni giorno. Un valore dichiarato a mano sul servizio vince. Pura/testabile.
export function applyExpectedHealthy(services, expected) {
  if (!expected) return services
  return services.map((s) => {
    if (s.aws?.expectedHealthy != null) return s
    const n = byServiceName(expected, s.account, s.name)
    return Number.isFinite(n) && s.aws ? { ...s, aws: { ...s.aws, expectedHealthy: n } } : s
  })
}

// Aggancia la sonda HTTP ai servizi SCOPERTI, che non hanno modo di dichiarare `healthUrl`: la mappa
// `health` vale un URL intero oppure un path (`/health`) risolto sull'URL della mappa `urls`.
// Un `healthUrl` dichiarato a mano vince sempre. Path senza URL di base → nessuna sonda: meglio un
// segnale assente che uno inventato su un host indovinato. Puro/testabile.
export function applyHealthUrls(services, health, urls) {
  if (!health) return services
  return services.map((s) => {
    if (s.healthUrl) return s
    const probe = byServiceName(health, s.account, s.name)
    if (!probe) return s
    if (/^https?:\/\//i.test(probe)) return { ...s, healthUrl: probe }
    const base = byServiceName(urls, s.account, s.name)
    if (!base) return s
    try {
      return { ...s, healthUrl: new URL(probe, base).toString() }
    } catch {
      return s
    }
  })
}

const SEVERITY = { up: 0, idle: 1, disabled: 1, unknown: 1, degraded: 2, down: 3 }
// Quanti servizi controllare in parallelo PER ACCOUNT. La parola che mancava è «per account», e non è
// un dettaglio: le quote AWS sono per account e per regione (~10 richieste al secondo su CloudWatch
// Logs, simili altrove), quindi un tetto GLOBALE di 16 permetteva sedici chiamate tutte sullo stesso
// account, che sopra la quota non vanno più veloci: vengono messe in coda e ritentate con attesa
// crescente. Misurato su questa flotta: 78 servizi × 8 check con tetto globale 16 = 2 minuti e 51
// secondi per un giro.
//
// Con il tetto per account gli account restano paralleli fra loro (le loro quote sono separate) e
// dentro ognuno si resta sotto la soglia. Alzabile con DADAGUARD_CONCURRENCY senza ricompilare.
const CONCURRENCY = Number(process.env.DADAGUARD_CONCURRENCY) || 6

// A parità di gravità, quale segnale nominare per primo nel badge (dal più "urgente da guardare").
export const CAUSE_PRIORITY = ['liveness', 'runtime', 'alarms', 'security', 'secrets', 'drift', 'version', 'backups']
function causeRank(k) {
  const i = CAUSE_PRIORITY.indexOf(k)
  return i === -1 ? CAUSE_PRIORITY.length : i
}

// Semaforo del servizio + PERCHÉ: il check messo peggio determina il colore, e riportiamo QUALI
// check lo causano così il badge non dice solo "ATTENZIONE" ma cosa sta urlando (task giù,
// allarme, drift…). `cause` = il colpevole primario (per priorità), `causes` = tutti allo stesso
// livello. La causa ha senso solo per gli stati "problema"; up/idle/unknown non hanno colpevole.
export function computeOverall(checks) {
  const list = Object.values(checks)
  const overall = list.reduce((worst, c) => {
    const currentSeverity = SEVERITY[c.status] ?? 0
    const worstSeverity = SEVERITY[worst] ?? 0
    // Unknown must not be hidden by an equally severe idle/disabled signal. Without this tie-break,
    // the summary depended on CHECKS iteration order and could look idle while health was unverified.
    if (currentSeverity > worstSeverity || (currentSeverity === worstSeverity && c.status === 'unknown' && worst !== 'unknown')) {
      return c.status
    }
    return worst
  }, 'up')
  const causes =
    overall === 'degraded' || overall === 'down'
      ? list.filter((c) => c.status === overall).map((c) => c.key)
      : []
  const cause = [...causes].sort((a, b) => causeRank(a) - causeRank(b))[0] ?? null
  return { overall, cause, causes }
}

// Il semaforo COME LO VEDE SLACK, quando e' diverso da quello della card: un check che si dichiara
// `notificatoAltrove` (oggi solo `alarms`, quando ogni allarme che suona ha gia' un suo notifier via
// SNS) resta sulla dashboard ma non deve far partire un messaggio di Dadaguard, che sarebbe un doppione
// in ritardo. `null` quando non c'e' niente da togliere: il notificatore usa `overall` e `cause`.
export function overallPerNotifica(checks) {
  const restano = Object.entries(checks ?? {}).filter(([, c]) => !c?.notificatoAltrove)
  if (restano.length === Object.keys(checks ?? {}).length) return null
  const { overall, cause } = computeOverall(Object.fromEntries(restano))
  return { overall, cause }
}

// Scoperti + dichiarati: chi vince, campo per campo. I DICHIARATI vincono, perché sono intento
// umano — label, colore, e soprattutto `terraform.stateBucket`, che è ciò che alimenta i segnali di
// drift e di risorse non gestite. Prima la fusione era `{...dichiarati, ...scoperti}`, cioè l'account
// scoperto SOSTITUIVA in blocco quello dichiarato: nel momento in cui si accendeva la scoperta org,
// quei campi sparivano e i controlli di drift smettevano di funzionare senza dire niente — il tipo di
// guasto che si scopre settimane dopo, quando serve.
// Gli account scoperti che nessuno ha dichiarato entrano così come sono. Pura/testabile.
// Il profilo da scrivere nel comando suggerito: quello di chi LEGGE la dashboard, non quello con cui
// Dadaguard legge AWS. In cloud l'accesso e' un `roleArn` e `profile` non c'e': il comando usciva
// senza `--profile`, e sul Mac di chi lo incollava `aws` cadeva sul profilo `default`, vuoto
// («Unable to locate credentials», 12/10/2026). `cliProfile` e' il nome del profilo che hanno le
// persone; senza, vale `profile`, che in locale e' gia' il loro.
export function profiloPerComando(acct) {
  return acct?.cliProfile ?? acct?.profile ?? null
}

// Lo stesso account si riconosce dal NUMERO, non solo dalla chiave: l'org lo chiama col suo nome
// (`acme`), la config spesso con il ruolo (`management`). Unendo per chiave c'erano due account per lo
// stesso numero, e ogni build fallita, ogni costo e ogni allarme di quell'account si contavano due
// volte. Il dichiarato tiene la sua chiave e assorbe lo scoperto con lo stesso `accountId`.
export function mergeAccounts(discovered = {}, declared = {}) {
  const out = { ...discovered }
  for (const [key, dec] of Object.entries(declared ?? {})) {
    // Senza `accountId` il numero sta comunque nel `roleArn` (`arn:aws:iam::<numero>:role/…`).
    const id = dec?.accountId != null ? String(dec.accountId) : (/^arn:aws[\w-]*:iam::(\d{12}):/.exec(dec?.roleArn ?? '')?.[1] ?? null)
    const gemello = id
      ? Object.keys(discovered ?? {}).find((k) => k !== key && String(discovered[k]?.accountId) === id)
      : null
    if (gemello) delete out[gemello]
    out[key] = { ...(discovered?.[gemello ?? key] ?? {}), ...(gemello ? (discovered?.[key] ?? {}) : {}), ...dec }
  }
  return out
}

// Risolve la lista EFFETTIVA di account + servizi: config (+ org) e auto-discovery/merge.
// Condivisa tra getStatus e gli endpoint per-servizio (logs/events), così anche i servizi
// SCOPERTI (non in services.yaml) sono risolvibili per nome — altrimenti darebbero 404.
//
// Cache breve: la discovery gira su OGNI endpoint per-servizio (status, logs, events, topology,
// network) → senza cache sono molte chiamate AWS ripetute a ogni refresh (throttling "Rate
// exceeded"). Cachiamo solo QUALI servizi esistono (cambia di rado); i CHECK restano freschi, li
// rifà getStatus a ogni chiamata. Invalidata quando la watchlist viene modificata.
let _resolveCache = null
// La chiamata IN VOLO, non solo il risultato. Senza, due richieste che arrivano insieme, ed è il caso
// normale: la pagina chiede stato e topologia nello stesso istante, fanno DUE auto-discovery complete
// da quattro secondi l'una, perché la cache si popola solo alla fine. Nel log si vedevano coppie di
// «auto-discovery» a millisecondi di distanza, otto in due minuti. Chi arriva mentre il giro è già
// partito aspetta quello, invece di lanciarne un altro.
let _resolveInFlight = null
const RESOLVE_TTL_MS = Number(process.env.DADAGUARD_DISCOVERY_TTL_MS) || 300_000 // 5 min: la lista servizi cambia di rado
export function invalidateServicesCache() {
  _resolveCache = null
  _resolveInFlight = null
}

// Un servizio dalla lista risolta, per NOME + ACCOUNT. Il nome da solo non identifica niente:
// `backend` esiste in staging e in produzione, e i modelli Bedrock in entrambi — cercare per nome
// restituisce il primo che combacia, e le sue risposte (log, eventi) sono di un altro ambiente.
// Con l'account dichiarato e nessun servizio che combacia si torna null: un 404 è meglio dei log
// dell'ambiente sbagliato, che sembrano una risposta valida. Senza account (chiamata vecchia, o un
// nome unico) resta il primo che combacia: compatibilità con chi non passa il parametro.
// Con `resourceId` (l'identità della risorsa: account|tipo|cluster/arn/asg…) la scelta è ESATTA, ed è
// l'unica che distingue due risorse omonime dentro lo stesso account: un servizio ECS e il suo ALB, o
// la stessa ECS in due cluster. Senza, le loro risposte (log, eventi) sono quelle della prima che
// combacia, cioè di un'altra risorsa. Se l'identità arriva ma non combacia con niente si ripiega solo
// quando resta UN candidato (una risorsa ricreata ha un arn nuovo, e il pannello può avere in mano un
// payload di un minuto prima): con più omonimi si torna null, perché indovinare qui vuol dire mostrare
// i log di un altro servizio sotto il titolo di questo.
export function findService(services, { service, account, resourceId: rid } = {}) {
  const sameName = services.filter((s) => s.name === service)
  if (sameName.length === 0) return null
  const inAccount = account ? sameName.filter((s) => (s.account ?? '—') === account) : sameName
  if (rid) {
    const esatto = inAccount.find((s) => resourceId(s) === rid)
    if (esatto) return esatto
    return inAccount.length === 1 ? inAccount[0] : null
  }
  if (!account) return sameName[0]
  return inAccount[0] ?? null
}

// Scaduta la cache, la lista vecchia si consegna subito e la scoperta riparte dietro (come util/swr.js):
// prima ogni cinque minuti la richiesta che capitava allo scadere aspettava un'auto-discovery intera,
// ed era quella di chi apriva log, andamento o una corsa. Si aspetta solo la prima volta, quando non
// c'è niente da consegnare, o dopo `invalidateServicesCache` (la watchlist è cambiata davvero).
export async function resolveServices() {
  if (_resolveCache && Date.now() - _resolveCache.at < RESOLVE_TTL_MS) return _resolveCache.value
  if (!_resolveInFlight) {
    _resolveInFlight = _resolveServices().finally(() => {
      _resolveInFlight = null
    })
  }
  if (_resolveCache) {
    _resolveInFlight.catch((err) => log.error('auto-discovery: rinfresco in background fallito', { err: err.message }))
    return _resolveCache.value
  }
  return _resolveInFlight
}

async function _resolveServices() {
  const { accounts: declaredAccounts, services: declared, org, discoverAccounts, urls, health, expectedHealthy, people, soglie } = loadConfig()
  let accounts = declaredAccounts
  let services = declared

  // #8 AWS Organizations: enumera i membri (ListAccounts) e aggiungili agli account, ciascuno
  // col ruolo read-only assunto cross-account. Se fallisce, logga e prosegue con quelli espliciti.
  if (org) {
    try {
      accounts = mergeAccounts(await resolveOrgAccounts(org), accounts)
    } catch (err) {
      log.error('org: ListAccounts fallita', { err: err.message })
    }
  } else if (isLocal && discoverAccounts !== false) {
    // Zero-config account: in locale (senza `org`) scopri gli account dai profili SSO di `~/.aws/config`.
    // Additiva: i dichiarati vincono (mantengono label/color/region e "coprono" il loro id); i profili
    // restanti diventano account nuovi (es. `security`). Senza account reali dichiarati (path zero-config)
    // la discovery LI SOSTITUISCE al placeholder 'default'. Opt-out: `discoverAccounts: false`.
    try {
      const opts = discoverAccounts && typeof discoverAccounts === 'object' ? discoverAccounts : {}
      const fromProfiles = discoverProfileAccounts(opts)
      const declaredReal = Object.values(declaredAccounts ?? {}).filter((a) => a.accountId || a.profile || a.roleArn)
      if (Object.keys(fromProfiles).length) {
        if (declaredReal.length === 0) {
          accounts = fromProfiles
        } else {
          const declaredIds = new Set(declaredReal.map((a) => String(a.accountId)).filter(Boolean))
          const merged = { ...accounts }
          for (const [k, v] of Object.entries(fromProfiles)) {
            if (declaredIds.has(String(v.accountId)) || merged[k]) continue
            merged[k] = v
          }
          accounts = merged
        }
      }
    } catch (err) {
      log.error('discovery account da profili SSO fallita', { err: err.message })
    }
  }

  // Auto-discovery: nessun servizio dichiarato → scoprili dagli account (read-only, in memoria);
  // con watchlist presente e DADAGUARD_DISCOVER attivo, unisci gli scoperti ai dichiarati (i
  // dichiarati vincono e mantengono gli override).
  let discovered = null
  // Le letture NON riuscite durante la scoperta: vanno tenute e mostrate. `mergeServices` costruisce
  // un array nuovo, quindi non si possono lasciare attaccate alla lista — si prendono qui.
  let discoveryProblems = []
  if (services.length === 0) {
    const found = await autoDiscoverServices(accounts)
    discoveryProblems = found.problems ?? []
    services = found
    if (services.length) discovered = { count: services.length, accounts: Object.keys(accounts) }
  } else if (autoDiscover) {
    const before = services.length
    const found = await autoDiscoverServices(accounts)
    discoveryProblems = found.problems ?? []
    services = mergeServices(services, found)
    const added = services.length - before
    if (added > 0) discovered = { count: added, accounts: Object.keys(accounts) }
  }
  const value = {
    accounts,
    services: applyExpectedHealthy(applyHealthUrls(services, health, urls), expectedHealthy),
    discovered,
    discoveryProblems,
    urls,
    people,
    soglie,
  }
  _resolveCache = { at: Date.now(), value }
  return value
}

// Worker Cloudflare → result-servizio nella STESSA forma delle card AWS, ma i check (version+runtime)
// li costruiamo direttamente dai dati CF: NON passa per i check AWS (che assumono un contesto AWS).
export function cfServiceResult(w, t) {
  const checks = {}
  if (w.latest) {
    checks.version = {
      key: 'version',
      status: 'up',
      summary: `${shortId(w.latest.versionId || w.latest.id) ?? '—'} · ${fmtAgo(w.latest.createdOn, t)}`,
    }
  }
  if (w.analytics) {
    const { requests, errorPct, spark, cpuP99Ms } = w.analytics
    const status = requests === 0 ? 'idle' : errorPct >= 5 ? 'degraded' : 'up'
    const fmtN = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
    const err = errorPct >= 10 ? Math.round(errorPct) : errorPct.toFixed(1)
    let summary = t('cf.runtimeSummary', { req: fmtN(requests), err })
    if (cpuP99Ms != null) summary += ` · ${t('cf.cpuP99', { ms: Math.round(cpuP99Ms) })}`
    // Stat tile come per i servizi AWS: l'andamento orario viaggia DENTRO la metrica che descrive
    // (le richieste), non sciolto sotto la riga — dove il lettore lo attribuiva al numero sbagliato.
    const metrics = [{ label: t('m.requests'), value: fmtN(requests), spark: spark ?? [] }]
    metrics.push({ label: t('m.errPct'), value: `${err}%`, tone: errorPct >= 5 ? 'critical' : errorPct > 0 ? 'warning' : 'good' })
    if (cpuP99Ms != null) metrics.push({ label: t('m.cpuP99'), value: `${Math.round(cpuP99Ms)}ms` })
    checks.runtime = { key: 'runtime', status, summary, metrics, window: '24h' }
  }
  const { overall, cause, causes } = computeOverall(checks)
  return {
    name: w.name,
    // I Worker non passano dalla discovery AWS: la loro identità è l'id Cloudflare (o il nome, che
    // su un account Cloudflare è unico), nella stessa forma `account|tipo|id` degli altri.
    resourceId: `cloudflare|cloudflare-worker|${w.id ?? w.name}`,
    url: w.deployUrl ?? null, // endpoint pubblico del Worker (workers.dev / rotta) → link sulla card
    links: w.deployUrl ? { Cloudflare: w.deployUrl } : {},
    account: { key: 'cloudflare', label: 'Cloudflare', color: CF_COLOR },
    region: null,
    type: 'cloudflare-worker',
    description: null,
    managed: null,
    dependsOn: [],
    overall,
    cause,
    causes,
    checks,
  }
}

export async function getStatus(lang) {
  const t = makeT(lang) // lingua dei summary: passata dal FE via /api/status?lang=
  // Quanto ci mette Dadaguard a rispondere, e DOVE: la somma dei tempi per tipo di check (sommata su
  // tutti i servizi, quindi maggiore del tempo di parete perché girano in parallelo). Serve a chi
  // ottimizza per non tirare a indovinare — e a un monitor si addice sapere quanto ci mette lui.
  const timings = new Map()
  traceReset()
  const startedAt = performance.now()
  const resolvedAt0 = performance.now()
  const { accounts, services, discovered, discoveryProblems, urls, people, soglie } = await resolveServices()
  const resolveMs = performance.now() - resolvedAt0
  if (discovered) log.info('auto-discovery', discovered)

  // Pre-carica lo state Terraform per ogni account usato (una sola volta per richiesta),
  // così il drift non rilegge S3 per ogni servizio.
  const usedAccounts = [...new Set(services.map((s) => s.account).filter(Boolean))]
  const tfByAccount = {}
  await Promise.all(
    usedAccounts.map(async (k) => {
      const a = accounts[k]
      if (!a?.terraform?.stateBucket) return
      try {
        tfByAccount[k] = await managedResources({
          profile: a.profile,
          roleArn: a.roleArn,
          externalId: a.externalId,
          region: a.region,
          stateBucket: a.terraform.stateBucket,
        })
      } catch (err) {
        // Non nascondere: logga e marca l'errore (il drift dirà "unknown", non sparirà).
        log.error('state TF non leggibile', { account: k, err: err.message })
        tfByAccount[k] = {
          error: err.message,
          managed: { lambda: new Set(), ecs: new Set(), asg: new Set() },
          attrs: { lambda: {} },
          schedules: {},
        }
      }
    }),
  )

  // Pre-carica gli allarmi CloudWatch ATTIVI per account (una volta), così il check alarms
  // li correla senza una chiamata per servizio.
  const alarmsByAccount = {}
  await Promise.all(
    usedAccounts.map(async (k) => {
      const a = accounts[k]
      if (!a) return
      try {
        alarmsByAccount[k] = await alarms.fetchFiringAlarms({
          profile: a.profile,
          roleArn: a.roleArn,
          externalId: a.externalId,
          region: a.region,
        })
      } catch (err) {
        log.error('allarmi non leggibili', { account: k, err: err.message })
        // null = lettura tentata ma fallita; [] significa lettura riuscita senza allarmi.
        // Non confondere un errore IAM/API con «nessun allarme attivo».
        alarmsByAccount[k] = null
      }
    }),
  )

  // Pre-carica l'indice dei secret per account (una volta): elenca /acme/<env>/ e conta i parametri
  // per componente → il check "secrets" mappa da sé ogni servizio scoperto sulla convenzione
  // /acme/<env>/<servizio>, SENZA dichiarare ssm.path a mano e senza una chiamata per servizio.
  // Solo NOMI (WithDecryption=false → niente kms:Decrypt).
  const secretsByAccount = {}
  await Promise.all(
    usedAccounts.map(async (k) => {
      const a = accounts[k]
      if (!a) return
      const env = a.env ?? a.terraform?.env ?? k // convenzione: la chiave account È l'ambiente (staging/production)
      try {
        secretsByAccount[k] = await loadSecretsIndex({
          profile: a.profile,
          roleArn: a.roleArn,
          externalId: a.externalId,
          region: a.region,
          env,
        })
      } catch (err) {
        // null = "non ho potuto guardare" (≠ zero secret): il check resta muto, non inventa.
        log.error('indice secret non leggibile', { account: k, err: err.message })
        secretsByAccount[k] = null
      }
    }),
  )

  // Pre-carica i tag `dadaguard:*` per account (team, canale, runbook, SLO): quattro chiamate per
  // account invece di una per servizio. Fallita = nessun tag, non un errore del servizio: sono
  // metadati, e un permesso mancante non deve colorare niente di rosso.
  const tagsByAccount = {}
  await Promise.all(
    usedAccounts.map(async (k) => {
      const a = accounts[k]
      if (!a) return
      try {
        tagsByAccount[k] = await fetchMetaTags({ profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, region: a.region })
      } catch (err) {
        log.error('tag dadaguard non leggibili', { account: k, err: err.message })
        tagsByAccount[k] = null
      }
    }),
  )
  const cfgAccesso = loadConfig()
  const posthog = cfgAccesso.posthog ?? null

  // Un servizio alla volta per slot, e gli slot sono PER ACCOUNT: gli account vanno in parallelo fra
  // loro (quote separate), dentro ognuno si resta sotto la sua quota.
  const perAccount = new Map()
  for (const s of services) {
    const k = s.account ?? '__none__'
    if (!perAccount.has(k)) perAccount.set(k, [])
    perAccount.get(k).push(s)
  }
  const controlla = async (service) => {
      const acct = service.account ? accounts[service.account] : null
      const ctx = {
        profile: acct?.profile,
        roleArn: acct?.roleArn,
        externalId: acct?.externalId,
        region: acct?.region,
        tf: service.account ? tfByAccount[service.account] : null,
        alarms: service.account ? alarmsByAccount[service.account] : undefined,
        env: acct ? (acct.env ?? acct.terraform?.env ?? service.account) : undefined,
        secretsIndex: service.account ? secretsByAccount[service.account] : undefined,
        people, // alias delle persone: due identità git della stessa persona = un nome solo
        soglie, // soglie per tipo di risorsa dichiarate in config (vedi server/config.js)
        t, // traduttore dei summary (i check lo usano per parlare nella lingua scelta)
      }

      const checkResults = (
        await Promise.all(
          CHECKS.map(async (c) => {
            const t0 = performance.now()
            try {
              return await c.run(service, ctx)
            } finally {
              timings.set(c.key, (timings.get(c.key) ?? 0) + (performance.now() - t0))
            }
          }),
        )
      ).filter(Boolean)
      const checks = Object.fromEntries(checkResults.map((r) => [r.key, r]))

      const accesso = accessoDi(acct, cfgAccesso)
      const cu = linkAws(consoleUrl(service, acct?.region), accesso) // #5 deep-link alla risorsa AWS esatta (region dal servizio o, in fallback, dall'account)
      // Endpoint pubblico del servizio (link sulla card), in ordine di precedenza:
      //  1. mappa `urls` in config per nome (vince sempre: intento umano, dominio Cloudflare "vero");
      //  2. `url` dichiarato sulla singola entry di config;
      //  3. dominio ricavato dal check runtime (CloudFront / ALB / ECS→ALB, dalle chiamate già fatte);
      //  4. origine dell'healthUrl. Nessuna → niente endpoint.
      const endpoint =
        urlForService(urls, service.account, service.name) ?? service.url ?? checks.runtime?.url ?? endpointFromHealth(service.healthUrl)
      const { overall, cause, causes } = computeOverall(checks)
      const perNotifica = overallPerNotifica(checks)
      const region = service.aws?.region ?? acct?.region ?? null
      const meta = metaDaTags(service.account ? tagsDelServizio(service.aws, tagsByAccount[service.account]) : null)
      const conteggi = conteggiDaRuntime(checks.runtime)
      return arricchisciServizio({
        ...meta,
        budgetErrore: meta.slo && conteggi ? budgetErrore({ slo: meta.slo, ...conteggi }) : null,
        altrove: linkServizio({ aws: service.aws, region, posthog, servizioPosthog: meta.posthog }).map((l) => ({ ...l, url: linkAws(l.url, accesso) })),
        name: service.name,
        // Identità della RISORSA (account|tipo|cluster/arn/asg…), non del nome: due servizi ECS
        // omonimi in cluster diversi dello stesso account e della stessa region si distinguono solo
        // per il cluster, e senza questo campo la UI non ha niente con cui separarli (le sue righe
        // finiscono con la stessa chiave, e chiavi uguali lasciano righe fantasma). `null` per un
        // servizio dichiarato a mano senza identificatori: la UI ha il suo ripiego.
        resourceId: resourceId(service),
        // Il pezzo di identità LEGGIBILE (il cluster di una ECS, il gruppo di autoscaling, la coda di
        // un arn): la UI lo mostra accanto al nome delle sole righe omonime, che altrimenti sono
        // identiche a occhio e si distinguono solo aprendole una per una.
        qualifier: qualifier(service),
        url: endpoint, // endpoint pubblico del servizio (config url / CloudFront / healthUrl); null se ignoto
        links: {
          ...(service.links ?? {}),
          ...(endpoint ? { [t('link.endpoint')]: endpoint } : {}),
          ...(cu ? { [t('link.console')]: cu } : {}),
        },
        account: acct
          ? { key: service.account, label: acct.label ?? service.account, color: acct.color ?? null }
          : null,
        region: service.aws?.region ?? acct?.region ?? null,
        type: service.aws?.type ?? null,
        description: service.description ?? null, // dedotta dalla risorsa (es. Lambda Description) → card auto-esplicativa

        managed: service.managed ?? null, // #7 gestito da Terraform (se noto) → filtro FE
        dependsOn: service.dependsOn ?? [], // relazioni dichiarate (grafo dipendenze)
        overall, // semaforo (colore)
        cause, // check colpevole primario → testo del badge (es. "ALLARME", "TASK GIÙ")
        causes, // tutti i check allo stesso livello del peggiore
        // Il semaforo per Slack quando un check e' gia' detto da altri (vedi `overallPerNotifica`);
        // assente quando nessun check e' detto da altri.
        ...(perNotifica ? { perNotifica } : {}),
        checks,
      }, { aws: service.aws, accesso, profile: profiloPerComando(acct), region, ssmPath: service.ssm?.path ?? null, repoDir: acct?.terraform?.repoDir ?? null })
  }

  // `flat()` e non un accumulatore: dentro un account `mapLimit` preserva l'ordine, e fra account non
  // conta: la UI riordina per gravità.
  const results = (await Promise.all([...perAccount.values()].map((lista) => mapLimit(lista, CONCURRENCY, controlla)))).flat()

  // Cloudflare Worker come card-servizio (version + runtime). Se non c'è token → [] (nessuna card).
  // Costruiti a parte e appesi: NON entrano nella discovery AWS (costi/topologia/deploys restano intatti).
  let cfResults = []
  try {
    cfResults = (await cloudflareWorkersStatus()).map((w) => arricchisciServizio({ ...metaDaTags(null), budgetErrore: null, altrove: [], ...cfServiceResult(w, t) }))
  } catch (err) {
    log.error('cloudflare: stato Worker non leggibile', { err: err.message })
  }

  const totalMs = Math.round(performance.now() - startedAt)
  const aws = traceReport()
  log.info('status', {
    ms: totalMs,
    ...(aws ? { aws } : {}), // chiamate per servizio AWS, solo con DADAGUARD_TRACE=1
    resolveMs: Math.round(resolveMs),
    servizi: results.length + cfResults.length,
    // per tipo di check: somma su tutti i servizi, ordinata dal più costoso
    check: Object.fromEntries(
      [...timings.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(v)]),
    ),
  })

  // Gli allarmi che stanno urlando e che nessun servizio riconosce come suoi. Senza questa riga
  // venivano scaricati (il preload qui sopra) e poi buttati: `checks/alarms.js` li correla per
  // DIMENSIONE, e un allarme nato da un metric filter su un log group non ne ha nessuna, perche' la
  // sua metrica conta righe di log e non lo stato di una risorsa. Il risultato era che una cosa che
  // suona non compariva da nessuna parte.
  const alarmiOrfani = []
  for (const [k, firing] of Object.entries(alarmsByAccount)) {
    const dellAccount = services.filter((s) => s.account === k)
    for (const a of alarms.alarmiSenzaServizio(firing ?? [], dellAccount)) {
      alarmiOrfani.push({
        nome: a.AlarmName ?? null,
        // Il motivo che AWS scrive quando l'allarme scatta: e' la sola riga che dice COSA e' successo,
        // e senza di lei resta un nome che chi guarda non sa interpretare.
        motivo: a.StateReason ?? null,
        // La metrica che l'allarme guarda: da sola dice cosa vuol dire «sotto soglia» (un conteggio di
        // successi che scende = l'esecuzione e' fallita) e la pagina lo scrive per esteso.
        metrica: a.MetricName ?? null,
        // La gravita' che chi ha scritto l'allarme ha dichiarato col tag `dadaguard:severity` (letto col
        // preload dei tag qui sopra, nessuna chiamata in piu'). `warn` = un arretrato, una coda lunga:
        // da guardare, non un guasto. Senza tag resta rosso: un allarme che tace non e' per forza minore.
        gravita: tagsByAccount[k]?.get?.(a.AlarmArn)?.[CHIAVI.severity] ?? null,
        da: a.StateUpdatedTimestamp ?? null,
        account: k,
        accountLabel: accounts[k]?.label ?? k,
        // La region serve al link che apre l'allarme in CloudWatch.
        region: accounts[k]?.region ?? null,
      })
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    ms: totalMs, // quanto è costata QUESTA risposta: la UI può dirlo, e si nota se peggiora
    // mode + capabilities da ./mode.js (unica fonte): il frontend mostra/nasconde i pulsanti
    // in base a `capabilities`, non a un controllo dell'env duplicato lato client.
    mode: MODE,
    capabilities,
    discovered, // != null quando i servizi sono stati auto-scoperti (nessun services.yaml)
    // Gli account RISOLTI, non solo quelli che hanno prodotto un servizio: le pagine per-account
    // (Costi, Sprechi, Quote) devono poter mostrare un account con spesa e zero servizi monitorati.
    accounts: accountsSummary(accounts, loadConfig()),
    // Account in cui una lettura è FALLITA: il pannello lo dice, invece di mostrarli vuoti. Un account
    // "senza risorse" e un account "che non ho potuto leggere" sono due cose opposte.
    discoveryProblems,
    services: [...results, ...cfResults],
    // Allarmi attivi che non appartengono a nessun servizio: la pagina «Adesso» li mostra, perche'
    // sono l'unico posto in cui compaiono.
    alarmiOrfani,
  }
}
