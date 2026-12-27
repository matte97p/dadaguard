import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { run } from '../server/checks/secrets.js'
import { makeT } from '../server/i18n.js'

// Una CLI Doppler finta nel PATH: il check passa dal suo codice vero (execFile, parsing, confronto),
// senza rete né login. `truncateList` mancava fra gli import e il ReferenceError finiva nel `catch`
// del check: i secret mancanti uscivano come «Doppler non disponibile» (unknown) invece di degraded.
let dir
const pathPrima = process.env.PATH

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dadaguard-doppler-'))
  const cli = `#!/bin/sh
case "$*" in
  *"--config prod"*) echo '{"API_KEY":{"computed":"valore-segreto"},"DB_URL":{"computed":"valore-segreto"}}' ;;
  *"--config staging"*) echo '{"API_KEY":{"computed":"valore-segreto"}}' ;;
  *) echo 'Unable to find config' >&2; exit 1 ;;
esac
`
  await writeFile(join(dir, 'doppler'), cli, { mode: 0o755 })
  process.env.PATH = `${dir}${delimiter}${pathPrima}`
})

after(async () => {
  process.env.PATH = pathPrima
  await rm(dir, { recursive: true, force: true })
})

const servizio = (config, compareWith) => ({ doppler: { project: 'acme', config, compareWith } })

test('doppler: un secret presente nel riferimento e assente qui → degraded, col nome', async () => {
  for (const lang of ['it', 'en']) {
    const r = await run(servizio('staging', 'prod'), { t: makeT(lang) })
    assert.equal(r.status, 'degraded')
    assert.equal(r.missing, 1)
    assert.match(r.summary, /DB_URL/)
    assert.doesNotMatch(JSON.stringify(r), /valore-segreto/, 'solo nomi, mai valori')
  }
})

test('doppler: nessun secret mancante → up', async () => {
  const r = await run(servizio('prod', 'staging'), { t: makeT('en') })
  assert.equal(r.status, 'up')
  assert.equal(r.count, 2)
})

test('doppler: config inesistente → unknown, non degraded', async () => {
  const r = await run(servizio('inesistente'), { t: makeT('en') })
  assert.equal(r.status, 'unknown')
})
