import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../server/checks/runtime.js'
import { makeT } from '../server/i18n.js'
import { awsFinto, errore, negato } from './awsFinto.js'

// Una lettura che non è riuscita non è una lettura andata bene. Qui la PRIMA chiamata di ogni provider
// riesce e la seconda no: è il caso che tradiva, perché l'errore veniva ingoiato e restava il verde.
const prova = async (aws, risposte, lang = 'en') => {
  const finto = awsFinto(risposte)
  try {
    return await run({ name: 'x', aws }, { t: makeT(lang), region: 'eu-west-1' })
  } finally {
    finto.ripristina()
  }
}

test('s3: esposizione non leggibile → unknown, mai «privato»', async () => {
  for (const e of [negato(), errore('ThrottlingException')]) {
    const r = await prova({ type: 's3', bucket: 'b' }, { HeadBucketCommand: {}, GetBucketPolicyStatusCommand: e })
    assert.equal(r.status, 'unknown')
    assert.ok(r.reason)
  }
})

test('s3: nessuna bucket policy → privato; policy pubblica → degraded', async () => {
  const senza = await prova({ type: 's3', bucket: 'b' }, { HeadBucketCommand: {}, GetBucketPolicyStatusCommand: errore('NoSuchBucketPolicy') })
  assert.equal(senza.status, 'up')
  const pubblico = await prova({ type: 's3', bucket: 'b' }, { HeadBucketCommand: {}, GetBucketPolicyStatusCommand: { PolicyStatus: { IsPublic: true } } })
  assert.equal(pubblico.status, 'degraded')
})

const cluster = (Status) => ({
  DBClusters: [{ Status, Engine: 'aurora-postgresql', DBClusterMembers: [{ DBInstanceIdentifier: 'a', IsClusterWriter: true }, { DBInstanceIdentifier: 'b' }] }],
})

test('rds: cluster disponibile ma istanze non leggibili → unknown, non un «2/2» inventato', async () => {
  for (const lang of ['it', 'en']) {
    const r = await prova({ type: 'rds', cluster: 'c' }, { DescribeDBClustersCommand: cluster('available') }, lang)
    assert.equal(r.status, 'unknown')
    assert.match(r.reason, /aurora-postgresql/)
    assert.doesNotMatch(JSON.stringify(r), /2\/2|rds\./)
  }
})

test('rds: un cluster fermo resta down anche se le istanze non si leggono', async () => {
  const r = await prova({ type: 'rds', cluster: 'c' }, { DescribeDBClustersCommand: cluster('stopped') })
  assert.equal(r.status, 'down')
})

test('rds: istanze lette e tutte disponibili → up', async () => {
  const DBInstances = ['a', 'b'].map((DBInstanceIdentifier) => ({ DBInstanceIdentifier, DBInstanceStatus: 'available' }))
  const r = await prova({ type: 'rds', cluster: 'c' }, { DescribeDBClustersCommand: cluster('available'), DescribeDBInstancesCommand: { DBInstances } })
  assert.equal(r.status, 'up')
})

// Le metriche finte rispondono per nome, come fa CloudWatch: `null` = nessun punto.
const metriche = (valori) => ({
  GetMetricDataCommand: ({ MetricDataQueries }) => ({
    MetricDataResults: MetricDataQueries.map((q) => {
      const v = valori[q.MetricStat.Metric.MetricName]
      return { Id: q.Id, Values: v == null ? [] : [v], Timestamps: v == null ? [] : [new Date()] }
    }),
  }),
})

test('opensearch: nessuna metrica → unknown, non «cluster verde · 0 nodi»', async () => {
  const r = await prova({ type: 'opensearch', domain: 'non-esiste' }, metriche({}))
  assert.equal(r.status, 'unknown')
  assert.match(r.reason, /no cluster metrics/)
})

test('opensearch: con le metriche il colore resta quello di prima', async () => {
  const stato = async (red, yellow) =>
    (await prova({ type: 'opensearch', domain: 'd' }, metriche({ 'ClusterStatus.red': red, 'ClusterStatus.yellow': yellow, Nodes: 3 }))).status
  assert.equal(await stato(0, 0), 'up')
  assert.equal(await stato(0, 1), 'degraded')
  assert.equal(await stato(1, 0), 'down')
  assert.equal(await stato(null, null), 'up', 'i nodi ci sono: il cluster pubblica, nessun rosso')
})
