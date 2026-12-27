import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as attendi } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Lo script vero, dal processo vero: è lì che i log finivano in mezzo al JSON. AWS non risponde
// (l'indirizzo è una porta chiusa), e un servizio dichiarato basta ad avere un risultato.
const script = fileURLToPath(new URL('../scripts/check.js', import.meta.url))
const env = {
  ...process.env,
  DADAGUARD_CONFIG: 'accounts: { p: { region: eu-west-1 } }\nservices:\n  - { name: coda, account: p, aws: { type: sqs, queue: coda } }\n',
  AWS_ACCESS_KEY_ID: 'x',
  AWS_SECRET_ACCESS_KEY: 'x',
  AWS_ENDPOINT_URL: 'http://127.0.0.1:9',
  DADAGUARD_AWS_MAX_ATTEMPTS: '1',
}
const check = (args, extra = {}) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 60_000, env: { ...env, ...extra } })

test('check --json: stdout è solo JSON, i log vanno su stderr', () => {
  for (const LOG_LEVEL of ['info', 'debug']) {
    const r = check(['--json'], { LOG_LEVEL })
    const out = JSON.parse(r.stdout)
    assert.equal(out.services.find((s) => s.name === 'coda').checks.runtime.status, 'unknown')
    assert.match(r.stderr, /"msg":"status"/)
  }
})

test('check --json: una flotta grande arriva intera anche a chi legge piano', async () => {
  const servizi = Array.from({ length: 200 }, (_, i) => `  - { name: coda${i}, account: p, aws: { type: sqs, queue: coda${i} } }`).join('\n')
  const p = spawn(process.execPath, [script, '--json'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...env, DADAGUARD_CONFIG: `accounts: { p: { region: eu-west-1 } }\nservices:\n${servizi}\n` },
  })
  const uscita = new Promise((r) => p.on('exit', r))
  // Nessuno legge finché il buffer della pipe non è pieno: è lì che l'uscita anticipata tagliava.
  await Promise.race([uscita, attendi(3000)])
  let out = ''
  for await (const pezzo of p.stdout) out += pezzo
  assert.ok(out.length > 65_536, `solo ${out.length} byte: il caso non prova niente`)
  assert.equal(JSON.parse(out).services.length, 200)
  assert.equal(await uscita, 0)
})

test('check senza --json: la tabella resta su stdout', () => {
  const r = check([])
  assert.match(r.stdout, /\? coda/)
  assert.match(r.stdout, /→ OK/)
})
