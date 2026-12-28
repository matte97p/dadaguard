import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { awsFinto, errore, negato } from './awsFinto.js'
import { discoverSchedules, testoProblema } from '../server/schedules.js'
import { discover } from '../server/discover.js'
import { networkTopology } from '../server/topology/network.js'
import { registroLetture } from '../server/topology/letture.js'
import { makeT } from '../server/i18n.js'

// UN CRON O UN SERVIZIO CHE AWS NON CI HA LASCIATO LEGGERE. Prima mancava dall'elenco, o risultava «senza VPC», senza
// che nessuno lo dicesse. Nomi inventati.
let aws
afterEach(() => aws?.ripristina())
const subito = () => registroLetture({ pausaMs: 0 })
const lento = () => errore('ThrottlingException', 'Rate exceeded')
const arnTask = (n) => `arn:aws:ecs:eu-west-1:111122223333:task-definition/${n}:1`
const schedule = (n) => ({ ScheduleExpression: 'rate(1 day)', Target: { Arn: 'arn:aws:ecs:eu-west-1:111122223333:cluster/acme', EcsParameters: { TaskDefinitionArn: arnTask(n) } } })

test('uno schedule limitato si riprova; se non riesce si dice, e gli altri restano', async () => {
  let volte = 0
  const risposte = (dopo) => ({
    ListRulesCommand: { Rules: [] },
    ListSchedulesCommand: { Schedules: [{ Name: 'report', GroupName: 'acme' }, { Name: 'pulizia', GroupName: 'acme' }] },
    GetScheduleCommand: ({ Name }) => (Name === 'pulizia' && ++volte <= dopo ? lento() : schedule(Name)),
  })
  aws = awsFinto(risposte(1))
  const bene = await discoverSchedules({}, subito())
  assert.deepEqual([bene.ecs.map((e) => e.name).sort(), bene.problems], [['pulizia', 'report'], []])
  aws.ripristina()

  volte = 0
  aws = awsFinto(risposte(Infinity))
  const male = await discoverSchedules({}, subito())
  assert.deepEqual(male.ecs.map((e) => e.name), ['report'])
  assert.deepEqual(male.problems.map((p) => [p.reason, p.error, p.services]), [['throttled', 'ThrottlingException', ['acme/pulizia']]])
  assert.equal(testoProblema(male.problems[0], makeT('it')), '1 × rate limit AWS, riprovo al refresh')
})

test('permesso negato su una delle due fonti: l\'altra vale, e la discovery lo riporta', async () => {
  aws = awsFinto({
    ListRulesCommand: { Rules: [{ Name: 'r', ScheduleExpression: 'rate(1 hour)' }] },
    ListTargetsByRuleCommand: { Targets: [{ Arn: 'arn:aws:lambda:eu-west-1:111122223333:function:acme-conta' }] },
  })
  const { lambdas, problems } = await discoverSchedules({}, subito())
  assert.deepEqual([[...lambdas.keys()], problems.map((p) => p.reason)], [['acme-conta'], ['denied']])
  const { problems: detti } = await discover({ all: true })
  assert.deepEqual(detti.filter((p) => p.what === 'schedules'), [{ what: 'schedules', err: 'access denied (insufficient permissions)' }])
})

test('sessione SSO scaduta: il motivo si legge, e non si riprova', async () => {
  const scaduta = () => errore('CredentialsProviderError', 'Token is expired. To refresh this SSO session run aws sso login')
  aws = awsFinto({ ListRulesCommand: scaduta, ListSchedulesCommand: scaduta })
  const { problems } = await discoverSchedules({}, subito())
  assert.deepEqual([problems.map((p) => testoProblema(p)), aws.chiamate.length], [['credentials expired, log in again'], 2])
})

test('uno schedule cancellato fra l\'elenco e la lettura non è una lettura fallita', async () => {
  aws = awsFinto({ ListRulesCommand: { Rules: [] }, ListSchedulesCommand: { Schedules: [{ Name: 'x' }] }, GetScheduleCommand: () => errore('ResourceNotFoundException') })
  assert.deepEqual((await discoverSchedules({}, subito())).problems, [])
})

const accounts = { p: { label: 'Prova' } }
const lambda = (n) => ({ name: n, account: 'p', aws: { type: 'lambda', function: n } })
const rete = async (services, risposte) => {
  aws = awsFinto({
    DescribeSubnetsCommand: ({ SubnetIds }) => ({ Subnets: SubnetIds.map((id) => ({ SubnetId: id, VpcId: 'vpc-a', AvailabilityZone: 'eu-west-1a' })) }),
    DescribeVpcsCommand: { Vpcs: [{ VpcId: 'vpc-a', CidrBlock: '10.0.0.0/16' }] },
    DescribeNatGatewaysCommand: { NatGateways: [{ State: 'available' }] },
    DescribeInternetGatewaysCommand: { InternetGateways: [] },
    ...risposte,
  })
  const { accounts: [a], unread } = await networkTopology(services, accounts, { letture: subito() })
  const nomi = (l) => l.map((x) => x.name)
  return { a, unread, dentro: a.vpcs.flatMap((v) => v.subnets.flatMap((s) => nomi(s.services))), fuori: nomi(a.noVpc), nonLetti: nomi(a.nonLetti) }
}

test('pagina Rete: «senza VPC» solo se lo ha detto AWS', async () => {
  const conf = { dentro: { VpcConfig: { SubnetIds: ['subnet-a'] } }, fuori: {}, negata: negato() }
  const r = await rete([lambda('dentro'), lambda('fuori'), lambda('negata'), { name: 'sessioni', account: 'p', aws: { type: 'elasticache', cluster: 'sessioni' } }], {
    GetFunctionConfigurationCommand: ({ FunctionName }) => conf[FunctionName],
  })
  assert.deepEqual([r.dentro, r.fuori, r.nonLetti], [['dentro'], ['fuori'], ['negata', 'sessioni']])
  assert.deepEqual(r.unread, [{ account: 'p', service: 'p::negata', what: 'network placement', reason: 'denied', error: 'AccessDeniedException' }])
  assert.deepEqual([r.a.vpcs[0].nat, r.a.vpcs[0].igw], [1, false])
})

test('subnet o uscita non lette: non diventano «senza VPC» e «nessun NAT»', async () => {
  const conf = { GetFunctionConfigurationCommand: { VpcConfig: { SubnetIds: ['subnet-a'] } } }
  const senza = await rete([lambda('api')], { ...conf, DescribeSubnetsCommand: negato() })
  assert.deepEqual([senza.fuori, senza.nonLetti, senza.unread.map((u) => u.what)], [[], ['api'], ['subnets']])
  aws.ripristina()
  const uscita = await rete([lambda('api')], { ...conf, DescribeNatGatewaysCommand: negato(), DescribeInternetGatewaysCommand: negato() })
  assert.deepEqual([uscita.a.vpcs[0].nat, uscita.a.vpcs[0].igw], [null, null])
})

test('load balancer e task schedulati stanno nella loro VPC', async () => {
  const cron = { name: 'report', account: 'p', aws: { type: 'ecs-scheduled' }, rete: { sg: [], subnet: ['subnet-a'] } }
  const r = await rete([cron, { name: 'porta', account: 'p', aws: { type: 'alb', arn: 'arn:x' } }], {
    DescribeLoadBalancersCommand: { LoadBalancers: [{ AvailabilityZones: [{ SubnetId: 'subnet-b' }] }] },
  })
  assert.deepEqual(r.dentro.sort(), ['porta', 'report'])
})
