// Una corsa ECS ancora viva nello storico dei cron. In un file suo: `awsFinto` sostituisce `send` sulla
// classe base, e i test di cronStorico.test.js la coprono client per client.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { awsFinto } from './awsFinto.js'
import { leggiStoricoCron } from '../server/cronStorico.js'

const MIN = 60_000
const ORA = 60 * MIN
const G = 24 * ORA
const ADESSO = Date.UTC(2026, 9, 20, 13, 30)

test('storico: l ultima corsa ancora viva non e fallita ne riuscita, quella morta si', async () => {
  // Stesso job con il battito, due volte: la corsa di oggi non ha ancora battuto. La prima volta ECS dice che
  // il task gira ancora, la seconda che non c'e' piu'.
  const oggi = ADESSO - 10 * ORA
  const ieri = oggi - G
  const storico = async (nome, vivi) => {
    const cron = { key: `prod/${nome}`, name: nome, type: 'ecs-scheduled', account: 'prod', region: 'eu-west-1', enabled: true, scheduleTz: null, scheduleExpr: 'cron(30 3 * * ? *)', scheduleMinutes: 1440, cluster: 'acme', taskDefinition: `arn:aws:ecs:eu-west-1:000000000000:task-definition/${nome}:1` }
    const aws = awsFinto({
      DescribeTaskDefinitionCommand: { taskDefinition: { registeredAt: new Date(ieri - G), containerDefinitions: [{ name: 'job', logConfiguration: { logDriver: 'awslogs', options: { 'awslogs-group': `/ecs/${nome}`, 'awslogs-stream-prefix': 'cron' } } }] }, tags: [] },
      ListTasksCommand: ({ cluster, family }) => (assert.deepEqual([cluster, family], ['acme', nome]), { taskArns: vivi.map((id) => `arn:aws:ecs:eu-west-1:000000000000:task/acme/${id}`) }),
      DescribeLogGroupsCommand: { logGroups: [{ logGroupName: `/ecs/${nome}`, retentionInDays: 30 }] },
      DescribeLogStreamsCommand: {
        logStreams: [
          { logStreamName: 'cron/job/oggi', firstEventTimestamp: oggi, lastEventTimestamp: oggi + MIN },
          { logStreamName: 'cron/job/ieri', firstEventTimestamp: ieri, lastEventTimestamp: ieri + MIN },
        ],
      },
      FilterLogEventsCommand: { events: [] },
      DescribeAlarmsCommand: { MetricAlarms: [{ AlarmName: `${nome}-heartbeat`, Namespace: 'Acme/Jobs', MetricName: 'Done', Statistic: 'Sum', Period: 3600, EvaluationPeriods: 26, ComparisonOperator: 'LessThanThreshold', Threshold: 1, TreatMissingData: 'breaching' }] },
      GetMetricDataCommand: { MetricDataResults: [{ Id: 'b0', Timestamps: [new Date(ieri + 20 * MIN)], Values: [1] }] },
    })
    try {
      const out = await leggiStoricoCron({ prod: { label: 'Production', profile: nome, region: 'eu-west-1' } }, { giorni: 7, tz: 'Europe/Rome', ora: ADESSO, leggiCron: async () => ({ crons: [cron], problems: [] }) })
      const r = out.crons[0]
      const somma = (k) => r[k].reduce((a, v) => a + (v ?? 0), 0)
      return { corse: somma('corse'), riuscite: somma('riuscite'), fallite: somma('fallite'), nonLette: somma('nonLette'), ultimaFallita: r.ultimaFallita }
    } finally {
      aws.ripristina()
    }
  }
  assert.deepEqual(await storico('acme-viva', ['oggi']), { corse: 2, riuscite: 1, fallite: 0, nonLette: 1, ultimaFallita: null })
  assert.deepEqual(await storico('acme-finita', []), { corse: 2, riuscite: 1, fallite: 1, nonLette: 0, ultimaFallita: oggi + MIN })
})
