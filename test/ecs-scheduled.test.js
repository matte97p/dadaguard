import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyEcsRun, pickLastRun } from '../server/runtime/ecsScheduled.js'

// Esito di un cron ECS dai due segnali di log durevoli: è partito? è fallito (traceback/errore)?
test('classifyEcsRun: non partito → missed (dead-man)', () => {
  assert.equal(classifyEcsRun({ ran: false, failed: false }), 'missed')
  assert.equal(classifyEcsRun({ ran: false, failed: true }), 'missed') // ran=false vince
})

test('classifyEcsRun: partito ma con errori nei log → failed', () => {
  assert.equal(classifyEcsRun({ ran: true, failed: true }), 'failed')
})

test('classifyEcsRun: partito e pulito → ok', () => {
  assert.equal(classifyEcsRun({ ran: true, failed: false }), 'ok')
})

// L'esito registrato (codice d'uscita, battito) vince sul log: un job che esce 0 dopo il traceback di una
// libreria che cade in chiusura e' riuscito, e uno ucciso per memoria non scrive righe d'errore.
test('classifyEcsRun: esito registrato prima del log', () => {
  assert.equal(classifyEcsRun({ ran: true, failed: true, registrato: 'ok' }), 'ok')
  assert.equal(classifyEcsRun({ ran: true, failed: false, registrato: 'ko' }), 'failed')
  assert.equal(classifyEcsRun({ ran: true, failed: true, registrato: undefined }), 'failed')
  assert.equal(classifyEcsRun({ ran: false, failed: false, registrato: 'ok' }), 'missed')
})

// Un job che intercetta i suoi errori, li scrive col livello ERROR e poi esce 0 resta fallito.
test('classifyEcsRun: uscita 0 non cancella un errore dichiarato dal job', () => {
  assert.equal(classifyEcsRun({ ran: true, failed: true, registrato: 'ok', dichiarato: true }), 'failed')
  assert.equal(classifyEcsRun({ ran: true, failed: true, registrato: 'ok', dichiarato: false }), 'ok')
  assert.equal(classifyEcsRun({ ran: true, failed: true, dichiarato: true }), 'failed')
})

import { declaredFailures } from '../server/runtime/ecsScheduled.js'

test('declaredFailures: il livello del job, non il traceback di una libreria', () => {
  const righe = [
    { message: 'Traceback (most recent call last):' },
    { message: '12:00:01.000 | ERROR   | worker - evento non inviato' },
    { message: '2026-01-01 12:00:01,000 - asyncio - ERROR - Unclosed client session' },
    { message: 'ERROR:job.refresh:[3/12] vista FALLITA' },
  ]
  assert.deepEqual(declaredFailures(righe).map((r) => r.message), ['ERROR:job.refresh:[3/12] vista FALLITA'])
})

import { esitoDaTask, esitoRegistrato, taskIdDaStream } from '../server/runtime/ecsScheduled.js'
import { esitiEcs } from '../server/esitiEcs.js'

const arn = (id) => `arn:aws:ecs:eu-west-1:000000000000:task/jobs/${id}`

test('esitoDaTask: codice d uscita, memoria finita, task mai partito', () => {
  assert.equal(esitoDaTask({ containers: [{ name: 'app', exitCode: 0 }] }), 'ok')
  assert.equal(esitoDaTask({ containers: [{ name: 'app', exitCode: 1 }] }), 'ko')
  assert.equal(esitoDaTask({ containers: [{ name: 'side', exitCode: 0 }, { name: 'app', exitCode: 2 }] }, 'app'), 'ko')
  assert.equal(esitoDaTask({ containers: [{ name: 'app', reason: 'OutOfMemoryError: Container killed' }] }), 'ko')
  assert.equal(esitoDaTask({ stopCode: 'TaskFailedToStart', containers: [] }), 'ko')
  assert.equal(esitoDaTask({ containers: [{ name: 'app' }] }), undefined, 'ancora senza codice: non si sa')
  assert.equal(esitoDaTask(undefined), undefined)
})

test('taskIdDaStream: l ultimo pezzo dello stream o dell ARN', () => {
  assert.equal(taskIdDaStream('job/app/abc123'), 'abc123')
  assert.equal(taskIdDaStream(arn('abc123')), 'abc123')
  assert.equal(taskIdDaStream(undefined), null)
})

test('esitoRegistrato: il task che ECS ricorda ancora, abbinato allo stream', async () => {
  const tasks = [{ taskArn: arn('altro'), containers: [{ exitCode: 1 }] }, { taskArn: arn('abc123'), containers: [{ exitCode: 0 }] }]
  const esito = await esitoRegistrato({ cfg: {}, aws: {}, logGroup: '/g', corsa: { stream: 'job/app/abc123' }, tasks })
  assert.equal(esito, 'ok')
})

test('esitoRegistrato: task dimenticato da ECS → l esito annotato in memoria', async () => {
  esitiEcs.set('/g|job/app/def456', 'ko')
  try {
    const esito = await esitoRegistrato({ cfg: {}, aws: {}, logGroup: '/g', corsa: { stream: 'job/app/def456' }, tasks: [] })
    assert.equal(esito, 'ko')
  } finally {
    esitiEcs.delete('/g|job/app/def456')
  }
})

test('esitoRegistrato: nessuna fonte e nessun nome → resta il log', async () => {
  const esito = await esitoRegistrato({ cfg: {}, aws: {}, logGroup: '/g', corsa: { stream: 'job/app/zzz' }, tasks: [] })
  assert.equal(esito, undefined)
})

// --- pickLastRun: quale esecuzione guardare ---
// Su RunTask ogni esecuzione ha il suo log stream, quindi «l'ultima run» = lo stream più recente.
// Serviva perché cercare l'errore su TUTTO il gruppo con FilterLogEvents(limit:1) restituiva pagine
// vuote pur essendoci i match: un cron con tre traceback nell'ultima run risultava VERDE in produzione.
const ora = Date.UTC(2026, 6, 27, 12, 0)
const finestra = ora - 14 * 3600 * 1000 // startTime del check

test('pickLastRun: nessuno stream (mai girato) → missed', () => {
  assert.deepEqual(pickLastRun([], finestra), { stream: null, ran: false })
  assert.deepEqual(pickLastRun(undefined, finestra), { stream: null, ran: false })
})

test('pickLastRun: prende lo stream più recente anche se l API li restituisce in ordine sparso', () => {
  const streams = [
    { logStreamName: 'fam/c/vecchio', lastEventTimestamp: ora - 26 * 3600 * 1000 },
    { logStreamName: 'fam/c/ultimo', lastEventTimestamp: ora - 11 * 3600 * 1000 },
    { logStreamName: 'fam/c/mezzo', lastEventTimestamp: ora - 20 * 3600 * 1000 },
  ]
  assert.deepEqual(pickLastRun(streams, finestra), { stream: 'fam/c/ultimo', ran: true, at: 1785114000000 })
})

test('pickLastRun: ultima run FUORI dalla finestra attesa → non è partita (dead-man)', () => {
  const streams = [{ logStreamName: 'fam/c/vecchio', lastEventTimestamp: ora - 30 * 3600 * 1000 }]
  assert.deepEqual(pickLastRun(streams, finestra), { stream: 'fam/c/vecchio', ran: false, at: 1785045600000 })
})

test('pickLastRun: stream creati ma senza eventi vengono ignorati', () => {
  const streams = [
    { logStreamName: 'fam/c/vuoto' }, // creato e mai scritto: nessun lastEventTimestamp
    { logStreamName: 'fam/c/buono', lastEventTimestamp: ora - 2 * 3600 * 1000 },
  ]
  assert.deepEqual(pickLastRun(streams, finestra), { stream: 'fam/c/buono', ran: true, at: 1785146400000 })
  assert.deepEqual(pickLastRun([{ logStreamName: 'fam/c/vuoto' }], finestra), { stream: null, ran: false })
})

// --- runOutcome: le due strade, e la pagina vuota che non è una risposta ---
import { DescribeLogStreamsCommand, FilterLogEventsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { runOutcome } from '../server/runtime/ecsScheduled.js'

// Client CloudWatch finto: `pagine` è la sequenza di risposte che FilterLogEvents restituirà.
function fakeLogs({ streams, streamsError, pagine }) {
  let i = 0
  const chiamate = { describe: 0, filter: 0 }
  return {
    chiamate,
    async send(cmd) {
      if (cmd instanceof DescribeLogStreamsCommand) {
        chiamate.describe++
        if (streamsError) throw streamsError
        return { logStreams: streams }
      }
      if (cmd instanceof FilterLogEventsCommand) {
        chiamate.filter++
        return pagine[Math.min(i++, pagine.length - 1)]
      }
      throw new Error('comando inatteso')
    },
  }
}
const denied = Object.assign(new Error('User is not authorized'), { name: 'AccessDeniedException' })
const start = Date.UTC(2026, 6, 27, 0, 0)
const dentro = [{ logStreamName: 'fam/c/ultima', lastEventTimestamp: start + 3600_000 }]

test('runOutcome: il match a pagina 2 NON deve sfuggire (era il falso verde)', async () => {
  const logs = fakeLogs({ streams: dentro, pagine: [{ events: [], nextToken: 'p2' }, { events: [{ message: 'Traceback' }] }] })
  assert.deepEqual(await runOutcome(logs, '/gruppo', start), { ran: true, failed: true, at: 1785114000000, stream: 'fam/c/ultima' })
})

test('runOutcome: pagine tutte vuote e token finito → nessun errore trovato', async () => {
  const logs = fakeLogs({ streams: dentro, pagine: [{ events: [], nextToken: 'p2' }, { events: [] }] })
  assert.deepEqual(await runOutcome(logs, '/gruppo', start), { ran: true, failed: false, at: 1785114000000, stream: 'fam/c/ultima' })
})

test('runOutcome: budget di pagine esaurito → "non trovato", mai un fallimento inventato', async () => {
  const logs = fakeLogs({ streams: dentro, pagine: [{ events: [], nextToken: 'sempre' }] })
  const out = await runOutcome(logs, '/gruppo', start)
  assert.deepEqual(out, { ran: true, failed: false, at: 1785114000000, stream: 'fam/c/ultima' })
  assert.ok(logs.chiamate.filter <= 15, `pagine ${logs.chiamate.filter}: deve fermarsi al tetto`)
})

test('runOutcome: senza logs:DescribeLogStreams ripiega sul gruppo intero (e continua a funzionare)', async () => {
  // Nella strada B la stessa pagina risponde a «e' partito?» e a «e' fallito?», quindi la riga deve
  // essere un guasto VERO: da quando il livello si legge a inizio riga, un `INFO ...` non lo e' piu'.
  const logs = fakeLogs({ streamsError: denied, pagine: [{ events: [{ message: 'ERROR:app:caduto' }] }] })
  assert.deepEqual(await runOutcome(logs, '/gruppo', start), { ran: true, failed: true })
  assert.equal(logs.chiamate.describe, 1)
})

test('runOutcome: ultima run fuori finestra → missed, senza cercare errori', async () => {
  const fuori = [{ logStreamName: 'fam/c/vecchia', lastEventTimestamp: start - 3600_000 }]
  const logs = fakeLogs({ streams: fuori, pagine: [{ events: [{ message: 'Traceback' }] }] })
  assert.deepEqual(await runOutcome(logs, '/gruppo', start), { ran: false, failed: false })
  assert.equal(logs.chiamate.filter, 0)
})

test('runOutcome: un errore che NON è "accesso negato" non va mascherato', async () => {
  const boom = Object.assign(new Error('kaboom'), { name: 'ThrottlingException' })
  const logs = fakeLogs({ streamsError: boom, pagine: [] })
  await assert.rejects(() => runOutcome(logs, '/gruppo', start), /kaboom/)
})

// --- quale riga e' un guasto: dedotto dalla riga, non da una lista scritta a mano (28/08/2026) ---
import { isFailureLine, realFailures } from '../server/runtime/ecsScheduled.js'

const ROLE = 'role "postgres" already exists'
const benigna = { message: `psql:<stdin>:36: ERROR:  ${ROLE}` }
const citata = { message: `INFO:cron.db-backup:ruoli della sorgente: psql:30: ERROR:  ${ROLE}` }
const done = { message: `INFO:cron.db-restore-test:Done: {'ok': True, 'errori': ['psql: ERROR:  ${ROLE}']}` }
const vera = { message: 'Traceback (most recent call last):' }
const veraLivello = { message: 'ERROR:cron.refresh-bi-mvs:[3/12] bi_tenders_mv FALLITA dopo 300s' }

test('isFailureLine: conta il LIVELLO a inizio riga, non la parola citata dentro', () => {
  assert.equal(isFailureLine(benigna.message), false, 'output di psql: il livello della riga non e` suo')
  assert.equal(isFailureLine(citata.message), false, 'riga INFO che cita un errore atteso')
  assert.equal(isFailureLine(done.message), false, 'il riepilogo Done ristampa la riga rifiutata')
  assert.equal(isFailureLine(vera.message), true)
  assert.equal(isFailureLine(veraLivello.message), true)
  assert.equal(isFailureLine('[ERROR] HTTPError: HTTP Error 401: Unauthorized'), true, 'formato Lambda')
  assert.equal(isFailureLine('CRITICAL:app:il disco e` pieno'), true)
  assert.equal(isFailureLine(''), false)
  assert.equal(isFailureLine(undefined), false)
})

test('realFailures: tiene solo le righe che sono davvero un guasto', () => {
  assert.deepEqual(realFailures([benigna, citata, done, vera]), [vera])
  assert.deepEqual(realFailures([benigna, citata, done]), [])
  assert.deepEqual(realFailures(undefined), [])
})

// Client che REGISTRA anche i parametri: il `limit` fa parte del contratto (costo della chiamata).
function logsConParams({ streams, pagine }) {
  let i = 0
  const inputs = []
  return {
    inputs,
    async send(cmd) {
      if (cmd instanceof DescribeLogStreamsCommand) return { logStreams: streams }
      if (cmd instanceof FilterLogEventsCommand) {
        inputs.push(cmd.input)
        return pagine[Math.min(i++, pagine.length - 1)]
      }
      throw new Error('comando inatteso')
    },
  }
}

test('runOutcome: una run riuscita che stampa un errore ATTESO resta riuscita', async () => {
  // Il caso vero: `db-restore-test` del 25/08/2026, ripristino completato in 7m03s, dato per fallito.
  const logs = logsConParams({ streams: dentro, pagine: [{ events: [benigna, done] }] })
  assert.deepEqual(await runOutcome(logs, '/gruppo', start), { ran: true, failed: false, at: 1785114000000, stream: 'fam/c/ultima' })
})

test('runOutcome: riga attesa PIU una vera → fallita lo stesso, il silenzio non si eredita', async () => {
  const logs = logsConParams({ streams: dentro, pagine: [{ events: [benigna, veraLivello] }] })
  assert.deepEqual(await runOutcome(logs, '/gruppo', start), { ran: true, failed: true, at: 1785114000000, stream: 'fam/c/ultima' })
})

test('runOutcome: la riga vera oltre la prima non deve sfuggire → pagina vera sul pattern di guasto', async () => {
  const logs = logsConParams({ streams: dentro, pagine: [{ events: [benigna] }] })
  await runOutcome(logs, '/gruppo', start)
  assert.equal(logs.inputs.at(-1).limit, 25, 'con limit 1 si leggeva la riga innocua e si rispondeva su quella')
})

import { corsaViva, ecsScheduledRuntime } from '../server/runtime/ecsScheduled.js'
import { awsFinto } from './awsFinto.js'

test('classifyEcsRun: una corsa ancora viva non e fallita, anche con un errore nel log', () => {
  assert.equal(classifyEcsRun({ ran: true, failed: true, inCorso: true }), 'running')
  assert.equal(classifyEcsRun({ ran: true, failed: false, inCorso: true }), 'running', 'ne fallita ne riuscita: sta girando')
  assert.equal(classifyEcsRun({ ran: true, failed: true, inCorso: false }), 'failed')
  assert.equal(classifyEcsRun({ ran: true, failed: true, registrato: 'ko', inCorso: true }), 'failed', 'un esito certo vince')
  assert.equal(classifyEcsRun({ ran: false, failed: false, inCorso: true }), 'missed')
})

test('corsaViva: cerca il task di quello stream, in tutte le pagine', async () => {
  const cfg = { cluster: 'c', taskDefinition: 'arn:aws:ecs:eu-west-1:111122223333:task-definition/notturno:7' }
  const chieste = []
  const client = {
    send: async ({ input }) => {
      chieste.push(input)
      return input.nextToken ? { taskArns: ['arn:aws:ecs:eu-west-1:111122223333:task/c/bbb'] } : { taskArns: ['arn:aws:ecs:eu-west-1:111122223333:task/c/aaa'], nextToken: 'p2' }
    },
  }
  assert.equal(await corsaViva(client, cfg, 'cron/notturno/bbb'), true)
  assert.deepEqual([chieste[0].family, chieste[0].desiredStatus, chieste.length], ['notturno', 'RUNNING', 2])
  assert.equal(await corsaViva(client, cfg, 'cron/notturno/zzz'), false, 'un altra corsa viva non conta')
})

test('corsaViva: senza permesso resta il giudizio del log', async () => {
  const client = { send: async () => { throw Object.assign(new Error('no'), { name: 'AccessDeniedException' }) } }
  assert.equal(await corsaViva(client, { cluster: 'c', taskDefinition: 'x:task-definition/notturno:7' }, 'a/b/c'), false)
})

// Un job giornaliero con un battito: l'allarme pretende un successo a ogni corsa, e quella di oggi e' partita
// tre ore fa senza averlo ancora scritto. `vivi` = i task che ECS dice in corso, `fallite` = i punti di
// fallimento registrati.
async function corsaSenzaBattito(nome, { vivi = [], fallite = false } = {}) {
  const partita = Date.now() - 3 * 3600 * 1000
  const allarme = (AlarmName, resto) => ({ AlarmName, Namespace: 'Acme/Jobs', MetricName: 'Done', Period: 3600, Threshold: 1, ComparisonOperator: 'LessThanThreshold', ...resto })
  const chiesti = []
  const aws = awsFinto({
    DescribeTaskDefinitionCommand: { taskDefinition: { containerDefinitions: [{ name: 'job', logConfiguration: { logDriver: 'awslogs', options: { 'awslogs-group': `/ecs/${nome}` } } }] } },
    DescribeLogStreamsCommand: { logStreams: [{ logStreamName: 'cron/job/oggi', firstEventTimestamp: partita, lastEventTimestamp: partita + 60_000 }] },
    FilterLogEventsCommand: { events: [] },
    ListTasksCommand: ({ desiredStatus }) => {
      chiesti.push(desiredStatus)
      return { taskArns: desiredStatus === 'RUNNING' ? vivi.map(arn) : [] }
    },
    DescribeAlarmsCommand: {
      MetricAlarms: [
        allarme(`${nome}-heartbeat`, { Statistic: 'Sum', EvaluationPeriods: 26, TreatMissingData: 'breaching' }),
        ...(fallite ? [allarme(`${nome}-run-failed`, { Statistic: 'Minimum', EvaluationPeriods: 1, TreatMissingData: 'notBreaching' })] : []),
      ],
    },
    GetMetricDataCommand: { MetricDataResults: fallite ? [{ Id: 'f0', Timestamps: [new Date(partita + 600_000)], Values: [0] }] : [] },
  })
  try {
    const r = await ecsScheduledRuntime(
      { cluster: 'c', taskDefinition: `arn:aws:ecs:eu-west-1:000000000000:task-definition/${nome}:1`, scheduleMinutes: 1440, scheduleExpr: 'rate(1 day)' },
      { profile: nome, region: 'eu-west-1' },
      { nome },
    )
    return { ...r, chiesti }
  } finally {
    aws.ripristina()
  }
}

test('una corsa piu lunga del solito e ancora viva: sta girando, non e fallita', async () => {
  const r = await corsaSenzaBattito('acme-lunga', { vivi: ['oggi'] })
  assert.deepEqual([r.status, r.outcome, r.summary], ['up', 'running', 'ecssched.alive'])
  assert.equal(r.chiesti.filter((s) => s === 'RUNNING').length, 1, 'a ECS si chiede una volta sola')
})

test('senza battito e senza un task vivo la corsa resta fallita', async () => {
  const r = await corsaSenzaBattito('acme-morta', { vivi: ['un-altra'] })
  assert.deepEqual([r.status, r.outcome], ['down', 'failed'])
})

test('un fallimento registrato vale anche se il task risulta ancora vivo', async () => {
  const r = await corsaSenzaBattito('acme-registrata', { vivi: ['oggi'], fallite: true })
  assert.deepEqual([r.status, r.outcome], ['down', 'failed'])
})
