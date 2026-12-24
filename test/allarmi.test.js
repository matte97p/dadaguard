import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizzaAllarme,
  decidi,
  letturaStoria,
  testoAllarme,
  riassumiRighe,
  ripulisci,
  forma,
  finestraLog,
  filtroDaPattern,
  contoDaId,
  etichettaAmbiente,
  primaFrase,
  partiDescrizione,
  notificaSpenta,
  testoLog,
  gestisci,
  logGroupDi,
  leggiRighe,
  ultimoFrame,
  puntoNelCodice,
  zittito,
  squadraDaTag,
  ritmoDaSerie,
  durata,
  testoContesto,
  cosaSiRompe,
  causeDichiarate,
  padreAperto,
  regoleCanali,
  canaleDaRegole,
  canaliDelleSquadre,
  eStaging,
  canaleDellaSquadra,
  rigaSenzaTeam,
  interrotta,
  messaggioGiaScritto,
  chiaveSlack,
  testaSlack,
  canaliAllarmi,
  riapriDaSlack,
  testaChiusa,
  righeAllarme,
  verdeRighe,
  righeChiuse,
  bonificaVerdi,
  segnaChiuso,
  chiusuraAMano,
  chiHaChiuso,
  testaDaChiave,
  controllaChiusure,
} from '../server/notify/allarmi.js'
import { makeT } from '../server/i18n.js'

// L'evento come lo manda EventBridge (`CloudWatch Alarm State Change`), ridotto ai campi che servono.
const evento = ({ nome = 'acme-production-ecs-backend-memoria', stato = 'ALARM', prima = 'OK', motivo = 'Threshold Crossed', descrizione = 'ECS backend: one task above 97% of its memory. Fix: check the logs.', dimensioni = { ClusterName: 'acme-production', ServiceName: 'backend' }, namespace = 'AWS/ECS', metrica = 'MemoryUtilization', reasonData = null } = {}) => ({
  id: 'ev-1',
  source: 'aws.cloudwatch',
  'detail-type': 'CloudWatch Alarm State Change',
  account: '111111111111',
  region: 'eu-central-1',
  time: '2026-10-21T07:51:08Z',
  resources: [`arn:aws:cloudwatch:eu-central-1:111111111111:alarm:${nome}`],
  detail: {
    alarmName: nome,
    state: { value: stato, reason: motivo, timestamp: '2026-10-21T07:51:08.146+0000', ...(reasonData ? { reasonData: JSON.stringify(reasonData) } : {}) },
    previousState: { value: prima },
    configuration: { description: descrizione, metrics: [{ id: 'm1', metricStat: { metric: { namespace, name: metrica, dimensions: dimensioni }, period: 60, stat: 'Maximum' } }] },
  },
})

test('normalizzaAllarme: un cambio di stato diventa l allarme che serve', () => {
  const a = normalizzaAllarme(JSON.stringify(evento({ reasonData: { evaluatedDatapoints: [{ timestamp: '2026-10-21T07:46:00Z' }, { timestamp: '2026-10-21T07:48:00Z' }] } })))
  assert.equal(a.nome, 'acme-production-ecs-backend-memoria')
  assert.equal(a.stato, 'ALARM')
  assert.equal(a.prima, 'OK')
  assert.equal(a.conto, '111111111111')
  assert.deepEqual(a.metriche[0].dimensioni, { ClusterName: 'acme-production', ServiceName: 'backend' })
  assert.equal(a.valutati.length, 2)
})

test('normalizzaAllarme: tutto il resto è null', () => {
  assert.equal(normalizzaAllarme('non json'), null)
  assert.equal(normalizzaAllarme({ source: 'aws.ecs', 'detail-type': 'ECS Deployment State Change' }), null)
  assert.equal(normalizzaAllarme({ ...evento(), detail: { alarmName: 'x', state: { value: 'BOH' } } }), null)
})

test('decidi: acceso, rientro, buco di dati', () => {
  assert.deepEqual(decidi(normalizzaAllarme(evento())), { tipo: 'acceso', emoji: '🚨' })
  assert.deepEqual(decidi(normalizzaAllarme(evento()), { severita: 'low' }), { tipo: 'acceso', emoji: '⚠️' })
  assert.deepEqual(decidi(normalizzaAllarme(evento({ stato: 'OK', prima: 'ALARM' })), { storia: { allarmeNatoSenzaDati: false } }), { tipo: 'rientro', emoji: '✅' })
  assert.deepEqual(decidi(normalizzaAllarme(evento({ stato: 'INSUFFICIENT_DATA' }))), { tipo: 'senzaDati', emoji: '⚠️' })
})

test('decidi: il primo OK di un allarme appena nato non è un rientro', () => {
  const a = normalizzaAllarme(evento({ stato: 'OK', prima: 'INSUFFICIENT_DATA' }))
  assert.equal(decidi(a, { storia: { primaDelBuco: null, allarmeNatoSenzaDati: false } }), null)
})

test('decidi: ALARM → buco → OK è un rientro vero', () => {
  const a = normalizzaAllarme(evento({ stato: 'OK', prima: 'INSUFFICIENT_DATA' }))
  assert.deepEqual(decidi(a, { storia: { primaDelBuco: 'ALARM', allarmeNatoSenzaDati: false } }), { tipo: 'rientro', emoji: '✅' })
})

test('decidi: un allarme che non ha mai visto dati è ℹ️, e il suo OK si tace', () => {
  const nato = normalizzaAllarme(evento({ prima: 'INSUFFICIENT_DATA', motivo: 'Threshold Crossed: no datapoints were received for 3 periods and 3 missing datapoints were treated as [Breaching].' }))
  assert.equal(decidi(nato).tipo, 'nuovo')
  const ok = normalizzaAllarme(evento({ stato: 'OK', prima: 'ALARM' }))
  assert.equal(decidi(ok, { storia: { allarmeNatoSenzaDati: true } }), null)
  // Con anche un solo punto nella finestra è un guasto vero.
  const vero = normalizzaAllarme(evento({ prima: 'INSUFFICIENT_DATA', motivo: 'no datapoints were received for 3 periods and 2 missing datapoints' }))
  assert.equal(decidi(vero).tipo, 'acceso')
})

test('decidi: gli allarmi di autoscaling non si dicono', () => {
  assert.equal(decidi(normalizzaAllarme(evento({ nome: 'TargetTracking-service/acme/backend-AlarmHigh-abc' }))), null)
})

test('letturaStoria: lo stato prima del buco e l ultimo ALARM nato senza dati', () => {
  const voce = (vecchio, nuovo, motivo = '') => ({ HistoryData: JSON.stringify({ oldState: { stateValue: vecchio }, newState: { stateValue: nuovo, stateReason: motivo } }) })
  assert.deepEqual(letturaStoria([voce('INSUFFICIENT_DATA', 'OK'), voce('ALARM', 'INSUFFICIENT_DATA'), voce('OK', 'ALARM')]), { primaDelBuco: 'ALARM', allarmeNatoSenzaDati: false })
  assert.deepEqual(letturaStoria([voce('INSUFFICIENT_DATA', 'ALARM', 'no datapoints were received for 2 periods and 2 missing datapoints')]), { primaDelBuco: null, allarmeNatoSenzaDati: true })
})

test('testoAllarme: la riga del canale, in inglese, senza trattini lunghi', () => {
  const t = makeT('en')
  const a = normalizzaAllarme(evento())
  const s = testoAllarme(a, decidi(a), { ambiente: 'production', t })
  // Sul canale solo il fatto: l'azione va nella riga `action:`, la spiegazione nel thread.
  assert.match(s, /^🚨 `ecs-backend-memoria` \[PROD\]: ECS backend: one task above 97% of its memory · <https:\/\/eu-central-1\.console\.aws\.amazon\.com\/cloudwatch\/home\?region=eu-central-1#alarmsV2:alarm\/acme-production-ecs-backend-memoria\|alarm>$/)
  assert.doesNotMatch(s, /—/)
  const r = normalizzaAllarme(evento({ stato: 'OK', prima: 'ALARM' }))
  // Sul rientro solo la prima frase: il resto parla del guasto.
  assert.match(testoAllarme(r, { tipo: 'rientro', emoji: '✅' }, { ambiente: 'production', t }), /^✅ `ecs-backend-memoria` \[PROD\] back to normal: ECS backend: one task above 97% of its memory · /)
})

test('partiDescrizione: fatto, spiegazione e azione', () => {
  assert.deepEqual(partiDescrizione('Queue stuck: no message read for 10 minutes. Usually the worker died. It is the only alarm that sees it. Fix: restart the worker.'), {
    fatto: 'Queue stuck: no message read for 10 minutes',
    spiegazione: 'Usually the worker died. It is the only alarm that sees it.',
    azione: 'restart the worker',
  })
  assert.deepEqual(partiDescrizione('Disk almost full'), { fatto: 'Disk almost full', spiegazione: '', azione: '' })
  assert.equal(partiDescrizione('Too many 5xx. Action: check the logs').azione, 'check the logs')
  // `transaction:` non e' un'etichetta: serve uno spazio o un segno prima.
  assert.equal(partiDescrizione('Slow transaction: over 2s').azione, '')
})

test('notificaSpenta e zittito: notify=off vince anche sul tag team', () => {
  assert.equal(notificaSpenta({ notify: 'off' }), true)
  assert.equal(notificaSpenta({ 'dadaguard:notify': ' OFF ' }), true)
  assert.equal(notificaSpenta({ notify: 'on' }), false)
  assert.equal(zittito({ ActionsEnabled: true, AlarmActions: [] }, { team: 'platform', notify: 'off' }), true)
})

test('gestisci: acceso → action in fondo alla riga, spiegazione in testa al thread', async () => {
  const a = normalizzaAllarme(evento({ descrizione: 'Queue stuck: no message read for 10 minutes. Usually the worker died. Fix: restart the worker.' }))
  const f = finti()
  await gestisci(a, cfg, f.deps)
  assert.match(f.inviati[0].text, /^🚨 `ecs-backend-memoria` \[PROD\]: Queue stuck: no message read for 10 minutes · [^\n]*(\n[^\n]*)*\naction: restart the worker$/)
  assert.doesNotMatch(f.inviati[0].text, /Usually the worker died/)
  assert.match(f.inviati[1].text, /^Usually the worker died\.\n/)
})

test('primaFrase', () => {
  assert.equal(primaFrase('Checks the dumps. If it fails, look.'), 'Checks the dumps')
  assert.equal(primaFrase('No full stop'), 'No full stop')
})

test('ripulisci: niente query string, email, token, jwt', () => {
  const s = ripulisci('GET /api/x?token=abc&u=1 by mario.rossi@example.com Bearer eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl key abcd1234efgh5678ijkl9012mnop3456qrst')
  assert.doesNotMatch(s, /token=abc|mario\.rossi|eyJhbGciOi|abcd1234efgh/)
  assert.match(s, /\?…/)
  assert.match(s, /\[email\]/)
  assert.match(s, /\[jwt\]/)
  assert.match(s, /\[token\]/)
})

test('ripulisci: query, parametri e credenziali non arrivano in chat', () => {
  const sql = ripulisci("ERROR (psycopg.errors.QueryCanceled) canceling statement due to statement timeout [SQL: SELECT * FROM tenders WHERE name = %(n)s] [parameters: {'n': 'Fornitura Comune di Roma'}] (Background on this error at: https://sqlalche.me/e/20/e3q8)")
  assert.equal(sql, 'ERROR (psycopg.errors.QueryCanceled) canceling statement due to statement timeout')
  const dsn = ripulisci('could not connect to postgresql://app:Sup3rS3cret@db.internal:5432/app password=hunter2 api_key: "abc"')
  assert.doesNotMatch(dsn, /Sup3rS3cret|hunter2|"abc"/)
  assert.match(dsn, /:\/\/\*\*\*@db\.internal/)
  // I valori lunghi fra apici sono dati, non il tipo di errore.
  assert.equal(ripulisci("KeyError: 'Fornitura di arredi per la scuola media'"), "KeyError: '…'")
  // Il markup di Slack si scappa.
  assert.equal(ripulisci('a <b> & c'), 'a &lt;b&gt; &amp; c')
})

test('ripulisci: il testo fra due valori corti resta, è il tipo di errore', () => {
  const s = ripulisci(
    "normalize source 'fonte_esempio', record 'REC-0001' parked: ShapeError: record 'REC-0001': bad deadline: {'a': '01/02/03', 'b': \"Consegna entro l'ora indicata nel bando di gara\"}",
  )
  assert.equal(s, "normalize source 'fonte_esempio', record 'REC-0001' parked: ShapeError: record 'REC-0001': bad deadline: {'a': '01/02/03', 'b': \"…\"}")
  // Un apostrofo dentro una parola non apre una stringa.
  assert.equal(ripulisci("l'indirizzo 'Via degli Esempi 12, 00100 Paese Inventato'"), "l'indirizzo '…'")
})

test('ripulisci: una riga troppo lunga perde il mezzo, non il motivo in fondo', () => {
  const s = ripulisci(`ERROR app.core.runner: ${'step ok, '.repeat(40)}ShapeError: bad shape for field`)
  assert.equal(s.length, 220)
  assert.match(s, /^ERROR app\.core\.runner: step ok/)
  assert.match(s, / … .*ShapeError: bad shape for field$/)
})

test('riassumiRighe: senza data, ora e livello del formato `data ora LIVELLO modulo:`', () => {
  const r = riassumiRighe([{ message: "2026-01-02 03:04:05,678 ERROR app.core.runner: record 'REC-0001' parked: ShapeError: bad shape" }])
  assert.equal(r.errori[0].esempio, "ERROR app.core.runner: record 'REC-0001' parked: ShapeError: bad shape")
})

test('forma: righe uguali a meno di numeri e id hanno la stessa forma', () => {
  assert.equal(forma('2026-10-21 07:51:16,669 Child process [32] died'), forma('2026-10-21 08:01:02,001 Child process [3409] died'))
  assert.equal(forma('job 3f2a9c1e-1111-2222-3333-444455556666 failed'), forma('job aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee failed'))
})

test('riassumiRighe: gruppi dal più numeroso, e le 5xx per rotta', () => {
  const righe = [
    { message: 'INFO: Child process [32] died', stream: 'backend/backend/b7dd03d3215f' },
    { message: 'ERROR timeout calling upstream 1', stream: 's' },
    { message: 'ERROR timeout calling upstream 2', stream: 's' },
    { message: 'INFO: 1.2.3.4:0 - "POST /api/run?x=1 HTTP/1.1" 504 Gateway Timeout', stream: 's' },
    { message: 'INFO: 1.2.3.4:0 - "POST /api/run HTTP/1.1" 504 Gateway Timeout', stream: 's' },
  ]
  const r = riassumiRighe(righe)
  assert.equal(r.errori[0].n, 2)
  assert.match(r.errori[0].esempio, /timeout calling upstream/)
  assert.equal(r.errori[1].n, 1)
  assert.deepEqual(r.rotte, [{ rotta: 'POST /api/run 504', n: 2 }])
})

test('riassumiRighe: un traceback concatenato dice la causa, una volta per catena', () => {
  const catena = [
    'Traceback (most recent call last):',
    '  File "/app/.venv/lib/python3.12/site-packages/starlette/_exception_handler.py", line 87, in _handle_exception',
    'asyncpg.exceptions.QueryCanceledError: canceling statement due to statement timeout',
    'The above exception was the direct cause of the following exception:',
    "sqlalchemy.exc.DBAPIError: (sqlalchemy.dialects.postgresql.asyncpg.Error) <class 'asyncpg.exceptions.QueryCanceledError'>: canceling statement due to statement timeout",
    "acme.clients.bi.BIQueryTimeoutError: (sqlalchemy.dialects.postgresql.asyncpg.Error) <class 'asyncpg.exceptions.QueryCanceledError'>: canceling statement due to statement timeout",
    '    ^^^^^^^^^^',
  ]
  const r = riassumiRighe([...catena, ...catena].map((message) => ({ message, stream: 's' })))
  assert.equal(r.errori.length, 1)
  assert.equal(r.errori[0].n, 2)
  assert.equal(r.errori[0].esempio, 'asyncpg.exceptions.QueryCanceledError: canceling statement due to statement timeout')
})

test('riassumiRighe: niente righe INFO del logging, e l esempio senza data e contesto', () => {
  const r = riassumiRighe([
    { message: '2026-03-10 09:01:45,649 - acme.chat - INFO - [7b577a0a:background:-:-] - Upstream closed (reason=idle_timeout)' },
    { message: '2026-03-10 09:05:09,787 - acme.server - WARNING - [a1b2c3d4:request:ab12:cd34] - BI query hit the statement timeout: POST /api/run' },
  ])
  assert.deepEqual(r.errori.map((g) => g.esempio), ['acme.server - WARNING - BI query hit the statement timeout: POST /api/run'])
})

test('testoLog: prima le rotte in 5xx, poi gli errori', () => {
  const finestra = { da: Date.parse('2026-10-21T07:44:00Z'), a: Date.parse('2026-10-21T07:52:08Z') }
  const riassunto = riassumiRighe([
    { message: 'ERROR timeout calling upstream', stream: 's' },
    { message: 'INFO: 1.2.3.4:0 - "POST /api/run HTTP/1.1" 504 Gateway Timeout', stream: 's' },
  ])
  const s = testoLog({ logGroup: 'g', finestra, riassunto, regione: 'eu-central-1', t: makeT('en') })
  assert.match(s, /UTC:\n• 1× 5xx responses on `POST \/api\/run 504`\n• 1× `ERROR timeout calling upstream`/)
})

test('testoLog: testata, righe col task, link', () => {
  const t = makeT('en')
  const finestra = { da: Date.parse('2026-10-21T07:44:00Z'), a: Date.parse('2026-10-21T07:52:08Z') }
  const s = testoLog({ logGroup: '/ecs/acme-production/backend', finestra, riassunto: riassumiRighe([{ message: 'Child process [32] died', stream: 'backend/backend/b7dd03d3215f' }]), regione: 'eu-central-1', t })
  assert.match(s, /^Logs from `\/ecs\/acme-production\/backend`, 07:44 to 07:52 UTC:\n• 1× `Child process \[32\] died` \(b7dd03\)\n<https:\/\/eu-central-1\.console\.aws\.amazon\.com\/cloudwatch\/home/)
  assert.match(testoLog({ logGroup: 'g', finestra, riassunto: { errori: [], rotte: [] }, regione: 'eu-central-1', t }), /no error lines in that window/)
})

test('finestraLog: dal primo punto valutato, meno un margine, a un minuto dopo', () => {
  const a = normalizzaAllarme(evento({ reasonData: { evaluatedDatapoints: [{ timestamp: '2026-10-21T07:46:00Z' }, { timestamp: '2026-10-21T07:48:00Z' }] } }))
  const f = finestraLog(a)
  assert.equal(new Date(f.da).toISOString(), '2026-10-21T07:44:00.000Z')
  assert.equal(new Date(f.a).toISOString(), '2026-10-21T07:52:08.146Z')
  // Senza punti, i quindici minuti prima.
  const g = finestraLog(normalizzaAllarme(evento()))
  assert.equal(new Date(g.da).toISOString(), '2026-10-21T07:36:08.146Z')
})

test('filtroDaPattern: le forme semplici sì, le altre no', () => {
  assert.equal(filtroDaPattern('"ERROR" "upload failed"'), '@message like "ERROR" and @message like "upload failed"')
  assert.equal(filtroDaPattern('Traceback'), '@message like "Traceback"')
  assert.equal(filtroDaPattern('{ $.level = "error" }'), null)
  assert.equal(filtroDaPattern('?ERROR ?WARN'), null)
  assert.equal(filtroDaPattern(''), null)
})

test('contoDaId ed etichettaAmbiente', () => {
  const accounts = { 'acme-production': { accountId: '111111111111' }, staging: { roleArn: 'arn:aws:iam::222222222222:role/dadaguard-readonly' } }
  assert.equal(contoDaId(accounts, '111111111111').chiave, 'acme-production')
  assert.equal(contoDaId(accounts, '222222222222').chiave, 'staging')
  assert.equal(contoDaId(accounts, '333333333333'), null)
  assert.equal(etichettaAmbiente('acme-production', 'x'), 'production')
  assert.equal(etichettaAmbiente(undefined, 'acme-staging-redis-001-cpu'), 'staging')
})

test('logGroupDi: dal metric filter, col suo pattern', async () => {
  const a = normalizzaAllarme(evento({ namespace: 'Acme/Jobs', metrica: 'UploadFailed', dimensioni: {} }))
  const logs = { send: async () => ({ metricFilters: [{ logGroupName: '/aws/lambda/acme-production-upload', filterPattern: '"upload failed"' }] }) }
  assert.deepEqual(await logGroupDi(a, { deps: { logs } }), { logGroup: '/aws/lambda/acme-production-upload', pattern: '"upload failed"' })
})

test('logGroupDi: da un servizio ECS nelle dimensioni', async () => {
  const a = normalizzaAllarme(evento())
  let chiesto
  const resolveLogGroup = async (s) => ((chiesto = s.aws), { logGroup: '/ecs/acme-production/backend' })
  assert.deepEqual(await logGroupDi(a, { deps: { logs: { send: async () => ({}) }, resolveLogGroup } }), { logGroup: '/ecs/acme-production/backend', pattern: null })
  assert.deepEqual(chiesto, { type: 'ecs', cluster: 'acme-production', service: 'backend' })
})

test('logGroupDi: un cron dal servizio il cui nome apre quello dell allarme', async () => {
  const a = normalizzaAllarme(evento({ nome: 'acme-production-cron-report-nessun-successo', namespace: 'Acme/Cron', metrica: 'Heartbeat', dimensioni: { Job: 'report' } }))
  const servizi = [
    { name: 'report', aws: { type: 'lambda', function: 'acme-production-cron-report' } },
    { name: 'rep', aws: { type: 'lambda', function: 'acme-production-cron-rep' } },
  ]
  const logs = { send: async () => ({ metricFilters: [] }) }
  const resolveLogGroup = async (s) => ({ logGroup: `/aws/lambda/${s.aws.function}` })
  assert.deepEqual(await logGroupDi(a, { servizi, deps: { logs, resolveLogGroup } }), { logGroup: '/aws/lambda/acme-production-cron-report', pattern: null })
})

test('logGroupDi: una metrica da due filtri su due log group li porta tutti e due', async () => {
  const a = normalizzaAllarme(evento({ namespace: 'Acme/Workers', metrica: 'LoopStalled', dimensioni: {} }))
  const logs = {
    send: async () => ({
      metricFilters: [
        { logGroupName: '/ecs/acme-production/worker-scheduler', filterPattern: '"loop stalled"' },
        { logGroupName: '/ecs/acme-production/worker', filterPattern: '"loop stalled"' },
      ],
    }),
  }
  assert.deepEqual(await logGroupDi(a, { deps: { logs } }), {
    logGroup: '/ecs/acme-production/worker-scheduler',
    logGroups: ['/ecs/acme-production/worker-scheduler', '/ecs/acme-production/worker'],
    pattern: ['"loop stalled"'],
  })
})

test('logGroupDi: un istanza RDS senza filtro e senza servizio arriva ai log di Postgres', async () => {
  const a = normalizzaAllarme(evento({ nome: 'acme-production-db-cpu', namespace: 'AWS/RDS', metrica: 'CPUUtilization', dimensioni: { DBInstanceIdentifier: 'acme-db' } }))
  const logs = { send: async () => ({ logGroups: [{ logGroupName: '/aws/rds/instance/acme-db/postgresql' }] }) }
  assert.deepEqual(await logGroupDi(a, { deps: { logs } }), { logGroup: '/aws/rds/instance/acme-db/postgresql', pattern: null })
})

test('leggiRighe: interroga tutti i gruppi e dice in quale sta ogni riga', async () => {
  const chieste = []
  const logs = {
    send: async (c) => {
      chieste.push(c.input)
      if (c.constructor.name === 'StartQueryCommand') return { queryId: 'q' }
      return {
        status: 'Complete',
        results: [
          [
            { field: '@timestamp', value: '2026-03-10 09:05:09.787' },
            { field: '@message', value: 'ERROR loop stalled for 31s (pid 7)' },
            { field: '@logStream', value: 'worker/worker/c0ffee123456' },
            { field: '@log', value: '000000000000:/ecs/acme-production/worker' },
          ],
        ],
      }
    },
  }
  const gruppo = { logGroup: '/ecs/acme-production/a', logGroups: ['/ecs/acme-production/a', '/ecs/acme-production/worker'], pattern: ['"loop stalled"', '"stalled"'] }
  const righe = await leggiRighe(gruppo, { da: 0, a: 60_000 }, { deps: { logs, dormi: async () => {} } })
  assert.deepEqual(chieste[0].logGroupNames, gruppo.logGroups)
  assert.match(chieste[0].queryString, /filter \(@message like "loop stalled"\) or \(@message like "stalled"\) \|/)
  assert.deepEqual(righe, [{ message: 'ERROR loop stalled for 31s (pid 7)', stream: 'worker/worker/c0ffee123456', gruppo: '/ecs/acme-production/worker', quando: Date.parse('2026-03-10T09:05:09.787Z') }])
})

test('ultimoFrame: il frame più interno del codice del servizio, non delle librerie', () => {
  const stack = [
    'ERROR loop stalled for 31s (pid 7); main thread stack:',
    '  File "<string>", line 1, in <module>',
    '  File "/usr/local/lib/python3.13/asyncio/runners.py", line 119, in run',
    '  File "/app/acme/jobs/report.py", line 40, in build',
    '    rows = expand(pages)',
    '  File "/app/acme/jobs/pages.py", line 88, in expand',
    '  File "/app/.venv/lib/python3.13/site-packages/regex/regex.py", line 10, in finditer',
  ]
  assert.deepEqual(ultimoFrame(stack), { file: '/app/acme/jobs/pages.py', riga: 88, funzione: 'expand' })
  assert.equal(ultimoFrame(['nessuno stack qui']), null)
})

test('puntoNelCodice: rilegge lo stream in quell istante, e senza gruppo non chiede niente', async () => {
  let chiesto
  const logs = { send: async (c) => ((chiesto = c.input), { events: [{ message: '  File "/app/acme/jobs/pages.py", line 88, in expand' }] }) }
  const g = { stream: 'worker/worker/c0ffee123456', gruppo: '/ecs/acme-production/worker', quando: 1_000 }
  assert.deepEqual(await puntoNelCodice(g, { deps: { logs } }), { file: '/app/acme/jobs/pages.py', riga: 88, funzione: 'expand' })
  assert.deepEqual(chiesto, { logGroupName: '/ecs/acme-production/worker', logStreamNames: ['worker/worker/c0ffee123456'], startTime: 1_000, endTime: 2_000, limit: 500 })
  assert.equal(await puntoNelCodice({ ...g, gruppo: null }, { deps: { logs: { send: async () => assert.fail('non doveva chiedere') } } }), null)
})

// The line of a service that logs one JSON object per line.
const json = (campi) => JSON.stringify({ timestamp: '2026-03-10T09:05:09.998Z', level: 'ERROR', logger: 'acme.portfolio', 'service.name': 'api', trace_id: null, ...campi })
const STACK = [
  'Traceback (most recent call last):',
  '  File "/app/acme/services/portfolio.py", line 143, in build',
  '    rows = read()',
  '  File "/app/.venv/lib/python3.13/site-packages/client/request.py", line 96, in execute',
  '    raise APIError(body)',
  "client.exceptions.APIError: {'message': 'permission denied for table order_owner', 'code': '42501', 'hint': None}",
].join('\n')

test('riassumiRighe: una riga JSON si legge come una di testo, con la causa presa dallo stack', () => {
  const r = riassumiRighe([
    { message: json({ message: 'portfolio read failed', exception: STACK }), stream: 's', quando: 1 },
    { message: json({ message: 'portfolio read failed', exception: STACK, timestamp: '2026-03-10T09:06:00.001Z' }), stream: 's', quando: 2 },
    { message: json({ logger: 'acme.crm', message: 'CRM request failed (429)' }), stream: 's', quando: 3 },
  ])
  assert.deepEqual(r.errori.map((g) => [g.n, g.esempio]), [
    [2, 'ERROR acme.portfolio: portfolio read failed: APIError: permission denied for table order_owner (42501)'],
    [1, 'ERROR acme.crm: CRM request failed (429)'],
  ])
  assert.deepEqual(r.cosa, { testa: 'portfolio read failed', n: 2, classi: [{ classe: 'APIError', n: 2 }] })
})

test('riassumiRighe: JSON, le righe INFO fuori ma le 5xx no, e i valori lunghi restano coperti', () => {
  const r = riassumiRighe([
    { message: json({ level: 'info', message: 'retry after error, all good' }) },
    { message: json({ level: 'INFO', logger: 'access', message: '"GET /v1/items HTTP/1.1" 502' }) },
    { message: json({ message: 'bad row', exception: 'ValueError: item "a customer sentence that is long" refused' }) },
    { message: json({ message: 'gave up', exception: 'Traceback (most recent call last):\n  File "/app/a.py", line 1, in f\nTimeoutError' }) },
    { message: '{"level": "ERROR", "message": "cut in the mid' },
  ])
  assert.deepEqual(r.rotte, [{ rotta: 'GET /v1/items 502', n: 1 }])
  assert.deepEqual(r.errori.map((g) => g.esempio).slice(0, 2), ['ERROR acme.portfolio: bad row: ValueError: item "…" refused', 'ERROR acme.portfolio: gave up: TimeoutError'])
  assert.equal(r.errori.length, 3)
})

test('puntoNelCodice: lo stack dentro una riga JSON', async () => {
  const logs = { send: async () => ({ events: [{ message: json({ message: 'portfolio read failed', exception: STACK }) }] }) }
  assert.deepEqual(await puntoNelCodice({ gruppo: 'g', stream: 's', quando: 1 }, { deps: { logs } }), { file: '/app/acme/services/portfolio.py', riga: 143, funzione: 'build' })
})

test('testoLog: con più gruppi nomina quello delle righe, il link li apre tutti, e sotto il punto nel codice', () => {
  const t = makeT('en')
  const finestra = { da: Date.parse('2026-10-21T07:44:00Z'), a: Date.parse('2026-10-21T07:52:08Z') }
  const riassunto = riassumiRighe([{ message: 'ERROR loop stalled for 31s (pid 7)', stream: 'worker/worker/c0ffee123456', gruppo: '/ecs/acme-production/worker', quando: 1_000 }])
  const gruppi = ['/ecs/acme-production/worker-scheduler', '/ecs/acme-production/worker']
  const punto = { file: '/app/acme/jobs/pages.py', riga: 88, funzione: 'expand' }
  const s = testoLog({ logGroup: gruppi, finestra, riassunto, regione: 'eu-central-1', t, punto })
  assert.match(s, /^Logs from `\/ecs\/acme-production\/worker`, 07:44 to 07:52 UTC:\n• 1× `ERROR loop stalled for 31s \(pid 7\)` \(c0ffee\)\n {3}↳ in code: `expand` \(acme\/jobs\/pages\.py:88\)\n/)
  assert.match(s, /source~\(~'\$252Fecs\$252Facme-production\$252Fworker-scheduler~'\$252Fecs\$252Facme-production\$252Fworker\)\)\|open in Logs Insights \(needs AWS console access\)>$/)
  // Senza righe, la testata li nomina tutti.
  assert.match(testoLog({ logGroup: gruppi, finestra, riassunto: riassumiRighe([]), regione: 'eu-central-1', t }), /^Logs from `\/ecs\/acme-production\/worker-scheduler`, `\/ecs\/acme-production\/worker`, /)
})

// `gestisci` con tutto finto: cosa parte, dove, e il thread.
const finti = ({ tag = [], storia = [], allarme = { ActionsEnabled: true, AlarmActions: ['arn:aws:sns:eu-central-1:1:t'] }, ritmo = null, rilascio = null } = {}) => {
  const inviati = []
  return {
    inviati,
    deps: {
      servizi: { accounts: { 'acme-production': { accountId: '111111111111', roleArn: 'arn:aws:iam::111111111111:role/r' } }, services: [] },
      cw: { send: async (c) => (c.constructor.name === 'ListTagsForResourceCommand' ? { Tags: tag } : c.constructor.name === 'DescribeAlarmsCommand' ? { MetricAlarms: [allarme] } : { AlarmHistoryItems: storia }) },
      logGroupDi: async () => ({ logGroup: '/ecs/acme-production/backend', pattern: null }),
      leggiRighe: async () => [{ message: 'Child process [32] died', stream: 'backend/backend/b7dd03d3' }],
      ritmoMetrica: async () => ritmo,
      ultimoRilascio: async () => rilascio,
      chiamaSlack: async (_m, corpo) => (inviati.push({ via: 'bot', ...corpo }), { ts: '123.456' }),
      postSlack: async (hook, p) => (inviati.push({ via: 'hook', hook, ...p }), true),
    },
  }
}
const cfg = { lang: 'en', canale: 'CMAIN', canaleData: 'CDATA', botToken: 'xoxb', webhook: 'https://hooks.example/x', squadre: {}, publicUrl: null }

test('gestisci: acceso → riga nel canale principale e log nel thread', async () => {
  const f = finti()
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), true)
  assert.equal(f.inviati.length, 2)
  assert.equal(f.inviati[0].channel, 'CMAIN')
  assert.match(f.inviati[0].text, /^🚨 `ecs-backend-memoria` \[PROD\]: /)
  assert.equal(f.inviati[1].thread_ts, '123.456')
  assert.match(f.inviati[1].text, /Child process \[32\] died/)
})

// The first read finds nothing, the second does: `dopo` holds the second read until the test runs it.
const conRilettura = (letture) => {
  const f = finti()
  const attese = []
  let n = 0
  f.deps.leggiRighe = async () => letture[Math.min(n++, letture.length - 1)]
  f.deps.puntoNelCodice = async () => null
  f.deps.chiamaSlack = async (metodo, corpo) => (f.inviati.push({ metodo, ...corpo }), { ts: `1.${f.inviati.length}` })
  f.deps.dopo = (fn, ms) => attese.push({ fn, ms })
  f.deps.aperti = new Map()
  return { ...f, attese }
}
const RIGA = [{ message: 'ERROR acme.jobs: fetch failed', stream: 'worker/worker/c0ffee123456', quando: Date.parse('2026-03-10T09:05:09Z') }]

test('gestisci: prima lettura vuota → si dice subito, e la seconda corregge thread e messaggio', async () => {
  const f = conRilettura([[], RIGA])
  const a = normalizzaAllarme(evento())
  assert.equal(await gestisci(a, cfg, f.deps), true)
  assert.deepEqual(f.inviati.map((m) => m.metodo), ['chat.postMessage', 'chat.postMessage'])
  assert.match(f.inviati[1].text, /no error lines yet: reading them again in a minute/)
  assert.equal(f.attese[0].ms, 60_000)
  await f.attese[0].fn()
  const [, , thread, principale] = f.inviati
  assert.equal(thread.metodo, 'chat.update')
  assert.equal(thread.ts, '1.2')
  assert.match(thread.text, /1× `ERROR acme\.jobs: fetch failed`/)
  assert.equal(principale.ts, '1.1')
  assert.match(principale.text, /^🚨 [^]*Last error 09:05 UTC/)
})

test('gestisci: anche la seconda lettura vuota → il thread lo dice, il messaggio resta com è', async () => {
  const f = conRilettura([[]])
  await gestisci(normalizzaAllarme(evento()), cfg, f.deps)
  await f.attese[0].fn()
  assert.equal(f.inviati.length, 3)
  assert.match(f.inviati[2].text, /no error lines in that window/)
})

test('gestisci: rientrato prima della seconda lettura → il ✅ non torna 🚨', async () => {
  const f = conRilettura([[], RIGA])
  const a = normalizzaAllarme(evento())
  await gestisci(a, cfg, f.deps)
  f.deps.aperti.delete(a.nome)
  await f.attese[0].fn()
  assert.deepEqual(f.inviati.slice(2).map((m) => m.ts), ['1.2'])
})

test('gestisci: il bot non riesce a scrivere → il webhook non promette una seconda lettura', async () => {
  const f = conRilettura([[]])
  f.deps.chiamaSlack = async () => { throw new Error('channel_not_found') }
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), true)
  assert.equal(f.attese.length, 0)
  assert.match(f.inviati[0].text, /no error lines in that window/)
})

test('gestisci: righe trovate subito, o solo il webhook → nessuna seconda lettura', async () => {
  const f = conRilettura([RIGA])
  await gestisci(normalizzaAllarme(evento()), cfg, f.deps)
  const g = conRilettura([[]])
  await gestisci(normalizzaAllarme(evento()), { ...cfg, botToken: null }, g.deps)
  assert.equal(f.attese.length + g.attese.length, 0)
  assert.match(g.inviati[0].text, /no error lines in that window/)
})

test('gestisci: acceso → il contesto sotto il titolo', async () => {
  const a = normalizzaAllarme(evento())
  const f = finti({ ritmo: { ultime: 40, media: 5.5 }, rilascio: { servizio: 'api', quando: Date.parse(a.quando) - 15 * 3_600_000 } })
  await gestisci(a, cfg, f.deps)
  assert.match(f.inviati[0].text, /^🚨 [^\n]*\nLast 24h: 40, usually 5\.5 a day\nLast deploy of `api`: 15h before the alarm/)
})

test('gestisci: tag team=data → canale data', async () => {
  const f = finti({ tag: [{ Key: 'team', Value: 'data' }] })
  await gestisci(normalizzaAllarme(evento()), cfg, f.deps)
  assert.equal(f.inviati[0].channel, 'CDATA')
})

test('canaliDelleSquadre: coppie squadra=canale, squadre in minuscolo, coppie vuote scartate', () => {
  assert.deepEqual(canaliDelleSquadre('Platform=CPLAT; product = CPROD;=CX;data=;solo'), { platform: 'CPLAT', product: 'CPROD' })
  assert.deepEqual(canaliDelleSquadre(undefined), {})
})

test('canaleDellaSquadra: la mappa vince, DATA_CANALE resta per data, il resto null', () => {
  const c = { canaliSquadre: { platform: 'CPLAT' }, canaleData: 'CDATA' }
  assert.equal(canaleDellaSquadra(c, 'platform'), 'CPLAT')
  assert.equal(canaleDellaSquadra(c, 'data'), 'CDATA')
  assert.equal(canaleDellaSquadra({ ...c, canaliSquadre: { data: 'CDATA2' } }, 'data'), 'CDATA2')
  assert.equal(canaleDellaSquadra(c, 'product'), null)
  assert.equal(canaleDellaSquadra(c, ''), null)
})

test('gestisci: ogni squadra nel suo canale, una squadra senza canale nel principale', async () => {
  const conSquadre = { ...cfg, canaliSquadre: canaliDelleSquadre('platform=CPLAT;product=CPROD') }
  for (const [team, atteso] of [['platform', 'CPLAT'], ['product', 'CPROD'], ['data', 'CDATA'], ['security', 'CMAIN']]) {
    const f = finti({ tag: [{ Key: 'team', Value: team }] })
    await gestisci(normalizzaAllarme(evento()), conSquadre, f.deps)
    assert.equal(f.inviati[0].channel, atteso, team)
  }
  const senzaTag = finti()
  await gestisci(normalizzaAllarme(evento()), conSquadre, senzaTag.deps)
  assert.equal(senzaTag.inviati[0].channel, 'CMAIN')
})

test('gestisci: il rientro torna nel canale della squadra', async () => {
  const conSquadre = { ...cfg, canaliSquadre: canaliDelleSquadre('platform=CPLAT') }
  const f = finti({ tag: [{ Key: 'team', Value: 'platform' }], storia: [] })
  await gestisci(normalizzaAllarme(evento({ stato: 'OK', prima: 'ALARM' })), conSquadre, f.deps)
  assert.equal(f.inviati[0]?.channel, 'CPLAT')
})

test('gestisci: tag dadaguard:team=data → canale data', async () => {
  const f = finti({ tag: [{ Key: 'dadaguard:team', Value: 'data' }] })
  await gestisci(normalizzaAllarme(evento()), cfg, f.deps)
  assert.equal(f.inviati[0].channel, 'CDATA')
})

test('regoleCanali: valori del tag senza `*`, glob sul nome con `*`, regole vuote scartate', () => {
  const r = regoleCanali('CAAA=pipeline-a, ingest-*;CBBB=Legacy-B,old-*; =x;CCCC=')
  assert.equal(r.length, 2)
  assert.equal(r[0].canale, 'CAAA')
  assert.deepEqual(r[0].slack, ['pipeline-a'])
  assert.equal(r[0].glob[0].test('ingest-coda-ferma'), true)
  assert.deepEqual(r[1].slack, ['legacy-b'])
  assert.deepEqual(regoleCanali(undefined), [])
})

test('canaleDaRegole: il tag dadaguard:slack o il nome breve, la prima regola vince', () => {
  const r = regoleCanali('CAAA=pipeline-a,ingest-*;CBBB=pipeline-b,*-ingest-*')
  assert.equal(canaleDaRegole(r, { 'dadaguard:slack': 'Pipeline-B' }, 'qualcosa'), 'CBBB')
  assert.equal(canaleDaRegole(r, {}, 'ingest-coda-ferma'), 'CAAA')
  assert.equal(canaleDaRegole(r, {}, 'cron-ingest-corsa-fallita'), 'CBBB')
  assert.equal(canaleDaRegole(r, { 'dadaguard:slack': 'altro' }, 'worker-memoria'), null)
  assert.equal(canaleDaRegole([], { 'dadaguard:slack': 'pipeline-a' }, 'ingest-x'), null)
})

test('canaleDaRegole: `!` esclude per nome, anche un allarme col tag giusto', () => {
  const r = regoleCanali('CAAA=pipeline-a,ingest-*,cron-ingest-*,!*-dlq-age,!')
  assert.equal(r[0].tranne.length, 1)
  assert.equal(canaleDaRegole(r, {}, 'cron-ingest-corsa-fallita'), 'CAAA')
  assert.equal(canaleDaRegole(r, {}, 'cron-ingest-dlq-age'), null)
  assert.equal(canaleDaRegole(r, { 'dadaguard:slack': 'pipeline-a' }, 'cron-ingest-dlq-age'), null)
  assert.equal(regoleCanali('CAAA=!solo-esclusi-*').length, 0, 'una regola di sole esclusioni non prende niente')
})

test('gestisci: una regola dei canali vince sul canale della squadra, e il rientro ci torna', async () => {
  const conRegole = { ...cfg, canali: regoleCanali('CPIPE=pipeline-a;CLEGACY=legacy-*') }
  const perTag = finti({ tag: [{ Key: 'team', Value: 'data' }, { Key: 'dadaguard:slack', Value: 'pipeline-a' }] })
  await gestisci(normalizzaAllarme(evento()), conRegole, perTag.deps)
  assert.equal(perTag.inviati[0].channel, 'CPIPE')
  const perNome = finti({ tag: [{ Key: 'team', Value: 'data' }] })
  await gestisci(normalizzaAllarme(evento({ nome: 'acme-production-legacy-consumer-ferma' })), conRegole, perNome.deps)
  assert.equal(perNome.inviati[0].channel, 'CLEGACY')
  const rientro = finti({ tag: [{ Key: 'team', Value: 'data' }], storia: [] })
  await gestisci(normalizzaAllarme(evento({ nome: 'acme-production-legacy-consumer-ferma', stato: 'OK', prima: 'ALARM' })), conRegole, rientro.deps)
  assert.equal(rientro.inviati[0]?.channel, 'CLEGACY')
})

test('gestisci: nessuna regola prende l allarme → canale della squadra come prima', async () => {
  const conRegole = { ...cfg, canali: regoleCanali('CPIPE=pipeline-a') }
  const f = finti({ tag: [{ Key: 'team', Value: 'data' }, { Key: 'dadaguard:slack', Value: 'altro' }] })
  await gestisci(normalizzaAllarme(evento()), conRegole, f.deps)
  assert.equal(f.inviati[0].channel, 'CDATA')
})

test('gestisci: senza bot le regole dei canali non valgono, si usa il webhook', async () => {
  const f = finti({ tag: [{ Key: 'dadaguard:slack', Value: 'pipeline-a' }] })
  await gestisci(normalizzaAllarme(evento()), { ...cfg, botToken: null, canali: regoleCanali('CPIPE=pipeline-a') }, f.deps)
  assert.equal(f.inviati[0].via, 'hook')
})

test('gestisci: un allarme che comanda lo scaling non si dice, qualunque sia il nome', async () => {
  const scaling = 'arn:aws:autoscaling:eu-central-1:111111111111:scalingPolicy:abc:resource/ecs/service/acme/worker:policyName/acme-worker-scale-in'
  const f = finti({ allarme: { ActionsEnabled: true, AlarmActions: [scaling] } })
  assert.equal(await gestisci(normalizzaAllarme(evento({ nome: 'acme-worker-scale-in' })), cfg, f.deps), true)
  assert.equal(f.inviati.length, 0)
})

test('squadraDaTag: team, poi dadaguard:team, in minuscolo', () => {
  assert.equal(squadraDaTag({ team: 'Data' }), 'data')
  assert.equal(squadraDaTag({ 'dadaguard:team': 'data' }), 'data')
  assert.equal(squadraDaTag({ team: 'plat', 'dadaguard:team': 'data' }), 'plat')
  assert.equal(squadraDaTag({}), '')
})

test('gestisci: senza tag decide la regola delle squadre sul nome', async () => {
  const f = finti()
  await gestisci(normalizzaAllarme(evento({ nome: 'acme-production-scraping-fasi-x' })), { ...cfg, squadre: { data: ['scraping-*'] } }, f.deps)
  assert.equal(f.inviati[0].channel, 'CDATA')
})

test('gestisci: rientro senza thread, primo OK di un allarme nuovo taciuto', async () => {
  const f = finti()
  await gestisci(normalizzaAllarme(evento({ stato: 'OK', prima: 'ALARM' })), cfg, f.deps)
  assert.equal(f.inviati.length, 1)
  assert.match(f.inviati[0].text, /^✅/)
  const g = finti()
  assert.equal(await gestisci(normalizzaAllarme(evento({ stato: 'OK', prima: 'INSUFFICIENT_DATA' })), cfg, g.deps), true)
  assert.equal(g.inviati.length, 0)
})

test('gestisci: senza bot si usa il webhook, coi log a capo', async () => {
  const f = finti()
  await gestisci(normalizzaAllarme(evento()), { ...cfg, botToken: null }, f.deps)
  assert.equal(f.inviati.length, 1)
  assert.equal(f.inviati[0].via, 'hook')
  // Senza thread: titolo, azione, poi i log a capo.
  assert.match(f.inviati[0].text, /^🚨 [^\n]*\naction: check the logs\nLogs from/)
})

test('gestisci: bot giù e nessun webhook → false, si riprova', async () => {
  const f = finti()
  f.deps.chiamaSlack = async () => {
    throw new Error('slack chat.postMessage: not_in_channel')
  }
  assert.equal(await gestisci(normalizzaAllarme(evento()), { ...cfg, webhook: null }, f.deps), false)
})

// Il timeout del bot scade dopo che Slack ha già pubblicato: niente doppione col webhook nel canale principale.
const abortita = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })

test('gestisci: bot interrotto ma messaggio pubblicato → thread sotto quel messaggio, niente webhook', async () => {
  const f = finti({ tag: [{ Key: 'team', Value: 'data' }] })
  const bot = f.deps.chiamaSlack
  let primo = true
  f.deps.chiamaSlack = async (m, corpo) => {
    if (m === 'chat.postMessage' && primo) {
      primo = false
      throw abortita()
    }
    return bot(m, corpo)
  }
  f.deps.giaScritto = async (canale) => (canale === 'CDATA' ? '777.888' : null)
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), true)
  assert.equal(f.inviati.filter((x) => x.via === 'hook').length, 0)
  assert.equal(f.inviati.length, 1)
  assert.equal(f.inviati[0].channel, 'CDATA')
  assert.equal(f.inviati[0].thread_ts, '777.888')
})

test('gestisci: bot interrotto e messaggio non trovato → false, si riprova, niente webhook', async () => {
  const f = finti()
  f.deps.chiamaSlack = async () => {
    throw abortita()
  }
  f.deps.giaScritto = async () => null
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), false)
  assert.equal(f.inviati.length, 0)
})

test('gestisci: bot interrotto e cronologia illeggibile → false, niente webhook', async () => {
  const f = finti()
  f.deps.chiamaSlack = async () => {
    throw abortita()
  }
  f.deps.giaScritto = async () => {
    throw new Error('slack conversations.history: missing_scope')
  }
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), false)
  assert.equal(f.inviati.length, 0)
})

test('gestisci: bot giù con un errore vero → webhook, come prima', async () => {
  const f = finti()
  f.deps.chiamaSlack = async () => {
    throw new Error('slack chat.postMessage: not_in_channel')
  }
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), true)
  assert.equal(f.inviati.length, 1)
  assert.equal(f.inviati[0].via, 'hook')
})

test('interrotta: solo il timeout nostro, non gli errori di Slack', () => {
  assert.equal(interrotta(abortita()), true)
  assert.equal(interrotta(new Error('This operation was aborted')), true)
  assert.equal(interrotta(new Error('slack chat.postMessage: not_in_channel')), false)
  assert.equal(interrotta(undefined), false)
})

test('messaggioGiaScritto: stessa prima riga, da un bot, col testo come lo restituisce Slack', async () => {
  const testo = '🚨 `coda-respinte` [PROD]: too many <rejected> & co\nLast 24h: 3'
  const chiamate = []
  const api = async (m, corpo) => (
    chiamate.push({ m, ...corpo }),
    {
      messages: [
        { ts: '3.0', text: '🚨 `altro` [PROD]: x' },
        { ts: '2.0', text: '🚨 `coda-respinte` [PROD]: too many &lt;rejected&gt; &amp; co\nLast 24h: 3' },
        { ts: '1.0', bot_id: 'B1', text: '🚨 `coda-respinte` [PROD]: too many &lt;rejected&gt; &amp; co\nLast 24h: 3' },
      ],
    }
  )
  assert.equal(await messaggioGiaScritto('C1', testo, { api, da: 1_000_000 }), '1.0')
  assert.deepEqual(chiamate, [{ m: 'conversations.history', channel: 'C1', oldest: '995', limit: '50' }])
  assert.equal(await messaggioGiaScritto('C1', '🚨 `nessuno` [PROD]: y', { api, da: 1_000_000 }), null)
})

test('causeDichiarate: i nomi del tag depends-on, separati da spazi', () => {
  assert.deepEqual(causeDichiarate({ 'depends-on': ' acme-production-db-5xx  acme-production-api-5xx ' }), ['acme-production-db-5xx', 'acme-production-api-5xx'])
  assert.deepEqual(causeDichiarate({}), [])
  assert.equal(causeDichiarate({ 'depends-on': 'a b c d e f g' }).length, 5)
})

test('padreAperto: solo un messaggio in testa al canale e recente', () => {
  const ora = Date.parse('2026-03-10T10:00:00Z')
  const aperti = new Map([
    ['a-figlio', { ts: '1.1', canale: 'C', quando: ora, figlio: true }],
    ['a-vecchio', { ts: '2.2', canale: 'C', quando: ora - 7 * 3_600_000, figlio: false }],
    ['a-buono', { ts: '3.3', canale: 'C', quando: ora - 60_000, figlio: false }],
  ])
  assert.equal(padreAperto(['a-figlio', 'a-vecchio'], aperti, ora), null)
  assert.equal(padreAperto(['a-figlio', 'a-buono'], aperti, ora).ts, '3.3')
})

// Una catena: l'allarme a monte suona, quello a valle (col tag depends-on) va nel suo thread, e il
// rientro del valle lo segue lì.
test('gestisci: a catena → il valle nel thread del monte, e il suo rientro pure', async () => {
  const aperti = new Map()
  const monte = 'acme-production-db-5xx'
  const valle = 'acme-production-api-5xx'
  const f = finti()
  await gestisci(normalizzaAllarme(evento({ nome: monte })), cfg, { ...f.deps, aperti })
  assert.equal(aperti.get(monte).ts, '123.456')

  const g = finti({ tag: [{ Key: 'depends-on', Value: monte }] })
  await gestisci(normalizzaAllarme(evento({ nome: valle })), cfg, { ...g.deps, aperti })
  assert.equal(g.inviati[0].thread_ts, '123.456')
  assert.match(g.inviati[0].text, /^🚨 `api-5xx` \[PROD\]: [^\n]*\n↳ consequence of `db-5xx`, which is already firing/)
  assert.equal(g.inviati[1].thread_ts, '123.456')
  assert.equal(aperti.get(valle).figlio, true)

  const h = finti({ tag: [{ Key: 'depends-on', Value: monte }] })
  await gestisci(normalizzaAllarme(evento({ nome: valle, stato: 'OK', prima: 'ALARM' })), cfg, { ...h.deps, aperti })
  assert.equal(h.inviati[0].thread_ts, '123.456')
  assert.match(h.inviati[0].text, /^✅/)
  assert.equal(aperti.has(valle), false)
})

test('gestisci: a catena senza messaggio a monte noto → messaggio nuovo con la riga, se il monte suona', async () => {
  const monte = 'acme-production-db-5xx'
  const f = finti({ tag: [{ Key: 'depends-on', Value: monte }] })
  const send = f.deps.cw.send
  f.deps.cw = { send: async (c) => (c.constructor.name === 'DescribeAlarmsCommand' && c.input.AlarmNames.includes(monte) ? { MetricAlarms: [{ AlarmName: monte, StateValue: 'ALARM' }] } : send(c)) }
  await gestisci(normalizzaAllarme(evento({ nome: 'acme-production-api-5xx' })), cfg, { ...f.deps, aperti: new Map() })
  assert.equal(f.inviati[0].thread_ts, undefined)
  assert.match(f.inviati[0].text, /\n↳ consequence of `db-5xx`, which is already firing/)
})

test('gestisci: a catena col monte tranquillo → nessuna riga', async () => {
  const f = finti({ tag: [{ Key: 'depends-on', Value: 'acme-production-db-5xx' }] })
  await gestisci(normalizzaAllarme(evento({ nome: 'acme-production-api-5xx' })), cfg, { ...f.deps, aperti: new Map() })
  assert.equal(f.inviati[0].thread_ts, undefined)
  assert.doesNotMatch(f.inviati[0].text, /consequence/)
})

test('zittito: notifiche spente o nessuna azione', () => {
  assert.equal(zittito({ ActionsEnabled: false, AlarmActions: ['arn:aws:sns:x'] }), true)
  assert.equal(zittito({ ActionsEnabled: true, AlarmActions: [], OKActions: [] }), true)
  assert.equal(zittito({ ActionsEnabled: true, AlarmActions: ['arn:aws:sns:x'] }), false)
})

test('zittito: senza azioni ma col tag team parla, con le notifiche spente no', () => {
  assert.equal(zittito({ ActionsEnabled: true, AlarmActions: [] }, { team: 'data' }), false)
  assert.equal(zittito({ ActionsEnabled: true, AlarmActions: [] }, { team: ' ' }), true)
  assert.equal(zittito({ ActionsEnabled: false, AlarmActions: [] }, { team: 'data' }), true)
  assert.equal(zittito({ ActionsEnabled: true, AlarmActions: [] }, { 'dadaguard:team': 'data' }), false)
})

test('zittito: un allarme di scaling tace anche col tag team', () => {
  const x = { ActionsEnabled: true, AlarmActions: ['arn:aws:autoscaling:eu-central-1:1:scalingPolicy:p:resource/ecs/service/c/s:policyName/n'] }
  assert.equal(zittito(x, { team: 'data' }), true)
})

test('gestisci: un allarme zittito non si dice, e la coda lo cancella', async () => {
  const f = finti({ allarme: { ActionsEnabled: false, AlarmActions: ['arn:aws:sns:x'] } })
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), true)
  assert.equal(f.inviati.length, 0)
})

test('gestisci: senza azioni SNS ma col tag team si dice nel canale della squadra', async () => {
  const f = finti({ tag: [{ Key: 'team', Value: 'data' }], allarme: { ActionsEnabled: true, AlarmActions: [] } })
  assert.equal(await gestisci(normalizzaAllarme(evento()), cfg, f.deps), true)
  assert.equal(f.inviati[0].channel, 'CDATA')
})

test('ritmoDaSerie: le ultime 24 ore contro la media delle sette finestre prima, le ore vuote valgono zero', () => {
  const fine = Date.parse('2026-03-10T10:00:00Z')
  const h = (ore) => new Date(fine - ore * 3_600_000)
  // 1h e 23h prima della fine: nelle ultime 24 ore. 25h e 49h: la seconda e la terza finestra. 200h: fuori.
  const serie = { Timestamps: [h(1), h(23), h(25), h(49), h(200)], Values: [30, 10, 7, 7, 100] }
  assert.deepEqual(ritmoDaSerie(serie, fine), { ultime: 40, media: 2 })
  assert.deepEqual(ritmoDaSerie(undefined, fine), { ultime: 0, media: 0 })
})

test('durata: minuti, ore, giorni', () => {
  assert.equal(durata(3 * 60_000), '3 min')
  assert.equal(durata(15 * 3_600_000), '15h')
  assert.equal(durata(3 * 86_400_000), '3d')
})

test('testoContesto: ultimo errore, ritmo, rilascio', () => {
  const t = makeT('en')
  const quando = '2026-03-10T09:12:00Z'
  const righe = testoContesto({
    ultima: Date.parse('2026-03-10T09:09:00Z'),
    ritmo: { ultime: 40, media: 5.5 },
    rilascio: { servizio: 'api', quando: Date.parse('2026-03-09T17:05:00Z') },
    quando,
    t,
  })
  assert.deepEqual(righe, [
    'Last error 09:09 UTC (3 min before the alarm) · last 24h: 40, usually 5.5 a day',
    'Last deploy of `api`: 16h before the alarm (09/03 17:05 UTC)',
  ])
  assert.deepEqual(testoContesto({ ultima: Date.parse('2026-03-10T09:11:30Z'), quando, t }), ['Last error 09:11 UTC (still happening when the alarm fired)'])
  assert.deepEqual(testoContesto({ quando, t }), [])
})

test('cosaSiRompe: il passo che si rompe, coi valori fissi e senza quelli che cambiano', () => {
  const righe = [
    "ERROR app.core.runner: import source 'fonte_a', record 'REC-1' failed: ShapeError: bad shape",
    "ERROR app.core.runner: import source 'fonte_a', record 'REC-2' failed: ShapeError: bad shape",
    "ERROR app.core.runner: import source 'fonte_a', record 'REC-3' failed: CodeError: bad code",
    'ERROR app.web: request 42 timed out',
  ]
  assert.deepEqual(cosaSiRompe(righe), {
    testa: "import source 'fonte_a', record '…' failed",
    n: 3,
    classi: [
      { classe: 'ShapeError', n: 2 },
      { classe: 'CodeError', n: 1 },
    ],
  })
  // Anche nel formato `modulo - LIVELLO - messaggio`, e senza eccezione.
  assert.deepEqual(cosaSiRompe(['app.jobs - ERROR - sync of job 7 stopped']), { testa: 'sync of job 7 stopped', n: 1, classi: [] })
  assert.equal(cosaSiRompe(['Traceback (most recent call last):', 'boom']), null)
})

test('testoContesto: cosa si rompe in prima riga', () => {
  const t = makeT('en')
  const cosa = { testa: "import source 'fonte_a', record '…' failed", n: 3, classi: [{ classe: 'ShapeError', n: 2 }, { classe: 'CodeError', n: 1 }] }
  assert.deepEqual(testoContesto({ cosa, quando: '2026-03-10T09:12:00Z', t }), ["What breaks: `import source 'fonte_a', record '…' failed` (3×: ShapeError 2, CodeError 1)"])
})

// Who opens, closes: notify=off applied while the alarm fired silences new 🚨, not the ✅ of one already posted.
test('gestisci: zittito dopo il 🚨 → il rientro si dice lo stesso, un OK mai aperto no', async () => {
  const nome = 'acme-production-job-run-failed'
  const aperti = new Map([[nome, { ts: '9.9', canale: 'CMAIN', quando: Date.now(), figlio: false }]])
  const zitto = { tag: [{ Key: 'notify', Value: 'off' }], storia: [] }
  const f = finti(zitto)
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'OK', prima: 'ALARM' })), cfg, { ...f.deps, aperti })
  assert.match(f.inviati[0].text, /^✅/)
  assert.equal(aperti.has(nome), false)

  const g = finti(zitto)
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'ALARM' })), cfg, { ...g.deps, aperti })
  assert.equal(g.inviati.length, 0)

  const h = finti(zitto)
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'OK', prima: 'ALARM' })), cfg, { ...h.deps, aperti })
  assert.equal(h.inviati.length, 0)
})

test('testaSlack: firing and recovery lines of the bot, nothing else', () => {
  assert.deepEqual(testaSlack('🚨 `api-5xx` [PROD]: too many errors · <https://x|alarm>'), { chiave: 'slack:api-5xx [PROD]', aperto: true })
  assert.deepEqual(testaSlack('⚠️ `queue-age` [STAGING]\nLast 24h: 3'), { chiave: 'slack:queue-age [STAGING]', aperto: true })
  assert.deepEqual(testaSlack(':rotating_light: `api-5xx` [PROD]: x'), { chiave: 'slack:api-5xx [PROD]', aperto: true })
  assert.deepEqual(testaSlack('✅ `api-5xx` [PROD] back to normal: x'), { chiave: 'slack:api-5xx [PROD]', aperto: false })
  assert.deepEqual(testaSlack('🚨 `local-job`: x'), { chiave: 'slack:local-job', aperto: true })
  assert.equal(testaSlack('⚠️ `queue-age` [PROD] no data: x'), null)
  assert.equal(testaSlack('Logs from /ecs/acme/api, 10:00 to 10:15 UTC:'), null)
  assert.equal(chiaveSlack('acme-production-api-5xx', 'production'), 'slack:api-5xx [PROD]')
})

test('canaliAllarmi: every channel of the config, once', () => {
  const c = { canale: 'CMAIN', canaleData: 'CDATA', canaliSquadre: { platform: 'CPLAT', data: 'CDATA' }, canali: regoleCanali('CPIPE=pipeline-*') }
  assert.deepEqual(canaliAllarmi(c), ['CMAIN', 'CDATA', 'CPLAT', 'CPIPE'])
})

test('riapriDaSlack: open 🚨 at the top and in threads, closed ones and other bots left out', async () => {
  const ora = 1_000_000_000_000
  const s = ora / 1000
  const storia = {
    CMAIN: [
      { ts: String(s - 50), bot_id: 'B1', text: '✅ `db-slow` [PROD] back to normal' },
      { ts: String(s - 100), bot_id: 'B1', text: '🚨 `db-slow` [PROD]: slow queries' },
      { ts: String(s - 200), bot_id: 'B1', text: '🚨 `api-5xx` [PROD]: errors', reply_count: 3, thread_ts: String(s - 200) },
      { ts: String(s - 300), bot_id: 'B9', text: '🚨 `other-bot` [PROD]: x' },
      { ts: String(s - 400), bot_id: 'B1', text: '⚠️ `queue-age` [PROD] no data' },
    ],
  }
  const risposte = [
    { ts: String(s - 200), bot_id: 'B1', text: '🚨 `api-5xx` [PROD]: errors' },
    { ts: String(s - 199), bot_id: 'B1', text: 'Logs from /ecs/acme/api' },
    { ts: String(s - 150), bot_id: 'B1', text: '🚨 `web-5xx` [PROD]: errors' },
    { ts: String(s - 140), bot_id: 'B1', text: '🚨 `cdn-5xx` [PROD]: errors' },
    { ts: String(s - 120), bot_id: 'B1', text: '✅ `cdn-5xx` [PROD] back to normal' },
  ]
  const chiamate = []
  const api = async (m, corpo) => {
    chiamate.push(m)
    if (m === 'auth.test') return { bot_id: 'B1' }
    if (m === 'conversations.replies') return { messages: risposte }
    if (corpo.channel === 'CROTTO') throw new Error('slack conversations.history: not_in_channel')
    return { messages: storia[corpo.channel] ?? [] }
  }
  const aperti = new Map()
  const n = await riapriDaSlack({ canale: 'CMAIN', canaliSquadre: { data: 'CROTTO' } }, { api, aperti, ora })
  assert.equal(n, 2)
  assert.deepEqual(aperti.get('slack:api-5xx [PROD]'), { ts: String(s - 200), canale: 'CMAIN', quando: (s - 200) * 1000, figlio: false })
  assert.deepEqual(aperti.get('slack:web-5xx [PROD]'), { ts: String(s - 200), canale: 'CMAIN', quando: (s - 150) * 1000, figlio: true })
  assert.deepEqual(chiamate, ['auth.test', 'conversations.history', 'conversations.replies', 'conversations.history'])
})

test('gestisci: after a restart, an alarm rebuilt from Slack closes in its thread, even with notify=off', async () => {
  const nome = 'acme-production-job-run-failed'
  const aperti = new Map([['slack:job-run-failed [PROD]', { ts: '7.7', canale: 'CMAIN', quando: Date.now(), figlio: true }]])
  const f = finti({ tag: [{ Key: 'notify', Value: 'off' }], storia: [] })
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'OK', prima: 'ALARM' })), cfg, { ...f.deps, aperti })
  assert.match(f.inviati[0].text, /^✅/)
  assert.equal(f.inviati[0].thread_ts, '7.7')
  assert.equal(aperti.size, 0)
})

test('gestisci: after a restart, a downstream alarm joins the thread of its cause rebuilt from Slack', async () => {
  const aperti = new Map([['slack:db-down [PROD]', { ts: '5.5', canale: 'CMAIN', quando: Date.now(), figlio: false }]])
  const f = finti({ tag: [{ Key: 'depends-on', Value: 'acme-production-db-down' }] })
  await gestisci(normalizzaAllarme(evento()), cfg, { ...f.deps, aperti })
  assert.equal(f.inviati[0].thread_ts, '5.5')
})

test('eStaging: staging, stg e stage sì, la produzione no', () => {
  for (const x of ['staging', 'STG', 'stage', ' staging ']) assert.equal(eStaging(x), true, x)
  for (const x of ['production', 'prod', 'security', '', null]) assert.equal(eStaging(x), false, String(x))
})

test('gestisci: un allarme di staging va nel canale di staging, prima di regole e squadre; la produzione no', async () => {
  const conStaging = { ...cfg, canaliSquadre: canaliDelleSquadre('platform=CPLAT'), canali: regoleCanali('CPIPE=pipeline-a'), canaleStaging: 'CSTG' }
  const tag = [{ Key: 'team', Value: 'platform' }, { Key: 'dadaguard:slack', Value: 'pipeline-a' }]
  // L'evento di un account di staging: l'ambiente viene dalla chiave dell'account.
  const daStaging = (x) => ({ ...normalizzaAllarme(evento(x)), conto: '222222222222' })
  const conAccount = (f) => (f.deps.servizi.accounts['acme-staging'] = { accountId: '222222222222', roleArn: 'arn:aws:iam::222222222222:role/r' }, f)
  const acceso = conAccount(finti({ tag }))
  await gestisci(daStaging({ nome: 'acme-staging-ecs-backend-memoria' }), conStaging, acceso.deps)
  assert.equal(acceso.inviati[0].channel, 'CSTG')
  assert.match(acceso.inviati[0].text, /\[STAGING\]/)
  const rientro = conAccount(finti({ tag, storia: [] }))
  await gestisci(daStaging({ nome: 'acme-staging-ecs-backend-memoria', stato: 'OK', prima: 'ALARM' }), conStaging, rientro.deps)
  assert.equal(rientro.inviati[0]?.channel, 'CSTG')
  const produzione = finti({ tag })
  await gestisci(normalizzaAllarme(evento()), conStaging, produzione.deps)
  assert.equal(produzione.inviati[0].channel, 'CPIPE')
  // Senza il canale di staging, staging va dove va la produzione.
  const senza = conAccount(finti({ tag }))
  await gestisci(daStaging({ nome: 'acme-staging-ecs-backend-memoria' }), { ...conStaging, canaleStaging: null }, senza.deps)
  assert.equal(senza.inviati[0].channel, 'CPIPE')
})

// The ✅ answers its own 🚨 in the thread, not only when the 🚨 was itself in someone else's thread.
test('gestisci: the ✅ of an alarm posted at the top of the channel goes in its thread', async () => {
  const nome = 'acme-production-api-5xx'
  const aperti = new Map()
  const f = finti()
  await gestisci(normalizzaAllarme(evento({ nome })), cfg, { ...f.deps, aperti })
  assert.equal(f.inviati[0].thread_ts, undefined)
  assert.equal(aperti.get(nome).figlio, false)
  const g = finti({ storia: [] })
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'OK', prima: 'ALARM' })), cfg, { ...g.deps, aperti })
  assert.match(g.inviati[0].text, /^✅ `api-5xx` \[PROD\] back to normal/)
  assert.equal(g.inviati[0].thread_ts, '123.456')
  assert.equal(aperti.size, 0)
})

test('gestisci: an alarm the channel never saw fire recovers at the top, as before', async () => {
  const f = finti({ storia: [] })
  await gestisci(normalizzaAllarme(evento({ nome: 'acme-production-api-5xx', stato: 'OK', prima: 'ALARM' })), cfg, { ...f.deps, aperti: new Map() })
  assert.equal(f.inviati[0].thread_ts, undefined)
})

test('chiusuraAMano: close=manual, with or without the prefix', () => {
  assert.equal(chiusuraAMano({ 'dadaguard:close': 'manual' }), true)
  assert.equal(chiusuraAMano({ close: ' Manual ' }), true)
  assert.equal(chiusuraAMano({ close: 'auto' }), false)
  assert.equal(chiusuraAMano({}), false)
})

test('gestisci: close=manual → the OK is a ⏳ in the thread, and the alarm stays open', async () => {
  const nome = 'acme-production-worker-failed-runs'
  const tag = [{ Key: 'dadaguard:close', Value: 'manual' }]
  const aperti = new Map()
  const f = finti({ tag })
  await gestisci(normalizzaAllarme(evento({ nome })), cfg, { ...f.deps, aperti })
  const g = finti({ tag, storia: [] })
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'OK', prima: 'ALARM' })), cfg, { ...g.deps, aperti })
  assert.equal(g.inviati.length, 1)
  assert.equal(g.inviati[0].thread_ts, '123.456')
  assert.match(g.inviati[0].text, /^⏳ `worker-failed-runs` \[PROD\] quiet again, not closed: it did not happen again/)
  assert.doesNotMatch(g.inviati[0].text, /✅ `/)
  assert.deepEqual(testaSlack(g.inviati[0].text), { chiave: 'slack:worker-failed-runs [PROD]', aperto: true, attesa: true })
  const x = aperti.get(nome)
  assert.equal(x.attesa, true)
  assert.equal(x.ts, '123.456')
  assert.equal(x.testa, '`worker-failed-runs` [PROD]')

  // Firing again while it waits: the new 🚨 joins the same thread, and the alarm is firing, not waiting.
  const h = finti({ tag })
  await gestisci(normalizzaAllarme(evento({ nome })), cfg, { ...h.deps, aperti })
  assert.equal(h.inviati[0].thread_ts, '123.456')
  assert.equal(aperti.get(nome).attesa, undefined)
  assert.equal(aperti.get(nome).ts, '123.456')
})

test('chiHaChiuso: a ✅ reaction on the 🚨, or a person writing ✅ in the thread; bots and other emoji do not count', () => {
  const ts = '1.1'
  assert.equal(chiHaChiuso([{ ts, reactions: [{ name: 'eyes', users: ['U1'] }, { name: 'white_check_mark', users: ['U2'] }] }], ts), 'U2')
  assert.equal(chiHaChiuso([{ ts }, { ts: '1.2', bot_id: 'B1', text: '✅ `x` closed' }, { ts: '1.3', user: 'U3', text: 'rerun done ✅' }], ts), 'U3')
  assert.equal(chiHaChiuso([{ ts }, { ts: '1.3', user: 'U3', text: 'looking at it' }], ts), null)
  assert.equal(chiHaChiuso([], ts), null)
})

test('testaDaChiave: the name as the channel shows it', () => {
  assert.equal(testaDaChiave('slack:api-5xx [PROD]'), '`api-5xx` [PROD]')
  assert.equal(testaDaChiave('slack:api-5xx'), '`api-5xx`')
})

test('controllaChiusure: closes only the waiting alarms a person marked, with the ✅ in their thread', async () => {
  const aperti = new Map([
    ['acme-production-a', { ts: '1.1', canale: 'C', quando: 0, figlio: false, attesa: true, testa: '`a` [PROD]' }],
    ['slack:b [PROD]', { ts: '2.2', canale: 'C', quando: 0, figlio: false, attesa: true }],
    ['acme-production-c', { ts: '3.3', canale: 'C', quando: 0, figlio: false }],
  ])
  const inviati = []
  const api = async (metodo, corpo) => {
    if (metodo === 'chat.postMessage') return (inviati.push(corpo), { ts: '9.9' })
    if (corpo.ts === '1.1') return { messages: [{ ts: '1.1', reactions: [{ name: 'white_check_mark', users: ['U7'] }] }] }
    if (corpo.ts === '2.2') return { messages: [{ ts: '2.2' }] }
    throw new Error('should not read a firing alarm')
  }
  assert.equal(await controllaChiusure({ lang: 'en' }, { api, aperti }), 1)
  assert.deepEqual(inviati, [{ channel: 'C', thread_ts: '1.1', text: '✅ `a` [PROD] closed by hand: <@U7> marked it handled', unfurl_links: false }])
  assert.deepEqual(testaSlack(inviati[0].text), { chiave: 'slack:a [PROD]', aperto: false })
  assert.deepEqual([...aperti.keys()], ['slack:b [PROD]', 'acme-production-c'])
})

test('riapriDaSlack: a ⏳ in the thread of its own 🚨 keeps the alarm open and waiting; a ✅ there closes it', async () => {
  const s = Math.floor(Date.now() / 1000)
  const api = async (metodo, corpo) => {
    if (metodo === 'auth.test') return { bot_id: 'B1' }
    if (metodo === 'conversations.history')
      return {
        messages: [
          { ts: String(s - 300), bot_id: 'B1', text: '🚨 `runs-failed` [PROD]: a run failed', reply_count: 2, thread_ts: String(s - 300) },
          { ts: String(s - 200), bot_id: 'B1', text: '🚨 `api-5xx` [PROD]: errors', reply_count: 2, thread_ts: String(s - 200) },
        ],
      }
    if (corpo.ts === String(s - 300)) return { messages: [{ ts: String(s - 300), bot_id: 'B1' }, { ts: String(s - 290), bot_id: 'B1', text: 'Logs from x' }, { ts: String(s - 100), bot_id: 'B1', text: '⏳ `runs-failed` [PROD] quiet again, not closed: …' }] }
    return { messages: [{ ts: String(s - 200), bot_id: 'B1' }, { ts: String(s - 50), bot_id: 'B1', text: '✅ `api-5xx` [PROD] back to normal: errors' }] }
  }
  const aperti = new Map()
  await riapriDaSlack({ canale: 'CMAIN' }, { api, aperti })
  assert.deepEqual([...aperti.keys()], ['slack:runs-failed [PROD]'])
  assert.equal(aperti.get('slack:runs-failed [PROD]').attesa, true)
  assert.equal(aperti.get('slack:runs-failed [PROD]').ts, String(s - 300))
})

test('rigaSenzaTeam: solo un allarme acceso, senza team, nel canale principale', () => {
  const cfg = { canale: 'CMAIN' }
  const acceso = { tipo: 'acceso' }
  const t = (k) => k
  assert.equal(rigaSenzaTeam(acceso, {}, { canale: 'CMAIN' }, cfg, t), 'allarmi.senzaTeam')
  assert.equal(rigaSenzaTeam(acceso, { team: 'platform' }, { canale: 'CMAIN' }, cfg, t), null)
  assert.equal(rigaSenzaTeam(acceso, { 'dadaguard:team': 'data' }, { canale: 'CMAIN' }, cfg, t), null)
  assert.equal(rigaSenzaTeam(acceso, {}, { canale: 'CALTRO' }, cfg, t), null)
  assert.equal(rigaSenzaTeam(acceso, {}, { webhook: 'https://example.test/hook' }, cfg, t), null)
  assert.equal(rigaSenzaTeam({ tipo: 'rientro' }, {}, { canale: 'CMAIN' }, cfg, t), null)
})

test('rigaSenzaTeam: la frase esiste in italiano e in inglese', () => {
  for (const lang of ['it', 'en']) {
    const riga = rigaSenzaTeam({ tipo: 'acceso' }, {}, { canale: 'C' }, { canale: 'C' }, makeT(lang))
    assert.match(riga, /`team`/)
    assert.notEqual(riga, 'allarmi.senzaTeam')
  }
})

test('testaChiusa: the 🚨, ⚠️ or ⏳ of an open alarm turns ✅, the rest stays; anything else is left alone', () => {
  assert.equal(testaChiusa('🚨 `api-5xx` [PROD]: errors\naction: look'), '✅ `api-5xx` [PROD]: errors\naction: look')
  assert.equal(testaChiusa(':rotating_light: `api-5xx` [PROD]: errors'), '✅ `api-5xx` [PROD]: errors')
  assert.equal(testaChiusa('⏳ `jobs-failed` [PROD] went quiet'), '✅ `jobs-failed` [PROD] went quiet')
  assert.equal(testaChiusa('✅ `api-5xx` [PROD] back to normal'), null)
  assert.equal(testaChiusa('⚠️ `queue-age` [PROD] no data'), null)
  assert.equal(testaChiusa('Logs from /ecs/acme/api'), null)
  assert.equal(testaChiusa(undefined), null)
})

test('segnaChiuso: reads the 🚨 back from Slack and edits it; a line that is not an open alarm is not touched', async () => {
  const chiamate = []
  const api = async (m, corpo) => (chiamate.push([m, corpo]), m === 'conversations.replies' ? { messages: [{ ts: '1.1', text: '🚨 `api-5xx` [PROD]: errors' }] } : {})
  assert.equal(await segnaChiuso(api, 'C', '1.1'), true)
  assert.deepEqual(chiamate[1], ['chat.update', { channel: 'C', ts: '1.1', text: '✅ `api-5xx` [PROD]: errors' }])
  const altre = []
  assert.equal(await segnaChiuso(async (m, c) => (altre.push(m), {}), 'C', '1.1', '✅ `api-5xx` [PROD] back to normal'), false)
  assert.deepEqual(altre, [])
})

test('gestisci: the recovery turns its own 🚨 green, never the 🚨 of a cause', async () => {
  const segnati = []
  const segnaChiusoFinto = async (_api, canale, ts) => (segnati.push([canale, ts]), true)
  const nome = 'acme-production-api-5xx'
  const aperti = new Map()
  const f = finti()
  await gestisci(normalizzaAllarme(evento({ nome })), cfg, { ...f.deps, aperti })
  const g = finti({ storia: [] })
  await gestisci(normalizzaAllarme(evento({ nome, stato: 'OK', prima: 'ALARM' })), cfg, { ...g.deps, aperti, segnaChiuso: segnaChiusoFinto })
  assert.deepEqual(segnati, [['CMAIN', '123.456']])

  const monte = 'acme-production-db-5xx'
  const valle = 'acme-production-web-5xx'
  await gestisci(normalizzaAllarme(evento({ nome: monte })), cfg, { ...finti().deps, aperti })
  await gestisci(normalizzaAllarme(evento({ nome: valle })), cfg, { ...finti({ tag: [{ Key: 'depends-on', Value: monte }] }).deps, aperti })
  await gestisci(normalizzaAllarme(evento({ nome: valle, stato: 'OK', prima: 'ALARM' })), cfg, { ...finti({ tag: [{ Key: 'depends-on', Value: monte }] }).deps, aperti, segnaChiuso: segnaChiusoFinto })
  assert.equal(segnati.length, 1)
})

test('controllaChiusure: a 🚨 closed by hand turns green too', async () => {
  const aperti = new Map([['acme-production-a', { ts: '1.1', canale: 'C', quando: 0, figlio: false, attesa: true, testa: '`a` [PROD]' }]])
  const modifiche = []
  const api = async (metodo, corpo) => {
    if (metodo === 'chat.update') return (modifiche.push(corpo), {})
    if (metodo === 'chat.postMessage') return { ts: '9.9' }
    return { messages: [{ ts: '1.1', text: '🚨 `a` [PROD]: failed runs', reactions: [{ name: 'white_check_mark', users: ['U7'] }] }] }
  }
  assert.equal(await controllaChiusure({ lang: 'en' }, { api, aperti }), 1)
  assert.deepEqual(modifiche, [{ channel: 'C', ts: '1.1', text: '✅ `a` [PROD]: failed runs' }])
})

test('riapriDaSlack: a 🚨 turned green is closed, but a downstream alarm still open in its thread stays open', async () => {
  const api = async (m) => {
    if (m === 'auth.test') return { bot_id: 'B1' }
    if (m === 'conversations.replies')
      return {
        messages: [
          { ts: '10.0', bot_id: 'B1', text: '✅ `db-5xx` [PROD]: errors' },
          { ts: '11.0', bot_id: 'B1', text: '🚨 `api-5xx` [PROD]: errors' },
          { ts: '12.0', bot_id: 'B1', text: '✅ `db-5xx` [PROD] back to normal' },
        ],
      }
    return { messages: [{ ts: '10.0', bot_id: 'B1', text: '✅ `db-5xx` [PROD]: errors', reply_count: 2, thread_ts: '10.0' }] }
  }
  const aperti = new Map()
  await riapriDaSlack({ canale: 'C' }, { api, aperti, ora: 20_000 })
  assert.equal(aperti.has('slack:db-5xx [PROD]'), false)
  assert.deepEqual(aperti.get('slack:api-5xx [PROD]'), { ts: '10.0', canale: 'C', quando: 11_000, figlio: true })
})

test('righeAllarme e verdeRighe: le righe che nominano un allarme, e solo quelle diventano ✅', () => {
  const testo = '🚨 `api-5xx` [PROD] DOWN · 0/1\n• latency ~2s\n:warning: `web-5xx` [PROD] DEGRADED\n✅ `db-slow` [PROD] UP'
  assert.deepEqual(righeAllarme(testo), [
    { i: 0, chiave: 'slack:api-5xx [PROD]', rossa: true },
    { i: 2, chiave: 'slack:web-5xx [PROD]', rossa: true },
    { i: 3, chiave: 'slack:db-slow [PROD]', rossa: false },
  ])
  assert.equal(verdeRighe(testo, [2]), '🚨 `api-5xx` [PROD] DOWN · 0/1\n• latency ~2s\n✅ `web-5xx` [PROD] DEGRADED\n✅ `db-slow` [PROD] UP')
})

test('righeChiuse: un ✅ in testa al canale o ultimo nel thread chiude; senza ✅ dopo, la riga resta rossa', () => {
  const messaggi = [
    { ts: '1', text: '🚨 `api-5xx` [PROD]: errors' },
    { ts: '2', text: '🚨 `db-slow` [PROD]: slow\naction: look' },
    { ts: '3', text: '✅ `api-5xx` [PROD] back to normal' },
    { ts: '4', text: '🚨 `api-5xx` [PROD]: errors again' },
    { ts: '5', text: '🚨 `cron-x-fallito` [PROD]: failed' },
    { ts: '6', text: '🚨 `cron-y-fallito` [PROD]: failed' },
  ]
  const risposte = new Map([
    ['2', [{ ts: '2', text: '🚨 `db-slow` [PROD]: slow' }, { ts: '2.1', text: 'Logs from /ecs/acme' }, { ts: '2.2', text: '✅ `db-slow` [PROD] back to normal' }]],
    ['5', [{ ts: '5.1', text: '⏳ `cron-x-fallito` [PROD] went quiet' }]],
    ['6', [{ ts: '6.1', text: '✅ `cron-y-fallito` [PROD] back to normal' }, { ts: '6.2', text: '🚨 `cron-y-fallito` [PROD]: failed again' }]],
  ])
  assert.deepEqual([...righeChiuse(messaggi, risposte)].sort(), [['1', [0]], ['2', [0]]])
})

test('bonificaVerdi: rende ✅ i vecchi 🚨 rientrati del bot, e non tocca quelli ancora aperti né quelli di altri', async () => {
  const storia = [
    { ts: '30', bot_id: 'B1', text: '✅ `api-5xx` [PROD] back to normal' },
    { ts: '20', bot_id: 'B1', text: '🚨 `db-slow` [PROD]: slow', reply_count: 2, thread_ts: '20' },
    { ts: '15', bot_id: 'B9', text: '🚨 `api-5xx` [PROD]: other bot' },
    { ts: '10', bot_id: 'B1', text: '🚨 `api-5xx` [PROD]: errors' },
  ]
  const chiamate = []
  const api = async (m, corpo) => {
    chiamate.push([m, corpo])
    if (m === 'auth.test') return { bot_id: 'B1' }
    if (m === 'conversations.history') return { messages: storia }
    if (m === 'conversations.replies') return { messages: [{ ts: '20', bot_id: 'B1', text: '🚨 `db-slow` [PROD]: slow' }, { ts: '21', bot_id: 'B1', text: 'Logs' }] }
    return {}
  }
  const n = await bonificaVerdi({ canale: 'C' }, { api, ora: 100_000, dormi: async () => {}, pausaMs: 0 })
  assert.equal(n, 1)
  assert.deepEqual(chiamate.filter(([m]) => m === 'chat.update').map(([, c]) => c), [{ channel: 'C', ts: '10', text: '✅ `api-5xx` [PROD]: errors' }])
  assert.equal(chiamate.filter(([m]) => m === 'conversations.replies').length, 1)
})
