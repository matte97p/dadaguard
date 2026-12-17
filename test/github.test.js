// Lo stato dei test del quadro viene da GitHub Actions, con una GitHub App: se il JWT è sbagliato,
// se il token non si rinnova o se il rate limit non si rispetta, le righe perdono i 🧪 in silenzio o,
// peggio, l'App esaurisce le sue richieste anche per i runner che la usano. Qui un GitHub finto, e una
// chiave generata al momento: nessuna credenziale vera.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import {
  githubConfig,
  chiavePem,
  jwtApp,
  repoDaUrl,
  repoDelQuadro,
  statoDaRun,
  applicaTest,
  jobsRossi,
  runnerPerso,
  annullatoDallaCoda,
  nuovoGithub,
  GIRI_PER_GITHUB,
} from '../server/notify/github.js'
import { log } from '../server/log.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' })
const ORA = Date.parse('2026-10-03T12:00:00Z')
const RAMI = { main: 'produzione', staging: 'staging' }
const run = (id, extra = {}) => ({
  id,
  event: 'push',
  head_branch: 'main',
  head_sha: 'aaaaaaa1111',
  status: 'completed',
  conclusion: 'success',
  created_at: '2026-10-03T11:00:00Z',
  html_url: `https://github.com/acme/api/actions/runs/${id}`,
  ...extra,
})

test('il JWT dell’App: RS256, iss l’id, iat un minuto indietro, exp sotto i dieci minuti, firma valida', () => {
  const jwt = jwtApp('123456', PEM, ORA)
  const [h, p, firma] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' })
  const corpo = JSON.parse(Buffer.from(p, 'base64url'))
  assert.deepEqual(corpo, { iat: ORA / 1000 - 60, exp: ORA / 1000 + 540, iss: 123456 })
  assert.ok(corpo.exp - corpo.iat <= 600, 'GitHub rifiuta un JWT che vale più di dieci minuti')
  assert.ok(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(firma, 'base64url')), 'la firma si verifica con la chiave pubblica')
  assert.equal(jwtApp('123456', Buffer.from(PEM).toString('base64'), ORA), jwt, 'il PEM in base64, com’è salvato in un parametro, dà lo stesso JWT')
  assert.equal(chiavePem(PEM), PEM.trim())
})

test('configurazione: senza id o chiave niente GitHub; i rami dicono gli ambienti', () => {
  assert.equal(githubConfig({}), null)
  assert.equal(githubConfig({ DADAGUARD_GITHUB_APP_ID: '1' }), null)
  const cfg = githubConfig({ DADAGUARD_GITHUB_APP_ID: '1', DADAGUARD_GITHUB_APP_KEY: 'k', DADAGUARD_GITHUB_ORG: 'Acme' })
  assert.deepEqual(cfg.rami, RAMI)
  assert.equal(cfg.org, 'acme')
  assert.deepEqual(githubConfig({ DADAGUARD_GITHUB_APP_ID: '1', DADAGUARD_GITHUB_APP_KEY: 'k', DADAGUARD_GITHUB_RAMI: 'produzione=master' }).rami, { master: 'produzione' })
  assert.deepEqual(repoDaUrl('https://github.com/acme/Api.git'), { owner: 'acme', repo: 'Api' })
  assert.equal(repoDaUrl('s3://bucket/x.zip'), null)
})

test('dai run allo stato: in corso 🧪, fallito ❌, verde niente; conta l’ultimo commit spinto su un ramo di rilascio', () => {
  const s = (runs) => statoDaRun(new Map([['acme/api', runs]]), RAMI).get('produzione|acme/api') ?? null
  assert.deepEqual(s([run(1, { status: 'in_progress', conclusion: null })]), { stato: 'in_corso', da: '2026-10-03T11:00:00Z', url: 'https://github.com/acme/api/actions/runs/1', sha: 'aaaaaaa1111' })
  assert.equal(s([run(1, { status: 'queued', conclusion: null })]).stato, 'in_corso')
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) assert.equal(s([run(1, { conclusion })]).stato, 'fallito', conclusion)
  assert.equal(s([run(1, { conclusion: 'action_required' })]).stato, 'in_corso', 'in attesa di un’approvazione: ancora 🧪')
  assert.equal(s([run(1)]), null, 'verde: la riga la racconta il deploy')
  assert.equal(s([run(1, { conclusion: 'failure' }), run(2, { head_sha: 'bbbbbbb2222', created_at: '2026-10-03T11:30:00Z' })]), null, 'il fallimento di un commit superato non conta')
  assert.equal(s([run(1, { conclusion: 'failure' }), run(2, { status: 'in_progress', conclusion: null, name: 'Security' })]).stato, 'in_corso', 'un workflow dello stesso commit ancora in corso: test avviati')
  assert.equal(s([run(1, { conclusion: 'failure' }), run(2, { name: 'Security' })]).stato, 'fallito', 'tutti finiti, uno rosso: falliti')
  assert.equal(s([run(1, { event: 'pull_request', conclusion: 'failure' })]), null, 'una pull request non è un rilascio')
  assert.equal(s([run(1, { head_branch: 'feature/x', conclusion: 'failure' })]), null, 'un ramo che non è di rilascio')
  const stg = statoDaRun(new Map([['acme/api', [run(1, { head_branch: 'staging', status: 'in_progress', conclusion: null })]]]), RAMI)
  assert.equal(stg.get('staging|acme/api').stato, 'in_corso')
  assert.equal(stg.has('produzione|acme/api'), false)
})

test('dai run allo stato: oggetto del commit e chi l’ha spinto, per la riga dell’allarme', () => {
  const s = statoDaRun(new Map([['acme/api', [run(1, { conclusion: 'failure', head_commit: { message: 'feat(monitoring): show a link (#1251)\n\ncorpo' }, actor: { login: 'rossi-dev' }, triggering_actor: { login: 'altro' } })]]]), RAMI).get('produzione|acme/api')
  assert.equal(s.oggetto, 'feat(monitoring): show a link')
  assert.equal(s.autore, 'rossi-dev', 'chi ha spinto, non chi ha rilanciato')
})

test('le righe del quadro: i repository dalle build, lo stato su ogni riga di quel repository e ambiente', () => {
  const q = {
    produzione: { app: [{ servizio: 'api', repo: 'https://github.com/acme/api.git' }, { servizio: 'api-worker', repo: 'https://github.com/acme/api' }, { servizio: 'web', repo: null }], infra: { repo: 'https://github.com/acme/infra' } },
    staging: { app: [{ servizio: 'api', repo: 'https://github.com/acme/api' }, { servizio: 'altro', repo: 'https://github.com/altri/x' }], infra: null },
  }
  assert.deepEqual(repoDelQuadro(q).map((r) => `${r.owner}/${r.repo}`), ['acme/api', 'acme/infra', 'altri/x'])
  assert.deepEqual(repoDelQuadro(q, { org: 'acme' }).map((r) => r.repo), ['api', 'infra'])
  applicaTest(q, new Map([['produzione|acme/api', { stato: 'fallito', da: '2026-10-03T11:00:00Z' }]]))
  assert.deepEqual(q.produzione.app.map((r) => r.test?.stato ?? null), ['fallito', 'fallito', null], 'un repository che rilascia due servizi li segna tutti e due')
  assert.equal(q.staging.app[0].test, undefined, 'l’altro ambiente no')
})

// Un GitHub finto: installazione, token che scade, run con ETag, e il rate limit a comando.
function githubFinto({ runs = () => [], jobs = null, annotazioni = null, scadenza = (ora) => new Date(ora + 3_600_000).toISOString(), nascosti = [] } = {}) {
  const chiamate = []
  const stato = { ora: ORA, limite: false, etag: 'W/"v1"' }
  const risposta = (status, json, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: new Headers(headers), json: async () => json })
  const fetch = async (url, init) => {
    const u = new URL(url)
    chiamate.push({ metodo: init.method, path: u.pathname, query: u.search, auth: init.headers.Authorization, etag: init.headers['If-None-Match'] ?? null })
    if (stato.limite) return risposta(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((ORA + 30 * 60_000) / 1000) })
    if (u.pathname === '/orgs/acme/installation') return risposta(200, { id: 77 })
    if (u.pathname === '/app/installations/77/access_tokens') return risposta(201, { token: `ghs_${chiamate.length}`, expires_at: scadenza(stato.ora) })
    if (nascosti.some((r) => u.pathname.startsWith(`/repos/acme/${r}/`))) return risposta(404, { message: 'Not Found' })
    if (jobs && u.pathname.endsWith('/jobs')) return risposta(200, { jobs: jobs(u.pathname) })
    if (annotazioni && u.pathname.endsWith('/annotations')) return risposta(200, annotazioni(u.pathname))
    if (u.pathname.endsWith('/actions/runs')) {
      if (init.headers['If-None-Match'] === stato.etag) return risposta(304, null)
      return risposta(200, { workflow_runs: runs(u.pathname) }, { etag: stato.etag })
    }
    return risposta(404, {})
  }
  return { fetch, chiamate, stato }
}
const CFG = { appId: '123456', chiave: PEM, org: null, rami: RAMI }
const REPO = [{ owner: 'acme', repo: 'api' }]

test('il token d’installazione si tiene e si rinnova prima che scada; i run hanno solo push e le ultime 24 ore', async () => {
  const g = githubFinto({ runs: () => [run(1, { status: 'in_progress', conclusion: null })] })
  const gh = nuovoGithub(CFG, { fetch: g.fetch })
  const stati = await gh.leggi(REPO, { ora: ORA })
  assert.equal(stati.get('produzione|acme/api').stato, 'in_corso')
  const [inst, tok, runs] = g.chiamate
  assert.equal(inst.path, '/orgs/acme/installation')
  assert.match(inst.auth, /^Bearer ey/, 'l’installazione si chiede col JWT')
  assert.equal(tok.metodo, 'POST')
  assert.equal(runs.auth, 'Bearer ghs_2', 'i run col token d’installazione')
  assert.equal(new URLSearchParams(runs.query).get('event'), 'push')
  assert.equal(new URLSearchParams(runs.query).get('created'), '>=2026-10-02T12:00:00Z', 'dall’inizio dell’ora di 24 ore fa: l’indirizzo resta uguale per un’ora')

  g.chiamate.length = 0
  for (let i = 0; i < GIRI_PER_GITHUB; i++) await gh.leggi(REPO, { ora: ORA + 20 * 60_000 })
  assert.deepEqual(g.chiamate.map((c) => c.path), ['/repos/acme/api/actions/runs'], 'una lettura ogni GIRI_PER_GITHUB giri, e lo stesso token')
  g.chiamate.length = 0
  for (let i = 0; i < GIRI_PER_GITHUB; i++) await gh.leggi(REPO, { ora: ORA + 56 * 60_000 })
  assert.ok(g.chiamate.some((c) => c.path === '/app/installations/77/access_tokens'), 'a cinque minuti dalla scadenza se ne chiede uno nuovo')
  assert.equal(g.chiamate.filter((c) => c.path === '/orgs/acme/installation').length, 0, 'l’installazione non cambia: non si richiede')
})

test('ETag: la seconda lettura è condizionale, e un 304 tiene i run di prima', async () => {
  const g = githubFinto({ runs: () => [run(1, { conclusion: 'failure' })] })
  const gh = nuovoGithub(CFG, { fetch: g.fetch })
  await gh.leggi(REPO, { ora: ORA, ogni: 1 })
  g.chiamate.length = 0
  const stati = await gh.leggi(REPO, { ora: ORA + 60_000, ogni: 1 })
  const runs = g.chiamate.find((c) => c.path.endsWith('/actions/runs'))
  assert.equal(runs.etag, 'W/"v1"', 'If-None-Match con l’ETag di prima')
  assert.equal(stati.get('produzione|acme/api').stato, 'fallito', 'il 304 non cancella lo stato')
})

test('rate limit: un 403 a richieste finite ferma le letture fino al reset, e lo dice una volta', async () => {
  const g = githubFinto({ runs: () => [run(1, { status: 'in_progress', conclusion: null })] })
  const gh = nuovoGithub(CFG, { fetch: g.fetch })
  await gh.leggi(REPO, { ora: ORA, ogni: 1 })
  g.stato.limite = true
  const avvisi = []
  const warn = log.warn
  log.warn = (m, ctx) => avvisi.push([m, ctx])
  try {
    const stati = await gh.leggi(REPO, { ora: ORA + 60_000, ogni: 1 })
    assert.equal(stati.get('produzione|acme/api').stato, 'in_corso', 'lo stato di prima resta')
    g.chiamate.length = 0
    for (let i = 0; i < 10; i++) await gh.leggi(REPO, { ora: ORA + (2 + i) * 60_000, ogni: 1 })
    assert.equal(g.chiamate.length, 0, 'fino al reset (mezz’ora) nessuna richiesta')
    assert.equal(avvisi.length, 1)
    assert.match(avvisi[0][1].err, /rate limit \(HTTP 403\)/)
    assert.doesNotMatch(JSON.stringify(avvisi), /ghs_|Bearer/, 'il token non finisce nel log')
    g.stato.limite = false
    await gh.leggi(REPO, { ora: ORA + 31 * 60_000, ogni: 1 })
    assert.ok(g.chiamate.length > 0, 'dopo il reset si riprende')
  } finally {
    log.warn = warn
  }
})

test('credenziali assenti o sbagliate: nessun client, o righe senza stato dei test, senza lanciare', async () => {
  assert.equal(nuovoGithub(githubConfig({})), null, 'senza credenziali non c’è client: il quadro funziona come prima')
  const g = githubFinto()
  const warn = log.warn
  const avvisi = []
  log.warn = (m) => avvisi.push(m)
  try {
    const gh = nuovoGithub({ ...CFG, chiave: 'non è una chiave' }, { fetch: g.fetch })
    for (let i = 0; i < 5; i++) assert.equal((await gh.leggi(REPO, { ora: ORA, ogni: 1 })).size, 0)
    assert.equal(g.chiamate.length, 0, 'una chiave che non si legge non arriva a GitHub')
    assert.equal(avvisi.length, 1, 'e lo si dice una volta')
  } finally {
    log.warn = warn
  }
})

test('un repository che l’App non vede (404) si salta da solo, si dice una volta e si riprova ogni mezz’ora', async () => {
  const g = githubFinto({ runs: () => [run(1, { status: 'in_progress', conclusion: null })], nascosti: ['segreto'] })
  const gh = nuovoGithub(CFG, { fetch: g.fetch })
  const repos = [{ owner: 'acme', repo: 'segreto' }, { owner: 'acme', repo: 'api' }]
  const avvisi = []
  const warn = log.warn
  log.warn = (m, ctx) => avvisi.push([m, ctx])
  try {
    const stati = await gh.leggi(repos, { ora: ORA, ogni: 1 })
    assert.equal(stati.get('produzione|acme/api').stato, 'in_corso', 'gli altri repository continuano')
    assert.equal(stati.has('produzione|acme/segreto'), false)
    assert.deepEqual(avvisi.map(([, c]) => c.repo), ['acme/segreto'], 'detto una volta, col nome del repository')
    g.chiamate.length = 0
    for (let i = 1; i <= 10; i++) await gh.leggi(repos, { ora: ORA + i * 60_000, ogni: 1 })
    const runsDi = (r) => g.chiamate.filter((c) => c.path === `/repos/acme/${r}/actions/runs`).length
    assert.equal(runsDi('api'), 10, 'nessun blocco per gli altri: una lettura al giro')
    assert.equal(runsDi('segreto'), 0, 'il repository nascosto non si richiede per mezz’ora')
    await gh.leggi(repos, { ora: ORA + 31 * 60_000, ogni: 1 })
    assert.equal(runsDi('segreto'), 1, 'dopo mezz’ora si riprova')
    assert.equal(avvisi.length, 1, 'e se è ancora nascosto non lo si ripete nel log')
  } finally {
    log.warn = warn
  }
})

test('job rossi: i nomi dei job falliti, ripuliti per Slack, senza doppioni e al massimo cinque', () => {
  const j = (name, conclusion) => ({ name, conclusion })
  assert.deepEqual(jobsRossi([j('validate', 'success'), j('dependency-audit', 'failure'), j('Deploy production', 'skipped')]), ['dependency-audit'])
  assert.deepEqual(jobsRossi([j('test (1)', 'failure'), j('lint', 'timed_out'), j('test (1)', 'cancelled')]), ['test (1)', 'lint'])
  assert.deepEqual(jobsRossi([j('x <!channel> `y`', 'failure')]), ['x !channel y'], 'niente menzioni né backtick')
  assert.equal(jobsRossi(Array.from({ length: 8 }, (_, i) => j(`j${i}`, 'failure'))).length, 5)
  assert.deepEqual(jobsRossi(undefined), [])
})

test('uno stato ❌ porta i nomi dei job rossi, letti una volta per run', async () => {
  const g = githubFinto({
    runs: () => [run(9, { conclusion: 'failure' })],
    jobs: () => [
      { name: 'dependency-audit', conclusion: 'failure' },
      { name: 'validate', conclusion: 'success' },
    ],
  })
  const gh = nuovoGithub(CFG, { fetch: g.fetch })
  const stati = await gh.leggi(REPO, { ora: ORA })
  assert.deepEqual(stati.get('produzione|acme/api').checks, ['dependency-audit'])
  assert.equal(g.chiamate.filter((c) => c.path === '/repos/acme/api/actions/runs/9/jobs').length, 1)
  for (let i = 0; i < GIRI_PER_GITHUB; i++) await gh.leggi(REPO, { ora: ORA + 2 * 60_000 })
  assert.equal(g.chiamate.filter((c) => c.path === '/repos/acme/api/actions/runs/9/jobs').length, 1, 'un run finito non si richiede')
})

test('runnerPerso: tutti i job rossi hanno perso il runner e nessuno ha un passo uscito con errore', () => {
  const perso = ['The self-hosted runner lost communication with the server. Verify the machine is running.']
  assert.equal(runnerPerso([perso, perso]), true)
  assert.equal(runnerPerso([perso, ['Process completed with exit code 1.']]), false, 'un job rosso davvero')
  assert.equal(runnerPerso([[...perso, 'Process completed with exit code 1.']]), false, 'runner perso E passo fallito')
  assert.equal(runnerPerso([[]]), false, 'senza annotazioni non si sa')
  assert.equal(runnerPerso([]), false)
  assert.equal(runnerPerso(undefined), false)
})

const PERSO = [{ message: 'The self-hosted runner lost communication with the server. Verify the machine is running.' }]
const jobPersi = () => [
  { id: 41, name: 'test (1)', conclusion: 'failure' },
  { id: 42, name: 'test (2)', conclusion: 'failure' },
  { id: 43, name: 'lint', conclusion: 'success' },
]

test('runner perso: dalle annotazioni dei job rossi, lette una volta sola; il rilancio solo se configurato e al primo tentativo', async () => {
  const g = githubFinto({ runs: () => [run(9, { conclusion: 'failure', run_attempt: 1 })], jobs: jobPersi, annotazioni: () => PERSO })
  const gh = nuovoGithub(CFG, { fetch: g.fetch })
  assert.equal((await gh.leggi(REPO, { ora: ORA })).get('produzione|acme/api').runnerPerso, 'a_mano', 'senza la config Dadaguard non sa se qualcuno rilancia')
  for (let i = 0; i < GIRI_PER_GITHUB; i++) await gh.leggi(REPO, { ora: ORA + 2 * 60_000 })
  assert.equal(g.chiamate.filter((c) => c.path.endsWith('/annotations')).length, 2, 'una per job rosso, e un job finito non si richiede')
  assert.deepEqual(g.chiamate.filter((c) => c.path.endsWith('/annotations')).map((c) => c.path), ['/repos/acme/api/check-runs/41/annotations', '/repos/acme/api/check-runs/42/annotations'])

  const conRilancio = { ...CFG, rilancio: true }
  const primo = await nuovoGithub(conRilancio, { fetch: g.fetch }).leggi(REPO, { ora: ORA })
  assert.equal(primo.get('produzione|acme/api').runnerPerso, 'rilancia')
  const g2 = githubFinto({ runs: () => [run(9, { conclusion: 'failure', run_attempt: 2 })], jobs: jobPersi, annotazioni: () => PERSO })
  const secondo = await nuovoGithub(conRilancio, { fetch: g2.fetch }).leggi(REPO, { ora: ORA })
  assert.equal(secondo.get('produzione|acme/api').runnerPerso, 'di_nuovo', 'dal secondo tentativo nessuno rilancia da solo')
})

test('runner perso no: un job rosso davvero, un job annullato o annotazioni non lette lasciano il motivo di sempre', async () => {
  const leggi = async (opts) => (await nuovoGithub(CFG, { fetch: githubFinto({ runs: () => [run(9, { conclusion: 'failure' })], jobs: jobPersi, ...opts }).fetch }).leggi(REPO, { ora: ORA })).get('produzione|acme/api')
  const vero = await leggi({ annotazioni: (p) => (p.includes('/42/') ? [{ message: 'Process completed with exit code 1.' }] : PERSO) })
  assert.equal(vero.runnerPerso, undefined)
  assert.deepEqual(vero.checks, ['test (1)', 'test (2)'])
  assert.equal((await leggi({})).runnerPerso, undefined, 'annotazioni non lette (404)')
  const annullato = await leggi({ jobs: () => [...jobPersi(), { id: 44, name: 'build', conclusion: 'cancelled' }], annotazioni: () => PERSO })
  assert.equal(annullato.runnerPerso, undefined, 'un job annullato non ha perso il runner')
})

test('runner perso con un gate: il job che cade con quelli persi non conta, ma da solo resta un rosso vero', async () => {
  const conGate = { ...CFG, rilancio: true, gate: new Map([['api', ['validate']]]) }
  const leggi = async (jobs, annotazioni) => (await nuovoGithub(conGate, { fetch: githubFinto({ runs: () => [run(9, { conclusion: 'failure', run_attempt: 1, updated_at: '2026-10-03T11:50:00Z' })], jobs, annotazioni }).fetch }).leggi(REPO, { ora: ORA })).get('produzione|acme/api')
  const gate = (c = 'failure') => ({ id: 50, name: 'validate', conclusion: c })
  const perso = await leggi(() => [...jobPersi(), gate()], (p) => (p.includes('/50/') ? [{ message: 'Process completed with exit code 1.' }] : PERSO))
  assert.equal(perso.runnerPerso, 'rilancia')
  assert.equal(perso.finitoAlle, '2026-10-03T11:50:00Z', 'da quando si conta l’attesa del rilancio')
  const soloGate = await leggi(() => [{ id: 43, name: 'lint', conclusion: 'success' }, gate()], () => PERSO)
  assert.equal(soloGate.runnerPerso, undefined, 'solo il gate rosso: non c’è un runner perso da cui dipenda')
  const altroRepo = await nuovoGithub({ ...conGate, gate: new Map([['web', ['validate']]]) }, { fetch: githubFinto({ runs: () => [run(9, { conclusion: 'failure', run_attempt: 1 })], jobs: () => [...jobPersi(), gate()], annotazioni: (p) => (p.includes('/50/') ? [{ message: 'Process completed with exit code 1.' }] : PERSO) }).fetch }).leggi(REPO, { ora: ORA })
  assert.equal(altroRepo.get('produzione|acme/api').runnerPerso, undefined, 'il gate di un altro repository non vale qui')
})

test('githubConfig: il rilancio dei job senza runner è spento di default', () => {
  const base = { DADAGUARD_GITHUB_APP_ID: '1', DADAGUARD_GITHUB_APP_KEY: 'k' }
  assert.equal(githubConfig(base).rilancio, false)
  assert.equal(githubConfig({ ...base, DADAGUARD_GITHUB_RILANCIO_RUNNER_PERSI: '1' }).rilancio, true)
  assert.equal(githubConfig({ ...base, DADAGUARD_GITHUB_RILANCIO_RUNNER_PERSI: 'no' }).rilancio, false)
  assert.deepEqual([...githubConfig(base).gate], [])
  assert.deepEqual([...githubConfig({ ...base, DADAGUARD_GITHUB_GATE: 'Api=validate, all-checks;web=gate;rotto' }).gate], [['api', ['validate', 'all-checks']], ['web', ['gate']]])
})

test('job rossi non leggibili: lo stato ❌ resta, col motivo generico', async () => {
  const g = githubFinto({ runs: () => [run(9, { conclusion: 'failure' })] })
  const stati = await nuovoGithub(CFG, { fetch: g.fetch }).leggi(REPO, { ora: ORA })
  assert.equal(stati.get('produzione|acme/api').stato, 'fallito')
  assert.equal(stati.get('produzione|acme/api').checks, undefined)
})

test('righeErrore: le righe prima del primo errore e gli errori, senza orari né righe di servizio', async () => {
  const { righeErrore } = await import('../server/notify/github.js')
  const log = [
    '2026-10-21T09:40:00.0000000Z ##[group]Run pytest',
    '2026-10-21T09:40:00.1000000Z shell: /usr/bin/bash -e {0}',
    '2026-10-21T09:40:01.0000000Z collected 12 items',
    '2026-10-21T09:40:02.0000000Z FAILED tests/test_api.py::test_login - AssertionError: assert 500 == 200',
    '2026-10-21T09:40:02.1000000Z \u001b[31m1 failed\u001b[0m, 11 passed',
    '2026-10-21T09:40:02.2000000Z ##[endgroup]',
    '2026-10-21T09:40:02.3000000Z ##[error]Process completed with exit code 1.',
  ].join('\n')
  assert.deepEqual(righeErrore(log), ['collected 12 items', 'FAILED tests/test_api.py::test_login - AssertionError: assert 500 == 200', '1 failed, 11 passed'])
  assert.deepEqual(righeErrore('tutto verde'), [])
  assert.deepEqual(righeErrore('2026-10-21T09:40:00Z ##[error]ruff: E501 line too long (password=hunter2)'), ['ruff: E501 line too long (password=***)'])
})

test('annullato dalla coda di concorrenza: un altro run ha preso il posto, il commit non è rosso', async () => {
  const CODA = [{ message: 'Canceling since a higher priority waiting request for docs exists' }, { message: 'The operation was canceled.' }]
  const annullato = () => [{ id: 61, name: 'docs', conclusion: 'cancelled' }]
  const leggi = async (opts) => (await nuovoGithub(CFG, { fetch: githubFinto({ runs: () => [run(9, { conclusion: 'cancelled' })], ...opts }).fetch }).leggi(REPO, { ora: ORA })).get('produzione|acme/api')
  assert.equal(await leggi({ jobs: annullato, annotazioni: () => CODA }), undefined, 'tolto dalla coda: niente allarme')
  assert.equal((await leggi({ jobs: annullato, annotazioni: () => [{ message: 'The operation was canceled.' }] })).stato, 'fallito', 'annullato a mano: resta rosso')
  assert.equal((await leggi({ jobs: annullato })).stato, 'fallito', 'annotazioni non lette: resta rosso')
  const misto = await leggi({ jobs: () => [...annullato(), { id: 62, name: 'test', conclusion: 'failure' }], annotazioni: (p) => (p.includes('/61/') ? CODA : [{ message: 'Process completed with exit code 1.' }]) })
  assert.equal(misto.stato, 'fallito', 'un job rosso davvero accanto a uno annullato: resta rosso')
  assert.equal(annullatoDallaCoda([], []), false)
  assert.equal(annullatoDallaCoda([{ conclusion: 'failure' }], [CODA.map((a) => a.message)]), false, 'solo i job annullati')
})
