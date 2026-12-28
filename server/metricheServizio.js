// Le METRICHE di UN servizio, per la sua pagina: traffico, errori, tempi, risorse, tutte sulla stessa
// griglia di tempo. Ogni tipo di risorsa ha i suoi pannelli (`PANNELLI`): una coda non ha un tempo di
// risposta e un database non ha richieste, e un grafico vuoto per forza e' peggio di uno che non c'e'.
//
// Costo: GetMetricData si paga a METRICA chiesta (0,01 $ ogni 1.000), non a punto. Una pagina ne chiede al
// massimo una quindicina, cioe' un centesimo ogni settanta aperture a cache fredda. Per questo si legge
// una finestra DOPPIA: il periodo prima, che serve a dire «+40% rispetto a prima», non costa niente in piu'.
//
// Il volume dei log arriva da `AWS/Logs IncomingLogEvents`, non dai log: dice quante righe sono state
// scritte in ogni fascia senza leggerne una. E' anche come si sa QUANDO un servizio ha scritto l'ultima
// volta, quando nella finestra scelta non c'e' niente.
import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch'
import { ElastiCacheClient, DescribeReplicationGroupsCommand } from '@aws-sdk/client-elasticache'
import { bersagliDi } from './andamentoServizi.js'
import { resourceId } from './autodiscover.js'
import { resolveLogGroup } from './logs.js'
import { clientOpts, cleanAwsReason } from './runtime/awsClient.js'

export const ORE_SERVIZIO = [1, 6, 24, 168]
// 60, 72, 96 e 168 fasce: quante un grafico di mezza pagina riesce a mostrare. Il passo rispetta le
// granularita' di CloudWatch (vedi runtime/cw.js) anche sulla finestra doppia: a due settimane bastano
// 300 secondi, e qui sono 3.600.
const PASSO_S = { 1: 60, 6: 300, 24: 900, 168: 3600 }
// Quanto indietro si cerca l'ultima riga di log quando la finestra e' vuota.
const GIORNI_ULTIMA = 14

// La chiave della cache. ⚠️ `resourceId` da solo non basta: per i tipi senza identificatore (un modello, la
// posta) e' null, e tutti si dividevano la prima risposta: i grafici di uno sotto il nome di un altro.
export const chiaveMetriche = (s, ore) => [s.account ?? '', s.aws?.type ?? '', s.name, resourceId(s) ?? '', ore].join('|')

export function oreServizio(q) {
  const n = Number(q)
  if (q == null || q === '' || !Number.isFinite(n)) return 24
  return ORE_SERVIZIO.find((o) => n <= o) ?? ORE_SERVIZIO.at(-1)
}

// Come `grigliaAndamento`: fasce allineate al passo, e l'ultima e' l'ultima CHIUSA. Puro.
export function grigliaServizio(ore, ora = Date.now()) {
  const passoMs = PASSO_S[ore] * 1000
  const punti = Math.round((ore * 3_600_000) / passoMs)
  const fine = Math.floor(ora / passoMs) * passoMs
  return { ore, inizio: fine - punti * passoMs, passoMs, punti }
}

// Una serie: chiave, nome della metrica, statistica. `scala` porta il valore all'unita' del pannello (i
// tempi degli ALB sono in secondi). Le `Sum` senza punti valgono ZERO, perche' CloudWatch non pubblica i
// conteggi a zero; le altre restano «nessun dato».
const s = (k, nome, stat, scala = 1) => ({ k, nome, stat, scala })

const WEB = (d) => [
  { k: 'richieste', unita: 'n', ns: 'AWS/ApplicationELB', dims: d, serie: [s('richieste', 'RequestCount', 'Sum')] },
  {
    k: 'errori',
    unita: 'n',
    ns: 'AWS/ApplicationELB',
    dims: d,
    su: 'richieste',
    serie: [s('errori5xx', 'HTTPCode_Target_5XX_Count', 'Sum')],
  },
  {
    k: 'tempo',
    unita: 'ms',
    ns: 'AWS/ApplicationELB',
    dims: d,
    peso: 'richieste',
    serie: [s('p50', 'TargetResponseTime', 'p50', 1000), s('p95', 'TargetResponseTime', 'p95', 1000)],
  },
]

const dim = (o) => Object.entries(o).map(([Name, Value]) => ({ Name, Value }))
const coda = (arn) => String(arn ?? '').split(':').pop()

// I pannelli di un servizio, dalla sua config e da quello che si e' risolto su AWS (`extra`: il target
// group di un ECS, i nodi di un Redis). [] = un tipo senza metriche sue. Puro.
export function pannelliDi(cfg = {}, extra = {}) {
  const web = extra.lb ? WEB(dim({ LoadBalancer: extra.lb, ...(extra.tg ? { TargetGroup: extra.tg } : {}) })) : []
  switch (cfg.type) {
    case 'ecs': {
      const d = dim({ ClusterName: String(cfg.cluster ?? '').split('/').pop(), ServiceName: cfg.service })
      return [
        ...web,
        { k: 'cpu', unita: 'pct', ns: 'AWS/ECS', dims: d, serie: [s('media', 'CPUUtilization', 'Average'), s('massimo', 'CPUUtilization', 'Maximum')] },
        { k: 'memoria', unita: 'pct', ns: 'AWS/ECS', dims: d, serie: [s('media', 'MemoryUtilization', 'Average'), s('massimo', 'MemoryUtilization', 'Maximum')] },
      ]
    }
    case 'alb':
      return web
    case 'lambda': {
      const d = dim({ FunctionName: cfg.function })
      return [
        { k: 'chiamate', unita: 'n', ns: 'AWS/Lambda', dims: d, serie: [s('chiamate', 'Invocations', 'Sum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/Lambda', dims: d, su: 'chiamate', serie: [s('errori', 'Errors', 'Sum'), s('rifiutate', 'Throttles', 'Sum')] },
        { k: 'durata', unita: 'ms', ns: 'AWS/Lambda', dims: d, peso: 'chiamate', serie: [s('p50', 'Duration', 'p50'), s('p95', 'Duration', 'p95')] },
      ]
    }
    case 'rds': {
      const d = dim(cfg.cluster ? { DBClusterIdentifier: cfg.cluster } : { DBInstanceIdentifier: cfg.instance })
      return [
        { k: 'cpu', unita: 'pct', ns: 'AWS/RDS', dims: d, serie: [s('media', 'CPUUtilization', 'Average'), s('massimo', 'CPUUtilization', 'Maximum')] },
        { k: 'connessioni', unita: 'n', ns: 'AWS/RDS', dims: d, serie: [s('connessioni', 'DatabaseConnections', 'Maximum')] },
        { k: 'latenzaDisco', unita: 'ms', ns: 'AWS/RDS', dims: d, serie: [s('lettura', 'ReadLatency', 'Average', 1000), s('scrittura', 'WriteLatency', 'Average', 1000)] },
        { k: 'memoriaLibera', unita: 'byte', ns: 'AWS/RDS', dims: d, serie: [s('libera', 'FreeableMemory', 'Minimum')] },
        // Aurora non ha un disco che finisce: li' la metrica non esiste, e il pannello non esce.
        ...(cfg.cluster ? [] : [{ k: 'discoLibero', unita: 'byte', ns: 'AWS/RDS', dims: d, riassunto: 'ultimo', serie: [s('libero', 'FreeStorageSpace', 'Minimum')] }]),
      ]
    }
    case 'sqs': {
      const d = dim({ QueueName: String(cfg.queue ?? '').split('/').pop() })
      return [
        { k: 'inCoda', unita: 'n', ns: 'AWS/SQS', dims: d, riassunto: 'ultimo', serie: [s('inCoda', 'ApproximateNumberOfMessagesVisible', 'Maximum')] },
        { k: 'attesa', unita: 'ms', ns: 'AWS/SQS', dims: d, riassunto: 'ultimo', serie: [s('attesa', 'ApproximateAgeOfOldestMessage', 'Maximum', 1000)] },
        { k: 'messaggi', unita: 'n', ns: 'AWS/SQS', dims: d, serie: [s('arrivati', 'NumberOfMessagesSent', 'Sum'), s('lavorati', 'NumberOfMessagesDeleted', 'Sum')] },
      ]
    }
    case 'elasticache': {
      const d = (extra.nodi ?? [cfg.cluster]).filter(Boolean).map((n) => dim({ CacheClusterId: n }))
      if (!d.length) return []
      return [
        { k: 'cpu', unita: 'pct', ns: 'AWS/ElastiCache', dims: d, serie: [s('massimo', 'EngineCPUUtilization', 'Maximum')] },
        { k: 'memoria', unita: 'pct', ns: 'AWS/ElastiCache', dims: d, serie: [s('massimo', 'DatabaseMemoryUsagePercentage', 'Maximum')] },
        { k: 'connessioni', unita: 'n', ns: 'AWS/ElastiCache', dims: d, serie: [s('connessioni', 'CurrConnections', 'Maximum')] },
        { k: 'chiaviTolte', unita: 'n', ns: 'AWS/ElastiCache', dims: d, serie: [s('tolte', 'Evictions', 'Sum')] },
      ]
    }
    case 'dynamodb': {
      const d = dim({ TableName: cfg.table })
      return [
        { k: 'consumo', unita: 'n', ns: 'AWS/DynamoDB', dims: d, serie: [s('lettura', 'ConsumedReadCapacityUnits', 'Sum'), s('scrittura', 'ConsumedWriteCapacityUnits', 'Sum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/DynamoDB', dims: d, serie: [s('letturaRifiutata', 'ReadThrottleEvents', 'Sum'), s('scritturaRifiutata', 'WriteThrottleEvents', 'Sum')] },
      ]
    }
    case 'apigateway': {
      const d = dim({ ApiName: cfg.apiName, ...(cfg.stage ? { Stage: cfg.stage } : {}) })
      return [
        { k: 'richieste', unita: 'n', ns: 'AWS/ApiGateway', dims: d, serie: [s('richieste', 'Count', 'Sum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/ApiGateway', dims: d, su: 'richieste', serie: [s('errori5xx', '5XXError', 'Sum'), s('errori4xx', '4XXError', 'Sum')] },
        { k: 'tempo', unita: 'ms', ns: 'AWS/ApiGateway', dims: d, peso: 'richieste', serie: [s('p50', 'Latency', 'p50'), s('p95', 'Latency', 'p95')] },
      ]
    }
    case 'kinesis': {
      const d = dim({ StreamName: cfg.stream })
      return [
        { k: 'messaggi', unita: 'n', ns: 'AWS/Kinesis', dims: d, serie: [s('arrivati', 'IncomingRecords', 'Sum')] },
        { k: 'attesa', unita: 'ms', ns: 'AWS/Kinesis', dims: d, riassunto: 'ultimo', serie: [s('attesa', 'GetRecords.IteratorAgeMilliseconds', 'Maximum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/Kinesis', dims: d, serie: [s('scritturaRifiutata', 'WriteProvisionedThroughputExceeded', 'Sum'), s('letturaRifiutata', 'ReadProvisionedThroughputExceeded', 'Sum')] },
      ]
    }
    case 'sfn': {
      const d = dim({ StateMachineArn: cfg.arn })
      return [
        { k: 'esecuzioni', unita: 'n', ns: 'AWS/States', dims: d, serie: [s('avviate', 'ExecutionsStarted', 'Sum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/States', dims: d, su: 'esecuzioni', serie: [s('fallite', 'ExecutionsFailed', 'Sum'), s('scadute', 'ExecutionsTimedOut', 'Sum')] },
        { k: 'durata', unita: 'ms', ns: 'AWS/States', dims: d, serie: [s('p50', 'ExecutionTime', 'p50'), s('p95', 'ExecutionTime', 'p95')] },
      ]
    }
    case 'ec2': {
      const d = dim({ InstanceId: cfg.instanceId })
      return [
        { k: 'cpu', unita: 'pct', ns: 'AWS/EC2', dims: d, serie: [s('media', 'CPUUtilization', 'Average'), s('massimo', 'CPUUtilization', 'Maximum')] },
        { k: 'rete', unita: 'byte', ns: 'AWS/EC2', dims: d, serie: [s('entrata', 'NetworkIn', 'Sum'), s('uscita', 'NetworkOut', 'Sum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/EC2', dims: d, serie: [s('controlliFalliti', 'StatusCheckFailed', 'Maximum')] },
      ]
    }
    case 'cloudfront': {
      const d = dim({ DistributionId: cfg.id, Region: 'Global' })
      return [
        { k: 'richieste', unita: 'n', ns: 'AWS/CloudFront', dims: d, serie: [s('richieste', 'Requests', 'Sum')] },
        { k: 'quotaErrori', unita: 'pct', ns: 'AWS/CloudFront', dims: d, peso: 'richieste', serie: [s('errori5xx', '5xxErrorRate', 'Average'), s('errori4xx', '4xxErrorRate', 'Average')] },
        { k: 'rete', unita: 'byte', ns: 'AWS/CloudFront', dims: d, serie: [s('uscita', 'BytesDownloaded', 'Sum')] },
      ]
    }
    case 'sns': {
      const d = dim({ TopicName: coda(cfg.arn) })
      return [
        { k: 'messaggi', unita: 'n', ns: 'AWS/SNS', dims: d, serie: [s('arrivati', 'NumberOfMessagesPublished', 'Sum')] },
        { k: 'errori', unita: 'n', ns: 'AWS/SNS', dims: d, serie: [s('nonConsegnati', 'NumberOfNotificationsFailed', 'Sum')] },
      ]
    }
    case 'opensearch': {
      if (!cfg.clientId) return []
      const d = dim({ DomainName: cfg.domain, ClientId: cfg.clientId })
      return [
        { k: 'cpu', unita: 'pct', ns: 'AWS/ES', dims: d, serie: [s('media', 'CPUUtilization', 'Average'), s('massimo', 'CPUUtilization', 'Maximum')] },
        { k: 'memoria', unita: 'pct', ns: 'AWS/ES', dims: d, serie: [s('massimo', 'JVMMemoryPressure', 'Maximum')] },
        { k: 'tempo', unita: 'ms', ns: 'AWS/ES', dims: d, serie: [s('ricerca', 'SearchLatency', 'Average')] },
        { k: 'discoLibero', unita: 'byte', ns: 'AWS/ES', dims: d, riassunto: 'ultimo', serie: [s('libero', 'FreeStorageSpace', 'Minimum', 1_048_576)] },
      ]
    }
    case 'bedrock': {
      const d = cfg.model ? dim({ ModelId: cfg.model }) : []
      return [
        { k: 'chiamate', unita: 'n', ns: 'AWS/Bedrock', dims: d, serie: [s('chiamate', 'Invocations', 'Sum')] },
        {
          k: 'errori',
          unita: 'n',
          ns: 'AWS/Bedrock',
          dims: d,
          su: 'chiamate',
          serie: [s('erroriServer', 'InvocationServerErrors', 'Sum'), s('erroriClient', 'InvocationClientErrors', 'Sum'), s('rifiutate', 'InvocationThrottles', 'Sum')],
        },
        { k: 'tempo', unita: 'ms', ns: 'AWS/Bedrock', dims: d, peso: 'chiamate', serie: [s('p50', 'InvocationLatency', 'p50'), s('p95', 'InvocationLatency', 'p95')] },
        { k: 'token', unita: 'n', ns: 'AWS/Bedrock', dims: d, serie: [s('entrata', 'InputTokenCount', 'Sum'), s('uscita', 'OutputTokenCount', 'Sum')] },
      ]
    }
    default:
      return []
  }
}

// Un pannello puo' avere piu' insiemi di dimensioni (i nodi di un Redis): una query per ognuno.
const insiemi = (p) => (Array.isArray(p.dims[0]) ? p.dims : [p.dims])

export const pannelloLog = (gruppo) => ({ k: 'log', unita: 'n', ns: 'AWS/Logs', dims: dim({ LogGroupName: gruppo }), serie: [s('righe', 'IncomingLogEvents', 'Sum')] })

// Le query di GetMetricData. L'Id dice da dove viene (`p<pannello>s<serie>d<insieme>`). Puro.
export function queryServizio(pannelli, periodoS) {
  return pannelli.flatMap((p, i) =>
    p.serie.flatMap((x, j) =>
      insiemi(p).map((Dimensions, n) => ({
        Id: `p${i}s${j}d${n}`,
        ReturnData: true,
        MetricStat: { Metric: { Namespace: p.ns, MetricName: x.nome, Dimensions }, Period: periodoS, Stat: x.stat },
      })),
    ),
  )
}

const noti = (v) => v.filter((x) => x != null)
const somma = (v) => v.reduce((a, b) => a + b, 0)

// Il numero di un pannello su un pezzo di finestra: il totale per i conteggi, l'ultimo valore per cio' che
// conta ADESSO (quanti in coda), la media per il resto, pesata sul traffico quando c'e' (un'ora di notte con
// tre richieste lente non deve pesare quanto quella di punta). Puro.
export function riassunto(p, valori, pesi = null) {
  const buoni = noti(valori)
  if (!buoni.length) return null
  if (p.riassunto === 'ultimo') return buoni.at(-1)
  if (p.serie[0].stat === 'Sum') return somma(buoni)
  if (pesi) {
    const coppie = valori.map((v, i) => [v, pesi[i] ?? 0]).filter(([v, w]) => v != null && w > 0)
    const tot = somma(coppie.map(([, w]) => w))
    if (tot > 0) return somma(coppie.map(([v, w]) => v * w)) / tot
  }
  return somma(buoni) / buoni.length
}

// Dai risultati ai pannelli, sulla griglia. `inizioLetto` e' l'inizio della finestra DOPPIA: la prima meta' e'
// il periodo prima, e di lui esce solo il numero (`prima`). Una serie che CloudWatch non ha potuto leggere e'
// tutta null e porta `nonLetta`: gli zeri direbbero «nessun errore». Puro.
export function componiServizio(pannelli, risultati, g) {
  const perId = new Map((risultati ?? []).map((r) => [r.Id, r]))
  const tutte = pannelli.map((p, i) => {
    const serie = p.serie.map((x, j) => {
      const pezzi = insiemi(p).map((_, n) => perId.get(`p${i}s${j}d${n}`))
      const nonLetta = pezzi.some((r) => !r || r.StatusCode === 'InternalError' || r.StatusCode === 'Forbidden')
      const conta = x.stat === 'Sum'
      const v = Array(g.punti * 2).fill(conta && !nonLetta ? 0 : null)
      if (!nonLetta)
        for (const r of pezzi)
          (r.Timestamps ?? []).forEach((t, n) => {
            const k = Math.round((new Date(t).getTime() - (g.inizio - g.punti * g.passoMs)) / g.passoMs)
            const y = Number(r.Values?.[n]) * x.scala
            if (k < 0 || k >= v.length || !Number.isFinite(y)) return
            v[k] = conta ? v[k] + y : v[k] == null ? y : Math.max(v[k], y)
          })
      return { k: x.k, v, nonLetta }
    })
    return { p, serie }
  })
  return tutte.map(({ p, serie }) => {
    const peso = p.peso ? tutte.find((x) => x.p.k === p.peso)?.serie[0].v : null
    const base = p.su ? tutte.find((x) => x.p.k === p.su)?.serie[0].v : null
    // Il numero in testa: la somma delle serie per gli errori (rifiutate comprese), la serie che dice la
    // cosa peggiore per i tempi (p95), la prima per tutto il resto.
    const guida = serie.find((x) => x.k === 'p95') ?? serie[0]
    const pezzo = (da, a) => {
      if (p.su) {
        const tot = serie.every((x) => x.nonLetta) ? null : somma(serie.map((x) => somma(noti(x.v.slice(da, a)))))
        const su = base ? somma(noti(base.slice(da, a))) : 0
        return { valore: tot, quota: tot != null && su > 0 ? tot / su : null }
      }
      return { valore: riassunto(p, guida.v.slice(da, a), peso?.slice(da, a)), quota: null }
    }
    const ora = pezzo(g.punti, g.punti * 2)
    const prima = pezzo(0, g.punti)
    return {
      k: p.k,
      unita: p.unita,
      guida: guida.k,
      valore: ora.valore,
      prima: prima.valore,
      ...(p.su ? { quota: ora.quota, quotaPrima: prima.quota } : {}),
      serie: serie.map((x) => ({ k: x.k, conta: p.serie.find((y) => y.k === x.k).stat === 'Sum', valori: x.v.slice(g.punti).map(arrotonda), ...(x.nonLetta ? { nonLetta: true } : {}) })),
    }
  })
}

// Tre cifre significative oltre la virgola: un tempo di 41,2857142 ms pesa nel JSON e non dice di piu'.
const arrotonda = (v) => (v == null ? null : Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 1000) / 1000)

// L'ultima fascia oraria in cui un gruppo di log ha ricevuto righe, o null. Puro.
export function ultimaRiga(r, passoMs = 3_600_000) {
  const t = (r?.Timestamps ?? []).filter((_, i) => r.Values?.[i] > 0).map((x) => new Date(x).getTime())
  if (!t.length) return null
  const da = Math.max(...t)
  return { da, a: da + passoMs }
}

async function leggi(cw, query, inizio, fine) {
  const fuori = []
  let NextToken
  do {
    const out = await cw.send(new GetMetricDataCommand({ StartTime: new Date(inizio), EndTime: new Date(fine), ScanBy: 'TimestampAscending', MetricDataQueries: query, NextToken }))
    for (const r of out.MetricDataResults ?? []) {
      const gia = fuori.find((x) => x.Id === r.Id)
      if (!gia) fuori.push({ ...r, Timestamps: [...(r.Timestamps ?? [])], Values: [...(r.Values ?? [])] })
      else {
        gia.Timestamps.push(...(r.Timestamps ?? []))
        gia.Values.push(...(r.Values ?? []))
        gia.StatusCode = r.StatusCode
      }
    }
    NextToken = out.NextToken
  } while (NextToken)
  return fuori
}

// Quello che la config non dice: il target group di un ECS, i nodi di un Redis.
async function risolvi(service, aws) {
  const cfg = service.aws ?? {}
  if (cfg.type === 'ecs' || cfg.type === 'alb') return (await bersagliDi(service.account, [service], aws))[0] ?? {}
  if (cfg.type === 'elasticache' && cfg.replicationGroup) {
    const o = await new ElastiCacheClient(clientOpts(aws)).send(new DescribeReplicationGroupsCommand({ ReplicationGroupId: cfg.replicationGroup }))
    return { nodi: o.ReplicationGroups?.[0]?.MemberClusters ?? [] }
  }
  return {}
}

export function payloadServizio({ g, tipo, pannelli, risultati, gruppo = null, ultima = null, avviso = null }) {
  const tutti = componiServizio(pannelli, risultati, g)
  const log = gruppo ? tutti.pop() : null
  return {
    ...g,
    tipo,
    // Una metrica che su questa risorsa non esiste (il disco di Aurora) esce tutta vuota: niente pannello.
    pannelli: tutti.filter((p) => p.serie.some((x) => x.nonLetta || x.conta || x.valori.some((v) => v != null))),
    log: log && { gruppo, righe: log.serie[0].valori, totale: log.valore, ultima, ...(log.serie[0].nonLetta ? { nonLetta: true } : {}) },
    ...(avviso ? { avviso } : {}),
  }
}

export async function metricheServizio(service, accounts, { ore = 24, ora = Date.now(), t = (k) => k } = {}) {
  const cfg = service.aws ?? {}
  const a = accounts[service.account] ?? {}
  // CloudFront pubblica solo in us-east-1, qualunque sia la regione dell'account.
  const aws = { profile: a.profile, roleArn: a.roleArn, externalId: a.externalId, region: cfg.type === 'cloudfront' ? 'us-east-1' : (cfg.region ?? a.region) }
  const g = grigliaServizio(ore, ora)
  const avvisi = []
  const [extra, gruppo] = await Promise.all([
    // Senza il target group restano CPU e memoria: si dice che manca il resto, invece di perdere tutto.
    risolvi(service, aws).catch((err) => (avvisi.push(cleanAwsReason(err, t)), {})),
    resolveLogGroup(service, aws)
      .then((r) => r.logGroup)
      .catch(() => null),
  ])
  const pannelli = [...pannelliDi(cfg, extra), ...(gruppo ? [pannelloLog(gruppo)] : [])]
  if (!pannelli.length) return { ...g, tipo: cfg.type, pannelli: [], log: null, ...(avvisi.length ? { avviso: avvisi[0] } : {}) }
  const cw = new CloudWatchClient(clientOpts(aws))
  const fine = g.inizio + g.punti * g.passoMs
  const risultati = await leggi(cw, queryServizio(pannelli, g.passoMs / 1000), g.inizio - g.punti * g.passoMs, fine)
  let ultima = null
  if (gruppo) {
    const out = payloadServizio({ g, tipo: cfg.type, pannelli, risultati, gruppo })
    if (out.log.totale === 0) {
      const q = queryServizio([pannelloLog(gruppo)], 3600)
      ultima = await leggi(cw, q, fine - GIORNI_ULTIMA * 86_400_000, fine).then((r) => ultimaRiga(r[0]), () => null)
    }
  }
  return payloadServizio({ g, tipo: cfg.type, pannelli, risultati, gruppo, ultima, avviso: avvisi[0] })
}
