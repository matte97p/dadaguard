import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSignals, countByLevel, inWindow, famiglieDelleRighe, nomeDivisoInFamiglia } from '../web/nowSignals.js'

const NOW = Date.parse('2026-08-08T12:00:00Z')
const hoursAgo = (h) => new Date(NOW - h * 3600_000).toISOString()
// `t` finto: ritorna la chiave, così i test verificano QUALE frase esce, non la traduzione.
const t = (k) => k

test('inWindow: dentro, fuori, e senza data (che si TIENE)', () => {
  const opts = { now: NOW, hours: 24 }
  assert.equal(inWindow(hoursAgo(2), opts), true)
  assert.equal(inWindow(hoursAgo(30), opts), false)
  // un fatto senza data non si nasconde: non sapere QUANDO non è non sapere SE
  assert.equal(inWindow(null, opts), true)
})

test('un servizio giù è crit, uno degradato warn, uno sano non compare', () => {
  const services = [
    { name: 'backend', overall: 'down', cause: 'runtime', checks: { runtime: { summary: '0/2 task' } }, account: { key: 'prod', label: 'Production' } },
    { name: 'worker', overall: 'degraded', cause: 'secrets', checks: { secrets: { summary: '1 secret mancante' } }, account: { key: 'stg', label: 'Staging' } },
    { name: 'web', overall: 'up', account: { key: 'prod', label: 'Production' } },
  ]
  const out = buildSignals({ services, now: NOW, t })
  assert.equal(out.length, 2)
  assert.equal(out[0].level, 'crit')
  assert.equal(out[0].title, 'backend')
  assert.match(out[0].detail, /cause.runtime: 0\/2 task/)
  assert.equal(out[0].to, '/servizi')
  assert.equal(out[1].level, 'warn')
})

test('deploy: si tengono falliti, in corso e azioni a mano; i rilasci auto riusciti NO', () => {
  const deploys = {
    stg: {
      label: 'Staging',
      builds: [
        { id: 'b1', service: 'backend', status: 'SUCCEEDED', trigger: 'auto', startedAt: hoursAgo(1) },
        // Servizio DIVERSO da quello della build riuscita sopra: da quando un fallimento superato da un
        // rilascio successivo non compare più (vedi il test dedicato), tenerlo su `backend` avrebbe
        // provato la supersessione invece di ciò che questo test prova.
        { id: 'b2', service: 'worker', status: 'FAILED', trigger: 'auto', failPhase: 'BUILD', failReason: 'exit 1', startedAt: hoursAgo(2) },
        { id: 'b3', service: 'chat', status: 'IN_PROGRESS', inProgress: true, trigger: 'auto', startedAt: hoursAgo(0.1) },
        { id: 'b4', service: 'web', status: 'SUCCEEDED', trigger: 'hotfix', forcedBy: 'matte97p', startedAt: hoursAgo(3) },
        { id: 'b5', service: 'api', status: 'SUCCEEDED', kind: 'restart', trigger: 'restart', forcedBy: 'alex', startedAt: hoursAgo(4) },
      ],
    },
  }
  const out = buildSignals({ deploys, now: NOW, t })
  const ids = out.map((s) => s.id)
  assert.ok(!ids.includes('dep:b1'), 'un rilascio automatico riuscito non è una notizia')
  assert.equal(out.find((s) => s.id === 'dep:b2').level, 'bad')
  assert.equal(out.find((s) => s.id === 'dep:b3').level, 'info')
  assert.equal(out.find((s) => s.id === 'dep:b4').level, 'warn') // hotfix: fuori dalla CI
  assert.equal(out.find((s) => s.id === 'dep:b5').level, 'info') // riavvio riuscito: da sapere
  assert.equal(out.find((s) => s.id === 'dep:b4').to, '/deploy?service=web')
})

test('un riavvio RESPINTO non si racconta come una build fallita', () => {
  const deploys = {
    prod: {
      label: 'Production',
      builds: [
        { id: 'r1', service: 'garanzia', kind: 'restart', trigger: 'restart', status: 'FAILED', forcedBy: 'alex', failReason: 'AccessDenied', startedAt: hoursAgo(1) },
      ],
    },
  }
  const [s] = buildSignals({ deploys, now: NOW, t })
  assert.equal(s.level, 'bad')
  assert.match(s.detail, /now\.restartDenied/)
  assert.doesNotMatch(s.detail, /deployFailed/)
})

test('deploy fuori finestra: escluso', () => {
  const deploys = { stg: { label: 'Staging', builds: [{ id: 'old', service: 'backend', status: 'FAILED', startedAt: hoursAgo(48) }] } }
  assert.equal(buildSignals({ deploys, now: NOW, hours: 24, t }).length, 0)
  assert.equal(buildSignals({ deploys, now: NOW, hours: 72, t }).length, 1)
})

test('WAF: una zona che ha fermato traffico; una pulita o in errore no', () => {
  const waf = {
    zones: [
      { zone: 'a.com', zoneId: 'z1', blocked: 1743, logged: 20000, rules: [{ blocking: true, paths: ['/api/v1/tenders'] }] },
      { zone: 'b.com', zoneId: 'z2', blocked: 0, logged: 12, rules: [] },
      { zone: 'c.com', zoneId: 'z3', error: 'scope mancante' },
    ],
  }
  const out = buildSignals({ waf, now: NOW, t })
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'waf')
  assert.equal(out[0].accountKey, 'cloudflare')
  assert.match(out[0].detail, /\/api\/v1\/tenders/)
})

test('budget: sforato e "sforerà" compaiono gialli, quelli a posto no', () => {
  const budgets = {
    accounts: {
      mgmt: {
        label: 'Management',
        budgets: [
          { name: 'org', level: 'over', actualPct: 110 },
          { name: 'llms', level: 'willOver', forecastPct: 123 },
          { name: 'stg', level: 'warn', actualPct: 85 },
          { name: 'ok', level: 'ok', actualPct: 20 },
        ],
      },
    },
    anomalies: [],
  }
  const out = buildSignals({ budgets, now: NOW, t })
  assert.deepEqual(
    out.map((s) => [s.title, s.level]),
    [
      ['org', 'warn'],
      ['llms', 'warn'],
    ],
  )
})

test('anomalie: grosse warn, piccole info, già marcate come attese sempre info', () => {
  const budgets = {
    accounts: {},
    anomalies: [
      { id: 'big', service: 'Bedrock', impact: 412, impactPct: 229, start: hoursAgo(6) },
      { id: 'small', service: 'Lambda', impact: 8, impactPct: 449, start: hoursAgo(5) },
      { id: 'known', service: 'S3', impact: 900, impactPct: 300, feedback: 'YES', start: hoursAgo(4) },
      { id: 'old', service: 'ECS', impact: 400, impactPct: 60, start: hoursAgo(20 * 24), end: hoursAgo(8 * 24) },
      { id: 'long', service: 'VPC', impact: 300, impactPct: 90, start: hoursAgo(20 * 24), end: hoursAgo(24) },
    ],
  }
  const byId = Object.fromEntries(buildSignals({ budgets, now: NOW, t }).map((s) => [s.id, s.level]))
  assert.equal(byId['anom:big'], 'warn')
  assert.equal(byId['anom:small'], 'info')
  assert.equal(byId['anom:known'], 'info')
  assert.equal(byId['anom:old'], 'info', 'finita da piu\' di una settimana: storia')
  assert.equal(byId['anom:long'], 'warn', 'cominciata da tempo ma ancora in corso')
})

test('anomalie: portano la chiave dell\'account, così il filtro per ambiente le tiene fuori', () => {
  const budgets = { accounts: {}, anomalies: [{ id: 'prod', service: 'Bedrock', impact: 166, accountKey: 'production' }, { id: 'ignoto', service: 'S3', impact: 50 }] }
  const byId = Object.fromEntries(buildSignals({ budgets, now: NOW, t }).map((s) => [s.id, s.accountKey]))
  assert.equal(byId['anom:prod'], 'production')
  assert.equal(byId['anom:ignoto'], null)
})

test('ordine: per gravità, e a pari gravità gli stati in corso prima degli eventi datati', () => {
  const services = [
    { name: 'giù', overall: 'down', account: { key: 'p' } },
    { name: 'job', type: 'ecs-scheduled', overall: 'down', account: { key: 'p' } },
  ]
  const deploys = {
    p: {
      builds: [
        { id: 'vecchia', service: 'x', status: 'FAILED', startedAt: hoursAgo(6) },
        { id: 'recente', service: 'y', status: 'FAILED', startedAt: hoursAgo(1) },
      ],
    },
  }
  const out = buildSignals({ services, deploys, now: NOW, t, nameOf: (s) => s.name })
  assert.equal(out[0].title, 'giù') // crit
  // poi i `bad`: il job schedulato (stato, senza data) prima delle build, e fra le build la più recente
  assert.deepEqual(out.slice(1, 4).map((s) => s.title), ['job', 'y', 'x'])
})

test('countByLevel: conta solo i livelli noti', () => {
  const n = countByLevel([{ level: 'crit' }, { level: 'warn' }, { level: 'warn' }, { level: 'boh' }])
  assert.deepEqual(n, { crit: 1, bad: 0, warn: 2, fixed: 0, info: 0 })
})

test('nessuna fonte: nessun segnale, e non esplode', () => {
  assert.deepEqual(buildSignals(), [])
  assert.deepEqual(buildSignals({ services: null, deploys: null, waf: null, budgets: null }), [])
})

test('un deploy fallito SUPERATO da un rilascio riuscito non compare più', () => {
  const deploys = {
    prod: {
      label: 'Production',
      builds: [
        // il rilascio riuscito è DOPO il fallimento: il problema non morde più adesso
        { id: 'b2', service: 'backend', status: 'SUCCEEDED', startedAt: hoursAgo(1), endedAt: hoursAgo(1) },
        { id: 'b1', service: 'backend', status: 'FAILED', failPhase: 'POST_BUILD', failReason: 'x', startedAt: hoursAgo(3) },
      ],
    },
  }
  const soloDeploy = buildSignals({ services: [], deploys, hours: 24, now: NOW, t }).filter((s) => s.kind === 'deploy')
  assert.deepEqual(soloDeploy, [])
})

test('un deploy fallito NON superato resta, e un fallimento DOPO il successo resta', () => {
  const deploys = {
    prod: {
      label: 'Production',
      builds: [
        { id: 'ok', service: 'backend', status: 'SUCCEEDED', startedAt: hoursAgo(5), endedAt: hoursAgo(5) },
        { id: 'ko', service: 'backend', status: 'FAILED', failPhase: 'BUILD', failReason: 'boom', startedAt: hoursAgo(2) },
        { id: 'altro', service: 'frontend', status: 'FAILED', failPhase: 'BUILD', failReason: 'boom', startedAt: hoursAgo(2) },
      ],
    },
  }
  const ids = buildSignals({ services: [], deploys, hours: 24, now: NOW, t })
    .filter((s) => s.kind === 'deploy')
    .map((s) => s.id)
  assert.deepEqual(ids.sort(), ['dep:altro', 'dep:ko'])
})

test('un riavvio RESPINTO resta anche se poi è passato un rilascio: non è un guasto che si aggiusta', () => {
  const deploys = {
    prod: {
      label: 'Production',
      builds: [
        { id: 'dep', service: 'backend', status: 'SUCCEEDED', startedAt: hoursAgo(1), endedAt: hoursAgo(1) },
        { id: 'rst', service: 'backend', kind: 'restart', status: 'FAILED', forcedBy: 'persona', startedAt: hoursAgo(3) },
      ],
    },
  }
  const kinds = buildSignals({ services: [], deploys, hours: 24, now: NOW, t }).map((s) => s.kind)
  assert.deepEqual(kinds, ['restart'])
})

test('il motivo di una build fallita non trascina dentro tutto lo script del buildspec', () => {
  const muro =
    'COMMAND_EXECUTION_ERROR: Error while executing command: if aws ecs wait services-stable --cluster "$CLUSTER" --services "$SERVICE"; then COUNTS=$(aws ecs describe-services) echo "ok" else exit 1 fi . Reason: exit status 1'
  const deploys = {
    prod: { label: 'Production', builds: [{ id: 'b', service: 'backend', status: 'FAILED', failPhase: 'POST_BUILD', failReason: muro, startedAt: hoursAgo(2) }] },
  }
  const sig = buildSignals({ services: [], deploys, hours: 24, now: NOW, t }).find((s) => s.kind === 'deploy')
  assert.ok(sig.detail.includes('exit status 1'), `atteso l'esito nel dettaglio: ${sig.detail}`)
  assert.ok(!sig.detail.includes('describe-services'), `lo script non deve finire nell'elenco: ${sig.detail}`)
  assert.ok(sig.detail.length < 120, `dettaglio troppo lungo (${sig.detail.length})`)
  // ...ma il testo integrale resta disponibile per chi lo vuole (tooltip della riga, pagina Deploy).
  assert.equal(sig.full, muro)
})

test('un riavvio della CI non è un segnale: è il deploy, che ha già la sua riga', () => {
  const deploys = {
    prod: {
      label: 'Production',
      builds: [
        // `update-service` fatto da CodeBuild durante il rilascio: automazione, non una notizia.
        { id: 'ci', service: 'backend', kind: 'restart', status: 'SUCCEEDED', forcedBy: 'backend-codebuild', actorKind: 'ci', startedAt: hoursAgo(1) },
        // La lambda che sincronizza i segreti riavvia i servizi: manutenzione automatica.
        { id: 'svc', service: 'frontend', kind: 'restart', status: 'SUCCEEDED', forcedBy: 'doppler-ssm-sync', actorKind: 'service', startedAt: hoursAgo(2) },
        // Una persona: questa sì.
        { id: 'io', service: 'garanzia', kind: 'restart', status: 'SUCCEEDED', forcedBy: 'persona', actorKind: 'human', startedAt: hoursAgo(3) },
      ],
    },
  }
  const ids = buildSignals({ services: [], deploys, hours: 24, now: NOW, t }).map((s) => s.id)
  assert.deepEqual(ids, ['dep:io'])
})

test('un riavvio RESPINTO resta anche se lo ha tentato la CI: un permesso negato è un fatto', () => {
  const deploys = {
    prod: {
      label: 'Production',
      builds: [{ id: 'ko', service: 'backend', kind: 'restart', status: 'FAILED', forcedBy: 'backend-codebuild', actorKind: 'ci', failReason: 'AccessDenied', startedAt: hoursAgo(1) }],
    },
  }
  assert.equal(buildSignals({ services: [], deploys, hours: 24, now: NOW, t }).length, 1)
})


// L'id di un segnale è la chiave React della sua riga in pagina: due segnali con lo stesso id sono la
// stessa classe di guaio delle righe fantasma nella tabella (uno rientra, la riga rossa dell'altro
// resta appesa sulla pagina che elenca i guasti). Due risorse omonime dello stesso account si
// distinguono solo per l'identità di risorsa.
test('due risorse omonime giù danno due segnali con id DIVERSI', () => {
  const services = [
    { name: 'gateway', overall: 'down', cause: 'runtime', resourceId: 'security|ecs|||gateway', checks: { runtime: { summary: '0/2 task' } }, account: { key: 'security', label: 'Security' } },
    { name: 'gateway', overall: 'degraded', cause: 'runtime', resourceId: 'security|alb||||||arn:elb', checks: { runtime: { summary: '1/2 target sani' } }, account: { key: 'security', label: 'Security' } },
  ]
  const out = buildSignals({ services, now: NOW, t })
  assert.equal(out.length, 2)
  assert.notEqual(out[0].id, out[1].id)
  assert.equal(new Set(out.map((x) => x.id)).size, 2)
})

test('senza identità di risorsa l id resta quello di prima (account e nome)', () => {
  const services = [{ name: 'backend', overall: 'down', cause: 'runtime', checks: { runtime: {} }, account: { key: 'prod', label: 'Production' } }]
  assert.equal(buildSignals({ services, now: NOW, t })[0].id, 'svc:prod:backend')
})

// ── Allarmi che nessun servizio possiede ──────────────────────────────────────────────────────────
// ⚠️ Sono l'unico posto in cui compaiono: la flotta li correla per DIMENSIONE, e un allarme nato da
// un metric filter su un log group non ne ha nessuna. Prima venivano scaricati e buttati via.
const ORFANO = {
  nome: 'audit-sessioni-negate',
  motivo: 'Threshold Crossed: 1 datapoint [2.0] was greater than the threshold (2.0).',
  da: hoursAgo(1),
  account: 'security',
  accountLabel: 'Security',
}

test('un allarme senza servizio diventa un segnale: frase leggibile in `detail`, il motivo di AWS in `full`', () => {
  const s = buildSignals({ alarmi: [ORFANO], now: NOW, t })
  assert.equal(s.length, 1)
  assert.equal(s[0].kind, 'alarm')
  assert.equal(s[0].title, 'audit-sessioni-negate')
  assert.match(s[0].full, /Threshold Crossed/)
  assert.match(s[0].detail, /^alarm\./, 'una forma che conosce diventa una frase, non resta l\'originale in inglese')
  assert.equal(s[0].accountKey, 'security')
})

test('un allarme senza servizio NON porta a una pagina, e non finisce sopra un servizio giu\'', () => {
  // `to` nullo di proposito: non c'e' una vista che ne sappia di piu', e mandare a una pagina che non
  // lo elenca e' peggio che non offrire il link. La riga in pagina non deve essere cliccabile.
  const giu = { overall: 'down', name: 'backend', account: { key: 'prod', label: 'Production' }, checks: {} }
  const s = buildSignals({ services: [giu], alarmi: [ORFANO], now: NOW, t, nameOf: (x) => x.name })
  assert.equal(s[0].kind, 'service', 'un servizio giu resta la prima riga')
  assert.equal(s[1].kind, 'alarm')
  assert.equal(s[1].to, null)
})

test('nessun allarme orfano: nessuna riga, e una fonte assente non spegne le altre', () => {
  assert.deepEqual(buildSignals({ alarmi: null, now: NOW, t }), [])
  assert.deepEqual(buildSignals({ now: NOW, t }), [])
})

test('build più lenta del solito: giallo in «Da sistemare» solo se è dentro la finestra; una coda lunga è di DevOps', async () => {
  const { buildSignals } = await import('../web/nowSignals.js')
  const now = Date.parse('2026-10-20T12:00:00Z')
  const riga = (quando, fase) => ({ account: 'prod', accountLabel: 'Production', servizio: 'api', lenta: { durationMs: 9 * 60_000, p50: 4 * 60_000, build: 7, quando, fase } })
  const s = buildSignals({ tempi: { righe: [riga('2026-10-20T10:00:00Z', 'build'), { ...riga('2026-10-17T10:00:00Z', 'build'), servizio: 'vecchia' }] }, now, hours: 24, t: (k, v) => `${k} ${v?.d ?? ''}` })
  assert.equal(s.length, 1, 'quella di tre giorni fa non è «adesso»')
  assert.equal(s[0].level, 'warn')
  assert.equal(s[0].owner, 'dev')
  assert.equal(s[0].to, '/deploy?vista=andamento&service=api')
  assert.match(s[0].detail, /now.slowBuildIn 9 min/)
  const coda = buildSignals({ tempi: { righe: [riga('2026-10-20T10:00:00Z', 'coda')] }, now, hours: 24 })
  assert.equal(coda[0].owner, 'ops')
})

test('segnali delle viste Andamento: cron falliti o saltati nelle ultime 24 ore, servizi con errori o lenti, spesa che cresce', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const H = 3_600_000
  const t = (k, v) => `${k}${v?.n != null ? ` ${v.n}` : ''}`
  // Cron: fasce da sei ore, l'ultima finisce adesso. Una fallita ieri sera (dentro le 24 ore), una
  // saltata tre giorni fa (fuori).
  const inizio = now - 28 * 6 * H
  const fasce = (pos) => Array.from({ length: 28 }, (_, i) => (pos.includes(i) ? 1 : 0))
  const cron = {
    inizio,
    passoMs: 6 * H,
    punti: 28,
    account: { prod: { label: 'Production' } },
    crons: [
      { k: 'prod/rotto', nome: 'rotto', account: 'prod', corse: fasce([25, 26]), fallite: fasce([25]), saltate: fasce([]) },
      { k: 'prod/vecchio', nome: 'vecchio', account: 'prod', corse: fasce([10]), fallite: fasce([]), saltate: fasce([15]) },
      { k: 'prod/saltato', nome: 'saltato', account: 'prod', corse: fasce([]), fallite: fasce([]), saltate: fasce([27]) },
    ],
  }
  const c = buildSignals({ cron, now, t }).filter((s) => s.kind === 'cron')
  assert.deepEqual(c.map((s) => [s.title, s.level]), [['rotto', 'bad'], ['saltato', 'warn']])
  assert.equal(c[0].to, '/cron?cron=prod%2Frotto')
  assert.equal(c[0].accountLabel, 'Production')

  // Servizi: 24 fasce da un'ora. «api» col 6% di errori, «lento» con l'ultima ora a 900 ms invece di 100.
  const serie = (n, v) => Array.from({ length: 24 }, (_, i) => (typeof v === 'function' ? v(i) : v))
  const web = {
    passoMs: H,
    account: { prod: { label: 'Production' } },
    servizi: [
      { k: 'prod/api', account: 'prod', servizio: 'api', richieste: serie(24, 1000), errori: serie(24, 60), p50: serie(24, 80), p90: serie(24, 200) },
      { k: 'prod/lento', account: 'prod', servizio: 'lento', richieste: serie(24, 1000), errori: serie(24, 0), p50: serie(24, (i) => (i === 23 ? 900 : 100)), p90: serie(24, (i) => (i === 23 ? 1500 : 200)) },
      { k: 'prod/sano', account: 'prod', servizio: 'sano', richieste: serie(24, 1000), errori: serie(24, 1), p50: serie(24, 50), p90: serie(24, 90) },
    ],
  }
  const w = buildSignals({ web, now, t }).filter((s) => s.kind === 'web')
  assert.deepEqual(w.map((s) => [s.title, s.level]), [['api', 'bad'], ['lento', 'warn']])

  // Spesa: 14 giorni interi + oggi. «cara» da 20 a 40 $ al giorno (+100%, +140 $ in settimana), «poca» da
  // 1 a 3 $ (+200%, ma solo 14 $ in piu': rumore).
  const giorni = Array.from({ length: 15 }, (_, i) => new Date(Date.UTC(2026, 9, 7 + i)).toISOString().slice(0, 10))
  const v = (a, b) => giorni.map((_, i) => (i < 7 ? a : b))
  const spesa = { prod: { label: 'Production', oggi: giorni.at(-1), giorni, servizi: [{ servizio: 'cara', valori: v(20, 40) }, { servizio: 'poca', valori: v(1, 3) }], crediti: giorni.map(() => 0), tasse: giorni.map(() => 0) } }
  const sp = buildSignals({ spesa, now, t }).filter((s) => s.kind === 'spesa')
  assert.deepEqual(sp.map((s) => s.title), ['cara'])
  assert.equal(sp[0].owner, 'ops', 'la spesa e’ di chi tiene l’infrastruttura')
  assert.equal(buildSignals({ cron: null, web: { servizi: [] }, spesa: { x: { error: 'AccessDenied' } }, now }).length, 0, 'una fonte che manca non fa rumore')
})

test('aree dei problemi: ogni segnale nella sua, conti per livello; i segnali con uno storico portano la serie', async () => {
  const { areaDi, contaPerArea, AREE } = await import('../web/nowSignals.js')
  assert.deepEqual(AREE, ['servizi', 'deploy', 'cron', 'web', 'spesa', 'sicurezza'])
  assert.equal(areaDi({ kind: 'slow-build' }), 'deploy')
  assert.equal(areaDi({ kind: 'anomaly' }), 'spesa')
  assert.equal(areaDi({ kind: 'alarm' }), 'sicurezza')
  assert.equal(areaDi({ kind: 'service' }), 'servizi')
  const c = contaPerArea([{ kind: 'cron', livello: 'crit' }, { kind: 'cron', livello: 'warn' }, { kind: 'web', livello: 'warn' }, { kind: 'deploy', livello: 'info' }])
  assert.deepEqual(c.cron, { crit: 1, warn: 1 })
  assert.deepEqual(c.web, { crit: 0, warn: 1 })
  assert.deepEqual(c.deploy, { crit: 0, warn: 0 }, 'un info non e’ un problema')
  const now = Date.parse('2026-10-21T12:00:00Z')
  const cron = { inizio: now - 4 * 6 * 3_600_000, passoMs: 6 * 3_600_000, punti: 4, crons: [{ k: 'p/x', nome: 'x', corse: [1, 1, 1, 1], fallite: [0, 1, 0, 1], saltate: [0, 0, 0, 0] }] }
  assert.deepEqual(buildSignals({ cron, now })[0].serie, [0, 1, 0, 1])
})

test('un job schedulato giu\' e\' rosso ma sotto un servizio giu\'; con una versione nuova dopo il fallimento e\' «rilasciato»', () => {
  const services = [
    { name: 'api', overall: 'down', account: { key: 'p' } },
    { name: 'settimanale', type: 'ecs-scheduled', overall: 'down', cause: 'runtime', account: { key: 'p' }, checks: { runtime: { status: 'down', summary: 'fallita' } } },
    {
      name: 'notturno',
      type: 'ecs-scheduled',
      overall: 'down',
      cause: 'runtime',
      account: { key: 'p' },
      checks: { runtime: { status: 'down', summary: 'fallita', rilasciatoAt: NOW - 3600_000, nextRunLabel: 'tra 5h' } },
    },
    { name: 'pulizia', type: 'lambda', overall: 'down', account: { key: 'p' }, checks: { runtime: { schedule: '1d' } } },
  ]
  const out = buildSignals({ services, now: NOW, t, nameOf: (s) => s.name })
  assert.deepEqual(out.map((s) => [s.title, s.level]), [['api', 'crit'], ['settimanale', 'bad'], ['pulizia', 'bad'], ['notturno', 'fixed']])
  const fixed = out.find((s) => s.title === 'notturno')
  assert.equal(fixed.when, NOW - 3600_000, 'la data e\' quella del rilascio')
  assert.match(fixed.detail, /now\.rilasciato · tra 5h$/)
})

test('cron: rilasciato dopo il fallimento = «rilasciato»; un giro riuscito dopo il rilascio lo toglie; un fallimento dopo lo riporta rosso', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const H = 3_600_000
  const inizio = now - 28 * 6 * H
  const fasce = (pos) => Array.from({ length: 28 }, (_, i) => (pos.includes(i) ? 1 : 0))
  const riga = (nome, extra) => ({ k: `prod/${nome}`, nome, account: 'prod', corse: fasce([26]), fallite: fasce([26]), saltate: fasce([]), ...extra })
  const fallita = inizio + 26 * 6 * H + H
  const cron = {
    inizio,
    passoMs: 6 * H,
    punti: 28,
    account: {},
    crons: [
      riga('in-attesa', { rilascio: fallita + H, ultimaFallita: fallita }),
      riga('provato', { rilascio: fallita + H, ultimaFallita: fallita, ultimaRiuscita: fallita + 2 * H }),
      riga('ricaduto', { rilascio: fallita - H, ultimaFallita: fallita }),
      riga('provato-ma-saltato', { saltate: fasce([27]), rilascio: fallita + H, ultimaFallita: fallita, ultimaRiuscita: fallita + 2 * H }),
    ],
  }
  const c = buildSignals({ cron, now, t }).filter((s) => s.kind === 'cron')
  assert.deepEqual(c.map((s) => [s.title, s.level]), [['ricaduto', 'bad'], ['provato-ma-saltato', 'warn'], ['in-attesa', 'fixed']])
  assert.equal(c.find((s) => s.title === 'in-attesa').when, fallita + H)
  assert.doesNotMatch(c.find((s) => s.title === 'provato-ma-saltato').detail, /cronFallito/)
})

test('un allarme col nome di un cron piu\' un suffisso entra nella riga del cron, nello stesso account e col cron piu\' lungo', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const H = 3_600_000
  const inizio = now - 28 * 6 * H
  const fasce = (pos) => Array.from({ length: 28 }, (_, i) => (pos.includes(i) ? 1 : 0))
  const riga = (nome) => ({ k: `prod/${nome}`, nome, account: 'prod', corse: fasce([26]), fallite: fasce([26]), saltate: fasce([]) })
  const cron = { inizio, passoMs: 6 * H, punti: 28, account: {}, crons: [riga('job'), riga('job-notte')] }
  const alarmi = [
    { nome: 'job-notte-nessun-successo', account: 'prod', motivo: 'soglia' },
    { nome: 'job-errori', account: 'prod', motivo: 'soglia' },
    { nome: 'job-errori', account: 'staging', motivo: 'soglia' },
    { nome: 'altro-allarme', account: 'prod', motivo: 'soglia' },
  ]
  const out = buildSignals({ cron, alarmi, now, t: (k, v) => (v?.nomi ? `${k} ${v.nomi}` : k) })
  const per = Object.fromEntries(out.map((s) => [`${s.kind}:${s.title}:${s.accountKey}`, s]))
  assert.match(per['cron:job-notte:prod'].detail, /now\.cronAllarme nessun-successo$/)
  assert.match(per['cron:job:prod'].detail, /now\.cronAllarme errori$/)
  assert.equal(per['alarm:job-notte-nessun-successo:prod'], undefined)
  assert.equal(per['alarm:job-errori:prod'], undefined)
  assert.ok(per['alarm:job-errori:staging'], 'un altro account non e\' lo stesso cron')
  assert.ok(per['alarm:altro-allarme:prod'])
})

test('un allarme col nome di un servizio schedulato piu\' un suffisso entra nella riga del servizio, non fa una riga a parte', () => {
  const servizio = (name) => ({ name, type: 'ecs-scheduled', overall: 'down', cause: 'runtime', resourceId: name, account: { key: 'prod', label: 'Prod' }, checks: { runtime: { summary: 'ultima esecuzione fallita' } } })
  const alarmi = [
    { nome: 'rossi-report-nessuna-esecuzione', account: 'prod', motivo: 'soglia' },
    { nome: 'rossi-report-nessuna-esecuzione', account: 'staging', motivo: 'soglia' },
    { nome: 'bianchi-sync-errori', account: 'prod', motivo: 'soglia' },
  ]
  const out = buildSignals({ services: [servizio('rossi-report')], alarmi, t: (k, v) => (v?.nomi ? `${k} ${v.nomi}` : k) })
  const per = Object.fromEntries(out.map((s) => [`${s.kind}:${s.title}:${s.accountKey}`, s]))
  assert.match(per['service:rossi-report:prod'].detail, /now\.cronAllarme nessuna-esecuzione$/)
  assert.equal(per['alarm:rossi-report-nessuna-esecuzione:prod'], undefined)
  assert.ok(per['alarm:rossi-report-nessuna-esecuzione:staging'], 'un altro account non e\' lo stesso servizio')
  assert.ok(per['alarm:bianchi-sync-errori:prod'], 'senza un servizio con quel nome resta una riga')
})

test('un job schedulato che e\' anche un cron fa UNA riga sola, quella del cron, col livello piu\' grave', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const H = 3_600_000
  const inizio = now - 28 * 6 * H
  const fasce = (pos) => Array.from({ length: 28 }, (_, i) => (pos.includes(i) ? 1 : 0))
  const servizio = (name, account = 'prod') => ({ name, type: 'ecs-scheduled', overall: 'down', cause: 'runtime', resourceId: name, account: { key: account, label: account }, checks: { runtime: { summary: 'ultima esecuzione fallita' } } })
  const services = [servizio('acme-prod-cron-pulizia'), servizio('acme-prod-cron-indice'), servizio('acme-prod-cron-pulizia', 'staging')]
  const cron = {
    inizio,
    passoMs: 6 * H,
    punti: 28,
    account: {},
    crons: [
      // lo schedule si chiama come la famiglia
      { k: 'prod/acme-prod-cron-pulizia', nome: 'acme-prod-cron-pulizia', famiglia: 'acme-prod-cron-pulizia', account: 'prod', corse: fasce([26]), fallite: fasce([26]), saltate: fasce([]) },
      // lo schedule ha un altro nome: lo lega la famiglia; e la corsa fallita non e' ancora nello storico
      { k: 'prod/indice-notte', nome: 'indice-notte', famiglia: 'acme-prod-cron-indice', account: 'prod', corse: fasce([26]), fallite: fasce([]), saltate: fasce([26]) },
    ],
  }
  const out = buildSignals({ services, cron, now, t })
  const per = Object.fromEntries(out.map((s) => [`${s.kind}:${s.title}:${s.accountKey}`, s]))
  assert.equal(per['service:acme-prod-cron-pulizia:prod'], undefined, 'la riga della risorsa entra in quella del cron')
  assert.equal(per['service:acme-prod-cron-indice:prod'], undefined)
  assert.equal(per['cron:acme-prod-cron-pulizia:prod'].level, 'bad')
  assert.equal(per['cron:indice-notte:prod'].level, 'bad', 'la risorsa era piu\' grave del solo «non partito»')
  assert.match(per['cron:indice-notte:prod'].detail, /ultima esecuzione fallita/)
  assert.ok(per['service:acme-prod-cron-pulizia:staging'], 'un altro account non e\' lo stesso job')
})

test('un cron con lo schedule spento e corse fallite sono lanci a mano: da guardare, non rotto', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  const H = 3_600_000
  const fasce = (pos) => Array.from({ length: 28 }, (_, i) => (pos.includes(i) ? 3 : 0))
  const riga = (nome, acceso) => ({ k: `prod/${nome}`, nome, account: 'prod', acceso, corse: fasce([26, 27]), fallite: fasce([26, 27]), saltate: fasce([]) })
  const cron = { inizio: now - 28 * 6 * H, passoMs: 6 * H, punti: 28, account: {}, crons: [riga('verdi-ops', false), riga('verdi-notte', true)] }
  const per = Object.fromEntries(buildSignals({ cron, now, t }).map((s) => [s.title, s]))
  assert.equal(per['verdi-ops'].level, 'warn')
  assert.match(per['verdi-ops'].detail, /^now\.cronAMano · now\.cronFallito$/)
  assert.equal(per['verdi-notte'].level, 'bad', 'uno schedule acceso che fallisce resta rosso')
})

test('un allarme col tag dadaguard:severity=warn e\' da guardare; senza tag, o senza azioni, resta rosso', () => {
  const alarmi = [
    { nome: 'neri-coda-arretrata', account: 'prod', motivo: 'soglia', gravita: 'warn' },
    { nome: 'neri-coda-ferma', account: 'prod', motivo: 'soglia', gravita: null },
    { nome: 'neri-altro-valore', account: 'prod', motivo: 'soglia', gravita: 'info' },
    { nome: 'neri-vecchio-formato', account: 'prod', motivo: 'soglia' },
  ]
  const per = Object.fromEntries(buildSignals({ alarmi, t }).map((s) => [s.title, s.level]))
  assert.deepEqual(per, { 'neri-coda-arretrata': 'warn', 'neri-coda-ferma': 'bad', 'neri-altro-valore': 'bad', 'neri-vecchio-formato': 'bad' })
})

// Nella lista compatta il nome sta su una riga: tagliato in fondo perdeva la coda, cioè la parte che
// distingue una riga dall'altra quando tutte iniziano con la stessa testa.
test('famiglia: le righe di un account con la stessa testa si dividono in testa e coda', () => {
  const righe = [
    { title: 'acme-prod-cron-report-settimanale', accountKey: 'prod' },
    { title: 'acme-prod-cron-pulizia-cache', accountKey: 'prod' },
    { title: 'acme-prod-cron-invio-avvisi', accountKey: 'prod' },
    { title: 'acme-prod-api', accountKey: 'prod' },
  ]
  const famiglie = famiglieDelleRighe(righe)
  assert.deepEqual(nomeDivisoInFamiglia(righe[0], famiglie), { famiglia: 'acme-prod-cron-', coda: 'report-settimanale' })
  assert.deepEqual(nomeDivisoInFamiglia(righe[3], famiglie), { famiglia: 'acme-prod-', coda: 'api' })
})

test('famiglia: gli account non si mescolano, e un nome unico resta intero', () => {
  const righe = [
    { title: 'acme-prod-cron-a', accountKey: 'prod' },
    { title: 'acme-prod-cron-b', accountKey: 'prod' },
    { title: 'rossi-dev-worker', accountKey: 'dev' },
  ]
  const famiglie = famiglieDelleRighe(righe)
  assert.deepEqual(nomeDivisoInFamiglia(righe[2], famiglie), { famiglia: null, coda: 'rossi-dev-worker' })
})

test('famiglia: un modello Bedrock tiene il suo nome parlante e non entra nel conteggio', () => {
  const righe = [
    { title: 'acme-prod-cron-a', accountKey: 'prod' },
    { title: 'acme-prod-cron-b', accountKey: 'prod' },
    { title: 'acme-prod-fake-model', accountKey: 'prod', servizio: { type: 'bedrock' } },
  ]
  const famiglie = famiglieDelleRighe(righe)
  assert.deepEqual(nomeDivisoInFamiglia(righe[2], famiglie), { famiglia: null, coda: 'acme-prod-fake-model' })
  assert.deepEqual(nomeDivisoInFamiglia({ title: 'senza-account' }, famiglie), { famiglia: null, coda: 'senza-account' })
})
