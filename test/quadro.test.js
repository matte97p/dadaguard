// Il quadro dei deploy sostituisce la lettura all'indietro del canale dei rilasci: se sbaglia lo stato
// di un servizio lo sbaglia nel canvas in cima al canale, dove tutti lo guardano. Qui si inchiodano gli
// stati, l'unione fra ECS e CodeBuild, i raggruppamenti (immagini condivise, giri di Lambda), i tre
// piani del canvas coi loro tetti, i link a Dadaguard e il giro che crea o riscrive il canvas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizza, nuoviEventi } from '../server/notify/eventi.js'
import { applicaOggetti, oggettiDaRun } from '../server/notify/github.js'
import {
  statoBuild,
  quadroAmbiente,
  quadro,
  lottiLambda,
  voce,
  linkRisorsa,
  chiLeggibile,
  daChi,
  cella,
  canvasQuadro,
  canvasDelCanale,
  aggiornaQuadri,
  quadroConfig,
  alle,
  guardiaQuadro,
  testoAvviso,
  pianoAllarmi,
  eseguiAllarmi,
  testoAllarme,
  datiAllarmi,
  allarmiDalCanale,
  ritrovaAllarmi,
  dividi,
  canvasTrasversale,
  canvasDaScrivere,
  listeDaScrivere,
  regoleSquadre,
  TITOLO_CRON,
  leggiCanvasHtml,
  pianoCelle,
  testoPiatto,
  righeTabella,
  conTest,
  quandoBreve,
  nuovaMemoriaListe,
  SCHEMA_LISTA,
  STATI,
  MAX_MODIFICHE_GIRO,
  stessoTitolo,
  AMBIENTI,
  listaVecchia,
  celleLista,
  TIPI,
} from '../server/notify/quadro.js'
import { log } from '../server/log.js'
import { imageRepo } from '../server/checks/version.js'
import { serviceFromProject } from '../server/deploys.js'
import { corrispondeNome } from '../web/filters.js'
import { statoLeggero } from '../server/quadroStato.js'

const ORA = Date.parse('2026-10-03T12:00:00Z')
const URL = 'https://dg.example.com'
const b = (service, commit, startedAt, status = 'SUCCEEDED', extra = {}) => ({
  service,
  commit,
  startedAt,
  status,
  inProgress: status === 'IN_PROGRESS',
  ...extra,
})
// Un servizio come lo restituisce /api/status: runtime e version sono i due check che servono.
const svc = (name, account, { type = 'ecs', tag = null, repo = null, da = null, by = null, rev = null, overall = 'up', deploying = false, task = [1, 1], target = null } = {}) => ({
  name,
  type,
  overall,
  account: { key: account },
  checks: {
    runtime: { desiredCount: task[1], runningCount: task[0], deploying, targetHealth: target && { total: target[1], healthy: target[0] } },
    version: { build: { tag, repo, revision: rev, deployedAt: da, by } },
  },
})
const lam = (name, account, da, by) => ({ name, type: 'lambda', overall: 'idle', account: { key: account }, checks: { version: { build: { deployedAt: da, by } } } })
// Build lette e nessuna trovata: diverso da «non lette», che il quadro dichiara.
const LETTE_PROD = { production: { builds: [] } }
const LETTE_STG = { staging: { builds: [] } }

test('le build: l’ultimo tentativo decide, un fallimento superato non tiene rosso, la durata tipica è la mediana', () => {
  assert.equal(statoBuild([b('api', 'a', '2026-10-01T10:00:00Z'), b('api', 'b', '2026-10-02T10:00:00Z', 'FAILED')]).stato, 'fallito')
  assert.equal(statoBuild([b('api', 'b', '2026-10-01T10:00:00Z', 'FAILED'), b('api', 'c', '2026-10-02T10:00:00Z')]).stato, 'ok')
  assert.equal(statoBuild([b('api', 'b', '2026-10-02T10:00:00Z', 'IN_PROGRESS')]).stato, 'in_corso')
  const s = statoBuild([
    b('api', 'a', '2026-10-01T10:00:00Z', 'SUCCEEDED', { durationMs: 300_000 }),
    b('api', 'b', '2026-10-01T11:00:00Z', 'SUCCEEDED', { durationMs: 360_000 }),
    b('api', 'c', '2026-10-01T12:00:00Z', 'SUCCEEDED', { durationMs: 900_000 }),
  ])
  assert.equal(s.durataTipica, 360_000, 'una build lenta isolata non sposta la mediana')
  assert.equal(statoBuild([]), null)
})

test('cosa gira lo dice ECS; autore, numero e durata vengono dalla build che l’ha prodotto', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-03T10:00:00Z', 'SUCCEEDED', { endedAt: '2026-10-03T10:06:00Z', author: 'dev@example.com', repo: 'https://github.com/x/api', number: 661, durationMs: 360_000, trigger: 'auto' })] } },
    servizi: [svc('acme-production-api', 'production', { tag: 'aaaaaaa1', repo: 'api', da: '2026-10-03T10:07:00Z', rev: 699, task: [3, 3], target: [6, 6] })],
  })
  const [r] = q.app
  assert.equal(r.servizio, 'api', 'il prefisso org-env si toglie, così ECS e CodeBuild si incontrano')
  assert.equal(r.commit, 'aaaaaaa')
  assert.equal(r.autore, 'dev')
  assert.equal(r.revisione, 699)
  assert.deepEqual(r.come, { tipo: 'ci', build: 661, durataMs: 360_000, chi: null })
  const v = voce(r, { ora: ORA })
  assert.equal(v.livello, 'recente')
  assert.equal(v.emoji, '🚀')
  assert.equal(v.stato, '[aaaaaaa](https://github.com/x/api/commit/aaaaaaa) · at 12:07')
  assert.deepEqual(v.dettagli.filter(Boolean), ['rev 699', '3/3 tasks, 6/6 healthy targets', 'CI build #661 in 6 min', 'commit by dev'])
})

test('la build che rilascia una Lambda non diventa una riga a sé: la Lambda resta la sua, in CRON se è un cron', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('report', 'aaaaaaa', '2026-10-03T10:00:00Z'), b('sito', 'bbbbbbb', '2026-10-03T10:00:00Z')] } },
    servizi: [lam('acme-production-cron-report', 'production', '2026-10-03T10:05:00Z', 'dev')],
  })
  assert.deepEqual(q.app.map((r) => r.servizio), ['sito'], 'un sito statico si conosce solo dalle build e resta una riga')
  const d = dividi(q)
  assert.deepEqual(d.principale.app.map((r) => r.servizio), ['sito'])
  assert.deepEqual(d.cron.lambda.map((l) => l.nomi), [['report']], 'la Lambda resta in CRON, una volta sola')
})

test('una Lambda è un cron se lo dice il nome della funzione, anche quando la voce ha un nome scritto a mano', () => {
  const q = quadroAmbiente('produzione', {
    deploys: LETTE_PROD,
    servizi: [{ ...lam('prod-report', 'production', '2026-10-03T10:05:00Z', 'dev'), funzione: 'acme-production-cron-report' }],
  })
  assert.deepEqual(dividi(q).cron.lambda.map((l) => l.nomi), [['report']])
  assert.deepEqual(dividi(q).principale.lambdaTutte.length, 0)
})

test('una revisione nuova sulla stessa immagine, molto dopo la build, non è quella build', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { endedAt: '2026-10-02T10:06:00Z', number: 661 })] } },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-03T09:00:00Z', by: 'doppler-sync', rev: 700 })],
  })
  assert.deepEqual(q.app[0].come, { tipo: 'revisione', chi: 'doppler-sync', build: 661 })
  assert.match(voce(q.app[0], { ora: ORA }).dettagli.join(' '), /revision registered by doppler-sync, image from build #661/)
})

test('una revisione promossa a mano, senza build, lo dice', () => {
  const q = quadroAmbiente('produzione', { deploys: LETTE_PROD, servizi: [svc('api', 'production', { tag: 'bbbbbbbb', da: '2026-10-03T10:00:00Z', by: 'persona', rev: 128 })] })
  assert.match(voce(q.app[0], { ora: ORA }).dettagli.join(' '), /revision registered by persona, no build/)
})

test('un riavvio a mano: stesso commit, e il «quando» è il riavvio', () => {
  const q = quadroAmbiente('produzione', {
    deploys: {
      production: {
        builds: [
          b('api', 'aaaaaaa', '2026-10-01T10:00:00Z', 'SUCCEEDED', { endedAt: '2026-10-01T10:06:00Z' }),
          { service: 'api', kind: 'restart', status: 'SUCCEEDED', startedAt: '2026-10-03T11:00:00Z', forcedBy: 'persona' },
        ],
      },
    },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-01T10:07:00Z' })],
  })
  assert.equal(q.app[0].come.tipo, 'riavvio')
  assert.equal(q.app[0].quando, '2026-10-03T11:00:00Z')
  assert.match(voce(q.app[0], { ora: ORA }).dettagli.join(' '), /restarted manually by persona/)
})

test('in corso: numero della build, da quanto, quanto dura di solito, da che commit a quale', () => {
  const q = quadroAmbiente('staging', {
    deploys: {
      staging: {
        builds: [
          b('api', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { durationMs: 360_000 }),
          b('api', 'bbbbbbb', '2026-10-03T11:57:00Z', 'IN_PROGRESS', { number: 662, phase: 'BUILD', author: 'dev@example.com' }),
        ],
      },
    },
    servizi: [svc('api', 'staging', { tag: 'aaaaaaa' })],
  })
  const v = voce(q.app[0], { ora: ORA })
  assert.equal(v.livello, 'adesso')
  assert.equal(v.emoji, '⏳')
  assert.equal(v.stato, 'build #662 running since 13:57, usually 6 min')
  assert.deepEqual(v.dettagli.filter(Boolean).slice(0, 3), ['phase BUILD', 'from `aaaaaaa` to `bbbbbbb`', 'by dev'])
})

test('fallito: il motivo dopo «failed», chi e il log', () => {
  const q = quadroAmbiente('produzione', {
    deploys: {
      production: {
        builds: [
          b('api', 'aaaaaaa', '2026-10-02T10:00:00Z'),
          b('api', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED', { number: 662, failPhase: 'BUILD', failReason: 'COMMAND_EXECUTION_ERROR: exit status 1', logsUrl: 'https://log' }),
        ],
      },
    },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa', rev: 699 })],
  })
  const v = voce(q.app[0], { ora: ORA })
  assert.equal(v.emoji, '❌')
  assert.equal(v.stato, 'build #662 failed in BUILD at 13:30: COMMAND_EXECUTION_ERROR: exit status 1')
  const d = v.dettagli.filter(Boolean).join(' · ')
  assert.doesNotMatch(d, /still running|was trying|reason:/)
  assert.match(d, /\[build log\]\(https:\/\/log\)/)
})

test('fallito: la causa dal log toglie la fase; la CI non e\' un «by»; la versione gia\' pubblicata si dice', () => {
  const rosso = (extra) =>
    voce(
      quadroAmbiente('produzione', {
        deploys: {
          production: {
            builds: [
              b('site', 'aaaaaaa', '2026-10-02T10:00:00Z'),
              b('site', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED', { number: 85, failPhase: 'POST_BUILD', failReason: 'smoke test failed', failReasonFromLog: true, logsUrl: 'https://log', ...extra }),
            ],
          },
        },
        servizi: [],
      }).app[0],
      { ora: ORA },
    )
  const ci = rosso({ forcedBy: 'GitHubActions', actorKind: 'ci', author: null })
  assert.equal(ci.stato, 'build #85 failed at 13:30: smoke test failed')
  assert.deepEqual(ci.dettagli.filter(Boolean), ['[build log](https://log)'])
  const persona = rosso({ forcedBy: 'GitHubActions', actorKind: 'ci', author: 'rossi-dev', published: true })
  assert.deepEqual(persona.dettagli.filter(Boolean), ['by rossi-dev', '⚠️ new version already live', '[build log](https://log)'])
})

test('un servizio giù vince su tutto; un cron in rosso invece non è un deploy rotto', () => {
  const q = quadroAmbiente('staging', {
    deploys: { staging: { builds: [b('api', 'a', '2026-10-02T10:00:00Z', 'FAILED')] } },
    servizi: [
      svc('api', 'staging', { overall: 'down', task: [0, 2] }),
      svc('acme-staging-cron-pulizia', 'staging', { type: 'ecs-scheduled', tag: 'bbbbbbb', repo: 'jobs', overall: 'down' }),
      svc('acme-staging-cron-report', 'staging', { type: 'ecs-scheduled', tag: 'bbbbbbb', repo: 'jobs' }),
    ],
  })
  assert.equal(q.app[0].stato, 'giu')
  const v = voce(q.app[0], { ora: ORA })
  assert.equal(`${v.emoji} ${v.stato}`, '🚨 down: 0/2 tasks running')
  const cron = q.app.filter((r) => r.cron)
  assert.deepEqual(cron.map((r) => r.servizio), ['pulizia', 'report'], 'ogni cron ECS ha la sua riga')
  assert.deepEqual(cron.map((r) => r.stato), ['ok', 'ok'], 'il cron fallito lo racconta il canale dei cron')
})

test('immagini condivise senza build: una riga per risorsa, e chi è rimasto indietro sale in «Adesso»', () => {
  const q = quadroAmbiente('produzione', {
    deploys: LETTE_PROD,
    servizi: [
      svc('tenders', 'production', { tag: 'e4ce3020d1c2', repo: 'scraper', da: '2026-10-03T10:00:00Z', by: 'acme-production-refresh' }),
      svc('enrich', 'production', { tag: 'e4ce3020d1c2', repo: 'scraper', da: '2026-10-03T10:00:00Z' }),
      svc('acme-production-cron-shadow', 'production', { type: 'ecs-scheduled', tag: '3e2f9371c5f1', repo: 'scraper', da: '2026-10-03T08:00:00Z' }),
      svc('api', 'production', { tag: 'aaaaaaa', repo: 'api' }),
    ],
  })
  assert.deepEqual(q.app.map((r) => r.servizio).sort(), ['api', 'enrich', 'shadow', 'tenders'], 'l’immagine condivisa non fa una riga sua: ogni risorsa ha la sua')
  const per = Object.fromEntries(righeTabella(q, { ora: ORA }).map((r) => [r.nome, r]))
  assert.equal(per.tenders.stato, 'deploy_ok')
  assert.match(per.tenders.dettagli, /image shared by 3$/, 'il raggruppamento sta nei Dettagli')
  assert.equal(per.shadow.stato, 'indietro')
  assert.equal(per.shadow.celle[2], '`3e2f937` · the newest is `e4ce302` · image shared by 3')
  assert.doesNotMatch(per.api.dettagli, /stessa immagine/, 'un’immagine sola non si dice')
  const v = voce(q.app.find((r) => r.servizio === 'shadow'), { ora: ORA })
  assert.equal(v.livello, 'adesso')
  assert.equal(`${v.emoji} ${v.stato}`, '⚠️ on an older image')
  assert.match(canvasQuadro(q, { ora: ORA }).sintesi, /⚠️ 1 to check/)
})

test('un repo condiviso da un servizio con una build sua: nessuno è «indietro», ha un’altra strada di rilascio', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('backend', 'aaaaaaa', '2026-10-02T10:00:00Z')] } },
    servizi: [svc('backend', 'production', { tag: 'aaaaaaa', repo: 'backend' }), svc('acme-production-cron-pulizia', 'production', { type: 'ecs-scheduled', tag: 'latest', repo: 'backend' })],
  })
  assert.deepEqual(q.app.map((r) => r.servizio), ['backend', 'pulizia'], 'anche il cron ECS senza build ha la sua riga')
  assert.deepEqual(q.app.map((r) => r.condivisa), [{ n: 2, tag: 'aaaaaaa', indietro: false }, { n: 2, tag: 'aaaaaaa', indietro: false }])
  assert.equal(q.esterni.length, 0, '`latest` non è un commit, ma nemmeno una versione: non è un external component')
})

test('i componenti esterni (tag di versione) hanno una riga per risorsa, condivisi o no', () => {
  const q = quadroAmbiente('produzione', {
    deploys: LETTE_PROD,
    servizi: [
      svc('orchestratore', 'production', { tag: '3.6.26-python3.12', repo: 'orch', da: '2026-10-03T11:59:00Z', deploying: true }),
      svc('orchestratore-worker', 'production', { tag: '3.6.26-python3.12', repo: 'orch', da: '2026-10-03T11:59:00Z' }),
      svc('db-ui', 'production', { tag: 'v2.195.0', repo: 'db-ui', da: '2026-09-28T00:00:00Z' }),
      svc('api', 'production', { tag: 'aaaaaaa', repo: 'api', da: '2026-10-03T11:00:00Z' }),
    ],
  })
  assert.deepEqual(q.app.map((r) => r.servizio), ['api'])
  assert.deepEqual(q.esterni.map((e) => e.nome).sort(), ['db-ui', 'orchestratore', 'orchestratore-worker'])
  assert.equal(voce(q.esterni.find((e) => e.nome === 'orchestratore'), { ora: ORA }).livello, 'adesso', 'un rollout in progress si vede')
  const worker = righeTabella(q, { ora: ORA }).find((r) => r.nome === 'orchestratore-worker')
  assert.equal(worker.celle[2], '`3.6.26-python3.12` · external · image shared by 2')
})

test('le Lambda aggiornate insieme dalla stessa persona sono un giro solo', () => {
  const lotti = lottiLambda([
    { nome: 'a', da: '2026-10-03T10:00:00Z', chi: 'dev' },
    { nome: 'b', da: '2026-10-03T10:02:00Z', chi: 'dev' },
    { nome: 'c', da: '2026-10-03T10:14:00Z', chi: 'dev' },
    { nome: 'd', da: '2026-10-03T10:05:00Z', chi: 'codebuild-iac-1270' },
    { nome: 'e', da: '2026-10-03T11:00:00Z', chi: 'dev' },
    { nome: 'senza-data', da: null, chi: 'dev' },
  ])
  assert.deepEqual(
    lotti.map((l) => `${l.chi}:${l.nomi.join('+')}`),
    ['dev:e', 'dev:c', 'codebuild-iac-1270:d', 'dev:a+b'],
    'un altro autore in mezzo spezza il giro, e la finestra si misura dall’ultima del giro',
  )
  assert.equal(chiLeggibile('codebuild-iac-1270'), 'IaC (build #1270)')
  assert.equal(daChi(chiLeggibile('codebuild-iac-1270')), "by IaC (build #1270)", 'la preposizione si lega alla vocale')
  assert.equal(daChi('dev'), 'by dev')
  assert.equal(chiLeggibile('acme-production-nesso-refresh'), 'nesso-refresh')
})

test('una Lambda sola si chiama per nome, un giro si conta', () => {
  const una = voce({ tipo: 'lambda', n: 1, nomi: ['notifier'], chi: 'IaC (build #92)', quando: '2026-10-03T11:30:00Z' }, { ora: ORA })
  assert.equal(una.nome, 'notifier')
  assert.equal(una.stato, 'Lambda updated · at 13:30')
  assert.deepEqual(una.dettagli.filter(Boolean), ["by IaC (build #92)"])
  const giro = voce({ tipo: 'lambda', n: 2, nomi: ['a', 'b'], chi: 'dev', quando: '2026-10-03T11:30:00Z' }, { ora: ORA })
  assert.equal(giro.nome, '2 Lambda')
  assert.equal(giro.stato, 'updated together · at 13:30')
  assert.deepEqual(giro.dettagli.filter(Boolean), ['by dev', 'a, b'])
})

test('le altre azioni a mano non diventano servizi, l’IaC ha la sua riga', () => {
  const q = quadroAmbiente('staging', {
    deploys: {
      staging: {
        builds: [
          b('api', 'a', '2026-10-02T10:00:00Z'),
          { service: 'sg-0abc', kind: 'sg-open', status: 'SUCCEEDED', startedAt: '2026-10-02T11:00:00Z' },
          { service: 'worker', kind: 'exec', status: 'SUCCEEDED', startedAt: '2026-10-02T11:00:00Z' },
          b('IaC', 'd25f688', '2026-10-03T11:00:00Z', 'IN_PROGRESS', { iac: true, author: 'dev@example.com', number: 1270 }),
        ],
      },
    },
  })
  assert.deepEqual(q.app.map((r) => r.servizio), ['api'])
  const v = voce(q.infra, { ora: ORA })
  assert.equal(`${v.emoji} ${v.nome}: ${v.stato}`, '⏳ IaC: apply running since 13:00')
})

test('build non lette: il quadro lo dice e non inventa niente che ne dipenda', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { error: 'Could not connect to the endpoint URL' } },
    servizi: [
      svc('backend', 'production', { tag: 'aaaaaaa', repo: 'backend', da: '2026-10-03T11:00:00Z', by: 'dev' }),
      svc('acme-production-cron-pulizia', 'production', { type: 'ecs-scheduled', tag: 'latest', repo: 'backend' }),
    ],
  })
  assert.equal(q.buildIgnote, true)
  assert.deepEqual(q.app.map((r) => r.servizio), ['backend', 'pulizia'], 'le righe sono le stesse di quando le build si leggono')
  assert.equal(q.app[1].condivisa.indietro, false, 'senza build non si sa chi ne ha una propria: nessuno è «indietro»')
  assert.equal(q.incompleto, true)
  assert.equal(q.app[0].come, null, '«nessuna build» sarebbe inventato')
  const c = canvasQuadro(q, { ora: ORA })
  assert.match(c.sintesi, /⚠️ builds not read/)
  assert.doesNotMatch(c.sintesi, /niente di rotto/, 'non si sa, quindi non si dice')
  assert.match(c.markdown, /Builds not read\*\*: Could not connect to the endpoint URL/)
  assert.doesNotMatch(c.markdown, /nessuna build/)
})

test('produzione dice quando staging è su un altro commit, e solo lì', () => {
  const q = quadro({
    servizi: [svc('api', 'staging', { tag: 'abc1234' }), svc('api', 'production', { tag: 'def5678' }), svc('web', 'staging', { tag: 'aaaa000' }), svc('web', 'production', { tag: 'aaaa000' })],
  })
  assert.equal(q.produzione.app.find((r) => r.servizio === 'api').staging, 'abc1234')
  assert.equal(q.produzione.app.find((r) => r.servizio === 'web').staging, undefined)
  assert.ok(q.staging.app.every((r) => r.staging === undefined))
})

test('produzione dice quanti commit aspettano e da quanto, per repository, e solo con un conto vero', () => {
  const GH = 'https://github.com/acme'
  const servizi = [
    svc('negozio-api', 'production', { tag: 'def5678', rev: 7 }),
    svc('negozio-worker', 'production', { tag: 'def5678', rev: 3 }),
    svc('magazzino', 'production', { tag: 'aaaa000', rev: 2 }),
    svc('cassa', 'production', { tag: 'bbbb000', rev: 4 }),
    svc('omonimo', 'production', { tag: 'cccc000', rev: 5 }),
    svc('negozio-api', 'staging', { tag: 'abc1234' }),
  ]
  // La riga di negozio-api sa il suo repository dalla build; le altre no, e si riconoscono dal nome.
  const deploys = {
    production: { builds: [b('negozio-api', 'def5678', '2026-10-01T10:00:00Z', 'SUCCEEDED', { repo: `${GH}/Negozio.git` }), b('omonimo', 'cccc000', '2026-10-01T10:00:00Z', 'SUCCEEDED', { repo: `${GH}/altro` })] },
    ...LETTE_STG,
  }
  const attesa = [
    { owner: 'acme', repo: 'negozio', servizi: ['negozio-api', 'negozio-worker'], inAttesa: 12, giorni: 9, vecchio: true },
    { owner: 'acme', repo: 'magazzino', servizi: ['magazzino'], inAttesa: 0, giorni: null, vecchio: false },
    { owner: 'acme', repo: 'cassa', servizi: ['cassa'], errore: 'HTTP 404' },
    { owner: 'acme', repo: 'terzo', servizi: ['omonimo'], inAttesa: 4, giorni: 2, vecchio: false },
  ]
  const q = quadro({ deploys, servizi, attesa })
  const per = Object.fromEntries(righeTabella(q.produzione, { ora: ORA }).map((r) => [r.nome, r]))
  assert.match(per['negozio-api'].dettagli, /^12 commits waiting 9d 🔴 · /, 'il conto apre i Dettagli, riconosciuto dal repository')
  assert.equal(per['negozio-worker'].dettagli, '12 commits waiting 9d 🔴 · rev 3', 'senza build, dal nome del servizio: stesso ramo, stesso conto')
  assert.doesNotMatch(per.magazzino.dettagli, /waiting/, 'niente in attesa, niente da dire')
  assert.doesNotMatch(per.cassa.dettagli, /waiting/, 'un repository non letto non inventa un conto')
  assert.doesNotMatch(per.omonimo.dettagli, /waiting/, 'col repository noto vale solo quello, non il nome')
  assert.ok(q.staging.app.every((r) => r.attesa === undefined), 'staging non aspetta niente da sé')
  const una = [{ owner: 'acme', repo: 'negozio', servizi: ['negozio-worker'], inAttesa: 1, giorni: 0, vecchio: false }]
  const oggi = quadro({ deploys: LETTE_PROD, servizi: servizi.slice(1, 2), attesa: una }, ['produzione'])
  assert.equal(righeTabella(oggi.produzione, { ora: ORA })[0].dettagli, '1 commit waiting since today · rev 3')
  const senza = quadro({ deploys: LETTE_PROD, servizi: servizi.slice(1, 2) }, ['produzione'])
  assert.doesNotMatch(righeTabella(senza.produzione, { ora: ORA })[0].dettagli, /waiting/, 'senza attesa la riga è quella di prima')
})

test('i link a Dadaguard sono già filtrati sulla risorsa della riga', () => {
  assert.equal(linkRisorsa({ tipo: 'app', servizio: 'api', chiave: 'production' }, URL), `${URL}/deploy?service=api&account=production`)
  assert.equal(linkRisorsa({ tipo: 'iac', chiave: 'staging' }, URL), `${URL}/deploy?service=IaC&account=staging`)
  assert.equal(linkRisorsa({ tipo: 'lambda', nomi: ['a', 'b'], chiave: 'production' }, URL), `${URL}/servizi?account=production&q=a%2Cb`)
  assert.equal(linkRisorsa({ tipo: 'esterno', nomi: ['x'], chiave: 'production' }, URL), `${URL}/servizi?account=production&q=x`)
  const tanti = Array.from({ length: 200 }, (_, i) => `funzione-dal-nome-lungo-${i}`)
  assert.equal(linkRisorsa({ tipo: 'lambda', nomi: tanti, chiave: 'production' }, URL), `${URL}/servizi?account=production`, 'troppo lungo: la pagina intera, non un filtro tagliato')
  assert.equal(linkRisorsa({ tipo: 'app', servizio: 'api', chiave: 'production' }, null), null)
})

test('il filtro per nome della pagina Servizi accetta più nomi', () => {
  assert.equal(corrispondeNome('', 'qualsiasi'), true)
  assert.equal(corrispondeNome('email,follow', 'acme-production-cron-follow-competitor'), true)
  assert.equal(corrispondeNome('email, follow', 'acme-production-cron-release-recap'), false)
})

// Un ambiente come quello vero: tante risorse, poche novità.
function ambienteGrande() {
  const servizi = [
    ...Array.from({ length: 12 }, (_, i) => svc(`app-ferma-${i}`, 'production', { tag: `aaaaaa${i % 10}`, repo: `r${i}`, da: '2026-09-01T00:00:00Z' })),
    ...Array.from({ length: 40 }, (_, i) => lam(`acme-production-cron-vecchio-${i}`, 'production', '2026-09-01T00:00:00Z', 'dev')),
    ...Array.from({ length: 20 }, (_, i) => lam(`acme-production-cron-nuovo-${i}`, 'production', `2026-10-03T09:${String(i).padStart(2, '0')}:00Z`, 'dev')),
    ...Array.from({ length: 14 }, (_, i) => svc(`app-nuova-${i}`, 'production', { tag: `bbbbbb${i % 10}`, repo: `n${i}`, da: `2026-10-03T0${i % 10}:${i < 10 ? '30' : '45'}:00Z` })),
    svc('rotta', 'production', { tag: 'ccccccc', repo: 'rotta', overall: 'down', task: [0, 2] }),
  ]
  return quadroAmbiente('produzione', { deploys: LETTE_PROD, servizi })
}

test('tabella stabile: TUTTE le risorse, in ordine alfabetico, tre colonne, e il nome senza emoji', () => {
  const qa = ambienteGrande()
  const c = canvasQuadro(dividi(qa).principale, { ora: ORA, url: URL })
  const md = c.markdown
  assert.equal(c.titolo, 'Deploy board PRODUCTION')
  assert.doesNotMatch(md, /## Adesso|## Ultime/, 'niente sottotitoli: una tabella sola')
  assert.equal(md.split('\n').filter((l) => l.startsWith('| Resource | Status | Details |')).length, 1, 'una tabella, tre colonne: la versione apre i Dettagli')
  const righe = md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Resource'))
  assert.equal(righe.length, 27, '12 ferme, 14 nuove e quella down: anche le ferme hanno la loro riga')
  const nomi = righe.map((l) => /\*\*([^*]+)\*\*/.exec(l)[1])
  assert.deepEqual(nomi, [...nomi].sort((a, b) => a.localeCompare(b, 'it', { numeric: true })), 'in ordine alfabetico, non per gravità né per data')
  assert.ok(righe.every((l) => l.startsWith('| [**')), 'la prima cella è il nome e basta: niente emoji, che starebbe nella cella che non si riscrive mai')
  assert.ok(righe.includes('| [**rotta**](https://dg.example.com/deploy?service=rotta&account=production) | 🚨 down · 0/2 tasks running | `ccccccc` |'))
  assert.match(md, /\| \[\*\*app-ferma-3\*\*\]\([^)]+\) \| ➖ unchanged · 01\/09 02:00 \| `aaaaaa3` · 1\/1 tasks \|/, 'una risorsa ferma è ➖, con la data del suo ultimo cambio')
  assert.match(md, /\| \[\*\*app-nuova-9\*\*\]\([^)]+\) \| 🚀 OK · today 11:30 \| `bbbbbb9` · 1\/1 tasks \|/)
  assert.doesNotMatch(md, /E altri|Senza novità/, 'niente resto contato: le righe ci sono tutte')
  assert.match(md, /\n\nDadaguard: \[Deploy PROD\]\(https:\/\/dg\.example\.com\/deploy\?account=production\)/)
  assert.doesNotMatch(md, /Lambda/, 'i cron Lambda stanno nella loro scheda')
  assert.doesNotMatch(md, /\u2014/, 'niente trattino lungo')
  assert.match(c.sintesi, /^❌ 1 broken · 🚀 14 releases in the last 24 h/)
  assert.match(md, /^## Production\n\n\*\*❌ 1 broken/, 'ogni scheda: titolo dell’ambiente, poi la sintesi')
  assert.equal(c.modello.sezioni[0].righe.length, 27, 'il modello ha le stesse righe del markdown')

  const cron = canvasTrasversale(TITOLO_CRON, [dividi(qa).cron], { ora: ORA, url: URL })
  assert.equal(cron.titolo, 'Deploy board CRON')
  assert.doesNotMatch(cron.markdown, /aggiornato alle/, 'un orologio riscriverebbe una cella ogni minuto')
  assert.match(cron.markdown, /## Production\n\n\*\*✅ nothing broken, nothing in progress · 🚀 1 release in the last 24 h\*\*/)
  assert.equal(cron.markdown.split('\n').filter((l) => l.startsWith('| [**')).length, 60, 'una riga per Lambda: un giro non ha una riga fissa')
  assert.match(cron.markdown, /\| \[\*\*nuovo-0\*\*\]\([^)]+\) \| 🚀 OK · today 11:00 \| by dev \|/, 'una Lambda non ha versione: i Dettagli partono da chi')
  assert.match(cron.markdown, /\| \[\*\*vecchio-12\*\*\]\([^)]+\) \| ➖ unchanged · 01\/09 02:00 \|/)
})

test('tutto tranquillo: la sintesi lo dice per prima, e la riga c’è lo stesso', () => {
  const q = quadroAmbiente('staging', { deploys: LETTE_STG, servizi: [svc('api', 'staging', { tag: 'aaaaaaa', da: '2026-09-01T00:00:00Z' })] })
  const c = canvasQuadro(q, { ora: ORA })
  assert.equal(c.titolo, 'Deploy board STAGING')
  assert.match(c.sintesi, /^✅ nothing broken, nothing in progress · 🚀 0 releases/)
  assert.match(c.markdown, /\| \*\*api\*\* \| ➖ unchanged · 01\/09 02:00 \| `aaaaaaa` · 1\/1 tasks \|/)
  const vuoto = canvasQuadro(quadroAmbiente('staging', { deploys: LETTE_STG, servizi: [] }), { ora: ORA })
  assert.doesNotMatch(vuoto.markdown, /\| Risorsa/, 'senza risorse niente tabella vuota')
})

test('un avviso non è un guasto: la sintesi non lo colora di rosso', () => {
  const q = quadroAmbiente('produzione', {
    deploys: LETTE_PROD,
    servizi: [
      svc('a', 'production', { tag: 'e4ce302', repo: 'img', da: '2026-10-03T10:00:00Z' }),
      svc('b', 'production', { tag: '29a157c', repo: 'img', da: '2026-10-03T08:00:00Z' }),
    ],
  })
  const c = canvasQuadro(q, { ora: ORA })
  assert.match(c.sintesi, /^⚠️ 1 to check/)
  assert.doesNotMatch(c.sintesi, /❌/)
})

test('una cella non rompe la tabella: niente `|` né a capo che arrivino da fuori', () => {
  assert.equal(cella('exit status 1 | grep\nriga due'), 'exit status 1 \\| grep riga due')
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-02T10:00:00Z'), b('api', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED', { failReason: 'a | b\nc' })] } },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa' })],
  })
  const riga = canvasQuadro(q, { ora: ORA }).markdown.split('\n').find((l) => l.includes('**api**'))
  assert.equal(riga.split(/(?<!\\)\|/).length, 5, 'tre celle, quindi quattro separatori')
})

test('il nostro canvas si trova fra le SCHEDE del canale, dal titolo', () => {
  const T = 'Deploy board PRODUCTION'
  const scheda = (file_id, label, shared_ts) => ({ type: 'canvas', label, data: { file_id, shared_ts } })
  const info = (tabs) => ({ channel: { properties: { tabs, canvas: null } } })
  // Slack scrive l'emoji dell'etichetta come codice: il testo basta a riconoscerlo.
  assert.deepEqual(canvasDelCanale(info([{ type: 'files' }, scheda('F1', ':large_red_square: Quadro deploy PRODUZIONE', '1')]), T), { id: 'F1', doppioni: [] })
  assert.deepEqual(canvasDelCanale(info([scheda('F2', 'Deploy board PRODUCTION', '1')]), T), { id: 'F2', doppioni: [] })
  // Due del quadro: vince il più recente, l'altro si dice e non si cancella.
  assert.deepEqual(canvasDelCanale(info([scheda('VECCHIO', ':large_red_square: Quadro deploy PRODUZIONE', '1'), scheda('NUOVO', ':large_red_square: Quadro deploy PRODUZIONE', '2')]), T), {
    id: 'NUOVO',
    doppioni: ['VECCHIO'],
  })
  // Un canvas di qualcun altro, o senza titolo, non è il nostro: riscriverlo cancellerebbe il suo lavoro.
  assert.deepEqual(canvasDelCanale(info([scheda('ALTRO', 'Deploy board PRODUCTION, appunti', '3'), scheda('SENZA', '', '4')]), T), { id: null, doppioni: [] })
  assert.deepEqual(canvasDelCanale(info([scheda('STG', ':large_yellow_square: Quadro deploy STAGING', '1')]), T), { id: null, doppioni: [] }, 'l’altro ambiente non è questo')
  // ⚠️ `properties.canvas` resta vuoto anche quando il canale ha canvas: è lì che il giro di prova del
  // 04/10/2026 guardava, e ne ha creato uno nuovo a ogni giro.
  assert.deepEqual(canvasDelCanale({ channel: { properties: { canvas: { file_id: 'NON_QUI' } } } }, T), { id: null, doppioni: [] })
  assert.deepEqual(canvasDelCanale(null, T), { id: null, doppioni: [] })
})

test('il giro riscrive il canvas che c’è, crea quello che manca, e un ambiente rotto non ferma l’altro', async () => {
  const chiamate = []
  const api = async (metodo, corpo) => {
    chiamate.push([metodo, corpo])
    if (metodo === 'conversations.info')
      return corpo.channel === 'CPROD'
        ? { channel: { properties: { tabs: [{ type: 'canvas', label: ':large_red_square: Quadro deploy PRODUZIONE', data: { file_id: 'FPROD', shared_ts: '1' } }] } } }
        : { channel: { properties: { tabs: [{ type: 'files' }] } } }
    if (metodo === 'conversations.canvases.create') return { canvas_id: 'FSTG' }
    return {}
  }
  // Le List hanno le loro prove: qui si guardano i canvas.
  const cfg = quadroConfig({ DADAGUARD_SLACK_BOT_TOKEN: 'x', DADAGUARD_QUADRO_CANALI: 'produzione=CPROD,staging=CSTG', DADAGUARD_QUADRO_LISTE: '0' })
  const leggiDati = async () => ({ deploys: { production: { builds: [b('api', 'a', '2026-10-02T10:00:00Z')] }, staging: { builds: [] } }, servizi: [] })
  const esiti = await aggiornaQuadri(cfg, { api, leggiDati, ora: ORA })
  assert.deepEqual(esiti.map((e) => `${e.ambiente}:${e.azione}`), ['produzione:riscritto', 'staging:creato', 'cron:creato'])
  assert.equal(chiamate.filter(([m, c]) => m === 'conversations.canvases.create' && c.title === 'Deploy board CRON')[0][1].channel_id, 'CPROD', 'le schede trasversali stanno nel canale del primo ambiente')
  assert.equal(chiamate.filter(([m, c]) => m === 'conversations.info' && c.channel === 'CPROD').length, 1, 'le schede di un canale si chiedono una volta per giro')
  assert.ok(esiti.find((e) => e.ambiente === 'produzione').allarmi, 'gli ambienti portano i dati degli allarmi')
  assert.equal(esiti.find((e) => e.ambiente === 'cron').allarmi, undefined, 'le schede trasversali no: gli allarmi sono per ambiente')
  assert.ok(chiamate.some(([m, c]) => m === 'canvases.edit' && c.changes[0].operation === 'rename' && c.changes[0].title_content.markdown === 'Deploy board PRODUCTION'), 'il canvas col titolo di prima si rinomina sul posto')
  const edit = chiamate.find(([m, c]) => m === 'canvases.edit' && c.changes[0].operation === 'replace')[1]
  assert.equal(edit.canvas_id, 'FPROD')
  assert.equal(edit.changes[0].operation, 'replace', 'un canvas che non si riesce a leggere si riscrive intero, come prima')
  assert.equal(edit.changes[0].section_id, undefined)
  assert.equal(edit.changes[0].document_content.type, 'markdown')
  const crea = chiamate.find(([m]) => m === 'conversations.canvases.create')[1]
  assert.equal(crea.channel_id, 'CSTG')
  assert.equal(crea.title, 'Deploy board STAGING')
  assert.deepEqual(chiamate.find(([m]) => m === 'canvases.access.set')[1], { canvas_id: 'FSTG', access_level: 'read', channel_ids: ['CSTG'] })

  const rotta = async (metodo, corpo) => {
    if (metodo === 'conversations.info' && corpo.channel === 'CPROD') throw new Error('slack conversations.info: channel_not_found')
    return api(metodo, corpo)
  }
  const esiti2 = await aggiornaQuadri(cfg, { api: rotta, leggiDati, ora: ORA })
  assert.deepEqual(esiti2.map((e) => `${e.ambiente}:${e.azione}`), ['produzione:errore', 'staging:creato', 'cron:errore'])
  assert.match(esiti2[0].errore, /channel_not_found/)
})

test('configurazione: un canale per ambiente, nell’ordine scritto; senza canali il quadro è spento', () => {
  const cfg = quadroConfig({ DADAGUARD_SLACK_BOT_TOKEN: 'x', DADAGUARD_QUADRO_CANALI: 'staging = C2, produzione=C1, inventato=C3' })
  assert.deepEqual(cfg.canali, { staging: 'C2', produzione: 'C1' })
  assert.deepEqual(cfg.ambienti, ['staging', 'produzione'])
  const vuota = quadroConfig({})
  assert.equal(vuota.token, null)
  assert.deepEqual(vuota.canali, {})
  assert.deepEqual(vuota.ambienti, ['produzione', 'staging'], 'l’anteprima li calcola comunque tutti e due')
  assert.equal(quadroConfig({ DADAGUARD_QUADRO_ORE: 'mezza giornata' }).ore, 24)
  assert.equal(quadroConfig({ DADAGUARD_QUADRO_ORE: '48' }).ore, 48)
})

test('repo dell’immagine e progetto IaC, i due dati nuovi che il quadro legge', () => {
  assert.equal(imageRepo('123.dkr.ecr.eu-central-1.amazonaws.com/team/scraper:e4ce302'), 'scraper')
  assert.equal(imageRepo('scraper@sha256:abc'), 'scraper')
  assert.equal(imageRepo(null), null)
  assert.equal(serviceFromProject('acme-staging-iac-apply'), 'IaC')
  assert.equal(serviceFromProject('acme-staging-backend-deploy'), 'backend')
})

test('la guardia: un quadro fermo da 10 minuti si dice una volta, e una volta quando torna', () => {
  const min = (n) => Date.parse('2026-10-04T08:00:00Z') + n * 60_000
  const ok = [{ ambiente: 'produzione', azione: 'riscritto' }]
  const ko = [{ ambiente: 'produzione', azione: 'errore', errore: 'slack canvases.edit: not_authed' }]
  let g = guardiaQuadro({}, ok, { ora: min(0) })
  assert.deepEqual(g.avvisi, [])
  g = guardiaQuadro(g.stato, ko, { ora: min(5) })
  assert.deepEqual(g.avvisi, [], 'cinque minuti di errori non sono ancora un quadro fermo')
  g = guardiaQuadro(g.stato, ko, { ora: min(10) })
  assert.deepEqual(g.avvisi.map((a) => a.tipo), ['fermo'])
  assert.equal(g.avvisi[0].errore, 'slack canvases.edit: not_authed')
  g = guardiaQuadro(g.stato, ko, { ora: min(11) })
  assert.deepEqual(g.avvisi, [], 'una volta sola, non a ogni giro')
  g = guardiaQuadro(g.stato, ok, { ora: min(12) })
  assert.deepEqual(g.avvisi.map((a) => a.tipo), ['rientrato'])
  g = guardiaQuadro(g.stato, ok, { ora: min(13) })
  assert.deepEqual(g.avvisi, [])
})

test('la guardia: un quadro che non riesce mai avvisa dopo 10 minuti dall’avvio', () => {
  const avvio = Date.parse('2026-10-04T08:00:00Z')
  const ko = [{ ambiente: 'staging', azione: 'errore', errore: 'x' }]
  assert.deepEqual(guardiaQuadro({}, ko, { ora: avvio + 9 * 60_000, avvio }).avvisi, [])
  assert.deepEqual(guardiaQuadro({}, ko, { ora: avvio + 10 * 60_000, avvio }).avvisi.map((a) => a.tipo), ['fermo'])
})

test('il testo dell’avviso segue la grammatica del canale degli allarmi', () => {
  const ora = Date.parse('2026-10-04T08:12:00Z')
  const fermo = testoAvviso({ ambiente: 'produzione', tipo: 'fermo', fermoDa: Date.parse('2026-10-04T08:00:00Z'), errore: 'slack canvases.edit: not_authed' }, { ora, url: URL })
  assert.equal(fermo, '⚠️ `deploy board` [PROD] STOPPED · the canvas has not updated for 12 min · last error: slack canvases.edit: not_authed · <https://dg.example.com/deploy|deploys on Dadaguard>')
  assert.equal(testoAvviso({ ambiente: 'staging', tipo: 'rientrato', fermoDa: Date.parse('2026-10-04T08:00:00Z') }, { ora }), '✅ `deploy board` [STAGING] recovered · updating again after 12 min stopped')
  assert.doesNotMatch(fermo, /\u2014/, 'niente trattino lungo')
})

test('allarmi: si apre quando si rompe, si aggiorna se si rompe di nuovo, si chiude quando torna', () => {
  const rotto = (firma) => ({ rotti: [{ nome: 'api', firma, testo: `❌ \`api\` [PROD] build failed (${firma})` }], inCorso: [], buildIgnote: false })
  const sano = { rotti: [], inCorso: [], buildIgnote: false }
  let p = pianoAllarmi({}, rotto('A'))
  assert.deepEqual(p.azioni.map((z) => z.tipo), ['apri'])
  p.aperti.api.ts = '111'
  p = pianoAllarmi(p.aperti, rotto('A'))
  assert.deepEqual(p.azioni, [], 'stessa firma: niente da dire, a ogni giro')
  p = pianoAllarmi(p.aperti, rotto('B'))
  assert.deepEqual(p.azioni.map((z) => `${z.tipo}:${z.ts}`), ['ancora:111'], 'un guasto nuovo va nella discussione, non in un messaggio nuovo')
  p = pianoAllarmi(p.aperti, { ...sano, inCorso: ['api'] })
  assert.deepEqual(p.azioni, [], 'un rilascio ripartito non ha ancora riparato niente')
  p = pianoAllarmi(p.aperti, { ...sano, buildIgnote: true })
  assert.deepEqual(p.azioni, [], 'con le builds not read non si chiude')
  p = pianoAllarmi(p.aperti, sano)
  assert.deepEqual(p.azioni.map((z) => `${z.tipo}:${z.ts}`), ['chiudi:111'])
  assert.deepEqual(p.aperti, {})
})

test('allarmi: il primo giro prende nota senza scrivere, e senza dati non si tocca niente', () => {
  const dati = { rotti: [{ nome: 'api', firma: 'A', testo: 'x' }], inCorso: [], buildIgnote: false }
  const p = pianoAllarmi({}, dati, { primoGiro: true })
  assert.deepEqual(p.azioni, [])
  assert.ok(p.aperti.api, 'preso nota: al giro dopo non è «nuovo»')
  assert.deepEqual(pianoAllarmi({ api: { ts: '1', firma: 'A', testo: 'x' } }, null).azioni, [], 'un giro senza dati non è «tutto risolto»')
})

test('allarmi: il testo segue la grammatica del canale e porta i link in forma Slack', () => {
  const x = {
    emoji: '❌',
    nome: 'backend',
    stato: 'build #662 failed in BUILD 2 min fa',
    dettagli: ['still running [d5fda1e](https://github.com/x/b/commit/d5fda1e) (rev 130)', null, 'reason: exit status 1', '[build log](https://log)'],
    link: 'https://dg.example.com/deploy?service=backend&account=production',
  }
  assert.equal(
    testoAllarme(x, 'produzione'),
    '❌ `backend` [PROD] build #662 failed in BUILD 2 min fa \u2014 still running <https://github.com/x/b/commit/d5fda1e|d5fda1e> (rev 130) · reason: exit status 1 · <https://log|build log> · <https://dg.example.com/deploy?service=backend&account=production|status on Dadaguard>',
  )
})

test('allarmi: build, riavvio e apply falliti escono con la riga rossa della CI', () => {
  const rosso = (extra, servizi = [svc('api', 'production', { tag: 'aaaaaaa', rev: 7 })]) =>
    datiAllarmi(
      quadroAmbiente('produzione', {
        deploys: {
          production: {
            builds: [
              b('api', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/api' }),
              b('api', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED', { number: 18, failReason: 'exit code: 1', failReasonFromLog: true, logsUrl: 'https://log', author: 'rossi-dev', repo: 'https://github.com/acme/api', ...extra }),
            ],
          },
        },
        servizi,
      }),
      { ora: ORA },
    ).rotti[0]
  const build = rosso({})
  assert.equal(
    build.testo,
    '🔴 `api` [PROD] deploy FAILED \u2014 nothing reached production, the service still runs the previous version · exit code: 1 · <https://github.com/acme/api/commit/bbbbbbb|bbbbbbb> · build #18 · by `rossi-dev` · <https://log|CloudWatch logs>',
  )
  assert.match(build.firma, /^❌\|/, 'la firma resta quella di prima: un allarme già aperto non si riapre')
  assert.match(rosso({ failReasonFromLog: false, failPhase: 'DOWNLOAD_SOURCE' }).testo, /deploy FAILED in DOWNLOAD_SOURCE \u2014 nothing reached/)
  assert.match(rosso({ published: true }).testo, /\u2014 the new version is already live, the deploy died after that · /)
  assert.match(rosso({}, []).testo, /\u2014 nothing was published, the site still serves the previous version · /, 'un sito statico non ha un servizio')
  assert.match(rosso({ kind: 'restart', number: null, failReason: null }).testo, /^🔴 `api` \[PROD\] restart FAILED \u2014 same revision as before, no new code · by `rossi-dev`/)

  const iac = (extra) => voce({ tipo: 'iac', stato: 'fallito', commit: 'ccccccc', repo: 'https://github.com/acme/infra', numero: 40, quando: '2026-10-03T11:50:00Z', motivo: 'state lock', causaDalLog: true, log: 'https://log', chi: 'rossi-dev', ...extra }, { ora: ORA })
  const apply = iac({})
  assert.equal(
    testoAllarme({ ...apply, ...apply.allarme }, 'produzione'),
    '🔴 `IaC` [PROD] apply FAILED \u2014 some layers may already be applied, the log says which · state lock · <https://github.com/acme/infra/commit/ccccccc|ccccccc> · build #40 · by `rossi-dev` · <https://log|CloudWatch logs>',
  )
  const install = iac({ fase: 'INSTALL', causaDalLog: false })
  assert.match(testoAllarme({ ...install, ...install.allarme }, 'produzione'), /apply FAILED in INSTALL \u2014 no layer was touched · /)
})

test('allarmi: l’oggetto del commit arriva dai run di GitHub, come lo scrive la CI', () => {
  const oggetti = oggettiDaRun(
    new Map([
      ['acme/api', [{ head_sha: 'bbbbbbb1111', head_commit: { message: 'fix: a thing <!channel> (#12)\n\ncorpo' } }, { head_sha: 'eeeeeee2222' }]],
      ['acme/infra', [{ head_sha: 'ccccccc3333', head_commit: { message: 'feat: a layer' } }]],
    ]),
  )
  assert.deepEqual([...oggetti.get('acme/api')], [['bbbbbbb1111', 'fix: a thing &lt;!channel&gt;']], 'una riga, senza il numero della PR, con l’escape di Slack')
  const q = {
    produzione: {
      ambiente: 'produzione',
      app: [{ tipo: 'app', servizio: 'api', stato: 'fallito', repo: 'https://github.com/acme/api', revisione: 7, tentativo: { numero: 18, commit: 'bbbbbbb', motivo: 'exit code: 1', causaDalLog: true, chi: 'rossi-dev' } }],
      infra: { tipo: 'iac', stato: 'fallito', commit: 'ccccccc', repo: 'https://github.com/acme/infra', numero: 40, motivo: 'state lock', causaDalLog: true },
    },
  }
  applicaOggetti(q, oggetti)
  assert.equal(q.produzione.app[0].tentativo.oggetto, 'fix: a thing &lt;!channel&gt;', 'il commit corto di CodeBuild trova quello intero')
  assert.equal(q.produzione.infra.oggetto, 'feat: a layer')
  const [build, apply] = datiAllarmi(q.produzione, { ora: ORA }).rotti
  assert.match(build.testo, /\u2014 nothing reached production, the service still runs the previous version · fix: a thing &lt;!channel&gt; · exit code: 1 · /)
  assert.match(apply.testo, /\u2014 some layers may already be applied, the log says which · feat: a layer · state lock · /)
  assert.equal(applicaOggetti(q, new Map()), q, 'senza GitHub niente cambia')
})

test('allarmi: dai dati del quadro, rotti e in corso, con una firma che non cambia con l’orologio', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-02T10:00:00Z'), b('api', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED')] } },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa' }), svc('web', 'production', { tag: 'ccccccc', deploying: true })],
  })
  const prima = datiAllarmi(q, { ora: ORA })
  const dopo = datiAllarmi(q, { ora: ORA + 5 * 60_000 })
  assert.deepEqual(prima.rotti.map((r) => r.nome), ['api'])
  assert.deepEqual(prima.inCorso, ['web'])
  assert.equal(prima.rotti[0].firma, dopo.rotti[0].firma, 'cinque minuti dopo è lo stesso guasto')
  assert.equal(datiAllarmi(undefined), null)
})

test('allarmi: un servizio rilasciato solo a mano non dice «deploy NON avviato» per i test del suo repo', () => {
  const rosso = { stato: 'fallito', da: '2026-10-03T11:00:00Z', url: 'https://github.com/x/b/actions/runs/1', sha: 'bbbbbbbcccc' }
  const qa = (trigger, test = rosso) => {
    const q = quadroAmbiente('produzione', {
      deploys: { production: { builds: [b('scraper', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { trigger })] } },
      servizi: [svc('scraper', 'production', { tag: 'aaaaaaa', da: '2026-10-02T10:00:00Z' })],
    })
    q.app[0].test = test
    return q
  }
  assert.equal(qa('manuale').app[0].aMano, true)
  assert.deepEqual(datiAllarmi(qa('manuale'), { ora: ORA }).rotti, [])
  assert.deepEqual(datiAllarmi(qa('manuale', { ...rosso, stato: 'in_corso' }), { ora: ORA }).inCorso, [])
  assert.deepEqual(datiAllarmi(qa('auto'), { ora: ORA }).rotti.map((r) => r.nome), ['scraper'], 'una build della CI basta')
  assert.deepEqual(datiAllarmi(qa('hotfix'), { ora: ORA }).rotti.map((r) => r.nome), ['scraper'], 'un hotfix non dice che il servizio si rilascia a mano')
})

test('allarmi: un check rosso della CI si apre, e si chiude solo col rilascio che segue', () => {
  const qa = (deploy) =>
    quadroAmbiente('staging', {
      deploys: { staging: { builds: [b('backend', deploy.commit, deploy.da)] } },
      servizi: [svc('backend', 'staging', { tag: deploy.commit, da: deploy.da })],
    })
  const conTestSu = (q, t) => {
    q.app[0].test = t
    return q
  }
  const rosso = { stato: 'fallito', da: '2026-10-03T11:00:00Z', url: 'https://github.com/x/b/actions/runs/1', sha: 'bbbbbbbcccc' }
  const prima = { commit: 'aaaaaaa', da: '2026-10-03T10:00:00Z' }

  const dati = datiAllarmi(conTestSu(qa(prima), rosso), { ora: ORA })
  assert.deepEqual(dati.rotti.map((r) => r.nome), ['backend'])
  assert.equal(dati.rotti[0].testo, '🔴 `backend` [STAGING] deploy NOT started \u2014 CI checks failed, nothing reached staging · <https://github.com/x/b/actions/runs/1|bbbbbbb>')
  const { aperti, azioni } = pianoAllarmi({}, dati)
  assert.deepEqual(azioni.map((z) => z.tipo), ['apri'])

  // GitHub non elenca più il run (finestra di 24 ore) e niente è successo dopo: non è un rosso sistemato.
  assert.deepEqual(pianoAllarmi(aperti, datiAllarmi(qa(prima), { ora: ORA })).azioni, [])
  // Un push dopo coi test che girano: in corso, non ancora riparato.
  const girano = datiAllarmi(conTestSu(qa(prima), { stato: 'in_corso', da: '2026-10-03T11:20:00Z' }), { ora: ORA })
  assert.deepEqual(girano.inCorso, ['backend'])
  assert.deepEqual(pianoAllarmi(aperti, girano).azioni, [])
  // Il rilascio che segue: ✅.
  const chiuso = pianoAllarmi(aperti, datiAllarmi(qa({ commit: 'ddddddd', da: '2026-10-03T11:40:00Z' }), { ora: ORA }))
  assert.deepEqual(chiuso.azioni.map((z) => z.tipo), ['chiudi'])
  assert.deepEqual(chiuso.aperti, {})

  const migr = datiAllarmi(conTestSu(qa(prima), { ...rosso, causa: 'migration', file: '20261016_00_x.sql' }), { ora: ORA })
  assert.match(migr.rotti[0].testo, /deploy NOT started \u2014 migration failed: 20261016_00_x.sql, nothing reached staging · /)
  const prod = quadroAmbiente('produzione', { deploys: { production: { builds: [b('api', 'aaaaaaa', prima.da)] } }, servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: prima.da })] })
  assert.match(datiAllarmi(conTestSu(prod, rosso), { ora: ORA }).rotti[0].testo, /^🔴 `api` \[PROD\] deploy NOT started \u2014 CI checks failed, nothing reached production · /)
  // I job rossi per nome, quando si sanno: uno al singolare, più d'uno al plurale.
  const uno = datiAllarmi(conTestSu(qa(prima), { ...rosso, checks: ['dependency-audit'] }), { ora: ORA })
  assert.match(uno.rotti[0].testo, /deploy NOT started \u2014 CI check failed: `dependency-audit`, nothing reached staging · /)
  const due = datiAllarmi(conTestSu(qa(prima), { ...rosso, checks: ['validate', 'secret-scan'] }), { ora: ORA })
  assert.match(due.rotti[0].testo, /CI checks failed: `validate`, `secret-scan`, nothing/)
  assert.equal(uno.rotti[0].firma, dati.rotti[0].firma, 'il nome dei job non fa un guasto nuovo')
  // Runner perso: non è un test rotto, e l'allarme dice chi rilancia.
  const perso = (runnerPerso) => datiAllarmi(conTestSu(qa(prima), { ...rosso, checks: ['test (1)'], runnerPerso }), { ora: ORA }).rotti[0]
  // Il rilancio automatico: in silenzio per 15 minuti dalla fine del run, poi «nessun rilancio».
  const appena = new Date(ORA - 5 * 60_000).toISOString()
  const silenzio = datiAllarmi(conTestSu(qa(prima), { ...rosso, checks: ['test (1)'], runnerPerso: 'rilancia', finitoAlle: appena }), { ora: ORA })
  assert.equal(silenzio.rotti[0].silenzioso, true)
  assert.match(silenzio.rotti[0].testo, /runner lost, CI is re-running, nothing reached staging · /)
  assert.deepEqual(pianoAllarmi({}, silenzio).azioni, [], 'niente si apre mentre la CI rilancia')
  assert.deepEqual(pianoAllarmi({}, silenzio).aperti, {})
  // Un allarme già aperto (dall'evento della CI, prima delle annotazioni) non si chiude e si corregge.
  const giaAperto = pianoAllarmi({}, dati).aperti
  const corretto = pianoAllarmi({ backend: { ...giaAperto.backend, ts: '1.1' } }, silenzio)
  assert.deepEqual(corretto.azioni.map((z) => z.tipo), ['aggiorna'])
  assert.match(corretto.azioni[0].testo, /runner lost, CI is re-running/)
  assert.match(perso('rilancia').testo, /deploy NOT started \u2014 runner lost, no re-run started: re-run the failed jobs by hand, nothing reached staging · /, 'oltre i 15 minuti senza rilancio si dice')
  assert.equal(perso('rilancia').silenzioso, undefined)
  // Il rosso dell'evento della CI non ancora confermato da GitHub: si aspetta anche lui.
  const daConf = datiAllarmi(conTestSu(qa(prima), { ...rosso, checks: ['validate'], daConfermare: true }), { ora: ORA })
  assert.equal(daConf.rotti[0].silenzioso, true)
  assert.deepEqual(pianoAllarmi({}, daConf).azioni, [])
  assert.match(perso('a_mano').testo, /deploy NOT started \u2014 runner lost, not a test failure: re-run the failed jobs, nothing reached staging · /)
  assert.match(perso('di_nuovo').testo, /deploy NOT started \u2014 runner lost again, re-run the failed jobs by hand, nothing reached staging · /)
  assert.equal(perso('rilancia').firma, dati.rotti[0].firma, 'stesso guasto: il messaggio si corregge, non si ripete')
  assert.match(datiAllarmi(conTestSu(qa(prima), { ...rosso, causa: 'migration', file: 'x.sql', runnerPerso: 'rilancia' }), { ora: ORA }).rotti[0].testo, /migration failed: x.sql/, 'una migration fallita resta tale')
  // Gli stessi campi, nello stesso ordine, della riga della CI in #aws-deploy (`notifica-check-rossi`).
  const pieno = datiAllarmi(conTestSu(qa(prima), { ...rosso, checks: ['test'], oggetto: 'feat(monitoring): show a link', dettaglio: 'column "y" does not exist', autore: 'rossi-dev' }), { ora: ORA })
  assert.equal(
    pieno.rotti[0].testo,
    '🔴 `backend` [STAGING] deploy NOT started \u2014 CI check failed: `test`, nothing reached staging · feat(monitoring): show a link · column "y" does not exist · <https://github.com/x/b/actions/runs/1|bbbbbbb> · by `rossi-dev`',
  )
  assert.equal(pieno.rotti[0].firma, dati.rotti[0].firma, 'oggetto e autore non fanno un guasto nuovo')
})

test('allarmi dopo un riavvio: si rileggono dal canale, e chiudono col ✅ senza riscrivere il rosso', async () => {
  const bot = { user: 'UBOT', bot: 'BBOT' }
  const rosso = '🔴 `backend` [STAGING] deploy NON avviato \u2014 i check di CI sono rossi, niente è andato su staging · <https://github.com/x/b/actions/runs/1|bbbbbbb>'
  const messaggi = [
    { ts: '1759492900.000100', user: 'UBOT', text: '✅ `web` [STAGING] build #8 fallita · risolto alle 13:00' },
    { ts: '1759492800.000100', user: 'UBOT', text: rosso },
    { ts: '1759492700.000100', user: 'UBOT', bot_id: 'BBOT', text: ':x: `api` [STAGING] build #3 fallita' },
    { ts: '1759492650.000100', bot_id: 'BBOT', subtype: 'bot_message', text: ':red_circle: `agentic-chat` [STAGING] deploy NON avviato · dal webhook' },
    { ts: '1759492640.000100', user: 'UBOT', text: ':white_check_mark: `cron` [STAGING] build #1 fallita · risolto alle 12:00' },
    { ts: '1759492630.000100', user: 'UBOT', text: ':x: `cron` [STAGING] build #1 fallita' },
    { ts: '1759492600.000100', user: 'UBOT', text: '🔴 `backend` [STAGING] deploy NON avviato · più vecchio' },
    { ts: '1759492500.000100', user: 'UALTRO', text: '❌ `web` [STAGING] build #9 fallita' },
    { ts: '1759492400.000100', user: 'UBOT', text: '❌ `web` [PROD] build #9 fallita' },
    { ts: '1759492300.000100', user: 'UBOT', thread_ts: '1759492000.000100', text: '❌ `web` [STAGING] di nuovo' },
  ]
  const aperti = allarmiDalCanale(messaggi, { bot, tag: 'STAGING' })
  assert.deepEqual(Object.keys(aperti).sort(), ['api', 'backend'], 'web e cron: decide il più recente, che è chiuso; agentic-chat: dal webhook, non si adotta')
  assert.equal(aperti.backend.ts, '1759492800.000100', 'il più recente per risorsa')
  assert.equal(aperti.backend.da, new Date(1759492800000.1).toISOString())
  assert.equal(aperti.api.da, null)

  // Al primo giro il rosso ancora rotto si adotta in silenzio; quello rientrato si chiude.
  const dati = { rotti: [{ nome: 'backend', firma: 'test|x', testo: rosso, da: '2026-10-03T11:00:00Z' }], inCorso: [], buildIgnote: false, ultimo: {} }
  const piano = pianoAllarmi(aperti, dati, { primoGiro: true })
  assert.deepEqual(piano.azioni.map((z) => `${z.tipo}:${z.nome}`), ['chiudi:api'])
  assert.equal(piano.aperti.backend.firma, 'test|x')
  assert.equal(piano.aperti.backend.ts, '1759492800.000100')

  const chiamate = []
  const api = async (metodo, corpo) => {
    chiamate.push([metodo, corpo])
    return metodo === 'auth.test' ? { user_id: 'UBOT', bot_id: 'BBOT' } : { messages: messaggi }
  }
  const ritrovati = await ritrovaAllarmi(api, 'C1', 'staging', { ora: 1759500000000 })
  assert.deepEqual(Object.keys(ritrovati).sort(), ['api', 'backend'])
  const [, storia] = chiamate.find(([m]) => m === 'conversations.history')
  assert.equal(storia.channel, 'C1')
  assert.equal(storia.oldest, String(Math.floor((1759500000000 - 72 * 3_600_000) / 1000)))
})

test('allarmi dopo un riavvio: il rosso della CI si riconosce in inglese e nell’italiano dei messaggi di prima', () => {
  const bot = { user: 'UBOT', bot: 'BBOT' }
  const messaggi = [
    { ts: '1759492800.000100', user: 'UBOT', text: '🔴 `backend` [STAGING] deploy NOT started \u2014 CI checks failed, nothing reached staging' },
    { ts: '1759492700.000100', user: 'UBOT', text: '🔴 `web` [STAGING] deploy NON avviato \u2014 i check di CI sono rossi, niente è andato su staging' },
    { ts: '1759492600.000100', user: 'UBOT', text: '❌ `api` [STAGING] build #3 failed in BUILD at 10:00' },
  ]
  const aperti = allarmiDalCanale(messaggi, { bot, tag: 'STAGING' })
  assert.deepEqual(Object.keys(aperti).sort(), ['api', 'backend', 'web'])
  assert.equal(aperti.backend.da, new Date(1759492800000.1).toISOString(), 'inglese: è un rosso della CI')
  assert.equal(aperti.web.da, new Date(1759492700000.1).toISOString(), 'italiano: lo stesso')
  assert.equal(aperti.api.da, null, 'una build fallita non lo è')
})

test('allarmi: si scrivono nel canale, il ✅ va nella discussione e cambia il messaggio', async () => {
  const chiamate = []
  const api = async (metodo, corpo) => {
    chiamate.push([metodo, corpo])
    return metodo === 'chat.postMessage' && !corpo.thread_ts ? { ts: '222' } : {}
  }
  let aperti = await eseguiAllarmi(api, 'C1', pianoAllarmi({}, { rotti: [{ nome: 'api', firma: 'A', testo: '❌ `api` [PROD] fallita' }], inCorso: [], buildIgnote: false }))
  assert.equal(aperti.api.ts, '222')
  aperti = await eseguiAllarmi(api, 'C1', pianoAllarmi(aperti, { rotti: [], inCorso: [], buildIgnote: false }), { ora: Date.parse('2026-10-04T08:30:00Z') })
  assert.deepEqual(aperti, {})
  const [, risposta] = chiamate.find(([m, c]) => m === 'chat.postMessage' && c.thread_ts)
  assert.equal(risposta.thread_ts, '222')
  assert.equal(risposta.text, '✅ resolved at 10:30')
  const [, modifica] = chiamate.find(([m]) => m === 'chat.update')
  assert.equal(modifica.text, '✅ `api` [PROD] fallita · resolved at 10:30')

  const rotta = async () => {
    throw new Error('slack chat.postMessage: not_in_channel')
  }
  const dopo = await eseguiAllarmi(rotta, 'C1', pianoAllarmi({}, { rotti: [{ nome: 'api', firma: 'A', testo: 'x' }], inCorso: [], buildIgnote: false }))
  assert.deepEqual(dopo, {}, 'un allarme non scritto non resta aperto senza messaggio: il giro dopo riprova')
})

test('allarmi: chiuso un allarme il cui messaggio è stato cancellato, nel canale non compare niente', async () => {
  const chiamate = []
  const api = async (metodo, corpo) => {
    chiamate.push([metodo, corpo])
    if (metodo === 'chat.update') throw new Error('slack chat.update: message_not_found')
    return {}
  }
  const aperti = await eseguiAllarmi(api, 'C1', pianoAllarmi({ api: { ts: '222', firma: 'A', testo: '❌ `api` [PROD] fallita' } }, { rotti: [], inCorso: [], buildIgnote: false }))
  assert.deepEqual(aperti, {})
  assert.equal(chiamate.filter(([m]) => m === 'chat.postMessage').length, 0, 'il ✅ da solo nel canale non dice di cosa')
})

test('le schede: la squadra vince, poi i cron, il resto è della principale', () => {
  const qa = quadroAmbiente('produzione', {
    deploys: {
      production: {
        builds: [
          b('scraper-dashboard', 'aaaaaaa', '2026-10-03T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/Scraper.git' }),
          b('api', 'bbbbbbb', '2026-10-03T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/Backend' }),
        ],
      },
    },
    servizi: [
      svc('acme-production-scraper-dashboard', 'production', { tag: 'aaaaaaa', repo: 'scraper-dashboard', da: '2026-10-03T10:05:00Z' }),
      svc('acme-production-api', 'production', { tag: 'bbbbbbb', repo: 'api', da: '2026-10-03T10:05:00Z' }),
      svc('tenders', 'production', { tag: 'e4ce302', repo: 'scraper-image', da: '2026-10-03T09:00:00Z' }),
      svc('acme-production-cron-shadow', 'production', { type: 'ecs-scheduled', tag: 'e4ce302', repo: 'scraper-image', da: '2026-10-03T09:00:00Z' }),
      svc('acme-production-cron-backup-a', 'production', { type: 'ecs-scheduled', tag: 'ccccccc', repo: 'backup', da: '2026-10-03T08:00:00Z' }),
      svc('acme-production-cron-backup-b', 'production', { type: 'ecs-scheduled', tag: 'ccccccc', repo: 'backup', da: '2026-10-03T08:00:00Z' }),
      lam('acme-production-cron-report', 'production', '2026-10-03T07:00:00Z', 'dev'),
      lam('acme-production-deploy-notifier', 'production', '2026-10-03T07:00:00Z', 'codebuild-iac-12'),
    ],
  })
  const d = dividi(qa, { squadre: { data: ['scraper', 'scraper-image'] } })
  assert.deepEqual(d.squadre.data.app.map((r) => r.servizio).sort(), ['scraper-dashboard', 'shadow', 'tenders'], 'dal sorgente della build o dal repo dell’immagine, cron compresi: la squadra vince')
  assert.deepEqual(d.principale.app.map((r) => r.servizio), ['api'])
  assert.deepEqual(d.cron.app.map((r) => r.servizio), ['backup-a', 'backup-b'], 'i cron ECS sono dei cron')
  assert.deepEqual(d.cron.lambda.flatMap((l) => l.nomi), ['report'])
  assert.deepEqual(d.principale.lambda.flatMap((l) => l.nomi), ['deploy-notifier'], 'le Lambda dell’infrastruttura restano nella principale')
  assert.equal(dividi(undefined), null)
})

test('configurazione delle squadre: nomi e repository in minuscolo, righe vuote scartate', () => {
  const cfg = quadroConfig({ DADAGUARD_QUADRO_SQUADRE: 'Data=Scraper, scraper-image;vuota=;=x' })
  assert.deepEqual(cfg.squadre, { data: ['scraper', 'scraper-image'] })
  assert.deepEqual(quadroConfig({}).squadre, {})
})

// Le squadre anche per NOME: quello che un repository nostro non ce l'ha (un componente esterno,
// una Lambda fatta dall'IaC) entra nella scheda della squadra con un glob.
function ambienteConSquadre() {
  const P = 'production'
  return quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-03T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/api' })] } },
    servizi: [
      svc('acme-production-api', P, { tag: 'aaaaaaa', repo: 'api', da: '2026-10-03T10:05:00Z' }),
      svc('acme-production-worker-server', P, { tag: '3.6.26-python3.12', repo: 'orch', da: '2026-09-20T10:00:00Z' }),
      svc('acme-production-worker-doc', P, { tag: '3.6.26-python3.12', repo: 'orch', da: '2026-09-20T10:00:00Z' }),
      svc('acme-production-tunnel', P, { tag: '2026.8.1', repo: 'tunnel', da: '2026-09-03T00:00:00Z' }),
      svc('acme-production-tenders', P, { tag: 'e4ce302', repo: 'scraper-image', da: '2026-10-03T09:00:00Z' }),
      svc('acme-production-cron-shadow', P, { type: 'ecs-scheduled', tag: 'e4ce302', repo: 'scraper-image', da: '2026-10-03T09:00:00Z' }),
      svc('acme-production-cron-sync-orari', P, { type: 'ecs-scheduled', tag: 'ccccccc', repo: 'backup', da: '2026-10-03T08:00:00Z' }),
      svc('acme-production-cron-backup-a', P, { type: 'ecs-scheduled', tag: 'ccccccc', repo: 'backup', da: '2026-10-03T08:00:00Z' }),
      // Due Lambda dell'IaC rilasciate insieme: un giro solo, finché una delle due non va a una squadra.
      lam('acme-production-worker-notifier', P, '2026-10-03T07:00:00Z', 'codebuild-iac-12'),
      lam('acme-production-deploy-notifier', P, '2026-10-03T07:01:00Z', 'codebuild-iac-12'),
      lam('acme-production-cron-sync-report', P, '2026-10-03T06:00:00Z', 'dev'),
      lam('acme-production-cron-report', P, '2026-10-03T06:00:00Z', 'dev'),
      lam('acme-production-sync-senza-data', P, null, null),
    ],
  })
}
const nomiParte = (p) => [...p.app.map((r) => r.servizio), ...p.esterni.map((e) => e.nome), ...p.lambdaTutte.map((l) => l.nomi[0]), ...(p.infra ? ['IaC'] : [])].sort()

test('le squadre per nome: un elemento con `*` è un glob sul nome breve, su app, esterni e Lambda, cron comprese', () => {
  const qa = ambienteConSquadre()
  const d = dividi(qa, { squadre: { data: ['scraper-image', 'worker-*', 'sync-*'] } })
  const data = d.squadre.data
  assert.deepEqual(data.app.map((r) => r.servizio).sort(), ['shadow', 'sync-orari', 'tenders'], 'il repository come prima, e il glob su un cron ECS: la squadra vince su CRON')
  assert.deepEqual(data.esterni.map((e) => e.nome).sort(), ['worker-doc', 'worker-server'], 'i componenti esterni, che un repository nostro non ce l’hanno')
  assert.deepEqual(data.lambdaTutte.map((l) => l.nomi[0]).sort(), ['sync-report', 'sync-senza-data', 'worker-notifier'], 'le Lambda dell’infrastruttura e quelle col nome da cron')
  assert.equal(data.lambdaSenzaData, 1)
  assert.deepEqual(data.lambda.map((l) => l.nomi), [['worker-notifier'], ['sync-report']], 'i giri si rifanno sulle Lambda della scheda')
  assert.ok(data.lambda.every((l) => l.tipo === 'lambda' && l.chiave === qa.chiave))

  assert.deepEqual(nomiParte(d.principale), ['api', 'deploy-notifier', 'tunnel'])
  assert.deepEqual(d.principale.lambda.map((l) => l.nomi), [['deploy-notifier']], 'il giro dell’IaC perde la Lambda andata alla squadra')
  assert.equal(d.principale.lambdaSenzaData, 0)
  assert.deepEqual(nomiParte(d.cron), ['backup-a', 'report'])
  assert.deepEqual(d.cron.lambda.map((l) => l.nomi), [['report']])

  // Nessuna risorsa in due schede, e nessuna persa per strada.
  const tutte = [d.principale, d.cron, ...Object.values(d.squadre)].flatMap(nomiParte).sort()
  assert.deepEqual(tutte, nomiParte(dividi(qa).principale).concat(nomiParte(dividi(qa).cron)).sort())
  assert.equal(new Set(tutte).size, tutte.length)
})

test('la riga IaC va alla squadra il cui glob prende `IaC`, e solo a quella; senza, resta nella principale', () => {
  const qa = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('iac', 'ddddddd', '2026-10-03T10:00:00Z', 'SUCCEEDED', { iac: true, repo: 'https://github.com/acme/infra-repo' })] } },
    servizi: [],
  })
  assert.ok(qa.infra, 'la fixture ha la riga IaC')
  assert.ok(dividi(qa).principale.infra, 'senza squadre resta nella principale')
  const d = dividi(qa, { squadre: { data: ['worker-*'], infra: ['iac*', 'tunnel*'] } })
  assert.equal(d.principale.infra, null)
  assert.equal(d.squadre.infra.infra, qa.infra)
  assert.equal(d.squadre.data.infra, null)
  assert.ok(dividi(qa, { squadre: { infra: ['infra-repo'] } }).squadre.infra.infra, 'anche per repository')
})

test('le squadre per nome: senza `*` è un repository, e il repository vince sul glob', () => {
  const qa = ambienteConSquadre()
  const senza = dividi(qa, { squadre: { x: ['deploy-notifier', 'worker-server', 'report'] } })
  assert.deepEqual(nomiParte(senza.squadre.x), [], 'un nome senza `*` non prende per nome: è un repository, come prima')
  assert.deepEqual(senza.principale.lambda, qa.lambda, 'se nessuna Lambda se ne va, i giri restano quelli dell’ambiente intero')
  assert.deepEqual(senza.cron.lambda, qa.lambdaCron)
  // `altra` viene prima, ma `tenders` è di `data` per repository: il fatto più preciso vince.
  const d = dividi(qa, { squadre: { altra: ['tend*', 'worker-d*'], data: ['scraper-image', 'worker-*'] } })
  assert.deepEqual(nomiParte(d.squadre.altra), ['worker-doc'], 'fra due glob vince la squadra scritta prima')
  assert.deepEqual(nomiParte(d.squadre.data), ['shadow', 'tenders', 'worker-notifier', 'worker-server'])
  assert.deepEqual(regoleSquadre({ a: ['repo', 'w.r-*'] }).map((r) => [r.repo, r.glob.map((g) => g.test('w.r-1')), r.glob.map((g) => g.test('wxr-1'))]), [[['repo'], [true], [false]]], 'il punto vale se stesso')
  assert.deepEqual(quadroConfig({ DADAGUARD_QUADRO_SQUADRE: 'Data=Scraper, Worker-*' }).squadre, { data: ['scraper', 'worker-*'] })
})

test('le squadre per nome: le Lambda della squadra nella sua scheda e nella sua List, con le stesse colonne', () => {
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_SQUADRE: 'data=scraper-image,worker-*,sync-*' })
  const q = { produzione: ambienteConSquadre() }
  const c = Object.fromEntries(canvasDaScrivere(q, cfg, { ora: ORA }).map((x) => [x.chiave, x]))
  const righe = (k) => c[k].modello.sezioni[0].righe.map((r) => testoPiatto(r[0]))
  assert.deepEqual(righe('data'), ['shadow', 'sync-orari', 'sync-report', 'sync-senza-data', 'tenders', 'worker-doc', 'worker-notifier', 'worker-server'], 'una riga per risorsa, in ordine alfabetico')
  assert.deepEqual(righe('produzione'), ['api', 'deploy-notifier', 'tunnel'])
  assert.deepEqual(righe('cron'), ['backup-a', 'report'])
  const riga = c.data.modello.sezioni[0].righe[righe('data').indexOf('worker-notifier')]
  assert.equal(riga.length, 3)
  assert.match(testoPiatto(riga[2]), /by IaC/, 'la Lambda dice chi l’ha aggiornata, come nella principale')
  // Le List sono una per area, come le schede: le stesse righe, ogni risorsa in una sola, e tutte
  // insieme hanno sempre tutte le risorse, comunque le si divida.
  const liste = (sq) => Object.fromEntries(listeDaScrivere(q, quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_SQUADRE: sq }), { ora: ORA }).map((l) => [l.chiave, l.righe.map((r) => r.nome)]))
  const conSquadre = liste('data=scraper-image,worker-*,sync-*')
  assert.deepEqual(conSquadre, { prodotto: righe('produzione'), cron: righe('cron'), data: righe('data') })
  const tutte = (x) => Object.values(x).flat().sort()
  assert.deepEqual(tutte(conSquadre), tutte(liste('')))
  assert.equal(tutte(conSquadre).length, 13)
  assert.equal(new Set(tutte(conSquadre)).size, 13, 'una risorsa in una List sola')
})

test('i canvas di un giro: uno per ambiente, poi ⏰ CRON e uno per squadra, nel canale del primo ambiente', () => {
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP,staging=CS', DADAGUARD_QUADRO_SQUADRE: 'data=scraper' })
  const q = quadro({ deploys: LETTE_PROD, servizi: [] }, cfg.ambienti)
  const c = canvasDaScrivere(q, cfg, { ora: ORA })
  assert.deepEqual(c.map((x) => `${x.chiave}:${x.canale}:${x.titolo}`), [
    'produzione:CP:Deploy board PRODUCTION',
    'staging:CS:Deploy board STAGING',
    'cron:CP:Deploy board CRON',
    'data:CP:Deploy board DATA',
  ])
  assert.match(c[3].markdown, /## Production[\s\S]*## Staging/, 'una sezione per ambiente')
})

test('lettore leggero: solo le risorse che si rilasciano, e il runtime solo dei servizi ECS', async () => {
  const chiamati = []
  const resolve = async () => ({
    accounts: { production: { profile: 'p', region: 'eu-central-1' } },
    people: null,
    soglie: null,
    services: [
      { name: 'api', account: 'production', aws: { type: 'ecs' } },
      { name: 'acme-production-cron-x', account: 'production', aws: { type: 'lambda' } },
      { name: 'shadow', account: 'production', aws: { type: 'ecs-scheduled' } },
      { name: 'db', account: 'production', aws: { type: 'rds' } },
    ],
  })
  const controlli = {
    version: async (s) => (chiamati.push(`version:${s.name}`), { key: 'version', build: { tag: 'aaaaaaa' } }),
    runtime: async (s) => (chiamati.push(`runtime:${s.name}`), { key: 'runtime', status: 'down', desiredCount: 2, runningCount: 0 }),
  }
  const voci = await statoLeggero({ resolve, controlli })
  assert.deepEqual(voci.map((v) => `${v.type}:${v.name}`), ['ecs:api', 'lambda:acme-production-cron-x', 'ecs-scheduled:shadow'], 'un database non si rilascia')
  assert.deepEqual(chiamati.filter((c) => c.startsWith('runtime')), ['runtime:api'], 'il runtime di Lambda e cron legge metriche a pagamento')
  assert.equal(voci[0].overall, 'down')
  assert.deepEqual(voci[0].account, { key: 'production' })
  assert.equal(voci[0].checks.version.build.tag, 'aaaaaaa')
  const q = quadroAmbiente('produzione', { deploys: LETTE_PROD, servizi: voci })
  assert.equal(q.app[0].stato, 'giu', 'la forma è quella che il quadro si aspetta')
})

test('un canvas uguale all’ultimo scritto non si riscrive, e senza orologio resta uguale finché non succede qualcosa', async () => {
  const chiamate = []
  const api = async (metodo, corpo) => {
    chiamate.push(metodo)
    if (metodo === 'conversations.info') return { channel: { properties: { tabs: [
      { type: 'canvas', label: ':large_red_square: Quadro deploy PRODUZIONE', data: { file_id: 'FP', shared_ts: '1' } },
      { type: 'canvas', label: ':alarm_clock: Quadro deploy CRON', data: { file_id: 'FC', shared_ts: '1' } },
    ] } } }
    return {}
  }
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_LISTE: '0' })
  const leggiDati = async () => ({ deploys: LETTE_PROD, servizi: [] })
  const ultimi = new Map()
  const primo = await aggiornaQuadri(cfg, { api, leggiDati, ora: ORA, ultimi })
  assert.deepEqual(primo.map((e) => e.azione), ['riscritto', 'riscritto'])
  const secondo = await aggiornaQuadri(cfg, { api, leggiDati, ora: ORA + 20_000, ultimi })
  assert.deepEqual(secondo.map((e) => e.azione), ['invariato', 'invariato'], 'stesso minuto, stesso contenuto')
  assert.equal(chiamate.filter((m) => m === 'canvases.edit').length, 4, 'due rinomine (il titolo di prima) e due riscritture')
  const terzo = await aggiornaQuadri(cfg, { api, leggiDati, ora: ORA + 30 * 60_000, ultimi })
  assert.deepEqual(terzo.map((e) => e.azione), ['invariato', 'invariato'], 'mezz’ora dopo, se non è successo niente, niente da riscrivere')
  const conDeploy = async () => ({ deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-03T12:10:00Z')] } }, servizi: [] })
  const quarto = await aggiornaQuadri(cfg, { api, leggiDati: conDeploy, ora: ORA + 31 * 60_000, ultimi })
  assert.equal(quarto[0].azione, 'riscritto', 'un rilascio nuovo sì')
})

test('gli orari sono fissi e in ora di Roma: oggi, ieri, o la data', () => {
  const ora = Date.parse('2026-10-05T10:00:00Z') // 12:00 a Roma
  assert.equal(alle('2026-10-05T06:10:00Z', ora), 'at 08:10')
  assert.equal(alle('2026-10-04T16:30:00Z', ora), 'yesterday at 18:30')
  assert.equal(alle('2026-10-03T16:30:00Z', ora), 'on 03/10 at 18:30')
  assert.equal(alle('2026-10-04T22:30:00Z', ora), 'at 00:30', 'la mezzanotte è quella di Roma, non di Greenwich')
  assert.equal(alle(null, ora), '?')
})

test('allarmi: nel canale dei deploy solo i rilasci rotti, non i servizi giù', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-02T10:00:00Z'), b('api', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED')] } },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa' }), svc('web', 'production', { tag: 'ccccccc', overall: 'down', task: [0, 2] })],
  })
  assert.deepEqual(datiAllarmi(q, { ora: ORA }).rotti.map((r) => r.nome), ['api'], 'web è down: lo dice il watchdog')
})

// ── Celle del canvas e Slack List ─────────────────────────────────────────────────────────────────
//
// Un Slack finto che fa con i canvas quello che fa quello vero (visto in un canale di prova il 05/10/2026): il
// markdown diventa blocchi con un id ciascuno, ogni cella di tabella ha il suo paragrafo, l'HTML che
// si scarica ha quella forma, un `replace` con `section_id` cambia il solo blocco e tiene l'id, uno
// senza rifà tutto con id nuovi. E le List: righe, celle, pagine.
function slackFinto({ bot = 'UBOT', pagina = 100 } = {}) {
  let n = 0
  const nuovoId = () => `temp:C:${++n}`
  const canvas = new Map()
  const liste = new Map()
  const chiamate = []
  const mdInHtml = (md) =>
    String(md)
      .replace(/\\\|/g, '\u0000')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\[([^\]]*)\]\(([^)\s]*)\)/g, '<lnk href="$2">$1</lnk>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\u0000/g, '|')
  const blocchiDa = (titolo, md) => [
    { tipo: 'h1', id: nuovoId(), md: titolo },
    ...md.split('\n\n').map((parte) => {
      if (parte.startsWith('## ')) return { tipo: 'h2', id: nuovoId(), md: parte.slice(3) }
      if (parte.startsWith('|'))
        return {
          tipo: 'table',
          righe: parte
            .split('\n')
            .filter((l) => !/^\|-/.test(l))
            .map((l) => l.slice(2, -2).split(/ (?<!\\)\| /).map((c) => ({ id: nuovoId(), md: c }))),
        }
      return { tipo: 'p', id: nuovoId(), md: parte }
    }),
  ]
  const html = (blocchi) =>
    `<div class="quip-canvas-content">${blocchi
      .map((b) =>
        b.tipo === 'table'
          ? `<table>${b.righe.map((r) => `<tr>${r.map((c) => `<td><p id="${c.id}" class="line">${mdInHtml(c.md)}</p></td>`).join('')}</tr>`).join('')}</table>`
          : b.tipo === 'p'
            ? `<p id="${b.id}" class="line">${mdInHtml(b.md)}</p>`
            : `<${b.tipo} id="${b.id}">${mdInHtml(b.md)}</${b.tipo}>`,
      )
      .join('')}</div>`
  const trova = (blocchi, id) => blocchi.flatMap((b) => (b.tipo === 'table' ? b.righe.flat() : [b])).find((x) => x.id === id)
  const colonneDi = (schema) => schema.map((c, i) => ({ ...c, id: `Col${i}` }))
  const api = async (metodo, corpo) => {
    chiamate.push([metodo, corpo])
    if (metodo === 'auth.test') return { user_id: bot }
    if (metodo === 'conversations.info') return { channel: { properties: { tabs: [...canvas.values()].filter((c) => c.canale === corpo.channel).map((c) => ({ type: 'canvas', label: c.titolo, data: { file_id: c.id, shared_ts: c.ts } })) } } }
    if (metodo === 'conversations.canvases.create') {
      const id = `F${++n}`
      canvas.set(id, { id, canale: corpo.channel_id, titolo: corpo.title, ts: String(n), blocchi: blocchiDa(corpo.title, corpo.document_content.markdown) })
      return { canvas_id: id }
    }
    if (metodo === 'canvases.edit') {
      const c = canvas.get(corpo.canvas_id)
      const [m] = corpo.changes
      if (m.operation === 'rename') c.titolo = m.title_content.markdown
      else if (!m.section_id) c.blocchi = blocchiDa(c.titolo, m.document_content.markdown)
      else {
        const b = trova(c.blocchi, m.section_id)
        if (!b) throw new Error('slack canvases.edit: canvas_editing_failed')
        b.md = m.document_content.markdown
      }
      return {}
    }
    if (metodo === 'files.info') {
      if (canvas.has(corpo.file)) return { file: { id: corpo.file, title: canvas.get(corpo.file).titolo, url_private_download: `mem://${corpo.file}` } }
      const l = liste.get(corpo.file)
      return { file: { id: l.id, title: l.titolo, permalink: `https://x.slack.com/lists/T1/${l.id}`, list_metadata: { schema: l.schema } } }
    }
    if (metodo === 'files.list')
      return { files: [...liste.values()].filter((l) => l.user === corpo.user).map((l) => ({ id: l.id, title: l.titolo, created: l.creata, channels: l.canali, filetype: 'list' })) }
    if (metodo === 'slackLists.create') {
      const id = `FL${++n}`
      const schema = colonneDi(corpo.schema)
      liste.set(id, { id, titolo: corpo.name, user: bot, creata: n, canali: [], schema, righe: new Map() })
      return { list_id: id, list_metadata: { schema } }
    }
    if (metodo === 'slackLists.access.set') {
      liste.get(corpo.list_id).canali.push(...corpo.channel_ids)
      return {}
    }
    if (metodo === 'slackLists.access.delete') {
      const l = liste.get(corpo.list_id)
      l.canali = l.canali.filter((c) => !corpo.channel_ids.includes(c))
      return {}
    }
    if (metodo === 'slackLists.update') {
      liste.get(corpo.id).titolo = corpo.name
      return {}
    }
    const l = liste.get(corpo.list_id)
    const metti = (riga, cella) => riga.set(cella.column_id, cella)
    if (metodo === 'slackLists.items.create') {
      const id = `Rec${++n}`
      const riga = new Map()
      for (const f of corpo.initial_fields) metti(riga, f)
      l.righe.set(id, riga)
      return { item: { id } }
    }
    if (metodo === 'slackLists.items.update') {
      for (const c of corpo.cells) metti(l.righe.get(c.row_id), c)
      return {}
    }
    if (metodo === 'slackLists.items.delete') {
      l.righe.delete(corpo.id)
      return {}
    }
    if (metodo === 'slackLists.items.list') {
      // Come quella vera: testo in `text`, link in camelCase, pagine con un cursore.
      const tutte = [...l.righe.entries()].map(([id, riga]) => ({
        id,
        fields: [...riga.values()].map((c) => ({
          column_id: c.column_id,
          ...(c.rich_text ? { text: c.rich_text.flatMap((r) => r.elements.flatMap((s) => s.elements.map((e) => e.text))).join('') } : {}),
          ...(c.select ? { select: c.select } : {}),
          ...(c.link ? { link: c.link.map((x) => ({ originalUrl: x.original_url, displayName: x.display_name, displayAsUrl: false })) } : {}),
        })),
      }))
      const da = Number(corpo.cursor ?? 0)
      const fine = da + Math.min(pagina, corpo.limit ?? 100)
      return { items: tutte.slice(da, fine), response_metadata: { next_cursor: fine < tutte.length ? String(fine) : '' } }
    }
    throw new Error(`metodo non previsto: ${metodo}`)
  }
  const scarica = async (url) => html(canvas.get(url.replace('mem://', '')).blocchi)
  return { api, scarica, canvas, liste, chiamate, html }
}

// L'HTML vero di un canvas del quadro, preso da un canale di prova il 05/10/2026 e accorciato a due righe.
const HTML_VERO =
  '<div class="quip-canvas-content"><h1 id="temp:C:UAf7c">Prova quadro tutti</h1><h2 id="temp:C:UAfc9">Produzione</h2><p id="temp:C:UAfd7" class="line"><b>❌ 2 rotti · 🚀 10 rilasciati</b></p><table><tr><td><p id="temp:C:h1" class="line">Resource</p></td><td><p id="temp:C:h2" class="line">Status</p></td><td><p id="temp:C:h4" class="line">Details</p></td></tr><tr><td><p id="temp:C:a1" class="line"><lnk href="https://dg.example.com/deploy?account=production&amp;service=agentic-chat"><b>agentic-chat</b></lnk></p></td><td><p id="temp:C:a2" class="line">🚀 OK · oggi 10:40</p></td><td><p id="temp:C:a4" class="line"><lnk href="https://github.com/x/agentic-chat/commit/15ee8d1">15ee8d1</lnk> · rev 80 · <code>2/2</code> task</p></td></tr><tr><td><p id="temp:C:b1" class="line"><lnk href="https://dg.example.com/deploy?account=production&amp;service=IaC"><b>IaC</b></lnk></p></td><td><p id="temp:C:b2" class="line">🚀 OK · oggi 13:49</p></td><td><p id="temp:C:b4" class="line"><lnk href="https://github.com/x/aws-management/commit/3ec82ac">3ec82ac</lnk> · a | b &amp; c</p></td></tr></table><p id="temp:C:f1" class="line">Dadaguard: <lnk href="https://dg.example.com/deploy?account=production">Deploy PROD</lnk></p></div>'

test('l’HTML del canvas: titoli, paragrafi e tabelle, con l’id di ogni cella e il testo senza tag', () => {
  const b = leggiCanvasHtml(HTML_VERO)
  assert.deepEqual(b.map((x) => x.tipo), ['h1', 'h2', 'p', 'table', 'p'])
  assert.deepEqual(b[2], { tipo: 'p', id: 'temp:C:UAfd7', testo: '❌ 2 rotti · 🚀 10 rilasciati' })
  assert.deepEqual(b[3].righe[1].map((c) => c.id), ['temp:C:a1', 'temp:C:a2', 'temp:C:a4'])
  assert.deepEqual(b[3].righe[1].map((c) => c.testo), ['agentic-chat', '🚀 OK · oggi 10:40', '15ee8d1 · rev 80 · 2/2 task'])
  assert.equal(b[3].righe[2][2].testo, '3ec82ac · a | b & c', 'le entità tornano caratteri')
  assert.equal(testoPiatto('[**IaC**](https://x?a=1&b=2) · `abc` · a \\| b'), 'IaC · abc · a | b')
})

test('il piano delle celle: solo quelle cambiate, mai la prima colonna; forma diversa vuol dire riscrivere tutto', () => {
  const modello = {
    sezioni: [
      {
        titolo: 'Produzione',
        sintesi: '**❌ 2 rotti · 🚀 10 rilasciati**',
        righe: [
          ['[**agentic-chat**](https://dg.example.com/x)', '🚀 OK · oggi 10:40', '[15ee8d1](https://github.com/x/agentic-chat/commit/15ee8d1) · rev 80 · `2/2` task'],
          ['[**IaC**](https://dg.example.com/y)', '⏳ in corso · oggi 14:02', '[3ec82ac](https://github.com/x/aws-management/commit/3ec82ac) · a \\| b & c'],
        ],
        fondo: 'Dadaguard: [Deploy PROD](https://dg.example.com/deploy?account=production)',
      },
    ],
  }
  const blocchi = leggiCanvasHtml(HTML_VERO)
  assert.deepEqual(pianoCelle(modello, blocchi), [{ id: 'temp:C:b2', markdown: '⏳ in corso · oggi 14:02' }], 'una cella cambiata, una modifica; i link e il codice non contano')
  const giaUguale = structuredClone(modello)
  giaUguale.sezioni[0].righe[1][1] = '🚀 OK · oggi 13:49'
  assert.deepEqual(pianoCelle(giaUguale, blocchi), [], 'niente da fare')
  const sintesi = structuredClone(giaUguale)
  sintesi.sezioni[0].sintesi = '**✅ niente di rotto**'
  assert.deepEqual(pianoCelle(sintesi, blocchi), [{ id: 'temp:C:UAfd7', markdown: '**✅ niente di rotto**' }], 'la sintesi si riscrive per id come una cella')

  const nuova = structuredClone(giaUguale)
  nuova.sezioni[0].righe.splice(1, 0, ['**backend**', '🚀 OK', 'n/d', 'n/d'])
  assert.equal(pianoCelle(nuova, blocchi), null, 'una risorsa nuova: le righe non tornano')
  const rinominata = structuredClone(giaUguale)
  rinominata.sezioni[0].righe[1][0] = '**IaC-2**'
  assert.equal(pianoCelle(rinominata, blocchi), null, 'la prima colonna non si riscrive: se il nome non torna, si rifà tutto')
  const senzaFondo = structuredClone(giaUguale)
  senzaFondo.sezioni[0].fondo = null
  assert.equal(pianoCelle(senzaFondo, blocchi), null, 'un paragrafo in più o in meno è un’altra forma')
  const tre = structuredClone(giaUguale)
  tre.sezioni[0].righe = tre.sezioni[0].righe.map((r) => r.slice(0, 2))
  assert.equal(pianoCelle(tre, blocchi), null, 'colonne diverse: altra forma')
})

test('il giro: un cambio riscrive le sole celle cambiate, per id; una risorsa nuova riscrive tutto', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_LISTE: '0' })
  const servizi = [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-02T10:00:00Z' }), svc('web', 'production', { tag: 'ccccccc', da: '2026-09-01T00:00:00Z' })]
  const dati = (builds, extra = []) => async () => ({ deploys: { production: { builds } }, servizi: [...servizi, ...extra] })
  const fermi = [b('api', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/x/api', number: 10 })]
  const ultimi = new Map()
  const giro = (leggiDati, ora = ORA) => aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati, ora, ultimi })
  const primo = await giro(dati(fermi))
  assert.deepEqual(primo.map((e) => `${e.ambiente}:${e.azione}`), ['produzione:creato', 'cron:creato'])
  const fp = primo[0].canvas
  const idPrima = leggiCanvasHtml(s.html(s.canvas.get(fp).blocchi))

  s.chiamate.length = 0
  const conBuild = [...fermi, b('api', 'bbbbbbb', '2026-10-03T11:50:00Z', 'IN_PROGRESS', { repo: 'https://github.com/x/api', number: 11, phase: 'BUILD' })]
  const secondo = await giro(dati(conBuild))
  assert.equal(secondo[0].azione, 'celle')
  const edit = s.chiamate.filter(([m]) => m === 'canvases.edit').map(([, c]) => c.changes[0])
  assert.ok(edit.length >= 2 && edit.every((m) => m.section_id && m.operation === 'replace'), 'solo replace per id: niente riscrittura intera, quindi niente sdoppio')
  assert.ok(edit.some((m) => m.document_content.markdown === '⏳ running · today 13:50'), 'lo stato della riga di api')
  assert.ok(edit.some((m) => /^\*\*⏳ 1 in progress/.test(m.document_content.markdown)), 'e la sintesi, per id anche lei')
  const tabella = leggiCanvasHtml(s.html(s.canvas.get(fp).blocchi)).find((x) => x.tipo === 'table')
  assert.deepEqual(tabella.righe.map((r) => r[0].testo), ['Resource', 'api', 'web'], 'le righe restano dov’erano')
  assert.deepEqual(tabella.righe.flat().map((c) => c.id), idPrima.find((x) => x.tipo === 'table').righe.flat().map((c) => c.id), 'e con gli stessi id')
  assert.equal(tabella.righe[1][2].testo, 'aaaaaaa · build #11 · to bbbbbbb', 'quello che gira, poi la build e dove va')

  s.chiamate.length = 0
  const terzo = await giro(dati(conBuild))
  assert.deepEqual(terzo.map((e) => e.azione), ['invariato', 'invariato'])
  assert.equal(s.chiamate.filter(([m]) => m === 'files.info' || m === 'canvases.edit').length, 0, 'niente di cambiato: non si rilegge nemmeno il canvas')

  s.chiamate.length = 0
  const quarto = await giro(dati(conBuild, [svc('nuovo', 'production', { tag: 'ddddddd', da: '2026-10-03T11:00:00Z' })]))
  assert.equal(quarto[0].azione, 'riscritto', 'una risorsa nuova cambia le righe: si riscrive tutto, e lì lo sdoppio si accetta')
  const intero = s.chiamate.filter(([m]) => m === 'canvases.edit')
  assert.equal(intero.length, 1)
  assert.equal(intero[0][1].changes[0].section_id, undefined)
  assert.deepEqual(leggiCanvasHtml(s.html(s.canvas.get(fp).blocchi)).find((x) => x.tipo === 'table').righe.map((r) => r[0].testo), ['Resource', 'api', 'nuovo', 'web'])
})

test('il giro: al massimo MAX_MODIFICHE_GIRO celle, il resto al giro dopo rileggendo il canvas', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_LISTE: '0' })
  const nomi = ['a', 'b', 'c', 'd']
  const leggi = (da) => async () => ({ deploys: LETTE_PROD, servizi: nomi.map((n) => svc(n, 'production', { tag: 'aaaaaaa', da })) })
  const ultimi = new Map()
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: leggi('2026-09-01T00:00:00Z'), ora: ORA, ultimi })
  // Quattro rilasci insieme: quattro celle di stato più la sintesi.
  const giro = () => aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: leggi('2026-10-03T11:00:00Z'), ora: ORA, ultimi, maxModifiche: 3 })
  const primo = await giro()
  assert.deepEqual([primo[0].azione, primo[0].celle, primo[0].restano], ['celle', 3, 2])
  const secondo = await giro()
  assert.deepEqual([secondo[0].azione, secondo[0].celle, secondo[0].restano], ['celle', 2, 0])
  s.chiamate.length = 0
  assert.equal((await giro())[0].azione, 'invariato')
  assert.equal(s.chiamate.filter(([m]) => m === 'files.info').length, 0)
  assert.equal(MAX_MODIFICHE_GIRO, 10, '10 ogni 15 secondi resta sotto le ~50 modifiche al minuto di Slack')
})

test('gli stati delle righe: deploy avviato, fallito, OK, invariato; l’IaC dice apply', () => {
  const q = quadroAmbiente('produzione', {
    deploys: {
      production: {
        builds: [
          b('api', 'aaaaaaa', '2026-10-02T10:00:00Z'),
          b('api', 'bbbbbbb', '2026-10-03T11:30:00Z', 'FAILED', { number: 12, failPhase: 'BUILD' }),
          b('web', 'ccccccc', '2026-10-03T11:40:00Z', 'IN_PROGRESS', { number: 7 }),
          b('infra-iac-apply', 'ddddddd', '2026-10-03T09:00:00Z', 'SUCCEEDED', { iac: true, number: 93, durationMs: 300_000 }),
        ],
      },
    },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa' }), svc('web', 'production', { tag: 'eeeeeee', da: '2026-10-01T10:00:00Z' })],
  })
  const righe = righeTabella(q, { ora: ORA })
  assert.deepEqual(righe.map((r) => `${r.nome}:${r.stato}`), ['api:deploy_fallito', 'IaC:deploy_ok', 'web:deploy_avviato'], 'IaC fra api e web: l’ordine non bada alle maiuscole')
  assert.equal(righe[0].celle[1], '❌ failed · today 13:30')
  assert.equal(righe[0].celle[2], '`aaaaaaa` · build #12 · in BUILD', 'quello che gira ancora, poi la build failed')
  assert.equal(righe[1].celle[1], '🚀 OK · today 11:00')
  assert.equal(righe[2].celle[1], '⏳ running · today 13:40')
  assert.equal(righe[2].celle[2], '`eeeeeee` · build #7 · to `ccccccc`', 'la versione è quello che gira, non quello che sta partendo')
  assert.equal(quandoBreve('2026-10-02T20:05:00Z', ORA), 'yesterday 22:05')
  assert.equal(quandoBreve('2026-09-30T20:05:00Z', ORA), '30/09 22:05')
  assert.equal(quandoBreve(null, ORA), null)
  assert.deepEqual(Object.keys(STATI), ['test_avviati', 'test_falliti', 'deploy_avviato', 'deploy_ok', 'deploy_fallito', 'giu', 'indietro', 'invariato'])
})

test('lo stato dei test è predisposto: vale solo se più recente dell’ultimo cambio e la riga è ferma', () => {
  const ok = { stato: 'deploy_ok', quando: '2026-10-03T10:00:00Z', quandoTesto: 'today 12:00', dettagli: ['rev 3'] }
  const avviati = conTest(ok, { stato: 'in_corso', da: '2026-10-03T11:00:00Z', url: 'https://github.com/x/api/actions/runs/1' }, { ora: ORA })
  assert.equal(avviati.stato, 'test_avviati')
  assert.equal(avviati.quandoTesto, 'today 13:00')
  assert.equal(avviati.dettagli[0], '[run](https://github.com/x/api/actions/runs/1)')
  assert.equal(conTest(ok, { stato: 'fallito', da: '2026-10-03T11:00:00Z' }, { ora: ORA }).stato, 'test_falliti')
  const migr = conTest(ok, { stato: 'fallito', da: '2026-10-03T11:00:00Z', url: 'https://github.com/x/api/actions/runs/1/job/2', causa: 'migration', file: '20261016_00_x.sql' }, { ora: ORA })
  assert.equal(migr.stato, 'test_falliti', 'lo stato resta una scelta fissa della List')
  assert.deepEqual(migr.dettagli, ['[migration](https://github.com/x/api/actions/runs/1/job/2)', '`20261016_00_x.sql`'], 'il dettaglio dice migration e il file, col link al job')
  assert.equal(conTest(ok, { stato: 'fallito', da: '2026-10-03T09:00:00Z' }, { ora: ORA }), ok, 'un test più vecchio del rilascio non lo racconta')
  const inCorso = { ...ok, stato: 'deploy_avviato' }
  assert.equal(conTest(inCorso, { stato: 'in_corso', da: '2026-10-03T11:00:00Z' }, { ora: ORA }), inCorso, 'un deploy in corso dice di più')
  assert.equal(conTest(ok, null), ok, 'oggi nessuno li riempie: la riga resta com’è')
  const q = quadroAmbiente('produzione', { deploys: LETTE_PROD, servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-03T10:00:00Z' })] })
  q.app[0].test = { stato: 'fallito', da: '2026-10-03T11:30:00Z' }
  assert.equal(righeTabella(q, { ora: ORA })[0].celle[1], '❌ tests failed · today 13:30', 'la riga lo mostra quando la risorsa lo porta')
})

const LISTA_CFG = { DADAGUARD_QUADRO_CANALI: 'produzione=CP' }
const listaDati = (servizi) => async () => ({ deploys: LETTE_PROD, servizi })
const SERVIZI_LISTA = [
  svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-03T10:00:00Z' }),
  svc('web', 'production', { tag: 'ccccccc', da: '2026-09-01T00:00:00Z' }),
  lam('acme-production-cron-report', 'production', '2026-10-03T07:00:00Z', 'dev'),
]
// La List dello Slack finto col titolo dato, e le sue righe come si leggono: per colonna, il testo, la
// scelta o l'indirizzo del link.
const listaDi = (s, titolo) => [...s.liste.values()].find((l) => l.titolo === titolo)
const testoCella = (f) => f?.select?.[0] ?? f?.link?.[0]?.original_url ?? f?.rich_text?.flatMap((r) => r.elements.flatMap((x) => x.elements.map((e) => e.text))).join('') ?? null
const righeDi = (l) => [...l.righe.values()].map((riga) => Object.fromEntries(SCHEMA_LISTA.map((c, i) => [c.key, testoCella(riga.get(`Col${i}`))])))
const corte = (l) => righeDi(l).map((r) => `${r.risorsa}|${r.ambiente}|${r.tipo}`)

// Un ambiente per tipo di risorsa, in due ambienti con due canali: le List sono per area.
const AREE_CFG = { DADAGUARD_QUADRO_CANALI: 'produzione=CP,staging=CS', DADAGUARD_QUADRO_SQUADRE: 'data=scraper-image', DADAGUARD_PUBLIC_URL: URL }
const datiAree = async () => ({
  deploys: {
    production: {
      builds: [
        b('sito', 'ccccccc', '2026-10-03T08:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/sito', number: 4 }),
        b('IaC', 'ddddddd', '2026-10-03T09:00:00Z', 'SUCCEEDED', { iac: true, repo: 'https://github.com/acme/infra', number: 90 }),
      ],
    },
    staging: { builds: [] },
  },
  servizi: [
    svc('acme-production-api', 'production', { tag: 'aaaaaaa', repo: 'api', da: '2026-10-03T10:00:00Z' }),
    svc('acme-staging-api', 'staging', { tag: 'bbbbbbb', repo: 'api', da: '2026-10-03T11:00:00Z' }),
    svc('acme-production-orch', 'production', { tag: '3.6.26', repo: 'orch', da: '2026-09-20T10:00:00Z' }),
    svc('acme-production-cron-backup', 'production', { type: 'ecs-scheduled', tag: 'fffffff', repo: 'backup', da: '2026-09-02T00:00:00Z' }),
    svc('acme-production-tenders', 'production', { tag: 'e4ce302', repo: 'scraper-image', da: '2026-10-03T09:30:00Z' }),
    lam('acme-production-cron-report', 'production', '2026-10-03T07:00:00Z', 'dev'),
    lam('acme-staging-cron-report', 'staging', '2026-10-03T07:30:00Z', 'dev'),
    lam('acme-production-notifier', 'production', null, null),
  ],
})

test('le List: una per area come le schede, con tutti e due gli ambienti dentro, Ambiente e Tipo da filtrare, niente segnalibro', async () => {
  const s = slackFinto()
  const cfg = quadroConfig(AREE_CFG)
  const liste = nuovaMemoriaListe()
  const esiti = await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: datiAree, ora: ORA, liste })
  assert.deepEqual(
    esiti.filter((e) => e.ambiente.startsWith('lista-')).map((e) => `${e.ambiente}:${e.azione}`),
    ['lista-prodotto:creata', 'lista-cron:creata', 'lista-data:creata'],
  )
  const crea = s.chiamate.filter(([m]) => m === 'slackLists.create').map(([, c]) => c)
  assert.deepEqual(crea.map((c) => c.name), ['Deploy list PRODUCT', 'Deploy list CRON', 'Deploy list DATA'])
  const schema = crea[0].schema
  assert.deepEqual(schema.map((c) => c.name), ['Resource', 'Environment', 'Type', 'Status', 'When', 'Details'], 'poche colonne, perché la List stia nello schermo')
  assert.deepEqual(schema.map((c) => c.type), ['text', 'select', 'select', 'select', 'text', 'text'], 'niente colonne di tipo link')
  assert.deepEqual(schema[1].options.choices.map((c) => c.value), ['produzione', 'staging'])
  assert.deepEqual(schema[2].options.choices.map((c) => `${c.value}:${c.label}`), ['servizio:service', 'cron_ecs:ECS cron', 'lambda:Lambda', 'esterno:external component', 'statico:site/static', 'iac:IaC'])
  assert.deepEqual(schema[3].options.choices.map((c) => c.value), Object.keys(STATI))
  assert.equal(schema[3].options.choices[3].label, '🚀 OK')
  // Nel canale del primo ambiente, e in sola lettura per i canali di tutti e due.
  assert.deepEqual(s.chiamate.filter(([m]) => m === 'slackLists.access.set').map(([, c]) => c.channel_ids), [['CP', 'CS'], ['CP', 'CS'], ['CP', 'CS']])
  assert.equal(s.chiamate.filter(([m]) => m === 'bookmarks.add').length, 0, 'niente segnalibri: i link stanno in fondo ai canvas')

  assert.deepEqual(corte(listaDi(s, 'Deploy list PRODUCT')), [
    'api|produzione|servizio',
    'api|staging|servizio',
    'IaC|produzione|iac',
    'notifier|produzione|lambda',
    'orch|produzione|esterno',
    'sito|produzione|statico',
  ])
  assert.deepEqual(corte(listaDi(s, 'Deploy list CRON')), ['backup|produzione|cron_ecs', 'report|produzione|lambda', 'report|staging|lambda'])
  assert.deepEqual(corte(listaDi(s, 'Deploy list DATA')), ['tenders|produzione|servizio'])

  const riga = (titolo, nome, amb = 'produzione') => righeDi(listaDi(s, titolo)).find((r) => r.risorsa === nome && r.ambiente === amb)
  assert.deepEqual(riga('Deploy list PRODUCT', 'notifier'), {
    risorsa: 'notifier',
    ambiente: 'produzione',
    tipo: 'lambda',
    stato: 'invariato',
    quando: 'n/a',
    dettagli: 'date not read',
  }, 'nelle celle di testo senza valore n/a, non il vuoto, e senza versione i Dettagli non la nominano')
  const notifier = [...listaDi(s, 'Deploy list PRODUCT').righe.values()].map((r) => r.get('Col0')).find((c) => testoCella(c) === 'notifier')
  assert.equal(notifier.rich_text[0].elements[0].elements[0].url, `${URL}/servizi?account=production&q=notifier`, 'il nome porta a Dadaguard')
  assert.equal(riga('Deploy list PRODUCT', 'orch').dettagli.split(' · ')[0], '3.6.26', 'la versione di un external component apre i Dettagli')
  assert.equal(riga('Deploy list PRODUCT', 'sito').dettagli.split(' · ')[0], 'ccccccc')
  assert.equal(riga('Deploy list PRODUCT', 'api', 'staging').dettagli.split(' · ')[0], 'bbbbbbb')

  s.chiamate.length = 0
  const secondo = await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: datiAree, ora: ORA, liste })
  assert.deepEqual(secondo.filter((e) => e.ambiente.startsWith('lista-')).map((e) => e.azione), ['invariato', 'invariato', 'invariato'])
  assert.equal(s.chiamate.filter(([m]) => m.startsWith('slackLists') || m === 'files.list' || m === 'auth.test').length, 0, 'niente di cambiato, nessuna chiamata')
})

test('le List: le righe nuove hanno un tetto per giro in tutte le List insieme, e quello che avanza va al giro dopo', async () => {
  const s = slackFinto()
  const cfg = quadroConfig(AREE_CFG)
  const liste = nuovaMemoriaListe()
  const giro = () => aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: datiAree, ora: ORA, liste, maxRigheNuove: 4 })
  const primo = (await giro()).filter((e) => e.ambiente.startsWith('lista-'))
  assert.deepEqual(primo.map((e) => `${e.ambiente}:${e.nuove}+${e.restano}`), ['lista-prodotto:4+2', 'lista-cron:0+3', 'lista-data:0+1'])
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.items.create').length, 4)
  const secondo = (await giro()).filter((e) => e.ambiente.startsWith('lista-'))
  assert.deepEqual(secondo.map((e) => `${e.ambiente}:${e.nuove}+${e.restano}`), ['lista-prodotto:2+0', 'lista-cron:2+1', 'lista-data:0+1'])
  await giro()
  assert.equal([...s.liste.values()].reduce((n, l) => n + l.righe.size, 0), 10, 'al terzo giro ci sono tutte, una volta sola')
})

test('la List: un cambio è UNA chiamata con le sole celle cambiate; una risorsa sparita si toglie', async () => {
  const s = slackFinto()
  const cfg = quadroConfig(LISTA_CFG)
  const liste = nuovaMemoriaListe()
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste })
  s.chiamate.length = 0
  const conRilascio = [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-03T10:00:00Z' }), svc('web', 'production', { tag: 'fffffff', da: '2026-10-03T11:45:00Z' }), SERVIZI_LISTA[2]]
  const e = (await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(conRilascio), ora: ORA, liste })).find((x) => x.ambiente === 'lista-prodotto')
  assert.equal(e.azione, 'aggiornata')
  const update = s.chiamate.filter(([m]) => m === 'slackLists.items.update')
  assert.equal(update.length, 1)
  assert.deepEqual(update[0][1].cells.map((c) => c.column_id).sort(), ['Col3', 'Col4', 'Col5'], 'stato, quando e dettagli (con la versione) di web')
  assert.deepEqual(update[0][1].cells.find((c) => c.column_id === 'Col3').select, ['deploy_ok'])

  s.chiamate.length = 0
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(conRilascio.slice(0, 2)), ora: ORA, liste })
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.items.delete').length, 1, 'il cron non c’è più: la sua riga si toglie')
  assert.equal(listaDi(s, 'Deploy list CRON').righe.size, 0)
  assert.equal(listaDi(s, 'Deploy list PRODUCT').righe.size, 2)
  s.chiamate.length = 0
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati([]), ora: ORA, liste })
  assert.equal(s.chiamate.filter(([m]) => m.startsWith('slackLists')).length, 0, 'un ambiente vuoto è una lettura andata male: non si cancella niente')
})

test('la List dopo un riavvio: si ritrova dal titolo e dal canale, righe rilette per ambiente e nome, niente doppioni', async () => {
  const s = slackFinto({ pagina: 2 })
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP,staging=CP' })
  const dati = async () => ({ deploys: { ...LETTE_PROD, ...LETTE_STG }, servizi: [...SERVIZI_LISTA, svc('api', 'staging', { tag: 'bbbbbbb', da: '2026-10-03T11:00:00Z' })] })
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: dati, ora: ORA, liste: nuovaMemoriaListe() })
  const nostra = listaDi(s, 'Deploy list PRODUCT').id
  // Una List con lo stesso titolo ma in un altro canale (una prova in un altro canale): non è questa.
  const altra = await s.api('slackLists.create', { name: 'Deploy list PRODUCT', schema: SCHEMA_LISTA })
  await s.api('slackLists.access.set', { list_id: altra.list_id, access_level: 'read', channel_ids: ['CPROVA'] })

  s.chiamate.length = 0
  const dopo = nuovaMemoriaListe() // Dadaguard riavviato: memoria vuota
  const e = (await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: dati, ora: ORA, liste: dopo })).find((x) => x.ambiente === 'lista-prodotto')
  assert.equal(e.azione, 'invariato', 'ritrovata, e già allineata')
  assert.equal(e.lista, nostra)
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.create' || m === 'slackLists.items.create').length, 0, 'nessuna List e nessuna riga nuova')
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.items.list').length, 3, 'tre righe su pagine da due in PRODOTTO, una in CRON: si seguono le pagine')
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.items.update').length, 0, 'le firme rilette tornano con quelle calcolate')
  assert.deepEqual([...dopo.aree.get('prodotto').righe.keys()].sort(), ['produzione|api', 'produzione|web', 'staging|api'], 'la stessa risorsa in due ambienti sono due righe')

  // Una riga doppia (un giro morto fra la creazione e la memoria) si toglie al ritrovamento.
  const righe = s.liste.get(nostra).righe
  righe.set('RecDoppia', new Map(righe.get([...righe.keys()][0])))
  s.chiamate.length = 0
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: dati, ora: ORA, liste: nuovaMemoriaListe() })
  assert.deepEqual(s.chiamate.filter(([m]) => m === 'slackLists.items.delete').map(([, c]) => c.id), ['RecDoppia'])
})

test('senza canvas (DADAGUARD_QUADRO_CANVAS=0): restano le List e gli allarmi degli ambienti, nessun canvas', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ ...LISTA_CFG, DADAGUARD_QUADRO_CANVAS: '0' })
  const esiti = await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste: nuovaMemoriaListe() })
  assert.equal(s.chiamate.filter(([m]) => m.startsWith('canvases.') || m === 'conversations.canvases.create' || m === 'conversations.info').length, 0, 'il canale non si legge e nessun canvas si scrive')
  assert.ok(listaDi(s, 'Deploy list PRODUCT'), 'la List c’è')
  const prod = esiti.find((e) => e.ambiente === 'produzione')
  assert.equal(prod.azione, 'spento')
  assert.ok(prod.allarmi, 'gli allarmi del canale non dipendono dal canvas')
  assert.equal(esiti.find((e) => e.ambiente === 'cron'), undefined, 'le schede trasversali senza canvas non hanno niente da dire')
})

test('la List: un errore la fa ritrovare al giro dopo, e la guardia la chiama per nome', async () => {
  const s = slackFinto()
  const cfg = quadroConfig(LISTA_CFG)
  const liste = nuovaMemoriaListe()
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste })
  const rotta = async (m, c) => {
    if (m === 'slackLists.items.update') throw new Error('slack slackLists.items.update: list_not_found')
    return s.api(m, c)
  }
  const cambiati = [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-03T11:55:00Z' }), ...SERVIZI_LISTA.slice(1)]
  const e = (await aggiornaQuadri(cfg, { api: rotta, scarica: s.scarica, leggiDati: listaDati(cambiati), ora: ORA, liste })).find((x) => x.ambiente === 'lista-prodotto')
  assert.equal(e.azione, 'errore')
  assert.equal(liste.aree.has('prodotto'), false, 'la memoria si butta: al giro dopo si riparte dal ritrovarla')
  assert.equal(liste.aree.has('cron'), true, 'quella delle altre aree no')
  s.chiamate.length = 0
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(cambiati), ora: ORA, liste })
  assert.equal(s.chiamate.filter(([m]) => m === 'files.list').length, 1)
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.items.update').length, 1, 'e la cella rimasta indietro si scrive')
  assert.match(testoAvviso({ ambiente: 'lista-cron', tipo: 'fermo', fermoDa: ORA - 11 * 60_000, errore: 'x' }, { ora: ORA }), /\[LIST CRON\] STOPPED · the List has not updated for 11 min/)
  assert.equal(quadroConfig({ DADAGUARD_QUADRO_LISTE: '0' }).liste, false)
  assert.equal(quadroConfig({}).liste, true)
})

test('lo stato dei test da GitHub sulle righe: 🧪 sul repository della build, e un deploy più recente vince', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_LISTE: '0' })
  const leggiDati = async () => ({
    deploys: {
      production: {
        builds: [
          b('api', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/api.git' }),
          b('web', 'ccccccc', '2026-10-03T11:45:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/web' }),
        ],
      },
    },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-02T10:05:00Z' }), svc('web', 'production', { tag: 'ccccccc', da: '2026-10-03T11:50:00Z' })],
  })
  const chiesti = []
  const github = {
    org: null,
    leggi: async (repos) => {
      chiesti.push(repos.map((r) => `${r.owner}/${r.repo}`))
      return new Map([
        ['produzione|acme/api', { stato: 'in_corso', da: '2026-10-03T11:50:00Z', url: 'https://github.com/acme/api/actions/runs/9' }],
        ['produzione|acme/web', { stato: 'fallito', da: '2026-10-03T11:40:00Z', url: 'https://github.com/acme/web/actions/runs/8' }],
      ])
    },
  }
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati, ora: ORA, github })
  assert.deepEqual(chiesti, [['acme/api', 'acme/web']], 'i repository vengono dalle build delle righe')
  const righe = leggiCanvasHtml(s.html([...s.canvas.values()].find((c) => c.titolo === 'Deploy board PRODUCTION').blocchi)).find((x) => x.tipo === 'table').righe
  assert.equal(righe[1][1].testo, '🧪 tests · today 13:50')
  assert.equal(righe[1][2].testo, 'aaaaaaa · run · 1/1 tasks')
  assert.equal(righe[2][1].testo, '🚀 OK · today 13:50', 'i test falliti sono delle 13:40, il rilascio delle 13:50: vince il più recente')
})

// ── Titoli senza emoji, List visibile e leggibile ─────────────────────────────────────────────────

test('i titoli di prima, con l’emoji o col suo codice, sono gli stessi di adesso', () => {
  assert.equal(stessoTitolo(':large_red_square: Quadro deploy PRODUZIONE', 'Deploy board PRODUCTION'), true, 'l’etichetta della scheda di prima')
  assert.equal(stessoTitolo('🟨 Quadro deploy STAGING', 'Deploy board STAGING'), true)
  assert.equal(stessoTitolo(':alarm_clock: Quadro deploy CRON', 'Deploy board CRON'), true)
  assert.equal(stessoTitolo('📊 Quadro deploy DATA', 'Deploy board DATA'), true)
  assert.equal(stessoTitolo('Deploy board PRODUCTION', 'Deploy board PRODUCTION'), true)
  // I titoli in italiano di prima del 23/10/2026: l'etichetta della scheda non segue il rename.
  assert.equal(stessoTitolo('Quadro deploy PRODUZIONE', 'Deploy board PRODUCTION'), true)
  assert.equal(stessoTitolo('Quadro deploy STAGING', 'Deploy board STAGING'), true)
  assert.equal(stessoTitolo('Lista deploy PRODOTTO', 'Deploy list PRODUCT'), true)
  assert.equal(stessoTitolo('Lista deploy DATA', 'Deploy list DATA'), true)
  assert.equal(stessoTitolo('Corse cron TUTTI', 'Cron runs ALL'), true)
  assert.equal(stessoTitolo('Lista corse cron DATA', 'Cron runs list DATA'), true)
  assert.equal(stessoTitolo('Quadro deploy PRODUZIONE', 'Deploy board STAGING'), false)
  assert.equal(stessoTitolo('Corse cron DATA', 'Cron runs list DATA'), false)
  assert.equal(stessoTitolo('Deploy board PRODUCTION, appunti', 'Deploy board PRODUCTION'), false)
  assert.equal(stessoTitolo('Deploy board STAGING', 'Deploy board PRODUCTION'), false)
  assert.equal(stessoTitolo('', ''), false)
  assert.doesNotMatch(Object.values(AMBIENTI).map((a) => `${a.titolo} ${a.sezione}`).join(' ') + TITOLO_CRON, /\p{Extended_Pictographic}/u, 'niente emoji nei titoli')
})

test('un canvas col titolo di prima si rinomina sul posto, una volta, e la sezione nuova lo riscrive una volta', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_LISTE: '0' })
  const leggiDati = async () => ({ deploys: LETTE_PROD, servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-09-01T00:00:00Z' })] })
  // Com'era prima del cambio: titolo con l'emoji, sezione con l'emoji.
  const vecchio = await s.api('conversations.canvases.create', {
    channel_id: 'CP',
    title: ':large_red_square: Quadro deploy PRODUZIONE',
    document_content: { type: 'markdown', markdown: '## 🟥 Produzione\n\n**✅ niente di rotto**\n\n| Risorsa | Stato | Versione | Dettagli |\n|---|---|---|---|\n| **api** | ➖ invariato | `aaaaaaa` | n/d |' },
  })
  s.chiamate.length = 0
  const ultimi = new Map()
  const primo = await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati, ora: ORA, ultimi })
  assert.equal(primo[0].canvas, vecchio.canvas_id, 'lo stesso canvas, non uno nuovo')
  assert.equal(primo[0].azione, 'riscritto', 'la sezione senza emoji è un’altra forma: una riscrittura intera, una volta')
  assert.deepEqual(s.chiamate.filter(([m]) => m === 'conversations.canvases.create').map(([, c]) => c.title), ['Deploy board CRON'], 'si crea solo quello che non c’era')
  const rinomine = s.chiamate.filter(([m, c]) => m === 'canvases.edit' && c.changes[0].operation === 'rename')
  assert.deepEqual(rinomine.map(([, c]) => c.changes[0].title_content), [{ type: 'markdown', markdown: 'Deploy board PRODUCTION' }])
  s.chiamate.length = 0
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati, ora: ORA, ultimi })
  assert.equal(s.chiamate.filter(([m]) => m === 'files.info' || m === 'canvases.edit').length, 0, 'al giro dopo niente da rinominare né da riscrivere')
})

test('le List per ambiente di prima non si toccano; una List dell’area senza le colonne nuove non si adotta', async () => {
  const s = slackFinto()
  // Lo schema fino al 06/10/2026: senza Ambiente e Tipo.
  const vecchio = SCHEMA_LISTA.filter((c) => c.key !== 'ambiente' && c.key !== 'tipo')
  const perAmbiente = await s.api('slackLists.create', { name: 'Deploy list PRODUZIONE', schema: vecchio })
  await s.api('slackLists.access.set', { list_id: perAmbiente.list_id, channel_ids: ['CP'] })
  const cronVecchia = await s.api('slackLists.create', { name: 'Deploy list CRON', schema: vecchio })
  await s.api('slackLists.access.set', { list_id: cronVecchia.list_id, channel_ids: ['CP'] })
  s.chiamate.length = 0
  const avvisi = []
  const warn = log.warn
  log.warn = (m) => avvisi.push(m)
  try {
    await aggiornaQuadri(quadroConfig(LISTA_CFG), { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste: nuovaMemoriaListe() })
  } finally {
    log.warn = warn
  }
  assert.equal(s.chiamate.filter(([, c]) => c?.list_id === perAmbiente.list_id || c?.id === perAmbiente.list_id || c?.file === perAmbiente.list_id).length, 0, 'la List per ambiente la cancella una persona, il quadro non la tocca')
  assert.deepEqual(s.chiamate.filter(([m]) => m === 'slackLists.create').map(([, c]) => c.name), ['Deploy list PRODUCT', 'Deploy list CRON'], 'la CRON senza colonne nuove non si adotta')
  assert.equal(avvisi.filter((m) => /colonne attese/.test(m)).length, 1)
  assert.equal(s.liste.get(cronVecchia.list_id).righe.size, 0, 'e non ci si scrive')
})

test('una List con le colonne ritirate si mette da parte e se ne crea una nuova, una volta sola', async () => {
  const s = slackFinto()
  const vecchio = [...SCHEMA_LISTA, { key: 'versione', name: 'Version', type: 'text' }, { key: 'dadaguard', name: 'Dadaguard', type: 'link' }]
  const l = await s.api('slackLists.create', { name: 'Deploy list PRODUCT', schema: vecchio })
  await s.api('slackLists.access.set', { list_id: l.list_id, channel_ids: ['CP'] })
  const avvisi = []
  const warn = log.warn
  log.warn = (m) => avvisi.push(m)
  try {
    await aggiornaQuadri(quadroConfig(LISTA_CFG), { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste: nuovaMemoriaListe() })
    s.chiamate.length = 0
    await aggiornaQuadri(quadroConfig(LISTA_CFG), { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste: nuovaMemoriaListe() })
  } finally {
    log.warn = warn
  }
  const vecchia = s.liste.get(l.list_id)
  assert.equal(vecchia.titolo, 'Deploy list PRODUCT (old)')
  assert.deepEqual(vecchia.canali, [], 'non è più nel canale')
  assert.equal(vecchia.righe.size, 0, 'e non ci si scrive')
  const nuove = [...s.liste.values()].filter((x) => x.titolo === 'Deploy list PRODUCT')
  assert.equal(nuove.length, 1)
  assert.deepEqual(nuove[0].canali, ['CP'])
  assert.equal(s.chiamate.filter(([m]) => m === 'slackLists.create').length, 0, 'dopo un riavvio la nuova si ritrova, non se ne crea un’altra')
  assert.equal(avvisi.filter((m) => /colonne ritirate/.test(m)).length, 1)
})

test('una List dell’area col titolo di prima si rinomina sul posto, e uno schema con altre etichette si usa e si dice', async () => {
  const s = slackFinto()
  const diverso = SCHEMA_LISTA.map((c) => (c.key === 'stato' ? { ...c, options: { ...c.options, choices: c.options.choices.map((x) => ({ ...x, label: `x ${x.value}` })) } } : c))
  assert.equal(listaVecchia(diverso.map((c, i) => ({ ...c, id: `C${i}` }))), true)
  assert.equal(listaVecchia(SCHEMA_LISTA.map((c, i) => ({ ...c, id: `C${i}` }))), false)
  const l = await s.api('slackLists.create', { name: ':clipboard: Lista deploy PRODOTTO', schema: diverso })
  await s.api('slackLists.access.set', { list_id: l.list_id, channel_ids: ['CP'] })
  s.chiamate.length = 0
  const avvisi = []
  const warn = log.warn
  log.warn = (m) => avvisi.push(m)
  try {
    await aggiornaQuadri(quadroConfig(LISTA_CFG), { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste: nuovaMemoriaListe() })
  } finally {
    log.warn = warn
  }
  assert.deepEqual(s.chiamate.filter(([m]) => m === 'slackLists.create').map(([, c]) => c.name), ['Deploy list CRON'], 'la PRODOTTO non se ne crea un’altra')
  assert.deepEqual(s.chiamate.find(([m]) => m === 'slackLists.update')[1], { id: l.list_id, name: 'Deploy list PRODUCT' })
  assert.equal(avvisi.filter((m) => /schema di prima/.test(m)).length, 1)
  assert.equal(s.liste.get(l.list_id).righe.size, 2)
})

test('le celle della List: Versione è un testo col link dentro, il tag quando non è un commit, n/d quando non c’è niente', () => {
  const q = quadroAmbiente('produzione', {
    deploys: { production: { builds: [b('api', 'aaaaaaa', '2026-10-03T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/api', number: 661, durationMs: 360_000, author: 'dev' })] } },
    servizi: [
      svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-03T10:05:00Z', rev: 9, task: [2, 2], target: [4, 4] }),
      svc('chat', 'production', { tag: 'latest', da: '2026-10-03T10:05:00Z' }),
      svc('giu', 'production', { tag: null, overall: 'down', task: [0, 2] }),
    ],
  })
  const [api, chat, giu] = righeTabella(q, { ora: ORA })
  const c = celleLista({ ...api, ambiente: 'produzione' })
  assert.deepEqual(c.dettagli.valore.rich_text[0].elements[0].elements, [{ type: 'link', url: 'https://github.com/acme/api/commit/aaaaaaa', text: 'aaaaaaa' }, { type: 'text', text: ' · rev 9 · 2/2 tasks' }])
  assert.equal(c.dettagli.firma, 'aaaaaaa · rev 9 · 2/2 tasks', 'la versione apre i Dettagli, e la firma è il testo com’è riletto')
  assert.deepEqual([c.ambiente.firma, c.tipo.firma, c.stato.firma], ['produzione', 'servizio', 'deploy_ok'])
  assert.equal(api.celle[2], '[aaaaaaa](https://github.com/acme/api/commit/aaaaaaa) · rev 9 · 2/2 tasks', 'anche nel canvas: versione e due voci corte')
  assert.deepEqual(celleLista(chat).dettagli.valore.rich_text[0].elements[0].elements, [{ type: 'text', text: 'latest' }, { type: 'text', text: ' · 1/1 tasks' }], 'un tag che non è un commit: testo, niente link')
  assert.equal(chat.celle[2], '`latest` · 1/1 tasks', 'e nel canvas resta testo: /commit/latest porterebbe a un 404')
  const g = celleLista(giu)
  assert.equal(g.quando.firma, 'n/a', 'un servizio giù senza ora: n/a, non la cella vuota')
  assert.ok(!g.dettagli.firma.startsWith(' · '), 'senza versione i Dettagli non si aprono col separatore')
  assert.equal(g.quando.valore.rich_text[0].elements[0].elements[0].text, 'n/a')
  assert.deepEqual(['servizio', 'cron_ecs', 'lambda', 'esterno', 'statico', 'iac'], Object.keys(TIPI))
})

test('ogni canvas porta in fondo il link alla List della sua area', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_PUBLIC_URL: URL })
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: listaDati(SERVIZI_LISTA), ora: ORA, liste: nuovaMemoriaListe() })
  const md = (titolo) => s.html([...s.canvas.values()].find((c) => c.titolo === titolo).blocchi)
  const link = (titolo) => new RegExp(`<lnk href="https://x\\.slack\\.com/lists/T1/${listaDi(s, `Deploy list ${titolo}`).id}">List ${titolo}</lnk>  \\|  Dadaguard:`)
  assert.match(md('Deploy board PRODUCTION'), link('PRODUCT'))
  assert.match(md('Deploy board CRON'), link('CRON'))
})

// ── Le righe sono le risorse ──────────────────────────────────────────────────────────────────────
//
// Una riga in più o in meno vuol dire riscrivere il canvas intero, cioè lo sdoppio nel client aperto.
// Il 05/10/2026 è successo senza che nascesse o sparisse niente: un riavvio a mano di un orchestratore
// con sei servizi sulla stessa immagine esterna ha separato la riga sola dell'immagine in sei righe.
// Qui una serie di istantanee in cui cambia SOLO lo stato (riavvii, deploy in corso, immagini che si
// separano e si riuniscono, Lambda aggiornate insieme, build e risorse non lette): nessuna deve
// cambiare la forma, né del canvas né della List.
const RIGHE_ORA = ORA
const minFa = (m) => new Date(RIGHE_ORA - m * 60_000).toISOString()
const riavvio = (service, startedAt) => ({ service, kind: 'restart', status: 'SUCCEEDED', startedAt, forcedBy: 'dev' })
function istantanea({
  riavvii = [],
  inCorso = false,
  rollout = [],
  tagShadow = 'e4ce302',
  tagTunnel = '2026.8.1',
  lambdaInsieme = false,
  buildLette = true,
  buildEnrich = false,
  senzaLambda = false,
  fantasma = false,
} = {}) {
  const P = 'production'
  const builds = [
    b('api', 'aaaaaaa', minFa(600), 'SUCCEEDED', { repo: 'https://github.com/acme/api', number: 10 }),
    ...(inCorso ? [b('api', 'bbbbbbb', minFa(3), 'IN_PROGRESS', { repo: 'https://github.com/acme/api', number: 11, phase: 'BUILD' })] : []),
    b('sito', 'ccccccc', minFa(900), 'SUCCEEDED', { repo: 'https://github.com/acme/sito', number: 4 }),
    b('IaC', 'ddddddd', minFa(800), 'SUCCEEDED', { iac: true, repo: 'https://github.com/acme/infra', number: 90 }),
    ...(buildEnrich ? [b('enrich', 'e4ce302', minFa(20), 'SUCCEEDED', { repo: 'https://github.com/acme/scraper', number: 2 })] : []),
    ...riavvii.map((n) => riavvio(n, minFa(2))),
    ...(fantasma ? [riavvio('fantasma', minFa(1))] : []),
  ]
  const orch = (n) => svc(`acme-production-${n}`, P, { tag: '3.6.26-python3.12', repo: 'orch', da: '2026-09-20T10:00:00Z', deploying: rollout.includes(n) })
  const servizi = [
    svc('acme-production-api', P, { tag: 'aaaaaaa', repo: 'api', da: minFa(590), deploying: inCorso }),
    orch('orch-server'),
    orch('orch-worker'),
    orch('orch-worker-doc'),
    svc('acme-production-tenders', P, { tag: 'e4ce302', repo: 'scraper-image', da: minFa(120) }),
    svc('acme-production-enrich', P, { tag: 'e4ce302', repo: 'scraper-image', da: minFa(120) }),
    svc('acme-production-cron-shadow', P, { type: 'ecs-scheduled', tag: tagShadow, repo: 'scraper-image', da: tagShadow === 'e4ce302' ? minFa(120) : '2026-09-01T00:00:00Z' }),
    svc('acme-production-cron-backup-a', P, { type: 'ecs-scheduled', tag: 'fffffff', repo: 'backup', da: '2026-09-02T00:00:00Z' }),
    svc('acme-production-cron-backup-b', P, { type: 'ecs-scheduled', tag: 'fffffff', repo: 'backup', da: '2026-09-02T00:00:00Z' }),
    svc('acme-production-tunnel', P, { tag: '2026.8.1', repo: 'tunnel', da: '2026-09-03T00:00:00Z' }),
    svc('acme-production-tunnel-b', P, { tag: tagTunnel, repo: 'tunnel', da: '2026-09-03T00:00:00Z' }),
    ...(senzaLambda
      ? []
      : [
          lam('acme-production-cron-report', P, lambdaInsieme ? minFa(10) : '2026-09-10T00:00:00Z', 'dev'),
          lam('acme-production-cron-pulizia', P, lambdaInsieme ? minFa(8) : '2026-09-11T00:00:00Z', 'dev'),
          lam('acme-production-notifier-a', P, lambdaInsieme ? minFa(9) : '2026-09-12T00:00:00Z', lambdaInsieme ? 'dev' : 'codebuild-iac-80'),
          lam('acme-production-notifier-b', P, lambdaInsieme ? minFa(7) : '2026-09-13T00:00:00Z', 'dev'),
        ]),
  ]
  // La discovery che non legge le Lambda le fa sparire, e lo dice come fa quella vera.
  servizi.problemi = senzaLambda ? [{ account: P, region: 'eu-central-1', problems: [{ what: 'lambda', err: 'ThrottlingException' }] }] : []
  return { deploys: { production: buildLette ? { builds } : { error: 'Could not connect to the endpoint URL' } }, servizi }
}
const CFG_RIGHE = { DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_SQUADRE: 'data=scraper-image', DADAGUARD_PUBLIC_URL: URL }
const nomiTabella = (s, id) =>
  leggiCanvasHtml(s.html(s.canvas.get(id).blocchi))
    .filter((x) => x.tipo === 'table')
    .map((t) => t.righe.slice(1).map((r) => r[0].testo))

test('righe = risorse: un riavvio, un deploy in corso, un’immagine che si separa o si unisce non cambiano le righe', () => {
  const cfg = quadroConfig(CFG_RIGHE)
  const modelli = (dati) => Object.fromEntries(canvasDaScrivere(quadro(dati, cfg.ambienti), cfg, { ora: RIGHE_ORA }).map((c) => [c.chiave, c]))
  const s = slackFinto()
  const prima = modelli(istantanea())
  // Il canvas com'è dopo la prima istantanea, per ogni scheda: lo si scrive nello Slack finto e lo si rilegge.
  const blocchi = Object.fromEntries(
    Object.values(prima).map((c) => {
      const id = `F-${c.chiave}`
      s.api('conversations.canvases.create', { channel_id: 'CP', title: c.titolo, document_content: { markdown: c.markdown } })
      const creato = [...s.canvas.values()].at(-1)
      s.canvas.set(id, { ...creato, id })
      return [c.chiave, leggiCanvasHtml(s.html(creato.blocchi))]
    }),
  )
  assert.deepEqual(prima.produzione.modello.sezioni[0].righe.map((r) => testoPiatto(r[0])), ['api', 'IaC', 'notifier-a', 'notifier-b', 'orch-server', 'orch-worker', 'orch-worker-doc', 'sito', 'tunnel', 'tunnel-b'])
  assert.deepEqual(prima.cron.modello.sezioni[0].righe.map((r) => testoPiatto(r[0])), ['backup-a', 'backup-b', 'pulizia', 'report'])
  assert.deepEqual(prima.data.modello.sezioni[0].righe.map((r) => testoPiatto(r[0])), ['enrich', 'shadow', 'tenders'])
  const casi = {
    'riavvio a mano di tutti i servizi sulla stessa immagine esterna': { riavvii: ['orch-server', 'orch-worker', 'orch-worker-doc'] },
    'riavvio di uno solo, con un rollout in progress': { riavvii: ['orch-worker'], rollout: ['orch-worker'] },
    'deploy in corso': { inCorso: true },
    'un cron rimasto on an older image (l’immagine si separa)': { tagShadow: '1111111' },
    'un external component su una versione diversa dall’altro': { tagTunnel: '2026.9.0' },
    'una build propria per uno dei servizi con l’immagine condivisa': { buildEnrich: true },
    'Lambda updated together dalla stessa persona': { lambdaInsieme: true },
    'il riavvio di un servizio che la discovery non vede': { fantasma: true },
  }
  for (const [caso, stato] of Object.entries(casi)) {
    const dopo = modelli(istantanea(stato))
    for (const chiave of Object.keys(prima)) assert.notEqual(pianoCelle(dopo[chiave].modello, blocchi[chiave]), null, `${caso}: la scheda ${chiave} si aggiorna cella per cella`)
  }
  const cambi = pianoCelle(modelli(istantanea({ tagShadow: '1111111' })).data.modello, blocchi.data)
  assert.ok(cambi.some((m) => /⚠️ behind/.test(m.markdown)), 'chi è rimasto indietro lo dice il suo stato, non una riga in più')
})

test('righe = risorse anche con le squadre per nome: cambia lo stato, non la scheda né le righe', () => {
  // Esterni, Lambda dell'infrastruttura e Lambda da cron presi per nome: la scheda la decide il nome,
  // che un riavvio o un giro di Lambda non cambiano.
  const cfg = quadroConfig({ ...CFG_RIGHE, DADAGUARD_QUADRO_SQUADRE: 'data=scraper-image,orch-*,notifier-*,pulizia*' })
  const modelli = (dati) => Object.fromEntries(canvasDaScrivere(quadro(dati, cfg.ambienti), cfg, { ora: RIGHE_ORA }).map((c) => [c.chiave, c.modello]))
  const righe = (m) => Object.fromEntries(Object.entries(m).map(([k, x]) => [k, x.sezioni[0].righe.map((r) => testoPiatto(r[0]))]))
  const prima = righe(modelli(istantanea()))
  assert.deepEqual(prima.data, ['enrich', 'notifier-a', 'notifier-b', 'orch-server', 'orch-worker', 'orch-worker-doc', 'pulizia', 'shadow', 'tenders'])
  assert.deepEqual(prima.produzione, ['api', 'IaC', 'sito', 'tunnel', 'tunnel-b'])
  assert.deepEqual(prima.cron, ['backup-a', 'backup-b', 'report'])
  for (const stato of [{ riavvii: ['orch-server', 'orch-worker'] }, { rollout: ['orch-worker'] }, { inCorso: true }, { lambdaInsieme: true }, { tagShadow: '1111111' }])
    assert.deepEqual(righe(modelli(istantanea(stato))), prima, JSON.stringify(stato))
})

test('righe = risorse: build o Lambda non lette lasciano le righe dove sono, nel canvas e nella List', async () => {
  const s = slackFinto()
  const cfg = quadroConfig(CFG_RIGHE)
  const liste = nuovaMemoriaListe()
  const ultimi = new Map()
  const giro = (stato) => aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: async () => istantanea(stato), ora: RIGHE_ORA, ultimi, liste })
  const primo = await giro({})
  assert.deepEqual(primo.map((e) => `${e.ambiente}:${e.azione}`), ['produzione:creato', 'cron:creato', 'data:creato', 'lista-prodotto:creata', 'lista-cron:creata', 'lista-data:creata'])
  const prod = primo[0].canvas
  const righePrima = nomiTabella(s, prod)
  const righeLista = () => [...s.liste.values()].flatMap((l) => [...l.righe.keys()].map((k) => `${l.titolo}|${k}`)).sort()
  const listaPrima = righeLista()
  assert.equal(listaPrima.length, 17, 'una riga per risorsa: 10 nella List PRODOTTO, 4 in CRON e 3 in quella della squadra')

  for (const stato of [
    { riavvii: ['orch-server', 'orch-worker', 'orch-worker-doc'] },
    { inCorso: true, lambdaInsieme: true },
    { tagShadow: '1111111', tagTunnel: '2026.9.0' },
    { buildLette: false },
    {},
    { senzaLambda: true },
    { buildLette: false, senzaLambda: true },
    {},
  ]) {
    const esiti = await giro(stato)
    const riscritti = esiti.filter((e) => e.azione === 'riscritto' || e.azione === 'creato' || e.azione === 'creata' || e.azione === 'errore')
    assert.deepEqual(riscritti, [], `${JSON.stringify(stato)}: niente riscritture intere`)
    assert.deepEqual(nomiTabella(s, prod), righePrima, `${JSON.stringify(stato)}: le righe del canvas restano quelle`)
    assert.deepEqual(righeLista(), listaPrima, `${JSON.stringify(stato)}: e quelle della List`)
  }
  const ignote = leggiCanvasHtml(s.html(s.canvas.get(prod).blocchi))
  assert.ok(ignote.some((x) => x.tipo === 'p' && /nothing broken/.test(x.testo)), 'tornate le letture, la sintesi torna quella vera')

  // Una risorsa nuova invece cambia le righe, ed è l'unico caso in cui il canvas si riscrive intero.
  const conNuova = async () => {
    const d = istantanea()
    d.servizi.push(svc('acme-production-nuovo', 'production', { tag: '9999999', repo: 'nuovo', da: minFa(5) }))
    return d
  }
  const ultimo = await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati: conNuova, ora: RIGHE_ORA, ultimi, liste })
  assert.equal(ultimo[0].azione, 'riscritto')
})

test('build non lette: la riga che il canvas ha e il modello no resta, ma una risorsa nuova riscrive lo stesso', () => {
  const modello = (righe, tollera) => ({ sezioni: [{ titolo: 'Production', sintesi: '**x**', righe: righe.map((n) => [`**${n}**`, '🚀 OK', 'n/a']), fondo: null, tollera }] })
  const html = `<h2 id="h">Production</h2><p id="s" class="line"><b>x</b></p><table><tr>${INTESTAZIONE_HTML}</tr>${['api', 'IaC', 'sito', 'web']
    .map((n, i) => `<tr><td><p id="n${i}" class="line"><b>${n}</b></p></td><td><p id="t${i}" class="line">🚀 OK</p></td><td><p id="d${i}" class="line">n/a</p></td></tr>`)
    .join('')}</table>`
  const blocchi = leggiCanvasHtml(html)
  assert.deepEqual(pianoCelle(modello(['api', 'web'], true), blocchi), [], 'IaC e sito non letti: restano com’erano')
  assert.equal(pianoCelle(modello(['api', 'web'], false), blocchi), null, 'letti e spariti: sono un’altra forma')
  assert.equal(pianoCelle(modello(['api', 'nuovo', 'web'], true), blocchi), null, 'una risorsa nuova vuole la riscrittura anche così')
  assert.equal(pianoCelle(modello([], true), blocchi).length, 0, 'anche senza nessuna riga letta')
})
const INTESTAZIONE_HTML = ['Resource', 'Status', 'Details'].map((h, i) => `<td><p id="i${i}" class="line">${h}</p></td>`).join('')

test('gli eventi della coda arrivano sul canvas: ⏳ da CodeBuild su una riga, 🧪 dalla CI sull’altra', async () => {
  const s = slackFinto()
  const cfg = quadroConfig({ DADAGUARD_QUADRO_CANALI: 'produzione=CP', DADAGUARD_QUADRO_LISTE: '0' })
  const leggiDati = async () => ({
    deploys: {
      production: {
        builds: [
          b('api', 'aaaaaaa', '2026-10-02T10:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/api', number: 10 }),
          b('web', 'ccccccc', '2026-10-02T09:00:00Z', 'SUCCEEDED', { repo: 'https://github.com/acme/web', number: 7 }),
        ],
      },
    },
    servizi: [svc('api', 'production', { tag: 'aaaaaaa', da: '2026-10-02T10:05:00Z' }), svc('web', 'production', { tag: 'ccccccc', da: '2026-10-02T09:05:00Z' })],
  })
  const eventi = nuoviEventi()
  eventi.registra(
    normalizza({
      source: 'aws.codebuild',
      'detail-type': 'CodeBuild Build State Change',
      time: '2026-10-03T11:58:00Z',
      detail: { 'build-status': 'IN_PROGRESS', 'project-name': 'acme-production-api-deploy', 'additional-information': { 'build-number': 11, 'source-version': 'bbbbbbb' } },
    }),
    ORA,
  )
  eventi.registra(
    normalizza({ fonte: 'ci', evento: 'test_avviati', progetto: 'acme-production-web-deploy', repo: 'acme/web', commit: 'ddddddd', run: 'https://github.com/acme/web/actions/runs/5', quando: '2026-10-03T11:59:00Z' }),
    ORA,
  )
  await aggiornaQuadri(cfg, { api: s.api, scarica: s.scarica, leggiDati, ora: ORA, eventi })
  const righe = leggiCanvasHtml(s.html([...s.canvas.values()].find((c) => c.titolo === 'Deploy board PRODUCTION').blocchi)).find((x) => x.tipo === 'table').righe
  assert.equal(righe[1][1].testo, '⏳ running · today 13:58')
  assert.equal(righe[1][2].testo, 'aaaaaaa · build #11 · to bbbbbbb')
  assert.equal(righe[2][1].testo, '🧪 tests · today 13:59')
})

test('allarmi: lo stesso guasto con un testo nuovo corregge il messaggio, non ne scrive un altro', () => {
  const rotto = (testo) => ({ rotti: [{ nome: 'website', firma: '❌|build#4', testo }], inCorso: [], buildIgnote: false })
  let p = pianoAllarmi({}, rotto('❌ `website` [STAGING] build #4 failed at 11:19'))
  p.aperti.website.ts = '111'
  p = pianoAllarmi(p.aperti, rotto('❌ `website` [STAGING] build #4 failed at 11:19 · reason: Could not find compiled Open Next config'))
  assert.deepEqual(p.azioni.map((z) => `${z.tipo}:${z.ts}`), ['aggiorna:111'])
  p = pianoAllarmi(p.aperti, rotto('❌ `website` [STAGING] build #4 failed at 11:19 · reason: Could not find compiled Open Next config'))
  assert.deepEqual(p.azioni, [], 'stesso testo: niente da fare')
  // Ritrovato nel canale dopo un riavvio: il testo di Slack non è il nostro, e non va riscritto.
  const ritrovato = pianoAllarmi({ website: { ts: '111', testo: ':x: `website` ...', firma: null } }, rotto('❌ `website` [STAGING] build #4'))
  assert.deepEqual(ritrovato.azioni, [])
  assert.deepEqual(pianoAllarmi(ritrovato.aperti, rotto('❌ `website` [STAGING] build #4')).azioni, [])
})

test('allarmi: evento e giro della stessa build hanno la stessa firma anche con orari diversi', async () => {
  const { eseguiAllarmi: esegui } = await import('../server/notify/quadro.js')
  const chiamate = []
  const api = async (m, c) => (chiamate.push([m, c.ts ?? null, c.thread_ts ?? null]), { ts: '9' })
  await esegui(api, 'C1', { aperti: { website: { ts: '111' } }, azioni: [{ tipo: 'aggiorna', nome: 'website', testo: 'x', ts: '111' }] })
  assert.deepEqual(chiamate, [['chat.update', '111', null]])
})

test('allarmi CI: un commit nuovo ancora rosso corregge il messaggio, e il log nuovo va nel thread', async () => {
  const { logDelJob } = await import('../server/notify/quadro.js')
  const rosso = (sha, id) => ({
    rotti: [{ nome: 'backend', firma: 'test', testo: `🔴 \`backend\` [STAGING] deploy NOT started · ${sha}`, da: `2026-10-21T10:0${id}:00Z`, ...logDelJob({ job: 'validate', passo: 'Run tests', righe: [`FAILED tests/test_${id}.py::test_x`], id }) }],
    inCorso: [],
    buildIgnote: false,
  })
  let p = pianoAllarmi({}, rosso('f266602', 1))
  assert.deepEqual(p.azioni.map((z) => z.tipo), ['apri'])
  assert.match(p.azioni[0].log, /why it is red \(`validate`, step `Run tests`\):\n```\nFAILED tests\/test_1\.py::test_x\n```/)
  p.aperti.backend.ts = '111'
  p = pianoAllarmi(p.aperti, rosso('6b97d63', 2))
  assert.deepEqual(p.azioni.map((z) => `${z.tipo}:${z.ts}`), ['aggiorna:111', 'log:111'], 'niente messaggio ripetuto: si corregge e si aggiunge il log')
  assert.equal(p.aperti.backend.da, '2026-10-21T10:02:00Z')
  assert.deepEqual(pianoAllarmi(p.aperti, rosso('6b97d63', 2)).azioni, [], 'lo stesso log non si ripete')
})

test('allarmi CI: corretto il messaggio, i commit rossi di prima restano', async () => {
  const rosso = (sha) => {
    const testoCon = (prima = []) => `🔴 \`backend\` [STAGING] deploy NOT started · ${sha}${prima.length ? ` · prima ${prima.join(', ')}` : ''}`
    return { rotti: [{ nome: 'backend', firma: 'test', testo: testoCon(), commit: sha, testoCon, da: '2026-10-21T10:00:00Z' }], inCorso: [], buildIgnote: false }
  }
  let p = pianoAllarmi({}, rosso('5f38e24'))
  p.aperti.backend.ts = '111'
  p = pianoAllarmi(p.aperti, rosso('e7fa515'))
  assert.deepEqual(p.azioni.map((z) => z.tipo), ['aggiorna'])
  assert.match(p.azioni[0].testo, /e7fa515 · prima 5f38e24$/)
  assert.deepEqual(pianoAllarmi(p.aperti, rosso('e7fa515')).azioni, [], 'stesso commit: niente da correggere')
  p = pianoAllarmi(p.aperti, rosso('a1b2c3d'))
  assert.match(p.azioni[0].testo, /a1b2c3d · prima 5f38e24, e7fa515$/)
})
