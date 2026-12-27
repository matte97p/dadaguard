import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { FAIL_ON, parseFailOn, shouldFail } from '../server/cliPolicy.js'

test('parseFailOn: absent flag keeps the default', () => {
  assert.equal(parseFailOn([]), 'down')
  assert.equal(parseFailOn(['--json']), 'down')
})

test('parseFailOn: every documented value is accepted', () => {
  for (const v of FAIL_ON) assert.equal(parseFailOn(['--fail-on', v]), v)
})

test('parseFailOn: a typo or a missing value is an error, never the default', () => {
  assert.throws(() => parseFailOn(['--fail-on', 'degradd']), /'degradd'.*down \| degraded \| unknown/)
  assert.throws(() => parseFailOn(['--fail-on']), /no value/)
  assert.throws(() => parseFailOn(['--fail-on', '--json']), /no value/)
})

test('every accepted value is a real policy: only `none` ignores a down service', () => {
  for (const v of FAIL_ON) assert.equal(shouldFail([{ overall: 'down', checks: {} }], v), v !== 'none')
})

test('check CLI: an invalid --fail-on exits 2 before reading anything', () => {
  const script = fileURLToPath(new URL('../scripts/check.js', import.meta.url))
  const r = spawnSync(process.execPath, [script, '--fail-on', 'degradd'], { encoding: 'utf8', timeout: 60_000 })
  assert.equal(r.status, 2, r.stderr)
  assert.match(r.stderr, /invalid --fail-on: 'degradd'/)
  assert.equal(r.stdout, '')
})
