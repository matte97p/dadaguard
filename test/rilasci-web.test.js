import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkBuild, durataTipica, motivoCorsa, comandoCron, statoCron, linkCron, livelloCorsa } from '../web/rilasci.js'

// I link e i comandi di un rilascio e di un cron, quanto dura «di solito», perche' una corsa e' fallita.
test('linkBuild: vince `altrove` del server, poi i link gia presenti, senza doppioni', () => {
  const l = linkBuild({ altrove: [{ chiave: 'github-commit', url: 'https://example.com/c' }], logsUrl: 'https://example.com/l', deployUrl: 'https://example.com/l' })
  assert.deepEqual(l.map((x) => x.href), ['https://example.com/c', 'https://example.com/l'])
})

test('durataTipica: la manda il server, e senza non se ne inventa una', () => {
  assert.equal(durataTipica({ durataTipicaMs: 5000, runs: [] }), 5000)
  assert.equal(durataTipica({ durataTipicaMs: null, runs: [{ outcome: 'ok', startedAt: 1, endedAt: 1001 }] }), null)
  assert.equal(durataTipica({}), null)
})

test('motivoCorsa: memoria, timeout, exit code, poi «errori nei log» per un fallimento con uscita 0', () => {
  const t = (k, v) => (v ? `${k}:${JSON.stringify(v)}` : k)
  assert.equal(motivoCorsa({ outcome: 'failed', exitCode: 137, stopReason: 'OutOfMemoryError: killed' }, t), 'runs.oom')
  assert.equal(motivoCorsa({ outcome: 'failed', timedOut: true }, t), 'runs.timedOut')
  assert.equal(motivoCorsa({ outcome: 'failed', exitCode: 2 }, t), 'runs.exit:{"code":2}')
  assert.equal(motivoCorsa({ outcome: 'failed', exitCode: 0 }, t), 'rilasci.cron.motivo.erroriNeiLog')
  assert.equal(motivoCorsa({ outcome: 'ok' }, t), null)
})

test('comandoCron e linkCron: solo da un log group certo, mai inventato', () => {
  assert.equal(comandoCron({ type: 'lambda', function: 'job-a', region: 'eu-west-1' }), "aws logs tail /aws/lambda/job-a --since 1h --region 'eu-west-1'")
  assert.equal(comandoCron({ type: 'ecs-scheduled' }), null)
  const l = linkCron({ logGroup: '/ecs/demo/x', region: 'eu-west-1' })
  assert.equal(l.length, 1)
  assert.match(l[0].href, /log-group\/\$252Fecs\$252Fdemo\$252Fx$/)
  assert.deepEqual(linkCron({ type: 'prefect' }), [])
})

test('statoCron: fallito, in corso, non partito, spento', () => {
  assert.equal(statoCron({ runs: [{ running: true }, { outcome: 'failed' }] }), 'crit')
  assert.equal(statoCron({ runs: [{ running: true }, { outcome: 'ok' }] }), 'info')
  assert.equal(statoCron({ enabled: true, runs: [] }), 'warn')
  assert.equal(statoCron({ enabled: false, runs: [] }), 'off')
  assert.equal(statoCron({ runs: [{ outcome: 'ok' }, { outcome: 'failed' }] }), 'ok')
  assert.equal(livelloCorsa({ outcome: 'unknown' }), 'warn')
})
