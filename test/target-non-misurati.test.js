import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../server/checks/runtime.js'
import { makeT } from '../server/i18n.js'
import { awsFinto } from './awsFinto.js'

// La salute dei target come la risponde AWS, letta dal check intero: card, motivo e testo per la chat.
const t = (id, State, Reason) => ({ Target: { Id: id }, TargetHealth: { State, Reason } })
const SPENTO = t('fn', 'unavailable', 'Target.HealthCheckDisabled')

// `gruppi`: un elenco di target per ogni target group.
async function leggi(tipo, gruppi, lang = 'en') {
  const id = `${tipo}-${++leggi.n}` // le letture restano in cache per nome
  const arn = gruppi.map((_, i) => `arn:tg/${id}/${i}`)
  const finto = awsFinto({
    DescribeLoadBalancersCommand: { LoadBalancers: [{ LoadBalancerArn: 'lb', State: { Code: 'active' } }] },
    DescribeTargetGroupsCommand: { TargetGroups: arn.map((TargetGroupArn) => ({ TargetGroupArn })) },
    DescribeTargetHealthCommand: ({ TargetGroupArn }) => ({ TargetHealthDescriptions: gruppi[arn.indexOf(TargetGroupArn)] }),
    DescribeServicesCommand: {
      services: [{
        desiredCount: 1,
        runningCount: 1,
        loadBalancers: arn.map((targetGroupArn) => ({ targetGroupArn })),
        deployments: [{ status: 'PRIMARY', rolloutState: 'COMPLETED', createdAt: new Date(Date.now() - 86_400_000) }],
      }],
    },
  })
  const aws = tipo === 'alb' ? { type: 'alb', name: id } : { type: 'ecs', cluster: 'prod', service: id }
  return run({ name: id, aws }, { t: makeT(lang), region: 'eu-west-1' }).finally(finto.ripristina)
}
leggi.n = 0

test('alb: una Lambda con i controlli spenti non è GIÙ, è non misurata, e dice perché', async () => {
  for (const [lang, atteso] of [['it', /controlli di salute del target group sono spenti/], ['en', /health checks are off/]]) {
    const r = await leggi('alb', [[SPENTO]], lang)
    assert.equal(r.status, 'unknown')
    assert.match(r.reason, atteso)
    assert.match(r.summary, atteso)
    assert.equal(r.alert, undefined)
    assert.equal(r.unmeasured, 1)
    assert.equal(r.registered, 1)
  }
})

test('alb: accanto a target misurati decidono loro, e il non misurato è scritto', async () => {
  const bene = await leggi('alb', [[SPENTO], [t('a', 'healthy')]])
  assert.equal(bene.status, 'up')
  assert.equal(bene.summary, '1/1 healthy targets · 1 not measured')
  const male = await leggi('alb', [[SPENTO], [t('a', 'unhealthy', 'Target.Timeout')]])
  assert.equal(male.status, 'down')
  assert.match(male.alert, /^1 of 2 targets? unhealthy: a \(Target\.Timeout\)$/)
})

test('un target rotto che tiene le connessioni vecchie è un guasto, su load balancer ed ECS', async () => {
  for (const tipo of ['alb', 'ecs']) {
    const r = await leggi(tipo, [[t('a', 'healthy'), t('b', 'unhealthy.draining', 'Target.FailedHealthChecks')]])
    assert.equal(r.status, 'degraded', tipo)
    assert.match(r.alert, /b \(Target\.FailedHealthChecks\)/)
  }
})

test('ecs: task su e salute che AWS non sa dire → unknown col motivo, mai verde', async () => {
  const r = await leggi('ecs', [[t('a', 'unavailable', 'Elb.InternalError')]])
  assert.equal(r.status, 'unknown')
  assert.match(r.reason, /AWS cannot tell it/)
  assert.equal(r.runningCount, 1)
})
