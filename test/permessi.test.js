import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import express from 'express'
import { ROTTE, chiSei, chiaviDi, leggiPermessi, proteggi, verificaLogin } from '../server/permessi.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const altra = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' }
const chiavi = async (kid) => (kid === 'k1' ? jwk : null)

const permessi = leggiPermessi({
  cloudflareAccess: { team: 'acme', aud: 'aud-1' },
  aree: { soldi: ['Anna@example.com'], accessi: ['@mail.example.org'] },
})
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const ORA = Math.floor(Date.now() / 1000)
function login(corpo = {}, { testa = {}, chiave = privateKey } = {}) {
  const t = `${b64({ alg: 'RS256', kid: 'k1', ...testa })}.${b64({ iss: 'https://acme.cloudflareaccess.com', aud: ['aud-1'], exp: ORA + 600, email: 'anna@example.com', ...corpo })}`
  return `${t}.${sign('RSA-SHA256', Buffer.from(t), chiave).toString('base64url')}`
}
const prova = (token) => verificaLogin(token, { ...permessi, chiavi })

test('un login firmato dal team dice chi e\'', async () => {
  assert.deepEqual(await prova(login({ email: 'Anna@Example.com' })), { email: 'anna@example.com', motivo: null })
})

test('un login di cui non ci si puo\' fidare non dice niente', async () => {
  const [t, c] = login().split('.')
  const casi = {
    'firma di un\'altra chiave': login({}, { chiave: altra.privateKey }),
    'corpo cambiato dopo la firma': `${t}.${b64({ iss: 'https://acme.cloudflareaccess.com', aud: ['aud-1'], exp: ORA + 600, email: 'capo@example.com' })}.${login().split('.')[2]}`,
    'algoritmo none': `${b64({ alg: 'none', kid: 'k1' })}.${c}.`,
    'altra applicazione': login({ aud: ['aud-2'] }),
    'altro team': login({ iss: 'https://altri.cloudflareaccess.com' }),
    scaduto: login({ exp: ORA - 600 }),
    'senza scadenza': login({ exp: undefined }),
    'non ancora valido': login({ nbf: ORA + 600 }),
    'chiave sconosciuta': login({}, { testa: { kid: 'k9' } }),
    'token di servizio, senza persona': login({ email: undefined, common_name: 'robot' }),
    'testo a caso': 'abc',
  }
  for (const [nome, token] of Object.entries(casi)) assert.deepEqual(await prova(token), { email: null, motivo: 'loginNonValido' }, nome)
  assert.equal((await prova(undefined)).motivo, 'senzaLogin')
  assert.equal((await verificaLogin(login(), { ...permessi, chiavi: async () => { throw new Error('rete') } })).motivo, 'loginNonLetto')
})

const come = (email) => chiSei({ 'cf-access-jwt-assertion': email && login({ email }) }, permessi, { chiavi })

test('ogni area si apre a chi e\' scritto li\', per email o per dominio', async () => {
  assert.deepEqual((await come('anna@example.com')).aree, { soldi: true, accessi: false })
  assert.deepEqual((await come('luca@mail.example.org')).aree, { soldi: false, accessi: true })
  assert.deepEqual((await come('luca@mail.example.org.finto')).aree, { soldi: false, accessi: false })
  assert.equal((await come('altri@example.com')).motivo, 'nonInElenco')
})

const conAws = leggiPermessi({ cloudflareAccess: { team: 'acme', aud: 'aud-1' }, aree: { soldi: [{ aws: 'costs-readonly' }, 'capo@example.com'], accessi: { aws: 'org-admin' } } })
const comeAws = (email, conPermesso) => chiSei({ 'cf-access-jwt-assertion': email && login({ email }) }, conAws, { chiavi, conPermesso })

test('un\'area si apre a chi ha il permesso AWS, e a chi non ce l\'ha dice quale chiedere', async () => {
  const chiesti = []
  const conPermesso = async (nomi) => {
    chiesti.push(nomi)
    return new Map([['costs-readonly', new Set(['anna@example.com'])]])
  }
  assert.deepEqual(await comeAws('Anna@example.com', conPermesso), { email: 'anna@example.com', aree: { soldi: true, accessi: false }, motivo: 'nonInElenco', serve: { accessi: ['org-admin'] } })
  assert.deepEqual((await comeAws('luca@example.com', conPermesso)).serve, { soldi: ['costs-readonly'], accessi: ['org-admin'] })
  assert.deepEqual(chiesti[0], ['costs-readonly', 'org-admin'])
  chiesti.length = 0
  assert.deepEqual((await comeAws(null, conPermesso)).aree, { soldi: false, accessi: false })
  assert.equal(chiesti.length, 0, 'senza un login valido non si chiede niente ad AWS')
})

test('se i permessi AWS non si leggono resta chiuso, ma non si dice «non ce l\'hai»', async () => {
  const rotto = async () => { throw new Error('rete') }
  assert.deepEqual(await comeAws('anna@example.com', rotto), { email: 'anna@example.com', aree: { soldi: false, accessi: false }, motivo: 'permessiNonLetti', serve: { soldi: ['costs-readonly'], accessi: ['org-admin'] } })
  assert.equal((await comeAws('capo@example.com', rotto)).aree.soldi, true, 'chi entra per email non dipende da AWS')
})

test('senza sapere chi e\' le aree elencate restano chiuse; senza la sezione tutto e\' aperto', async () => {
  assert.deepEqual(await come(null), { email: null, aree: { soldi: false, accessi: false }, motivo: 'senzaLogin', serve: {} })
  assert.deepEqual(await chiSei({}, null), { email: null, aree: { soldi: true, accessi: true }, motivo: null, serve: {} })
  const soloSoldi = leggiPermessi({ cloudflareAccess: { team: 'acme', aud: 'x' }, aree: { soldi: [] } })
  assert.deepEqual((await chiSei({}, soloSoldi)).aree, { soldi: false, accessi: true }, 'un elenco vuoto chiude, un\'area non nominata resta aperta')
})

test('una sezione scritta male ferma la config, non apre in silenzio', () => {
  const cloudflareAccess = { team: 'acme', aud: 'x' }
  assert.equal(leggiPermessi(undefined), null)
  for (const doc of [
    { cloudflareAccess, aree: { soldii: ['a@example.com'] } },
    { cloudflareAccess, aree: { soldi: ['anna'] } },
    { cloudflareAccess, aree: { soldi: [{ aws: '' }] } },
    { cloudflareAccess, aree: { soldi: [{ aws: 'costs-readonly', account: 'production' }] } },
    { cloudflareAccess, aree: { soldi: [{ gruppo: 'finance' }] } },
    { cloudflareAccess, aree: ['soldi'] },
    { aree: { soldi: ['a@example.com'] } },
    { cloudflareAccess: { team: 'acme' }, aree: {} },
    { cloudflareAccess: { team: 'acme.example.com/', aud: 'x' }, aree: {} },
    [],
  ]) assert.throws(() => leggiPermessi(doc), /config non valido/, JSON.stringify(doc))
})

test('le chiavi: una lettura sola per tutti, rilette quando ruotano, mai a raffica', async () => {
  let ora = 0
  let letture = 0
  let giu = false
  let keys = [{ kid: 'k1' }]
  const leggi = async () => {
    letture++
    if (giu) throw new Error('rete')
    return { ok: true, json: async () => ({ keys }) }
  }
  const di = chiaviDi('https://acme.cloudflareaccess.com', { leggi, adesso: () => ora })
  await Promise.all([di('k1'), di('k1')])
  assert.equal(letture, 1)
  for (let i = 0; i < 5; i++) assert.equal(await di('inventata'), null)
  assert.equal(letture, 1, 'una chiave inventata non fa rileggere a ogni richiesta')
  keys = [{ kid: 'k2' }]
  ora += 61_000
  assert.equal((await di('k2')).kid, 'k2')
  giu = true
  ora += 2 * 60 * 60_000
  assert.equal((await di('k2')).kid, 'k2', 'le chiavi gia\' note reggono un guasto di Cloudflare')
  await assert.rejects(di('k3'))
})

test('il server rifiuta i dati, non solo la voce di menu', async () => {
  const app = express()
  proteggi(app, () => permessi, { chiavi })
  app.get('*', (_req, res) => res.json({ dato: 1 }))
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
  try {
    const stato = async (via, email) => (await fetch(`http://127.0.0.1:${server.address().port}${via}`, { headers: email ? { 'cf-access-jwt-assertion': login({ email }) } : { 'cf-access-authenticated-user-email': 'anna@example.com' } })).status
    for (const via of ['/api/costs', '/api/costs/', '/API/Costs/daily?x=1', '/api/budgets']) {
      assert.equal(await stato(via, 'anna@example.com'), 200, via)
      assert.equal(await stato(via, 'altri@example.com'), 403, via)
      assert.equal(await stato(via), 403, `${via}: l'intestazione con l'email in chiaro non basta`)
    }
    assert.equal(await stato('/api/iam/policies', 'anna@example.com'), 403)
    assert.equal(await stato('/api/status'), 200)
    assert.equal(await stato('/healthz'), 200)
  } finally {
    server.close()
  }
})

// Le rotte che ogni login vede. Una rotta nuova va messa qui o in ROTTE: dimenticarla fa fallire questo test,
// invece di lasciare aperto un dato che qualcuno crede chiuso.
const APERTE = ['/healthz', '/readyz', '/metrics', '/assets/*', '*',
  ...['status', 'public-status', 'selfcheck', 'accounts', 'discover', 'deploys', 'deploys/tempi', 'deploys/storico', 'rilasci', 'attesa', 'servizi/andamento', 'servizio/metriche', 'quadro', 'topology', 'network', 'finestre', 'logs', 'runs', 'runs/storico', 'runs/logs', 'task-metrics', 'history', 'events', 'drift/layers', 'drift/run', 'drift/job/:id', 'watchlist/add', 'watchlist/remove'].map((r) => `/api/${r}`)]

test('ogni rotta del server e\' aperta a tutti o dentro un\'area, e la guardia sta prima di tutte', () => {
  const testo = readFileSync(new URL('../server/index.js', import.meta.url), 'utf8')
  const rotte = [...testo.matchAll(/^\s*app\.(?:get|post|put|patch|delete|all)\('([^']+)'/gm)].map((m) => m[1])
  assert.ok(rotte.length > 40)
  const prefissi = Object.values(ROTTE).flat()
  const dentro = (r) => prefissi.some((p) => r === p || r.startsWith(`${p}/`))
  assert.deepEqual(rotte.filter((r) => !dentro(r) && !APERTE.includes(r)), [], 'rotte da mettere in un\'area o fra le aperte')
  assert.deepEqual(APERTE.filter((r) => dentro(r)), [])
  for (const p of prefissi) assert.ok(rotte.some((r) => r === p || r.startsWith(`${p}/`)), `${p} non esiste piu'`)
  assert.ok(testo.indexOf('proteggi(app') < testo.search(/^app\.get\(/m))
})
