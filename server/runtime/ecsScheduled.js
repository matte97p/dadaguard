import { ECSClient, DescribeTaskDefinitionCommand, ListTasksCommand, DescribeTasksCommand } from '@aws-sdk/client-ecs'
import { CloudWatchLogsClient, FilterLogEventsCommand, DescribeLogStreamsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { clientOpts, isDenied } from './awsClient.js'
import { imageTag } from './ecs.js'
import { principalName } from '../util/principal.js'
import { nextRun, missedWindow } from '../util/nextrun.js'
import { fmtAgo, identityT } from '../i18n.js'
import { statoRilascio } from '../../shared/rilascio.js'
import { ultimoCambioSegreti, rilascioJob } from './segretiCambiati.js'
import { esitiEcs } from '../esitiEcs.js'
import { esitiDaBattito, leggiBattiti, PERIODO_MS } from '../battitoCron.js'
import { cached } from '../util/ttlcache.js'
import { logGroupCreatedAt, natoDopoIlGiro } from './nascita.js'

// #2 build/deploy per i cron su ECS RunTask: la task def schedulata non ha un "servizio" long-running,
// quindi leggiamo direttamente la sua revision → tag immagine + quando/chi l'ha registrata.
// registeredAt/registeredBy sono in DescribeTaskDefinition (nessuna chiamata extra oltre a questa).
export async function ecsScheduledBuildInfo(cfg, aws) {
  const client = new ECSClient(clientOpts(aws))
  const td = await client.send(new DescribeTaskDefinitionCommand({ taskDefinition: cfg.taskDefinition, include: ['TAGS'] }))
  const def = td.taskDefinition
  if (!def) return null
  const containers = def.containerDefinitions ?? []
  const image = (cfg.container ? containers.find((c) => c.name === cfg.container) : containers[0])?.image
  // Tag `deployedBy` (persona) prima, poi `registeredBy` (chi ha registrato la revision).
  const deployedBy = (td.tags ?? []).find((t) => t.key === 'deployedBy')?.value
  return {
    tag: imageTag(image),
    image,
    deployedAt: def.registeredAt ?? null,
    modifiedBy: deployedBy || principalName(def.registeredBy),
    revision: def.revision ?? null,
  }
}

// Durata compatta con unità tradotte (g/h/m) — allineata a runtime/lambda.js.
function fmtDur(min, t = identityT) {
  if (min % 1440 === 0) return `${min / 1440}${t('time.unit.d')}`
  if (min >= 60) return `${Math.round(min / 60)}${t('time.unit.h')}`
  return `${min}${t('time.unit.m')}`
}

// Marcatori di FALLIMENTO nei log (filter pattern CloudWatch, case-sensitive, OR di termini). I cron
// usiamo il pacchetto cron condiviso: su eccezione fa crash-alert e RILANCIA → l'eccezione non catturata stampa
// `Traceback (most recent call last):` su stderr → CloudWatch. `ERROR:`/`CRITICAL:` coprono i log di
// livello error (formato logging `LEVEL:logger:msg`). Il successo logga `Done: ...`, nessuno di questi.
export const FAILURE_PATTERN = '?Traceback ?"ERROR:" ?"CRITICAL:"'

// Non ogni riga che ACCENDE quel pattern e' un guasto, perche' il filtro di CloudWatch cerca quei
// termini DOVUNQUE nella riga. Un job che ricarica i ruoli di un dump su un Postgres appena creato da
// `initdb` stampa `psql:<stdin>:36: ERROR:  role "postgres" already exists`, la conta fra le righe
// rifiutate e la ristampa dentro il riepilogo `Done:`: il 28/08/2026 due corse RIUSCITE (un backup
// pubblicato, un ripristino di prova finito in 7m03s) erano rosse per quella riga sola, e un guasto
// inventato insegna a non guardare piu' il pannello quanto uno taciuto.
//
// La differenza si legge nella riga stessa, senza chiedere niente a nessuno: nel formato di `logging`
// il LIVELLO e' il primo campo (`ERROR:logger:messaggio`, `[ERROR]\tmessaggio` su Lambda), e un
// traceback comincia con la sua intestazione. Quindi conta solo cio' che sta all'INIZIO: se il livello
// della riga e' INFO, quello che quella riga CITA piu' avanti non e' il suo esito. Dedotto, non
// dichiarato: una lista di eccezioni scritta a mano nasce incompleta al primo cron nuovo.
//
// `refresh-bi-mvs`, che fallisce sul serio, resta rosso: stampa `ERROR:cron.refresh-bi-mvs:[3/12] ...`
// e `Traceback (most recent call last):`, tutti e due a inizio riga.
const LIVELLO_GUASTO = /^\s*\[?(?:ERROR|CRITICAL|FATAL)\]?(?::|\s|$)/
const TRACEBACK = /^\s*Traceback\b/

// Una riga e' un guasto? Pura/testabile: e' qui che si decide un colore, quindi si prova da sola.
export function isFailureLine(message) {
  const m = message ?? ''
  return LIVELLO_GUASTO.test(m) || TRACEBACK.test(m)
}

// Le righe di una pagina che sono DAVVERO un guasto. Se non ne resta nessuna, la pagina non e' una
// prova di fallimento: si continua a paginare, e in fondo la run e' riuscita.
export function realFailures(events) {
  return (events ?? []).filter((e) => isFailureLine(e?.message))
}

// Le righe in cui il job stesso dichiara un errore: il livello a inizio riga, non un traceback. Pura.
export function declaredFailures(events) {
  return (events ?? []).filter((e) => LIVELLO_GUASTO.test(e?.message ?? ''))
}

// Classifica l'esito di un cron ECS dai due segnali di log. Pura/testabile.
//   ran=false           → 'missed'  (dead-man: nessun log nella finestra = non è partito)
//   ran=true, failed    → 'failed'  (è partito ma i log contengono un errore/traceback)
//   ran=true, ok        → 'ok'
// `registrato` ('ok'/'ko', vedi esitoRegistrato) e' l'esito certo della corsa e vince sul log, che e'
// una deduzione: un job che esce 0 dopo aver stampato il traceback di una libreria (un client di eventi
// che cade in chiusura, una sessione HTTP non chiusa) e' riuscito, e uno ucciso per memoria finita non
// scrive nessuna riga d'errore. Lo stesso ordine della vista «Andamento» (server/cronStorico.js).
//
// Un'uscita 0 pero' non cancella un errore che il job ha DICHIARATO da se' (`dichiarato`: una riga col
// livello ERROR/CRITICAL a inizio riga). Un job che intercetta i suoi errori, li scrive e poi esce 0
// (rifa' dieci viste, tre falliscono, chiude pulito) resta fallito: il traceback di una libreria e' un
// incidente di chi l'ha stampato, il livello ERROR e' il giudizio del job sulla sua corsa.
//
// Una corsa ancora VIVA (`inCorso`) non ha un esito: un errore gia' scritto puo' essere un tentativo che il job
// sta rifacendo. Chiamarla fallita accendeva il rosso su un backup che stava finendo bene. Non e' neanche
// riuscita: si dice «sta girando».
export function classifyEcsRun({ ran, failed, registrato, dichiarato = false, inCorso = false }) {
  if (!ran) return 'missed'
  if (inCorso && !registrato) return 'running'
  if (registrato === 'ko') return 'failed'
  if (registrato === 'ok') return dichiarato ? 'failed' : 'ok'
  return failed ? 'failed' : 'ok'
}

// L'esito certo di un task fermato, dall'API ECS: il codice d'uscita del container, il container ucciso
// per memoria, il task mai partito. `undefined` quando l'API non lo sa. Pura.
export function esitoDaTask(task, container) {
  if (!task) return undefined
  const c = (container ? task.containers?.find((x) => x.name === container) : null) ?? task.containers?.[0]
  if (task.stopCode === 'TaskFailedToStart') return 'ko'
  if (/OutOfMemory|OOMKilled/i.test(`${task.stoppedReason ?? ''} ${c?.reason ?? ''}`)) return 'ko'
  if (c?.exitCode == null) return undefined
  return c.exitCode === 0 ? 'ok' : 'ko'
}

// La corsa di quello stream e' ancora viva? Lo sa solo l'API ECS. Se non risponde (permesso assente) resta il
// giudizio del log, come prima: «non lo so» non deve spegnere un guasto. Non lancia.
export async function corsaViva(client, cfg, stream) {
  const id = taskIdDaStream(stream)
  const family = /task-definition\/([^:/]+)/.exec(cfg?.taskDefinition ?? '')?.[1]
  if (!id || !family) return false
  try {
    let nextToken
    do {
      const r = await client.send(new ListTasksCommand({ cluster: cfg.cluster, family, desiredStatus: 'RUNNING', nextToken }))
      if ((r.taskArns ?? []).some((arn) => taskIdDaStream(arn) === id)) return true
      nextToken = r.nextToken
    } while (nextToken)
  } catch {
    /* resta il giudizio del log */
  }
  return false
}

// L'id del task dal suo log stream (`<prefisso>/<container>/<taskId>`). Puro.
export function taskIdDaStream(stream) {
  return String(stream ?? '').split('/').at(-1) || null
}

// Su ECS RunTask ogni esecuzione ha il SUO log stream (`<fam>/<container>/<taskId>`): lo stream più
// recente È l'ultima esecuzione. Sceglie quello e dice se è caduto dentro la finestra attesa. Pura.
//
// Perché non basta cercare l'errore "in tutto il gruppo nella finestra": `FilterLogEvents` distribuisce
// uno scan budget tra gli stream e può restituire una pagina VUOTA con un `nextToken` anche quando i
// match esistono — con `limit: 1` succede sistematicamente. Il check leggeva quella pagina vuota come
// "nessun errore" e dava VERDE un cron con tre traceback nell'ultima run (visto in produzione su
// refresh-bi-mvs). Restringere all'ultimo stream rende la risposta deterministica, più economica
// (nessuna paginazione da inseguire) e più aderente a ciò che la card dichiara: «ultima esecuzione».
export function pickLastRun(streams = [], startTimeMs) {
  const withEvents = (streams ?? []).filter((s) => Number.isFinite(s?.lastEventTimestamp))
  if (!withEvents.length) return { stream: null, ran: false }
  const last = withEvents.reduce((a, b) => (b.lastEventTimestamp > a.lastEventTimestamp ? b : a))
  return { stream: last.logStreamName ?? null, ran: last.lastEventTimestamp >= startTimeMs, at: last.lastEventTimestamp }
}

// "C'è almeno un evento?" SEGUENDO le pagine: con `FilterLogEvents` una pagina vuota NON è una
// risposta — finché torna un `nextToken` lo scan non è finito. È questo il passo che mancava e che
// faceva leggere "nessun errore" dove gli errori c'erano. Tetto di pagine per non trasformare un
// check in una scansione infinita: esaurito il budget diciamo "non trovato", mai "fallito".
const MAX_PAGES = 15
// Un evento per pagina basta per la domanda "e' partito?", non per "e' fallito?": la riga innocua puo'
// stare davanti a quella vera, e con `limit: 1` si leggeva la prima e si rispondeva sulla sbagliata.
// Le chiamate sul pattern di fallimento chiedono una pagina vera e la filtrano (vedi realFailures).
const PAGE_LIMIT = 25
async function anyEvent(logs, params, { filtra = false } = {}) {
  let token
  const scelte = filtra === 'dichiarati' ? declaredFailures : realFailures
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await logs.send(
      new FilterLogEventsCommand({ ...params, nextToken: token, limit: filtra ? PAGE_LIMIT : 1 }),
    )
    const eventi = filtra ? scelte(r.events) : (r.events ?? [])
    if (eventi.length) return true
    token = r.nextToken
    if (!token) return false
  }
  return false
}

// È partito? è fallito? Due strade, per non dipendere da un permesso in più:
//  A) `DescribeLogStreams` → l'ultima esecuzione è lo stream più recente (su RunTask uno stream per
//     run): due chiamate, deterministico, ed è la domanda che la card dichiara.
//  B) permesso assente (ruolo read-only senza `logs:DescribeLogStreams`) → si torna sul log group
//     intero, ma inseguendo le pagine invece di fidarsi della prima.
export async function runOutcome(logs, logGroup, startTime) {
  try {
    const streams = await logs.send(
      new DescribeLogStreamsCommand({ logGroupName: logGroup, orderBy: 'LastEventTime', descending: true, limit: 5 }),
    )
    const { stream, ran, at } = pickLastRun(streams.logStreams ?? [], startTime)
    if (!ran || !stream) return { ran: false, failed: false }
    const failed = await anyEvent(
      logs,
      { logGroupName: logGroup, logStreamNames: [stream], startTime, filterPattern: FAILURE_PATTERN },
      { filtra: true },
    )
    // `at` = l'ultimo evento della corsa: serve a dire se un rilascio e' arrivato DOPO un fallimento.
    // `stream` e `startedAt` dicono QUALE corsa e', per cercarne l'esito registrato (vedi esitoRegistrato).
    const primo = (streams.logStreams ?? []).find((s) => s.logStreamName === stream)?.firstEventTimestamp
    return { ran: true, failed, at, stream, ...(Number.isFinite(primo) ? { startedAt: primo } : {}) }
  } catch (err) {
    if (!isDenied(err)) throw err
    const [ran, failed] = await Promise.all([
      anyEvent(logs, { logGroupName: logGroup, startTime }),
      anyEvent(logs, { logGroupName: logGroup, startTime, filterPattern: FAILURE_PATTERN }, { filtra: true }),
    ])
    return { ran, failed }
  }
}

// RuntimeProvider per i cron su ECS RunTask (EventBridge Scheduler → RunTask, one-shot su Fargate).
// A differenza della Lambda NON c'è una metrica "Invocations", E i task fermati spariscono dalle API
// ECS dopo ~1h → per un cron giornaliero l'exit code non è più leggibile la mattina dopo. Il segnale
// DUREVOLE è il LOG (retention di giorni): controlliamo che il task sia PARTITO (evento nella cadenza
// attesa) e che l'ultimo run NON sia FALLITO (nessun traceback/errore). Schedule DISABLED → 'disabled'.
// Permessi: ecs:DescribeTaskDefinition, logs:FilterLogEvents; logs:DescribeLogStreams OPZIONALE
// (con quello il check è più preciso ed economico, senza si usa la strada B — vedi runOutcome).
export async function ecsScheduledRuntime(cfg, aws, opts = {}) {
  const t = opts.t ?? ((k) => k)
  const schedMin = cfg.scheduleMinutes ?? 1440
  // Finestra dall'ESPRESSIONE vera (fino all'ultimo fire atteso + grazia), come per le Lambda cron:
  // una cadenza dedotta grida al guasto ogni volta che il cron NON gira ogni giorno (es. lun-ven).
  // Espressione non calcolabile (`rate(...)`) → euristica: cadenza × 1.2, minimo 10 min.
  const missed = missedWindow(cfg.scheduleExpr, Date.now(), cfg.scheduleTz)
  const windowMin = missed?.windowMin ?? Math.max(Math.round(schedMin * 1.2), 10)

  // Schedule spento di proposito → niente allarme, niente chiamate inutili.
  if ((opts.scheduleState ?? cfg.scheduleState) === 'DISABLED') {
    return {
      status: 'disabled',
      summary: t('ecssched.disabled', { sched: fmtDur(schedMin, t) }),
      schedule: cfg.schedule,
      scheduleExpr: cfg.scheduleExpr,
    }
  }

  // Log group reale dalla task-def (primo container) — non lo deduco dal nome per non sbagliare.
  const ecs = new ECSClient(clientOpts(aws))
  const td = await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: cfg.taskDefinition }))
  const logGroup =
    td.taskDefinition?.containerDefinitions?.[0]?.logConfiguration?.options?.['awslogs-group']
  if (!logGroup) {
    return { status: 'unknown', reason: t('ecssched.nolog'), schedule: cfg.schedule, scheduleExpr: cfg.scheduleExpr }
  }

  const logs = new CloudWatchLogsClient(clientOpts(aws))
  const startTime = Date.now() - windowMin * 60 * 1000
  const { ran, failed, at, stream, startedAt } = await runOutcome(logs, logGroup, startTime)
  // Durata e codice d'uscita dell'ultima run (RunTask non ha un p95 come le Lambda): dai task fermati.
  // Best-effort: se manca il permesso (ecs:ListTasks/DescribeTasks) o non c'è storico → niente.
  const fermati = ran ? await ecsScheduledStopped(cfg, aws) : null
  // «Sta ancora girando?» si chiede a ECS solo se serve, e una volta sola per check.
  let viva
  const staGirando = () => (viva ??= corsaViva(ecs, cfg, stream))
  const registrato = ran
    ? await esitoRegistrato({ cfg, aws, logGroup, corsa: { stream, startedAt, endedAt: at }, tasks: fermati?.tasks, nome: opts.nome, staGirando })
    : undefined
  // Uscita 0 ma righe di guasto nel log: si guarda se fra quelle c'e' un errore dichiarato dal job, che
  // l'uscita non cancella (vedi classifyEcsRun). Una chiamata in piu', solo in questo caso.
  const dichiarato =
    registrato === 'ok' && failed && stream
      ? await anyEvent(
          logs,
          { logGroupName: logGroup, logStreamNames: [stream], startTime, filterPattern: FAILURE_PATTERN },
          { filtra: 'dichiarati' },
        )
      : false
  // Un errore nel log senza un esito registrato: prima di dire «fallita» si guarda se sta ancora girando.
  const inCorso = !registrato && stream && (failed || viva) ? await staGirando() : false
  const outcome = classifyEcsRun({ ran, failed, registrato, dichiarato, inCorso })

  const now = Date.now()
  const nextRunAt = nextRun(cfg.scheduleExpr, now, cfg.scheduleTz)
  const nextRunLabel = nextRunAt ? t('cron.next', { in: fmtDur(Math.max(1, Math.round((nextRunAt - now) / 60000)), t) }) : null
  const durMs = fermati?.durMs ?? null
  const dur = durMs ? ` · ${t('cron.duration', { d: fmtDur(Math.max(1, Math.round(durMs / 60000)), t) })}` : ''
  // `outcome` esce dal check: distingue "mai partita" da "partita e fallita", che hanno due
  // destinatari diversi (vedi server/notify/watch.js).
  const base = { outcome, schedule: cfg.schedule, scheduleExpr: cfg.scheduleExpr, nextRunAt, nextRunLabel, durationMs: durMs ?? null }
  if (outcome === 'missed') {
    // Un job nato DOPO il giro atteso non l'ha saltato: non c'era ancora (come per le Lambda cron).
    const nato = await (opts.logGroupCreatedAt ?? logGroupCreatedAt)(logGroup, aws)
    if (natoDopoIlGiro(nato, missed)) {
      return { status: 'idle', ...base, outcome: 'ok', summary: [t('cron.new'), nextRunLabel].filter(Boolean).join(' · ') }
    }
    const summary = missed
      ? t('cron.missed', { ago: fmtAgo(new Date(missed.expectedAt), t) })
      : t('ecssched.down', { window: fmtDur(windowMin, t), sched: fmtDur(schedMin, t) })
    return { status: 'down', summary, ...base }
  }
  if (outcome === 'running') return { status: 'up', summary: t(failed ? 'ecssched.running' : 'ecssched.alive'), ...base }
  if (outcome === 'failed') {
    // Una revision registrata dopo la corsa fallita, o un segreto che il job legge riscritto dopo, = la
    // correzione e' gia' rilasciata e aspetta il giro dopo. Lo stato resta `down` (il lavoro non e' stato
    // fatto), la home lo dice in un altro modo.
    const rilascio = rilascioJob(td.taskDefinition?.registeredAt, await ultimoCambioSegreti(aws, td.taskDefinition))
    const rilasciatoAt = statoRilascio({ rilascio, ultimaFallita: at }) ? rilascio : null
    return { status: 'down', summary: t('ecssched.failed', { sched: fmtDur(schedMin, t) }) + dur, ...base, ...(Number.isFinite(at) ? { fallitaAt: at } : {}), ...(rilasciatoAt ? { rilasciatoAt } : {}) }
  }
  return { status: 'up', summary: t('ecssched.ok', { sched: fmtDur(schedMin, t) }) + dur, ...base }
}

// I task fermati della famiglia, che ECS ricorda per circa un'ora: la durata dell'ultima esecuzione
// (start→stop del piu' recente) e i task stessi, da cui si legge il codice d'uscita. Best-effort.
async function ecsScheduledStopped(cfg, aws) {
  try {
    const client = new ECSClient(clientOpts(aws))
    const family = /task-definition\/([^:/]+)/.exec(cfg.taskDefinition ?? '')?.[1]
    if (!family) return null
    const list = await client.send(
      new ListTasksCommand({ cluster: cfg.cluster, family, desiredStatus: 'STOPPED', maxResults: 10 }),
    )
    if (!(list.taskArns ?? []).length) return null
    const desc = await client.send(new DescribeTasksCommand({ cluster: cfg.cluster, tasks: list.taskArns }))
    const tasks = desc.tasks ?? []
    const runs = tasks.filter((t) => t.startedAt && t.stoppedAt)
    runs.sort((a, b) => new Date(b.stoppedAt) - new Date(a.stoppedAt))
    const durMs = runs.length ? Math.max(0, new Date(runs[0].stoppedAt) - new Date(runs[0].startedAt)) : null
    return { durMs, tasks }
  } catch {
    return null
  }
}

// L'esito registrato dell'ultima corsa ('ok'/'ko'), o `undefined` se nessuno l'ha registrato e resta il
// log. Tre fonti, dalla piu' certa: il task se ECS lo ricorda ancora (circa un'ora), l'esito annotato in
// memoria da chi l'ha letto mentre c'era (server/esitiEcs.js), il battito sulla metrica di successo del
// cron se i suoi allarmi lo dichiarano (server/battitoCron.js). Il battito si cerca per nome del cron
// (`nome`), la stessa regola con cui la home piega gli allarmi nella riga del cron. Non lancia.
//
// Il battito che manca e' una deduzione: dice «a quest'ora doveva aver finito». Una corsa piu' lunga del
// solito e' ancora viva, e prima di chiamarla fallita si chiede a ECS (`staGirando`). Resta fallita solo
// se qualcuno ha registrato il fallimento.
export async function esitoRegistrato({ cfg, aws, logGroup, corsa, tasks, nome, staGirando, ora = Date.now() }) {
  const { stream, startedAt } = corsa ?? {}
  if (!stream) return undefined
  const id = taskIdDaStream(stream)
  const task = id ? (tasks ?? []).find((t) => taskIdDaStream(t.taskArn) === id) : null
  const daTask = esitoDaTask(task, cfg?.container)
  if (daTask) return daTask
  const inMemoria = esitiEcs.get(`${logGroup}|${stream}`)
  if (inMemoria) return inMemoria
  if (!nome || !Number.isFinite(startedAt)) return undefined
  const cron = { key: nome, name: nome }
  // Due minuti per cron, come la lista delle corse: la home rifà il check di ogni cron a ogni giro.
  const battiti = await cached(`home-battito:${nome}:${Math.floor(startedAt / PERIODO_MS)}`, 2 * 60_000, () =>
    leggiBattiti(aws, [cron], { da: startedAt, a: ora }),
  )
  const battito = battiti.get(nome)
  if (!battito) return undefined
  const esito = (running) =>
    esitiDaBattito([{ stream, startedAt, endedAt: corsa.endedAt, running }], battito, {
      ora,
      cadenzaMs: (cfg?.scheduleMinutes ?? 0) * 60_000,
    }).get(stream)
  const dedotto = esito(false)
  return dedotto === 'ko' && (await staGirando?.()) ? esito(true) : dedotto
}
