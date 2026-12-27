import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../server/checks/runtime.js'
import { makeT } from '../server/i18n.js'
import { awsFinto } from './awsFinto.js'

// La salute dei target esiste perché «2/2 task attivi» non dice se il load balancer manda traffico
// (#84). Se non si riesce a leggerla, il conteggio dei task da solo non basta per dire verde.
let n = 0
const ecs = async ({ running = 2, desired = 2, conLb = true, rollout = 'COMPLETED' }, lang = 'en') => {
  const nome = `api-${++n}` // le letture restano in cache per servizio
  const finto = awsFinto({
    DescribeServicesCommand: {
      services: [{
        desiredCount: desired,
        runningCount: running,
        loadBalancers: conLb ? [{ targetGroupArn: `arn:tg/${nome}` }] : [],
        deployments: [{ status: 'PRIMARY', rolloutState: rollout, createdAt: new Date(Date.now() - 86_400_000) }],
      }],
    },
  }) // DescribeTargetHealth non dichiarato → negato
  try {
    return await run({ name: nome, aws: { type: 'ecs', cluster: 'prod', service: nome } }, { t: makeT(lang), region: 'eu-west-1' })
  } finally {
    finto.ripristina()
  }
}

test('ecs: task a posto ma target non leggibili → unknown, e il testo dice perché', async () => {
  for (const [lang, atteso] of [['it', /salute dei target non leggibile/], ['en', /target health unreadable/]]) {
    const r = await ecs({}, lang)
    assert.equal(r.status, 'unknown')
    assert.match(r.reason, atteso)
    assert.match(r.summary, atteso)
    assert.equal(r.targetHealth, null)
    assert.equal(r.runningCount, 2, 'i conteggi letti restano')
  }
})

test('ecs: un guasto visto dai task non diventa «non lo so»', async () => {
  assert.equal((await ecs({ running: 0 })).status, 'down')
  assert.equal((await ecs({ running: 1 })).status, 'degraded')
})

test('ecs: a riposo, senza load balancer o durante un rilascio non cambia niente', async () => {
  assert.equal((await ecs({ running: 0, desired: 0 })).status, 'idle')
  assert.equal((await ecs({ conLb: false })).status, 'up')
  assert.equal((await ecs({ rollout: 'IN_PROGRESS' })).status, 'up')
})

test('alb: attivo ma target non leggibili → unknown, non un guasto', async () => {
  const LoadBalancers = [{ LoadBalancerArn: 'lb', State: { Code: 'active' } }]
  for (const risposte of [{}, { DescribeTargetGroupsCommand: { TargetGroups: [{ TargetGroupArn: 'tg' }] } }]) {
    const finto = awsFinto({ DescribeLoadBalancersCommand: { LoadBalancers }, ...risposte })
    const r = await run({ name: 'web', aws: { type: 'alb', name: 'web' } }, { t: makeT('en') }).finally(finto.ripristina)
    assert.equal(r.status, 'unknown')
    assert.match(r.reason, /target health unreachable/)
  }
})
