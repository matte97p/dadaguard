import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deduceTopology } from '../server/topology/deduce.js'
import { networkTopology } from '../server/topology/network.js'
import { registroLetture } from '../server/topology/letture.js'
import { awsFinto, errore, negato } from './awsFinto.js'

// TUTTE LE REGION, TUTTE LE PAGINE. Un account con servizi in due region ne leggeva una, e di un elenco lungo la prima
// pagina: mancavano archi, e `unread` era vuoto. Nomi inventati.
const accounts = { p: { region: 'eu-west-1' } }
const svc = (name, aws) => ({ name, account: 'p', aws })
const alb = (n, region) => svc(n, { type: 'alb', name: n, ...(region ? { region } : {}) })
const ecs = (n, region) => svc(n, { type: 'ecs', cluster: 'acme', service: n, ...(region ? { region } : {}) })
const giro = async (services, risposte, opzioni = { iam: false }) => {
  const finto = awsFinto({
    DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ loadBalancers: [{ targetGroupArn: `tg-${n}` }], networkConfiguration: { awsvpcConfiguration: { securityGroups: [`sg-${n}`] } } }] }),
    DescribeListenersCommand: { Listeners: [] },
    DescribeTargetGroupsCommand: { TargetGroups: [] },
    DescribeSecurityGroupsCommand: { SecurityGroups: [] },
    ...risposte,
  })
  try {
    const t = await deduceTopology(services, accounts, { ...opzioni, letture: { pausaMs: 0 } })
    return { archi: t.edges.map((e) => `${e.source}>${e.target}:${e.vias}`).sort(), unread: t.unread.map((u) => [u.what, u.reason]) }
  } finally {
    finto.ripristina()
  }
}
const regionDi = (client) => client.config.region()
const LB = { 'eu-west-1': 'porta-a', 'eu-central-1': 'porta-b' }
const perRegion = {
  DescribeLoadBalancersCommand: async (_, c) => ({ LoadBalancers: [{ LoadBalancerArn: LB[await regionDi(c)], LoadBalancerName: LB[await regionDi(c)] }] }),
  DescribeTargetGroupsCommand: ({ LoadBalancerArn }) => ({ TargetGroups: [{ TargetGroupArn: LoadBalancerArn === 'porta-a' ? 'tg-api' : 'tg-web' }] }),
}
const dueRegion = [alb('porta-a'), alb('porta-b', 'eu-central-1'), ecs('api'), ecs('web', 'eu-central-1')]

test('i load balancer si leggono nella region di ciascuno', async () => {
  assert.deepEqual(await giro(dueRegion, perRegion), { archi: ['p::porta-a>p::api:lb', 'p::porta-b>p::web:lb'], unread: [] })
})

test('i security group si chiedono alla region che li ha, e una region che non risponde non nasconde le altre', async () => {
  const servizi = [ecs('api'), ecs('orders'), ecs('web', 'eu-central-1'), ecs('stock', 'eu-central-1')]
  const regole = { 'eu-west-1': ['sg-orders', 'sg-api'], 'eu-central-1': ['sg-stock', 'sg-web'] }
  const leggi = (rotta) => ({
    // Come AWS: un gruppo che in quella region non esiste fa fallire tutta la chiamata.
    DescribeSecurityGroupsCommand: async ({ GroupIds }, c) => {
      const region = await regionDi(c)
      if (region === rotta) return negato()
      if (GroupIds.some((g) => !regole[region].includes(g))) return errore('InvalidGroup.NotFound')
      const [esposto, chi] = regole[region]
      return { SecurityGroups: [{ GroupId: esposto, IpPermissions: [{ UserIdGroupPairs: [{ GroupId: chi }] }] }] }
    },
  })
  assert.deepEqual(await giro(servizi, leggi(), {}), { archi: ['p::api>p::orders:net', 'p::web>p::stock:net'], unread: [] })
  assert.deepEqual(await giro(servizi, leggi('eu-central-1'), {}), { archi: ['p::api>p::orders:net'], unread: [['security group rules in eu-central-1', 'denied']] })
})

test('listener, regole, target group e sorgenti evento: tutte le pagine', async () => {
  const pagina = (campo, a, b) => ({ Marker }) => (Marker ? { [campo]: b } : { [campo]: a, NextMarker: 'due' })
  const forward = (tg) => [{ TargetGroupArn: tg }]
  const servizi = [alb('porta-a'), ecs('api'), ecs('web'), svc('jobs', { type: 'lambda', function: 'jobs' })]
  const { archi, unread } = await giro(servizi, {
    DescribeLoadBalancersCommand: { LoadBalancers: [{ LoadBalancerArn: 'porta-a', LoadBalancerName: 'porta-a', DNSName: 'porta-a.eu-west-1.elb.amazonaws.com' }] },
    DescribeListenersCommand: pagina('Listeners', [{ ListenerArn: 'l1', Port: 80, DefaultActions: forward('tg-api') }], [{ ListenerArn: 'l2', Port: 8080, DefaultActions: [] }]),
    DescribeRulesCommand: ({ ListenerArn, Marker }) => (ListenerArn === 'l1' ? { Rules: [] } : Marker ? { Rules: [{ Actions: forward('tg-web') }] } : { Rules: [], NextMarker: 'due' }),
    DescribeTargetGroupsCommand: pagina('TargetGroups', [{ TargetGroupArn: 'tg-api' }], [{ TargetGroupArn: 'tg-web' }]),
    GetFunctionConfigurationCommand: { Environment: { Variables: { WEB_URL: 'http://porta-a.eu-west-1.elb.amazonaws.com:8080' } } },
    ListEventSourceMappingsCommand: pagina('EventSourceMappings', [{ EventSourceArn: 'arn:aws:sqs:eu-west-1:111122223333:uno' }], [{ EventSourceArn: 'arn:aws:sqs:eu-west-1:111122223333:due' }]),
  })
  assert.deepEqual(archi, ['p::jobs>ext:sqs:due:event', 'p::jobs>ext:sqs:uno:event', 'p::jobs>p::web:route', 'p::porta-a>p::api:lb', 'p::porta-a>p::web:lb'])
  assert.deepEqual(unread, [])
})

test('le policy di un ruolo: tutte le pagine; se una manca, il ruolo è segnato', async () => {
  const servizi = [svc('jobs', { type: 'lambda', function: 'jobs' }), svc('acme-orders', { type: 'dynamodb', table: 'acme-orders' }), svc('acme-reports', { type: 's3', bucket: 'acme-reports' })]
  const doc = (r) => ({ PolicyDocument: encodeURIComponent(JSON.stringify({ Statement: [{ Effect: 'Allow', Resource: r }] })) })
  const risposte = (seconda) => ({
    GetFunctionConfigurationCommand: { Role: 'arn:aws:iam::111122223333:role/jobs' },
    ListEventSourceMappingsCommand: { EventSourceMappings: [] },
    ListRolePoliciesCommand: ({ Marker }) => (Marker ? seconda : { PolicyNames: ['uno'], IsTruncated: true, Marker: 'due' }),
    GetRolePolicyCommand: ({ PolicyName }) => doc(PolicyName === 'uno' ? 'arn:aws:dynamodb:eu-west-1:111122223333:table/acme-orders' : 'arn:aws:s3:::acme-reports'),
    ListAttachedRolePoliciesCommand: { AttachedPolicies: [] },
  })
  const bene = await giro(servizi, risposte({ PolicyNames: ['due'] }), {})
  assert.deepEqual([bene.archi, bene.unread.filter(([w]) => w === 'role permissions')], [['p::jobs>p::acme-orders:iam', 'p::jobs>p::acme-reports:iam'], []])
  const male = await giro(servizi, risposte(negato()), {})
  assert.deepEqual(male.unread.filter(([w]) => w === 'role permissions'), [['role permissions', 'denied']])
})

test('pagina Rete: le subnet di ogni region', async () => {
  const SUA = { 'eu-west-1': 'subnet-api', 'eu-central-1': 'subnet-web' }
  const VPC = { 'eu-west-1': 'vpc-a', 'eu-central-1': 'vpc-b' }
  const finto = awsFinto({
    DescribeServicesCommand: ({ services: [n] }) => ({ services: [{ networkConfiguration: { awsvpcConfiguration: { subnets: [`subnet-${n}`] } } }] }),
    DescribeSubnetsCommand: async ({ SubnetIds }, c) => {
      const region = await regionDi(c)
      if (SubnetIds.some((id) => id !== SUA[region])) return errore('InvalidSubnetID.NotFound')
      return { Subnets: [{ SubnetId: SUA[region], VpcId: VPC[region] }] }
    },
    DescribeVpcsCommand: { Vpcs: [] }, DescribeNatGatewaysCommand: {}, DescribeInternetGatewaysCommand: {},
  })
  try {
    const { accounts: [a], unread } = await networkTopology([ecs('api'), ecs('web', 'eu-central-1')], accounts, { letture: registroLetture({ pausaMs: 0 }) })
    assert.deepEqual([a.vpcs.map((v) => v.id), a.nonLetti, unread], [['vpc-a', 'vpc-b'], [], []])
  } finally {
    finto.ripristina()
  }
})
