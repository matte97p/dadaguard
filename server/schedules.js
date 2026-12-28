// Deduzione dello SCHEDULE di una Lambda cron, senza doverlo dichiarare (config-free): legge le
// EventBridge Rules schedulate e i loro target Lambda. Con lo schedule, il runtime riconosce la
// funzione come cron e applica il dead-man switch (0 invocazioni nella cadenza attesa = allarme),
// invece di trattarla come on-demand "a riposo". Tutto read-only e best-effort: un permesso
// mancante non rompe nulla, semplicemente non deduce lo schedule.
// Permessi: events:ListRules, events:ListTargetsByRule.
import { EventBridgeClient, ListRulesCommand, ListTargetsByRuleCommand } from '@aws-sdk/client-eventbridge'
import { SchedulerClient, ListSchedulesCommand, GetScheduleCommand } from '@aws-sdk/client-scheduler'
import { awsReasonText, clientOpts } from './runtime/awsClient.js'
import { registroLetture } from './topology/letture.js'
import { raggruppaLetture } from '../shared/letture.js'
import { mapLimit } from './util/pool.js'

// Espressione di schedule EventBridge → cadenza in MINUTI (null se non interpretabile). Pura/testabile.
// rate(N unit) è esatto; cron(...) è una stima best-effort che, nel dubbio, SOVRASTIMA la cadenza
// (fallback giornaliero) per non generare falsi allarmi nel dead-man switch. Legge tutti i campi che
// sa leggere — minuti, ore, giorno del mese, mese, giorno della settimana — perché una cadenza
// dedotta dai soli primi due dà per giornaliero anche ciò che gira una volta al mese.
export function scheduleExpressionToMinutes(expr) {
  if (!expr) return null
  const s = String(expr).trim()
  const rate = /^rate\((\d+)\s+(minute|minutes|hour|hours|day|days)\)$/i.exec(s)
  if (rate) {
    const n = Number(rate[1])
    const u = rate[2].toLowerCase()
    if (u.startsWith('minute')) return n
    if (u.startsWith('hour')) return n * 60
    return n * 1440
  }
  const cron = /^cron\((.+)\)$/i.exec(s)
  if (!cron) return null
  // EventBridge cron: "min hour day-of-month month day-of-week year"
  const [min = '*', hour = '*', dom = '*', month = '*', dow = '*'] = cron[1].trim().split(/\s+/)
  const stepMin = /^(?:\*|\d+)\/(\d+)$/.exec(min)
  if (stepMin) return Number(stepMin[1]) // ogni N minuti (*/N oppure start/N)
  if (min === '*') return 1 // ogni minuto
  const stepHour = /^(?:\*|\d+)\/(\d+)$/.exec(hour)
  if (stepHour) return Number(stepHour[1]) * 60 // ogni N ore
  // Liste di minuti o di ore fisse (`0,30 * …`, `0 7,11,16 …`) tutti i giorni: N corse al giorno, e la
  // cadenza scritta è la media, 1440/N. Fino al 09/10/2026 cadevano nel fallback giornaliero, e un job
  // che gira alle 7, alle 11 e alle 16 si leggeva «ogni 1g» proprio sulla pagina dove si cercava di
  // capire perché ne era partita una sola. La media non dice a che ora (quello lo dice la prossima
  // corsa), ma dice quante: è la domanda che uno si fa guardando la riga.
  const lista = (f) => (/^\d+(,\d+)*$/.test(f) ? f.split(',').length : null)
  const ogniGiorno = month === '*' && (dom === '*' || dom === '?') && (dow === '*' || dow === '?')
  const nMin = lista(min)
  if (nMin && hour === '*') return Math.round(60 / nMin)
  if (/^\d/.test(min) && hour === '*') return 60 // minuto fisso, ogni ora
  const nOre = lista(hour)
  if (ogniGiorno && nMin && nOre && nMin * nOre > 1) return Math.round(1440 / (nMin * nOre))
  // Ora fissa: la cadenza NON è per forza giornaliera, e il fallback "1g" era la bugia più visibile
  // del pannello — un cron MENSILE (`cron(0 5 1 * ? *)`, il primo del mese) si leggeva «ogni 1g».
  // La finestra del dead man's switch NON dipende da qui (arriva da missedWindow, che legge
  // l'espressione vera), quindi allargare la stima non ammorbidisce nessun controllo: sposta solo la
  // cadenza scritta a schermo dal falso al vero. I pattern che non si sanno leggere (`L`, `W`, `#`,
  // intervalli) restano sul fallback giornaliero, che sovrastima e quindi non inventa allarmi.
  const stepDom = /^(?:\*|\d+)\/(\d+)$/.exec(dom)
  if (stepDom) return Number(stepDom[1]) * 1440 // ogni N giorni del mese
  const stepMonth = /^(?:\*|\d+)\/(\d+)$/.exec(month)
  if (stepMonth) return Number(stepMonth[1]) * 43200 // ogni N mesi (30g a mese, approssimato)
  const domDays = dom.split(',')
  const fixedDom = domDays.every((d) => /^\d+$/.test(d))
  const fixedMonth = /^(?:\d+|[A-Z]{3})$/i.test(month)
  if (fixedDom && fixedMonth) return 525600 // giorno E mese fissi → annuale
  if (fixedDom) return Math.round(43200 / domDays.length) // N giorni fissi al mese → mensile / N
  const fixedDow = /^(?:\d+|[A-Z]{3})$/i.test(dow)
  if (fixedDow) return 10080 // un solo giorno della settimana → settimanale
  return 1440 // pattern non leggibile (intervalli, L/W/#) → conservativo (giornaliero)
}

// Minuti → stringa `schedule` compatibile con runtime/lambda.js (parseSchedule capisce 'Nm'). Pura.
export function minutesToSchedule(min) {
  return min && min > 0 ? `${min}m` : null
}

// Nome funzione (dal target ARN) → { expr, minutes, state } per le Lambda con una EventBridge Rule
// schedulata. Quello che non si legge finisce nel registro `letture`: un cron che manca dall'elenco è uguale a un
// cron che non esiste.
export async function scheduleForLambdas(aws, letture = registroLetture()) {
  const map = new Map()
  const eb = new EventBridgeClient(clientOpts(aws))
  const rules = await letture.leggi('schedules', {}, async () => {
    const tutte = []
    let token
    do {
      const out = await eb.send(new ListRulesCommand({ NextToken: token, Limit: 100 }))
      for (const r of out.Rules ?? []) if (r.ScheduleExpression) tutte.push(r)
      token = out.NextToken
    } while (token)
    return tutte
  }, [])

  await mapLimit(rules, 8, async (rule) => {
    const out = await letture.leggi('schedules', { service: rule.Name }, () =>
      eb.send(new ListTargetsByRuleCommand({ Rule: rule.Name, EventBusName: rule.EventBusName })),
    )
    for (const tgt of out?.Targets ?? []) {
      const m = /:function:([^:]+)/.exec(tgt.Arn ?? '') // arn:aws:lambda:…:function:NAME[:alias]
      if (!m || map.has(m[1])) continue // 1 schedule per cron: la prima rule vince
      map.set(m[1], {
        expr: rule.ScheduleExpression,
        minutes: scheduleExpressionToMinutes(rule.ScheduleExpression),
        state: rule.State === 'DISABLED' ? 'DISABLED' : 'ENABLED',
      })
    }
  })
  return map
}

// Target di uno schedule → { kind, ... }. Pura/testabile. Distingue i due bersagli usati dai cron
// due tipi: Lambda (ARN `:function:NAME`) ed ECS RunTask (target = ARN cluster + EcsParameters con la
// task-def). Qualsiasi altro target → kind null (ignorato).
// `rete` = security group e subnet del task: per un RunTask li decide lo schedule, la task-def non li ha.
export function classifyScheduleTarget(target) {
  const arn = String(target?.Arn ?? '')
  if (target?.EcsParameters?.TaskDefinitionArn) {
    const vpc = target.EcsParameters.NetworkConfiguration?.awsvpcConfiguration
    return {
      kind: 'ecs',
      cluster: arn,
      taskDefArn: target.EcsParameters.TaskDefinitionArn,
      ...(vpc ? { rete: { sg: vpc.SecurityGroups ?? [], subnet: vpc.Subnets ?? [] } } : {}),
    }
  }
  const m = /:function:([^:]+)/.exec(arn)
  if (m) return { kind: 'lambda', name: m[1] }
  return { kind: null }
}

// Schedule da EventBridge SCHEDULER (`aws_scheduler_schedule`) — il servizio "moderno", DIVERSO dalle
// vecchie Rules. È ciò che usano i nostri cron: Lambda (gruppo `acme-<env>-cron`) ed ECS RunTask. La
// summary di ListSchedules non porta l'espressione → serve GetSchedule per cadenza/stato/target.
// Permessi: scheduler:ListSchedules, scheduler:GetSchedule.
// Ritorna { lambdas: Map(name→{expr,minutes,state}), ecs: [{name,cluster,taskDefArn,expr,minutes,state,rete?}] }.
export async function schedulesFromScheduler(aws, letture = registroLetture()) {
  const out = { lambdas: new Map(), ecs: [] }
  const sc = new SchedulerClient(clientOpts(aws))
  const summaries = await letture.leggi('schedules', {}, async () => {
    const tutti = []
    let token
    do {
      const r = await sc.send(new ListSchedulesCommand({ NextToken: token, MaxResults: 100 }))
      tutti.push(...(r.Schedules ?? []))
      token = r.NextToken
    } while (token)
    return tutti
  }, [])

  await mapLimit(summaries, 8, async (s) => {
    const d = await letture.leggi('schedules', { service: `${s.GroupName ?? 'default'}/${s.Name}` }, () =>
      sc.send(new GetScheduleCommand({ Name: s.Name, GroupName: s.GroupName })),
    )
    if (!d) return
    const expr = d.ScheduleExpression
    const state = d.State === 'DISABLED' ? 'DISABLED' : 'ENABLED'
    const minutes = scheduleExpressionToMinutes(expr)
    // Fuso dell'espressione (i nostri cron sono su Europe/Rome): senza, `cron(0 17 …)` viene letto
    // come 17:00 UTC e ogni calcolo (prossima run, finestra del dead-man) sbaglia di 1-2 ore.
    const tz = d.ScheduleExpressionTimezone ?? null
    const tgt = classifyScheduleTarget(d.Target)
    if (tgt.kind === 'lambda') {
      if (!out.lambdas.has(tgt.name)) out.lambdas.set(tgt.name, { expr, minutes, state, tz }) // 1 schedule per cron
    } else if (tgt.kind === 'ecs') {
      out.ecs.push({ name: s.Name, cluster: tgt.cluster, taskDefArn: tgt.taskDefArn, expr, minutes, state, tz, ...(tgt.rete ? { rete: tgt.rete } : {}) })
    }
  })
  return out
}

// Unione delle DUE fonti di schedule: EventBridge Rules (classiche) + EventBridge Scheduler (moderno).
// I nostri cron stanno tutti sullo Scheduler; le Rules restano supportate per altri account/legacy.
// Ritorna { lambdas: Map(name→{expr,minutes,state}), ecs: [...], problems }. `problems` = ciò che non si è letto,
// un gruppo per motivo: chi mostra l'elenco deve dire anche questo.
export async function discoverSchedules(aws, letture = registroLetture()) {
  const [rules, sched] = await Promise.all([scheduleForLambdas(aws, letture), schedulesFromScheduler(aws, letture)])
  const lambdas = new Map(rules)
  for (const [k, v] of sched.lambdas) if (!lambdas.has(k)) lambdas.set(k, v) // Rule esistente vince
  return { lambdas, ecs: sched.ecs, problems: raggruppaLetture(letture.elenco()) }
}

// Un problema in una riga. A parte, perché l'elenco resta in cache e la lingua è di chi lo legge. Pura.
export const testoProblema = (g, t) => (g.services.length ? `${g.services.length} × ${awsReasonText(g, t)}` : awsReasonText(g, t))
