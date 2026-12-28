import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modificheVere, recentChanges, resourceName } from '../server/changes.js'

test('resourceName: per tipo prende l’identificatore giusto', () => {
  assert.equal(resourceName({ aws: { type: 'lambda', function: 'fn' } }), 'fn')
  assert.equal(resourceName({ aws: { type: 'ecs', cluster: 'c', service: 'web' } }), 'web')
  assert.equal(resourceName({ aws: { type: 'rds', cluster: 'db' } }), 'db')
  assert.equal(resourceName({ aws: { type: 'rds', instance: 'i1' } }), 'i1')
  assert.equal(resourceName({ aws: { type: 's3', bucket: 'b' } }), 'b')
})

test('resourceName: arn → ultimo segmento (sns/sfn)', () => {
  assert.equal(resourceName({ aws: { type: 'sns', arn: 'arn:aws:sns:eu-west-1:111:my-topic' } }), 'my-topic')
})

test('resourceName: identificatore o tipo mancante → null', () => {
  assert.equal(resourceName({ aws: { type: 'lambda' } }), null)
  assert.equal(resourceName({ aws: { type: 'boh', x: 1 } }), null)
  assert.equal(resourceName({}), null)
})

const evento = (EventName, extra = {}) => ({ EventTime: new Date(1_700_000_000_000), EventName, EventSource: 'lambda.amazonaws.com', ReadOnly: 'false', ...extra })

// Su un cron ogni giro prende un ruolo: l'elenco delle modifiche era una fila di `AssumeRole`.
test('modificheVere: letture e ruoli presi in prestito non sono modifiche', () => {
  const r = modificheVere([evento('AssumeRole', { EventSource: 'sts.amazonaws.com' }), evento('GetFunction', { ReadOnly: 'true' }), evento('UpdateFunctionCode', { Username: 'ci' }), evento('DeleteFunction', { CloudTrailEvent: '{"errorCode":"AccessDenied"}' })])
  assert.deepEqual(r.map((x) => [x.eventName, x.user, x.errorCode]), [['UpdateFunctionCode', 'ci', null], ['DeleteFunction', null, 'AccessDenied']])
})

const svc = { name: 'worker', aws: { type: 'lambda', function: 'worker', region: 'eu-west-1' } }
const ct = (pagine) => {
  let i = 0
  return { chiamate: () => i, send: async () => ({ Events: pagine[Math.min(i, pagine.length - 1)], NextToken: ++i < pagine.length ? `p${i}` : undefined }) }
}

test('recentChanges: una prima pagina di soli AssumeRole non nasconde il rilascio nella seconda', async () => {
  const rumore = Array.from({ length: 50 }, () => evento('AssumeRole', { EventSource: 'sts.amazonaws.com' }))
  const r = await recentChanges(svc, {}, { client: ct([rumore, [evento('UpdateFunctionCode')]]) })
  assert.deepEqual([r.changes.length, r.parziale], [1, false])
})

test('recentChanges: se si ferma prima della fine lo dice', async () => {
  const client = ct(Array.from({ length: 9 }, () => []))
  const r = await recentChanges(svc, {}, { client })
  assert.deepEqual([r.changes, r.parziale, client.chiamate()], [[], true, 4])
})
