import test from 'node:test'
import assert from 'node:assert/strict'
import { nearLimitQuotas } from '../server/quotas.js'
import { awsFinto, errore, negato } from './awsFinto.js'

const accounts = { alfa: { label: 'Alfa', profile: 'alfa', region: 'eu-west-1' } }
const quota = (code) => ({
  QuotaName: `Quota ${code}`,
  Value: 100,
  UsageMetric: { MetricNamespace: 'AWS/Usage', MetricName: 'ResourceCount', MetricDimensions: { Service: code } },
})
const usate = (n) => (input) => ({ MetricDataResults: input.MetricDataQueries.map((q) => ({ Id: q.Id, Values: [n] })) })

async function leggi(risposte) {
  const aws = awsFinto(risposte)
  try {
    return (await nearLimitQuotas(accounts)).accounts[0]
  } finally {
    aws.ripristina()
  }
}

test('quote: tutto letto, solo quelle vicine al limite e niente «non lette»', async () => {
  const a = await leggi({ ListServiceQuotasCommand: ({ ServiceCode }) => ({ Quotas: ServiceCode === 'ec2' ? [quota('ec2')] : [] }), GetMetricDataCommand: usate(90) })
  assert.deepEqual(a.quotas, [{ service: 'ec2', name: 'Quota ec2', used: 90, limit: 100, pct: 90 }])
  assert.equal('nonLette' in a, false)
})

test('quote: un servizio negato si dichiara, e gli altri restano', async () => {
  const a = await leggi({
    ListServiceQuotasCommand: ({ ServiceCode }) => (['rds', 'lambda'].includes(ServiceCode) ? negato() : { Quotas: ServiceCode === 'ec2' ? [quota('ec2')] : [] }),
    GetMetricDataCommand: usate(90),
  })
  assert.equal(a.quotas.length, 1)
  assert.equal(a.error, undefined)
  assert.deepEqual(a.nonLette.map((x) => x.service), ['lambda', 'rds'])
  assert.ok(a.nonLette.every((x) => x.error))
})

test('quote: i limiti letti ma l\'uso no non vuol dire «lontane dal limite»', async () => {
  const a = await leggi({ ListServiceQuotasCommand: ({ ServiceCode }) => ({ Quotas: ServiceCode === 'vpc' ? [quota('vpc')] : [] }), GetMetricDataCommand: negato() })
  assert.deepEqual(a.nonLette.map((x) => x.service), ['vpc'])
})

test('quote: nessun servizio letto, l\'account intero e\' in errore', async () => {
  const a = await leggi({ ListServiceQuotasCommand: negato() })
  assert.ok(a.error)
  assert.equal('quotas' in a, false)
})

test('quote: un servizio che in quella region non esiste non e\' una lettura mancata', async () => {
  const a = await leggi({ ListServiceQuotasCommand: ({ ServiceCode }) => (ServiceCode === 'kinesis' ? errore('NoSuchResourceException') : { Quotas: [] }) })
  assert.deepEqual(a, { account: 'alfa', label: 'Alfa', color: null, quotas: [] })
})
