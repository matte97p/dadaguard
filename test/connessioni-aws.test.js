import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { LambdaClient, GetFunctionConfigurationCommand } from '@aws-sdk/client-lambda'
import { ECSClient, ListClustersCommand } from '@aws-sdk/client-ecs'
import { clientOpts } from '../server/runtime/awsClient.js'

// QUANTE CONNESSIONI SI APRONO. I client nascono quasi per ogni lettura: se ognuno ha il suo gestore HTTP, ogni
// lettura paga DNS e TLS. Con l'SDK vero, contro un server locale che le conta.
let connessioni = 0
let letture = 0
const server = createServer((req, res) => {
  letture++
  req.resume().on('end', () => res.setHeader('content-type', 'application/json').end('{}'))
}).on('connection', () => connessioni++)
await new Promise((r) => server.listen(0, '127.0.0.1', r))
after(() => { server.close(); server.closeAllConnections() })
const endpoint = `http://127.0.0.1:${server.address().port}`
const opzioni = (region) => ({ ...clientOpts({ region }), endpoint, credentials: { accessKeyId: 'finta', secretAccessKey: 'finta' } })

test('dieci letture con dieci client passano dalla stessa connessione', async () => {
  for (let i = 0; i < 5; i++) {
    await new LambdaClient(opzioni('eu-west-1')).send(new GetFunctionConfigurationCommand({ FunctionName: 'x' }))
    await new ECSClient(opzioni('eu-west-2')).send(new ListClustersCommand({}))
  }
  assert.deepEqual([letture, connessioni], [10, 1])
})

test('nessuno chiude un client: chiuderebbe le connessioni di tutti', async () => {
  const file = (await readdir(new URL('../server/', import.meta.url), { recursive: true })).filter((f) => f.endsWith('.js'))
  assert.ok(file.length > 50)
  for (const f of file) {
    const codice = (await readFile(new URL(`../server/${f}`, import.meta.url), 'utf8')).replace(/^\s*\/\/.*$/gm, '')
    assert.doesNotMatch(codice, /\.destroy\(\)/, f)
  }
})
