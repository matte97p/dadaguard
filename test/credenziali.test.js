import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ricordaCredenziali } from '../server/runtime/credenziali.js'

// QUANTE VOLTE SI CHIEDONO LE CREDENZIALI. Condividere il provider dell'SDK sembrava bastare, e lo diceva anche un
// commento. Quindi la prova si fa due volte: sulla regola, e con l'SDK vero contro un finto AWS che conta.
const MINUTO = 60_000
const finto = (durata) => {
  let n = 0
  const provider = async () => { n++; await null; return { accessKeyId: `k${n}`, ...(durata ? { expiration: new Date(ora.t + durata) } : {}) } }
  const ora = { t: 1_000_000 }
  return { ora, volte: () => n, chiedi: ricordaCredenziali(provider, { adesso: () => ora.t }) }
}

test('chi chiede insieme aspetta la stessa richiesta, chi chiede dopo la riusa', async () => {
  const f = finto(60 * MINUTO)
  const tutte = await Promise.all([f.chiedi(), f.chiedi(), f.chiedi()])
  assert.deepEqual(tutte.map((c) => c.accessKeyId), ['k1', 'k1', 'k1'])
  f.ora.t += 54 * MINUTO
  assert.equal((await f.chiedi()).accessKeyId, 'k1')
  f.ora.t += 2 * MINUTO // a quattro minuti dalla scadenza si rinnovano
  assert.equal((await f.chiedi()).accessKeyId, 'k2')
  assert.equal(f.volte(), 2)
})

test('credenziali che durano poco non nascono già scadute, e quelle fisse si rileggono', async () => {
  const breve = finto(4 * MINUTO)
  await breve.chiedi()
  breve.ora.t += MINUTO
  await breve.chiedi()
  assert.equal(breve.volte(), 1)
  breve.ora.t += 2 * MINUTO
  await breve.chiedi()
  assert.equal(breve.volte(), 2)

  const fisse = finto(null)
  await fisse.chiedi()
  fisse.ora.t += 4 * MINUTO
  await fisse.chiedi()
  assert.equal(fisse.volte(), 1)
  fisse.ora.t += 2 * MINUTO
  await fisse.chiedi()
  assert.equal(fisse.volte(), 2)
})

test('un errore non si ricorda: dopo un nuovo accesso si riparte', async () => {
  let accesso = false
  const chiedi = ricordaCredenziali(async () => { if (!accesso) throw new Error('sessione scaduta'); return { accessKeyId: 'k' } })
  await assert.rejects(Promise.all([chiedi(), chiedi()]), /sessione scaduta/)
  accesso = true
  assert.equal((await chiedi()).accessKeyId, 'k')
})

// L'SDK VERO. Un server locale risponde come STS, come il portale SSO e come Lambda, e conta.
const conta = { AssumeRole: 0, sso: 0, letture: 0 }
const scade = Date.now() + 60 * MINUTO
const server = createServer((req, res) => {
  let corpo = ''
  req.on('data', (c) => (corpo += c))
  req.on('end', () => {
    if (corpo.includes('Action=AssumeRole')) {
      conta.AssumeRole++
      res.setHeader('content-type', 'text/xml')
      return res.end(`<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult><Credentials><AccessKeyId>finta</AccessKeyId><SecretAccessKey>finta</SecretAccessKey><SessionToken>finto</SessionToken><Expiration>${new Date(scade).toISOString()}</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>`)
    }
    res.setHeader('content-type', 'application/json')
    if (req.url.startsWith('/federation/credentials')) {
      conta.sso++
      return res.end(JSON.stringify({ roleCredentials: { accessKeyId: 'finta', secretAccessKey: 'finta', sessionToken: 'finto', expiration: scade } }))
    }
    conta.letture++
    res.end('{}')
  })
})
const casa = await mkdtemp(join(tmpdir(), 'dadaguard-credenziali-'))
await new Promise((r) => server.listen(0, '127.0.0.1', r))
after(async () => { server.close(); server.closeAllConnections(); await rm(casa, { recursive: true, force: true }) })
await mkdir(join(casa, '.aws', 'sso', 'cache'), { recursive: true })
await writeFile(join(casa, '.aws', 'config'), `[profile acme]
sso_session = acme
sso_account_id = 111122223333
sso_role_name = ReadOnly
region = eu-west-1
[sso-session acme]
sso_region = eu-west-1
sso_start_url = https://acme.example/start
`)
await writeFile(join(casa, '.aws', 'sso', 'cache', `${createHash('sha1').update('acme').digest('hex')}.json`), JSON.stringify({ accessToken: 'finto', expiresAt: new Date(scade).toISOString() }))
for (const k of ['AWS_PROFILE', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_SESSION_TOKEN']) delete process.env[k]
Object.assign(process.env, { HOME: casa, USERPROFILE: casa, AWS_ENDPOINT_URL: `http://127.0.0.1:${server.address().port}`, AWS_ACCESS_KEY_ID: 'finta', AWS_SECRET_ACCESS_KEY: 'finta' })
const { clientOpts } = await import('../server/runtime/awsClient.js')
const { LambdaClient, GetFunctionConfigurationCommand } = await import('@aws-sdk/client-lambda')
const leggi = (aws) => new LambdaClient(clientOpts({ region: 'eu-west-1', ...aws })).send(new GetFunctionConfigurationCommand({ FunctionName: 'x' }))
const dieci = async (aws) => {
  await Promise.all(Array.from({ length: 5 }, () => leggi(aws)))
  for (let i = 0; i < 5; i++) await leggi(aws)
}

test('dieci client con lo stesso ruolo fanno un AssumeRole, e un altro ruolo ne fa uno suo', async () => {
  await dieci({ roleArn: 'arn:aws:iam::111122223333:role/dadaguard' })
  assert.deepEqual([conta.AssumeRole, conta.letture], [1, 10])
  await leggi({ roleArn: 'arn:aws:iam::444455556666:role/dadaguard' })
  assert.equal(conta.AssumeRole, 2)
})

test('dieci client con lo stesso profilo SSO fanno una richiesta al portale', async () => {
  conta.letture = 0
  await dieci({ profile: 'acme' })
  assert.deepEqual([conta.sso, conta.letture], [1, 10])
})
