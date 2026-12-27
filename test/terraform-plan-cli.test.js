import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../scripts/plan.js', import.meta.url))

test('plan CLI: file input prints a sanitized JSON report', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dadaguard-plan-'))
  try {
    const file = join(dir, 'plan.json')
    await writeFile(file, JSON.stringify({
      resource_changes: [{
        address: 'aws_instance.api',
        type: 'aws_instance',
        change: { actions: ['update'], before: { password: 'secret-old' }, after: { password: 'secret-new' } },
      }],
    }))
    const result = spawnSync(process.execPath, [script, file], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout, /secret-old|secret-new/)
    const report = JSON.parse(result.stdout)
    assert.equal(report.changes[0].action, 'update')
    assert.deepEqual(report.changes[0].changedAttributes, ['password'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('plan CLI: stdin input works without writing a report file', () => {
  const input = JSON.stringify({ resource_changes: [] })
  const result = spawnSync(process.execPath, [script, '-'], { input, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).changes, [])
})

test('plan CLI: missing argument returns usage error', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Usage:/)
})

test('plan CLI: a parse error never quotes the start of the input', () => {
  // The offending token at the very beginning is the case where V8 echoes the input back.
  for (const input of ['s3cr3t', 'password=s3cr3t', '{"a":s3cr3t}', '']) {
    const result = spawnSync(process.execPath, [script, '-'], { input, encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /not valid JSON/)
    assert.doesNotMatch(result.stderr, /s3cr3t|password|Unexpected/)
  }
})

test('plan CLI: malformed JSON exits non-zero without echoing input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dadaguard-plan-invalid-'))
  try {
    const file = join(dir, 'invalid.json')
    await writeFile(file, '{"token":"do-not-print-me"')
    const result = spawnSync(process.execPath, [script, file], { encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.doesNotMatch(result.stderr, /do-not-print-me/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
