import {
  ECSClient,
  DescribeServicesCommand,
  DescribeTaskDefinitionCommand,
} from '@aws-sdk/client-ecs'
import {
  ElasticLoadBalancingV2Client,
  DescribeTargetGroupsCommand,
  DescribeLoadBalancersCommand,
  DescribeTargetHealthCommand,
} from '@aws-sdk/client-elastic-load-balancing-v2'
import { clientOpts, cleanAwsReason } from './awsClient.js'
import { cached } from '../util/ttlcache.js'
import { publicUrlOfLb, unhealthyList, countTargets, unmeasuredReason } from './alb.js'
import { principalName } from '../util/principal.js'

// Le stesse informazioni servivano a DUE check diversi (`runtime` e `version`), che girano in
// parallelo sullo stesso servizio: erano due `DescribeServices` identiche per ogni servizio ECS.
// `cached` condivide anche la promessa in volo, quindi le due richieste concorrenti diventano una.
// TTL corto: `runningCount` e `desiredCount` vengono da qui, e la risposta ha comunque una cache di 30s.
const SERVICE_TTL_MS = Number(process.env.DADAGUARD_ECS_SERVICE_TTL_MS ?? 15_000)

// Una task definition, dato il suo ARN, è IMMUTABILE: una revisione non cambia più. Rileggerla non
// può dare un risultato diverso, quindi la cache non è un compromesso — è la verità, letta una volta.
// Un deploy registra una revisione NUOVA, cioè una chiave nuova: si invalida da sé.
const TASKDEF_TTL_MS = Number(process.env.DADAGUARD_TASKDEF_TTL_MS ?? 60 * 60 * 1000)

// ALB e target group: il DNS di un load balancer non cambia mai nella pratica (cambia se lo ricrei,
// e allora cambia anche l'ARN). Dieci minuti.
const ELB_TTL_MS = Number(process.env.DADAGUARD_ELB_TTL_MS ?? 10 * 60 * 1000)

// La salute dei target cambia in secondi (è il polso del servizio): TTL corto, come DescribeServices.
const HEALTH_TTL_MS = Number(process.env.DADAGUARD_TARGET_HEALTH_TTL_MS ?? 15_000)

const credKey = (aws) => `${aws?.region ?? ''}|${aws?.profile ?? ''}|${aws?.roleArn ?? ''}`

function describeService(cfg, aws) {
  return cached(`ecs:svc:${credKey(aws)}|${cfg.cluster}|${cfg.service}`, SERVICE_TTL_MS, async () => {
    const client = new ECSClient(clientOpts(aws))
    const out = await client.send(new DescribeServicesCommand({ cluster: cfg.cluster, services: [cfg.service] }))
    return out.services?.[0] ?? null
  })
}

function describeTaskDef(taskDefArn, aws) {
  return cached(`ecs:td:${credKey(aws)}|${taskDefArn}`, TASKDEF_TTL_MS, async () => {
    const client = new ECSClient(clientOpts(aws))
    return client.send(new DescribeTaskDefinitionCommand({ taskDefinition: taskDefArn, include: ['TAGS'] }))
  })
}

// Endpoint pubblico di un servizio ECS dietro ALB (per la card): dal target group del servizio risalgo
// al load balancer e ne prendo il DNS SE internet-facing (interno → null). Best-effort: se le describe
// elbv2 falliscono NON rompe la card (l'endpoint è un extra). Permessi: elasticloadbalancing:Describe*.
async function ecsAlbUrl(svc, aws) {
  const tgArn = (svc.loadBalancers ?? [])[0]?.targetGroupArn
  if (!tgArn) return null // servizio senza LB (worker/interno) → nessun endpoint
  try {
    const elb = new ElasticLoadBalancingV2Client(clientOpts(aws))
    const tg = await cached(`elb:tg:${credKey(aws)}|${tgArn}`, ELB_TTL_MS, async () =>
      (await elb.send(new DescribeTargetGroupsCommand({ TargetGroupArns: [tgArn] }))).TargetGroups?.[0],
    )
    const lbArn = tg?.LoadBalancerArns?.[0]
    if (!lbArn) return null
    const lb = await cached(`elb:lb:${credKey(aws)}|${lbArn}`, ELB_TTL_MS, async () =>
      (await elb.send(new DescribeLoadBalancersCommand({ LoadBalancerArns: [lbArn] }))).LoadBalancers?.[0],
    )
    return publicUrlOfLb(lb)
  } catch {
    return null
  }
}

// Finestra di grazia sui rollout (default 120s): un deploy fresco ha running<desired per
// qualche secondo — è transitorio, non un guasto. Override via env.
const GRACE_MS = (Number(process.env.DADAGUARD_DEPLOY_GRACE_SECONDS) || 120) * 1000

// Classificazione PURA (testabile): da uno snapshot del servizio ECS → stato + se è in rollout.
// #3 grace/debounce SENZA stato locale: usa i `deployments` che AWS già espone. Se running<desired
// MA c'è un rollout in corso (rolloutState IN_PROGRESS, doppio deployment PRIMARY+ACTIVE, o PRIMARY
// creato da poco) → 'idle' transitorio ("rollout in corso"), non degraded/down. Se il rollout è
// FAILED resta un guasto vero. Niente falsi rossi durante i deploy, niente debounce stateful.
export function classifyEcs(svc, now = Date.now(), graceMs = GRACE_MS) {
  const desiredCount = svc.desiredCount ?? 0
  const runningCount = svc.runningCount ?? 0
  const pendingCount = svc.pendingCount ?? 0
  const deployments = svc.deployments ?? []

  let status
  if (desiredCount === 0) status = 'idle' // scalato a zero di proposito: a riposo, non un errore
  else if (runningCount >= desiredCount) status = 'up'
  else if (runningCount === 0) status = 'down'
  else status = 'degraded'

  let deploying = false
  const failed = deployments.some((d) => d.rolloutState === 'FAILED')
  if (desiredCount > 0 && !failed) {
    const inProgress = deployments.some((d) => d.rolloutState === 'IN_PROGRESS')
    const multi = deployments.length > 1 // nuovo PRIMARY + vecchio ACTIVE che drena
    if (status === 'degraded' || status === 'down') {
      const primary = deployments.find((d) => d.status === 'PRIMARY') ?? deployments[0]
      const startedAt = primary?.createdAt ? new Date(primary.createdAt).getTime() : null
      const recent = startedAt != null && now - startedAt < graceMs
      if (inProgress || multi || recent) {
        status = 'idle' // transitorio: grigio, non rosso
        deploying = true
      }
    } else if (status === 'up' && (inProgress || multi)) {
      // Rolling deploy con maximumPercent > 100: la copia nuova parte ACCANTO alla vecchia, quindi
      // running SUPERA desired (2/1) e il ramo sopra non scatta mai. Ma è proprio la finestra in cui
      // la copia nuova si è registrata nel target group e non ha ancora finito di avviarsi: senza
      // `deploying` i suoi health check falliti diventavano un ATTENZIONE a ogni rilascio di un
      // servizio lento a partire. Il colore resta quello dei task (verde): si spegne solo il giudizio
      // sui target, che `applyTargetHealth` salta durante un rilascio.
      deploying = true
    }
  }
  return { status, desiredCount, runningCount, pendingCount, deploying }
}

// Come la salute dei target cambia lo stato del servizio. Pura/testabile, perché è la regola che
// decide se una card è rossa: va inchiodata, non dedotta leggendo il codice.
//   - nessun target o nessun dato → non si applica (lo stato resta quello dei task)
//   - zero sani con task voluti → GIÙ: i container girano ma il load balancer non manda traffico,
//     e per chi usa il servizio "non risponde" è esattamente essere giù
//   - alcuni sani su molti → ATTENZIONE, anche se i task risultano tutti su
//   - durante un deploy non si giudica: i target vecchi vanno in draining e i nuovi si registrano,
//     un rosso lì sarebbe un falso allarme a ogni rilascio
//
// I target in transizione non contano nel giudizio, ma NON spengono il segnale: si guarda `registered`,
// cioè quanti sono iscritti al target group, transizione compresa. Guardare il solo `total` significava
// che un servizio con tutti i target in draining (zero traffico servito, 503 a chi chiama) usciva dalla
// regola dalla porta di servizio, e la card tornava verde proprio nel caso che questa funzione esiste
// per prendere. Il rilascio resta coperto da `deploying`, che è il posto giusto per quel silenzio.
//
// Nessun target misurato (AWS non dice la salute di nessuno) non è «zero sani»: il traffico potrebbe
// arrivare benissimo. Il verde dei task da solo però non basta, quindi diventa «non lo so».
export function applyTargetHealth({ status, desiredCount = 0, deploying = false }, health) {
  if (deploying || !health) return { status, changed: false }
  const registered = health.registered ?? health.total
  if (!registered) return { status, changed: false }
  if (soloNonMisurati(health)) return status === 'up' ? { status: 'unknown', changed: true } : { status, changed: false }
  if (health.healthy === 0 && desiredCount > 0) return { status: 'down', changed: true }
  if (health.total > 0 && health.healthy < health.total && status === 'up') return { status: 'degraded', changed: true }
  return { status, changed: false }
}

const soloNonMisurati = (health) => Boolean(health && !health.total && health.unmeasured?.length)

// Salute dei TARGET dietro l'ALB: quanti bersagli il load balancer considera sani.
//
// Per un servizio INTERNO (dietro un ALB interno, come i microservizi di staging) è l'unico segnale di
// liveness ottenibile: una sonda HTTP da fuori non arriverà mai in quella VPC, né adesso né dopo un
// cutover — non è un problema di DNS, è che il servizio non è pubblico per costruzione.
//
// E dice una cosa che "task attivi" NON dice: un servizio può avere 2/2 container su e 0/2 target sani
// (health check che fallisce, target in draining, porta sbagliata). In quel caso il load balancer non
// gli manda traffico, cioè per chi lo usa è GIÙ — mentre il conteggio dei task lo mostrava verde.
// Nessun load balancer → null, e il segnale non si applica (non si inventa).
async function targetHealth(svc, aws) {
  const arns = (svc.loadBalancers ?? []).map((lb) => lb.targetGroupArn).filter(Boolean)
  if (!arns.length) return null
  try {
    const elb = new ElasticLoadBalancingV2Client(clientOpts(aws))
    const per = await Promise.all(
      arns.map((TargetGroupArn) =>
        cached(`elb:health:${credKey(aws)}|${TargetGroupArn}`, HEALTH_TTL_MS, async () => {
          const out = await elb.send(new DescribeTargetHealthCommand({ TargetGroupArn }))
          // `countTargets` tiene fuori dai conteggi i target in transizione (draining, initial) e mette
          // in `bad` solo quelli davvero rotti: il flag `deploying` qui non basta, perché il draining
          // continua per tutto il `deregistration_delay` DOPO che ECS ha dichiarato il deploy finito.
          return countTargets(out.TargetHealthDescriptions ?? [])
        }),
      ),
    )
    return per.reduce(
      (a, b) => ({
        total: a.total + b.total,
        healthy: a.healthy + b.healthy,
        transitioning: a.transitioning + b.transitioning,
        registered: a.registered + b.registered,
        bad: [...a.bad, ...b.bad],
        unmeasured: [...a.unmeasured, ...b.unmeasured],
      }),
      { total: 0, healthy: 0, transitioning: 0, registered: 0, bad: [], unmeasured: [] },
    )
  } catch (err) {
    // Permesso mancante o chiamata fallita: non è un guasto, ma nemmeno una conferma. Lo si dice a chi
    // chiama, che altrimenti resterebbe col conteggio dei task: il verde che questa lettura smentisce.
    return { errore: err }
  }
}

// RuntimeProvider per ECS: desired vs running task count di un servizio.
// Permesso richiesto: ecs:DescribeServices.
export async function ecsRuntime(cfg, aws, opts = {}) {
  const t = opts.t ?? ((k) => k)
  const svc = await describeService(cfg, aws)
  if (!svc) return { status: 'unknown', reason: t('ecs.notfound') }

  const { status, desiredCount, runningCount, pendingCount, deploying } = classifyEcs(svc)
  const summary = deploying
    ? t('ecs.deploying', { running: runningCount, desired: desiredCount })
    : t('ecs.tasks', { running: runningCount, desired: desiredCount }) +
      (pendingCount > 0 ? t('ecs.pending', { n: pendingCount }) : '')

  const metrics = [
    {
      label: t('m.tasks'),
      value: `${runningCount}/${desiredCount}`,
      tone: deploying ? 'warning' : status === 'up' ? 'good' : status === 'down' ? 'critical' : status === 'degraded' ? 'warning' : undefined,
    },
  ]
  if (pendingCount > 0) metrics.push({ label: t('m.pending'), value: String(pendingCount), tone: 'warning' })

  // Salute dei target: per un servizio interno è l'unico segnale di liveness, e per uno pubblico dice
  // se il load balancer gli manda davvero traffico. Peggiora lo stato quando i container sono su ma
  // l'ALB non li considera sani — che per chi usa il servizio significa GIÙ.
  const [url, letta] = await Promise.all([ecsAlbUrl(svc, aws), targetHealth(svc, aws)])
  const health = letta?.errore ? null : letta
  if (health && health.total > 0 && !deploying) {
    metrics.push({
      label: t('m.targets'),
      value: `${health.healthy}/${health.total}`,
      tone: health.healthy === health.total ? 'good' : health.healthy === 0 ? 'critical' : 'warning',
    })
  }
  // Task a posto ma target non leggibili: il traffico potrebbe non arrivare, e non lo sappiamo. Un
  // guasto già visto dai task resta tale, e durante un rilascio i target non si giudicano comunque.
  const motivo =
    status !== 'up' || deploying
      ? null
      : letta?.errore
        ? t('ecs.targetsUnreadable', { why: cleanAwsReason(letta.errore, t) })
        : soloNonMisurati(health)
          ? unmeasuredReason(health.unmeasured, t)
          : null
  const finalStatus = motivo ? 'unknown' : applyTargetHealth({ status, desiredCount, deploying }, health).status
  const targetiFuori = Boolean(health && health.total > 0 && health.healthy < health.total && !deploying)
  // I target in transizione non contano nel colore, ma vanno DETTI: senza questa coda un servizio con
  // «2/2 target sani» e un terzo che sta uscendo racconta una flotta più piccola di quella vera, e il
  // caso in cui stanno uscendo tutti mostrerebbe la sola riga dei task, senza nessuna spiegazione.
  const inTransizione = Boolean(health && health.transitioning > 0 && !deploying)
  const codaTransizione = inTransizione
    ? health.total === 0 && !health.unmeasured.length
      ? ` · ${t('alb.alltransitioning', { n: health.transitioning })}`
      : t('alb.transitioning', { n: health.transitioning })
    : ''
  const finalSummary =
    (targetiFuori ? `${summary} · ${t('ecs.targets', { healthy: health.healthy, total: health.total })}` : summary) +
    codaTransizione +
    (health?.total > 0 && health.unmeasured.length && !deploying ? t('alb.unmeasured', { n: health.unmeasured.length }) : '') +
    (motivo ? ` · ${motivo}` : '')
  // In chat il conteggio dei task non spiega niente se il problema sta dietro al load balancer: qui si
  // dice quale target è fuori e con che motivo (dalla stessa risposta AWS già in mano).
  const alert =
    targetiFuori && (health.bad ?? []).length
      ? `${summary} · ${t(health.healthy === 0 && !health.unmeasured.length ? 'alb.allunhealthy' : 'alb.unhealthy', {
          n: health.bad.length,
          // denominatore = target ISCRITTI, transizione compresa: «2 su 8» è la flotta vera, «2 su 2»
          // farebbe sembrare l'intero servizio fuori a chi legge la notifica di notte.
          total: health.registered ?? health.total,
          list: unhealthyList(health.bad),
        })}`
      : undefined

  return {
    status: finalStatus,
    summary: finalSummary,
    ...(motivo ? { reason: motivo } : {}),
    ...(alert ? { alert } : {}),
    // Se il servizio è degradato DAI TARGET (container tutti su, load balancer che non manda traffico),
    // la notifica deve intestare la riga «target»: `task` nominerebbe il segnale che sta bene.
    ...(targetiFuori && status === 'up' ? { causeType: 'alb' } : {}),
    metrics,
    url,
    desiredCount,
    runningCount,
    pendingCount,
    deploying,
    targetHealth: health,
  }
}

// #2 build/deploy zero-config per ECS: tag immagine del task definition in uso
// + timestamp del deploy più recente. Permessi: ecs:DescribeServices,
// ecs:DescribeTaskDefinition. Ritorna { tag?, image?, deployedAt? } o null.
export async function ecsBuildInfo(cfg, aws) {
  const svc = await describeService(cfg, aws)
  if (!svc) return null

  // deploy più recente (PRIMARY) → timestamp; il task definition in uso è il suo.
  const deployments = svc.deployments ?? []
  const primary = deployments.find((d) => d.status === 'PRIMARY') ?? deployments[0]
  const deployedAt = primary?.createdAt ?? null
  const taskDefArn = primary?.taskDefinition ?? svc.taskDefinition
  if (!taskDefArn) return { deployedAt }

  const td = await describeTaskDef(taskDefArn, aws)
  // immagine del primo container (o quello che combacia col service, se dichiarato).
  const containers = td.taskDefinition?.containerDefinitions ?? []
  const image = (cfg.container ? containers.find((c) => c.name === cfg.container) : containers[0])?.image
  // Chi ha deployato: il tag `deployedBy` (la PERSONA, stampata dal buildspec) vince; in fallback
  // `registeredBy` (chi ha registrato la revision — spesso la pipeline).
  const deployedBy = (td.tags ?? []).find((t) => t.key === 'deployedBy')?.value
  return {
    tag: imageTag(image),
    image,
    deployedAt,
    modifiedBy: deployedBy || principalName(td.taskDefinition?.registeredBy),
    revision: td.taskDefinition?.revision ?? null,
  }
}

// "repo:tag" / "repo@sha256:…" → il tag NUDO (o le prime 12 cifre del digest).
// Niente prefisso ":": (a) in card si leggeva come un errore di sintassi (":0e89c21…"), (b) rompeva
// il confronto con la versione ATTESA dichiarata in config (`:v2` !== `v2` → falso mismatch).
export function imageTag(image) {
  if (!image) return null
  const at = image.indexOf('@sha256:')
  if (at !== -1) return image.slice(at + 8, at + 8 + 12)
  const colon = image.lastIndexOf(':')
  // evita di scambiare la porta del registry (host:port/repo) per un tag
  if (colon > image.lastIndexOf('/')) return image.slice(colon + 1)
  return null
}
