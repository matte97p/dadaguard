// Logica di discovery condivisa tra CLI (scripts/discover.js) ed endpoint (/api/discover).
// Read-only su AWS: lista le risorse di un account e le restituisce come candidati
// pronti per la watchlist. Se l'account ha un bucket di state Terraform, marca ogni
// candidato come gestito/non-gestito (#7). NON scrive niente.
import { LambdaClient, ListFunctionsCommand } from '@aws-sdk/client-lambda'
import { ECSClient, ListClustersCommand, ListServicesCommand } from '@aws-sdk/client-ecs'
import {
  AutoScalingClient,
  DescribeAutoScalingGroupsCommand,
} from '@aws-sdk/client-auto-scaling'
import { CloudWatchClient, GetMetricDataCommand, ListMetricsCommand } from '@aws-sdk/client-cloudwatch'
import {
  ElasticLoadBalancingV2Client,
  DescribeLoadBalancersCommand,
} from '@aws-sdk/client-elastic-load-balancing-v2'
import {
  ElastiCacheClient,
  DescribeCacheClustersCommand,
  DescribeReplicationGroupsCommand,
} from '@aws-sdk/client-elasticache'
import { BedrockClient, ListInferenceProfilesCommand } from '@aws-sdk/client-bedrock'
import { clientOpts, cleanAwsReason } from './runtime/awsClient.js'
import { managedResources } from './terraform/state.js'
import { discoverSchedules, minutesToSchedule, testoProblema } from './schedules.js'

async function listLambda(aws) {
  const client = new LambdaClient(clientOpts(aws))
  const names = []
  const desc = {} // FunctionName → Description: già presente in ListFunctions → zero chiamate extra
  let Marker
  do {
    const out = await client.send(new ListFunctionsCommand({ Marker, MaxItems: 50 }))
    for (const f of out.Functions ?? []) {
      names.push(f.FunctionName)
      if (f.Description) desc[f.FunctionName] = f.Description
    }
    Marker = out.NextMarker
  } while (Marker)
  return { names: names.sort(), desc }
}

async function filterActiveLambda(aws, names, days) {
  if (!names.length) return names
  const cw = new CloudWatchClient(clientOpts(aws))
  const endTime = new Date()
  const startTime = new Date(endTime.getTime() - days * 86400 * 1000)
  const mkQuery = (n, i) => ({
    Id: `m${i}`, // l'indice è GLOBALE su `names` → riconducibile anche fra i batch
    MetricStat: {
      Metric: {
        Namespace: 'AWS/Lambda',
        MetricName: 'Invocations',
        Dimensions: [{ Name: 'FunctionName', Value: n }],
      },
      Period: 86400,
      Stat: 'Sum',
    },
    ReturnData: true,
  })
  const active = new Set()
  // GetMetricData ammette al massimo 500 query per chiamata → batch (con >500 lambda crasherebbe).
  const BATCH = 500
  for (let start = 0; start < names.length; start += BATCH) {
    const queries = names.slice(start, start + BATCH).map((n, j) => mkQuery(n, start + j))
    const res = await cw.send(
      new GetMetricDataCommand({ StartTime: startTime, EndTime: endTime, MetricDataQueries: queries }),
    )
    for (const r of res.MetricDataResults ?? []) {
      const sum = (r.Values ?? []).reduce((a, b) => a + b, 0)
      if (sum > 0) active.add(names[Number(r.Id.slice(1))])
    }
  }
  return names.filter((n) => active.has(n))
}

async function listEcs(aws) {
  const client = new ECSClient(clientOpts(aws))
  // paginazione: senza il loop su nextToken si perdono cluster/servizi oltre la prima pagina.
  const clusters = []
  let cTok
  do {
    const out = await client.send(new ListClustersCommand({ nextToken: cTok, maxResults: 100 }))
    clusters.push(...(out.clusterArns ?? []))
    cTok = out.nextToken
  } while (cTok)
  const out = []
  for (const c of clusters) {
    const clusterName = c.split('/').pop()
    let sTok
    do {
      const r = await client.send(new ListServicesCommand({ cluster: c, nextToken: sTok, maxResults: 100 }))
      for (const s of r.serviceArns ?? []) out.push({ cluster: clusterName, service: s.split('/').pop() })
      sTok = r.nextToken
    } while (sTok)
  }
  return out
}

async function listAsg(aws) {
  const client = new AutoScalingClient(clientOpts(aws))
  const groups = []
  let tok
  do {
    const out = await client.send(new DescribeAutoScalingGroupsCommand({ NextToken: tok, MaxRecords: 100 }))
    groups.push(...(out.AutoScalingGroups ?? []))
    tok = out.NextToken
  } while (tok)
  return groups.map((g) => g.AutoScalingGroupName).sort()
}

// Modelli Bedrock EFFETTIVAMENTE invocati: dai metric di CloudWatch (AWS/Bedrock) leggo i ModelId
// che hanno una metrica Invocations. Non è il catalogo (centinaia di foundation model), ma solo
// ciò che l'account ha davvero usato di recente → candidati sensati. Permesso: cloudwatch:ListMetrics.
async function listBedrockModels(aws) {
  const cw = new CloudWatchClient(clientOpts(aws))
  const models = new Set()
  let token
  do {
    const out = await cw.send(
      new ListMetricsCommand({ Namespace: 'AWS/Bedrock', MetricName: 'Invocations', NextToken: token }),
    )
    for (const m of out.Metrics ?? []) {
      const dim = (m.Dimensions ?? []).find((d) => d.Name === 'ModelId')
      if (dim?.Value) models.add(dim.Value)
    }
    token = out.NextToken
  } while (token)
  return [...models].sort()
}

// I profili di inferenza APPLICATIVI, per dare un nome ai modelli scoperti. Su CloudWatch un profilo
// applicativo pubblica le metriche col suo id (`ModelId=ab12cd34ef56`), dodici caratteri che in chat
// non dicono niente: il 16/12/2026 tre allarmi «GIÙ» sono arrivati intestati a tre id, e la prima
// domanda in canale è stata cosa fossero. Il nome lo sa solo Bedrock, quindi si chiede a lui, una
// volta per scoperta. id → { nome, modello }, dove `modello` è il modello di base del profilo.
async function listBedrockProfiles(aws) {
  const client = new BedrockClient(clientOpts(aws))
  const profili = new Map()
  let token
  do {
    const r = await client.send(new ListInferenceProfilesCommand({ typeEquals: 'APPLICATION', nextToken: token }))
    for (const p of r.inferenceProfileSummaries ?? []) {
      if (!p.inferenceProfileId || !p.inferenceProfileName) continue
      profili.set(p.inferenceProfileId, { nome: p.inferenceProfileName, modello: ultimoPezzo(p.models?.[0]?.modelArn) })
    }
    token = r.nextToken
  } while (token)
  return profili
}

// `arn:…:foundation-model/vendor.model-v1:0` → `vendor.model-v1:0`; un id nudo resta com'è.
export function ultimoPezzo(arn) {
  if (!arn) return null
  const s = String(arn)
  return s.slice(s.lastIndexOf('/') + 1) || null
}

// Un id di modello ha sempre il fornitore davanti col punto (`vendor.model`, `eu.vendor.model`); un
// profilo applicativo è un id opaco senza punti, o il suo ARN. Solo per questi serve chiedere il nome.
export const eProfiloApplicativo = (modelId) => /application-inference-profile\//.test(modelId) || !String(modelId).includes('.')

// Il nome del profilo come lo si legge in chat. Il prefisso `<progetto>-<ambiente>-` che molti si
// danno per tenere separati gli ambienti lo ripete già il tag `[PROD]` della riga, quindi si toglie;
// senza quel prefisso il nome resta intero.
export function nomeProfilo(nome) {
  const corto = String(nome).replace(/^[a-z0-9]+-(?:production|prod|staging|stage|stg|development|dev|test)-/i, '')
  return corto || String(nome)
}

// Il servizio di un modello Bedrock scoperto: col nome del profilo quando c'è, con l'id altrimenti
// (profilo cancellato, permesso mancante). La chiave di lettura resta `model`, cioè l'id che CloudWatch
// usa come dimension: il nome serve solo a chi legge.
export function servizioBedrock(model, profili = new Map()) {
  const p = profili.get(ultimoPezzo(model)) ?? null
  if (!p) return { name: model, kind: 'bedrock', aws: { type: 'bedrock', model } }
  return { name: nomeProfilo(p.nome), kind: 'bedrock', aws: { type: 'bedrock', model, profilo: p.nome, modello: p.modello } }
}

// Valori distinti di una dimension da ListMetrics (es. EndpointName per SageMaker). Best-effort.
async function listMetricDimension(aws, namespace, metricName, dimName) {
  const cw = new CloudWatchClient(clientOpts(aws))
  const vals = new Set()
  let token
  do {
    const r = await cw.send(new ListMetricsCommand({ Namespace: namespace, MetricName: metricName, NextToken: token }))
    for (const m of r.Metrics ?? []) {
      const v = (m.Dimensions ?? []).find((d) => d.Name === dimName)?.Value
      if (v) vals.add(v)
    }
    token = r.NextToken
  } while (token)
  return [...vals].sort()
}

// Domini OpenSearch dai metric AWS/ES: salvo le dimension COMPLETE (ClientId+DomainName) perché
// servono al provider per interrogare CloudWatch.
async function listOpenSearchDomains(aws) {
  const cw = new CloudWatchClient(clientOpts(aws))
  const out = []
  const seen = new Set()
  let token
  do {
    const r = await cw.send(
      new ListMetricsCommand({ Namespace: 'AWS/ES', MetricName: 'ClusterStatus.red', NextToken: token }),
    )
    for (const m of r.Metrics ?? []) {
      const dims = m.Dimensions ?? []
      const domain = dims.find((d) => d.Name === 'DomainName')?.Value
      if (!domain || seen.has(domain)) continue
      seen.add(domain)
      out.push({
        domain,
        clientId: dims.find((d) => d.Name === 'ClientId')?.Value,
        dimensions: dims.map((d) => ({ Name: d.Name, Value: d.Value })),
      })
    }
    token = r.NextToken
  } while (token)
  return out.sort((a, b) => a.domain.localeCompare(b.domain))
}

// Load balancer (elbv2: application e network). Senza questi la topologia non ha un INGRESSO: la
// deduzione degli archi `lb` parte dai servizi con `aws.type === 'alb'` e, non trovandone, esce
// subito — il grafo restava senza il nodo da cui entra il traffico.
async function listLoadBalancers(aws) {
  const client = new ElasticLoadBalancingV2Client(clientOpts(aws))
  const out = []
  let marker
  do {
    const r = await client.send(new DescribeLoadBalancersCommand({ Marker: marker }))
    for (const lb of r.LoadBalancers ?? []) {
      if (!lb.LoadBalancerName || !lb.LoadBalancerArn) continue
      out.push({ name: lb.LoadBalancerName, arn: lb.LoadBalancerArn, lbType: lb.Type ?? null })
    }
    marker = r.NextMarker
  } while (marker)
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// Cache ElastiCache, UNA per cache logica. Un Redis a due nodi risponde con `<gruppo>-001` e
// `<gruppo>-002`: elencare i nodi darebbe due voci di cui nessuna è «il Redis». Quindi si elencano i
// replication group, e i cluster singoli solo se non appartengono a un gruppo.
async function listCaches(aws) {
  const client = new ElastiCacheClient(clientOpts(aws))
  const out = []
  const grouped = new Set()

  let marker
  do {
    const r = await client.send(new DescribeReplicationGroupsCommand({ Marker: marker }))
    for (const g of r.ReplicationGroups ?? []) {
      if (!g.ReplicationGroupId) continue
      for (const m of g.MemberClusters ?? []) grouped.add(m)
      out.push({
        name: g.ReplicationGroupId,
        aws: { type: 'elasticache', replicationGroup: g.ReplicationGroupId },
        description: g.Description || undefined,
      })
    }
    marker = r.Marker
  } while (marker)

  marker = undefined
  do {
    const r = await client.send(new DescribeCacheClustersCommand({ Marker: marker, ShowCacheNodeInfo: false }))
    for (const c of r.CacheClusters ?? []) {
      if (!c.CacheClusterId || c.ReplicationGroupId || grouped.has(c.CacheClusterId)) continue
      out.push({ name: c.CacheClusterId, aws: { type: 'elasticache', cluster: c.CacheClusterId } })
    }
    marker = r.Marker
  } while (marker)

  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// SES è attivo nell'account? (esistono metriche di invio)
async function sesActive(aws) {
  const cw = new CloudWatchClient(clientOpts(aws))
  const r = await cw.send(new ListMetricsCommand({ Namespace: 'AWS/SES', MetricName: 'Send' }))
  return (r.Metrics ?? []).length > 0
}

// Mappa i candidati discovery → voci servizio pronte per getStatus (in memoria, read-only).
// Pura/testabile. Usata dall'auto-discovery zero-config (server/autodiscover.js).
// region: se passata (sweep multi-region #8) viene iniettata in aws.region del servizio.
export function candidatesToServices(candidates, accountKey, region) {
  return (candidates ?? []).map((c) => ({
    name: c.name,
    account: accountKey,
    aws: region ? { ...c.aws, region } : c.aws,
    ...(c.managed !== undefined ? { managed: c.managed } : {}),
    ...(c.description ? { description: c.description } : {}),
    ...(c.rete ? { rete: c.rete } : {}),
  }))
}

// Ritorna { candidates: [{ name, kind, aws, managed? }], activeInfo, tfState? }.
export async function discover({ profile, roleArn, externalId, region, activeDays = 30, exclude, all, stateBucket } = {}) {
  const aws = { profile, roleArn, externalId, region }
  const ex = exclude ? new RegExp(exclude) : null

  // Ogni lettura che FALLISCE va raccolta, non inghiottita. Prima ogni collettore aveva il suo
  // `.catch(() => [])` muto: il risultato era che un account senza permessi, o un ruolo che non si
  // riesce ad assumere, produceva «zero risorse e zero log» — cioè il pannello diceva «qui non c'è
  // niente» quando il vero significato era «non sono riuscito a guardare». Per un monitor è il
  // fallimento peggiore possibile: non si distingue dal successo.
  //
  // Le API di elenco AWS non danno errore quando non c'è nulla: restituiscono una lista vuota. Quindi
  // un errore qui è SEMPRE un problema reale (permessi, ruolo, throttling), mai "niente da vedere".
  const problems = []
  const soft = (what, promise, fallback) =>
    promise.catch((err) => {
      problems.push({ what, err: cleanAwsReason(err) })
      return fallback
    })

  let [lam, ecs, asgs, schedules, bedrockModels, smEndpoints, osDomains, ses, lbs, caches] = await Promise.all([
    soft('lambda', listLambda(aws), { names: [], desc: {} }),
    soft('ecs', listEcs(aws), []),
    soft('asg', listAsg(aws), []),
    soft('schedules', discoverSchedules(aws), { lambdas: new Map(), ecs: [] }),
    soft('bedrock', listBedrockModels(aws), []),
    soft('sagemaker', listMetricDimension(aws, 'AWS/SageMaker', 'Invocations', 'EndpointName'), []),
    soft('opensearch', listOpenSearchDomains(aws), []),
    soft('ses', sesActive(aws), false),
    soft('loadbalancer', listLoadBalancers(aws), []),
    soft('elasticache', listCaches(aws), []),
  ])
  // Gli schedule letti a metà: quelli buoni restano, il resto si dice come ogni altra lettura mancata.
  for (const g of schedules.problems ?? []) problems.push({ what: 'schedules', err: testoProblema(g) })
  // I nomi dei profili applicativi si chiedono solo se fra i modelli ce n'è uno: un account che chiama
  // i modelli per id non paga la lettura, e non vede un problema di permessi che non lo riguarda.
  const bedrockProfiles = bedrockModels.some(eProfiloApplicativo)
    ? await soft('bedrock-profiles', listBedrockProfiles(aws), new Map())
    : new Map()
  let lambdas = lam.names
  const lamDesc = lam.desc // FunctionName → Description (per la card, senza chiamate extra)

  let activeInfo = null
  if (!all && lambdas.length) {
    const total = lambdas.length
    const active = new Set(await soft('lambda-invocazioni', filterActiveLambda(aws, lambdas, activeDays), lambdas))
    // I cron (Lambda con schedule) vanno tenuti SEMPRE, anche a 0 invocazioni: un cron spento o
    // rotto è proprio ciò che il monitor deve mostrare (badge disabilitato / dead-man switch), non
    // nascondere. Union: attivi ∪ schedulati.
    lambdas = lambdas.filter((n) => active.has(n) || schedules.lambdas.has(n))
    activeInfo = { kept: lambdas.length, total, days: activeDays }
  }

  const ecsCron = /task-definition\/([^:/]+)/
  if (ex) {
    lambdas = lambdas.filter((n) => !ex.test(n))
    ecs = ecs.filter((e) => !ex.test(e.service))
    asgs = asgs.filter((n) => !ex.test(n))
    bedrockModels = bedrockModels.filter((m) => !ex.test(m))
    smEndpoints = smEndpoints.filter((n) => !ex.test(n))
    osDomains = osDomains.filter((d) => !ex.test(d.domain))
    lbs = lbs.filter((l) => !ex.test(l.name))
    caches = caches.filter((c) => !ex.test(c.name))
    schedules.ecs = schedules.ecs.filter((e) => !ex.test(ecsCron.exec(e.taskDefArn)?.[1] ?? e.name))
  }

  const candidates = [
    ...lambdas.map((n) => {
      const svcAws = { type: 'lambda', function: n, windowMinutes: 60 }
      const sched = schedules.lambdas.get(n)
      if (sched?.minutes) {
        svcAws.schedule = minutesToSchedule(sched.minutes) // cadenza attesa → attiva il dead-man switch
        svcAws.scheduleExpr = sched.expr // espressione originale, per la UI
        svcAws.scheduleTz = sched.tz ?? null // fuso dell'espressione (EventBridge Scheduler); null = UTC
        svcAws.scheduleState = sched.state // ENABLED/DISABLED → 'disabled' se lo schedule è spento di proposito
      }
      return { name: n, kind: 'lambda', aws: svcAws, ...(lamDesc[n] ? { description: lamDesc[n] } : {}) }
    }),
    ...ecs.map((e) => ({
      name: e.service,
      kind: 'ecs',
      aws: { type: 'ecs', cluster: e.cluster, service: e.service },
    })),
    // Cron su ECS RunTask (EventBridge Scheduler → RunTask): niente servizio long-running, solo una
    // task-def schedulata. Il nome = famiglia della task-def (es. acme-<env>-cron-refresh-bi-mvs).
    ...schedules.ecs.map((e) => {
      const family = ecsCron.exec(e.taskDefArn)?.[1] ?? e.name
      const svcAws = {
        type: 'ecs-scheduled',
        cluster: e.cluster,
        taskDefinition: e.taskDefArn,
        scheduleExpr: e.expr,
        scheduleTz: e.tz ?? null,
        scheduleState: e.state,
        windowMinutes: 60,
      }
      if (e.minutes) {
        svcAws.schedule = minutesToSchedule(e.minutes)
        svcAws.scheduleMinutes = e.minutes // cadenza in minuti per il dead-man switch del provider
      }
      // Fuori da `aws`, che è la configurazione che si può copiare in services.yaml: questa si legge e basta.
      return { name: family, kind: 'ecs-scheduled', aws: svcAws, ...(e.rete ? { rete: e.rete } : {}) }
    }),
    ...asgs.map((n) => ({ name: n, kind: 'asg', aws: { type: 'asg', asg: n } })),
    ...bedrockModels.map((model) => servizioBedrock(model, bedrockProfiles)),
    ...smEndpoints.map((endpoint) => ({ name: endpoint, kind: 'sagemaker', aws: { type: 'sagemaker', endpoint } })),
    ...osDomains.map((d) => ({
      name: d.domain,
      kind: 'opensearch',
      aws: { type: 'opensearch', domain: d.domain, clientId: d.clientId, dimensions: d.dimensions },
    })),
    // L'ARN, non il nome: `DescribeLoadBalancers` per nome fa una lettura in più a ogni check, e un
    // LB ricreato con lo stesso nome è un'altra risorsa.
    ...lbs.map((l) => ({
      name: l.name,
      kind: 'alb',
      aws: { type: 'alb', arn: l.arn, name: l.name, ...(l.lbType ? { lbType: l.lbType } : {}) },
    })),
    ...caches.map((c) => ({
      name: c.name,
      kind: 'elasticache',
      aws: c.aws,
      ...(c.description ? { description: c.description } : {}),
    })),
    ...(ses ? [{ name: 'ses', kind: 'ses', aws: { type: 'ses' } }] : []),
  ]

  // #7: confronto con lo state Terraform → managed true/false per candidato.
  let tfState = null
  if (stateBucket) {
    try {
      const { managed, stateCount } = await managedResources({ profile, roleArn, externalId, region, stateBucket })
      for (const c of candidates) c.managed = managed[c.kind]?.has(c.name) ?? false
      tfState = { stateCount, unmanaged: candidates.filter((c) => !c.managed).length }
    } catch (err) {
      tfState = { error: err.message }
    }
  }

  return { candidates, activeInfo, tfState, problems }
}
