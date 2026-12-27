import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapPlanResources, serviceRefs } from '../server/terraform/planMapping.js'
import { analyzePlanImpact, formatPlanImpact } from '../server/terraform/planImpact.js'
import { buildInventory, readInventory } from '../server/terraform/inventory.js'
import { deduceTopology } from '../server/topology/deduce.js'
import { awsFinto } from './awsFinto.js'

// ONE STATE PER LAYER. The plan of the network has security groups, subnets and routes, and not a single
// service: what it breaks lives in other states. The link is what AWS says each service uses.
const ACCOUNT = '111122223333'
const OTHER = '444455556666'
const arn = (s, r, acc = ACCOUNT) => `arn:aws:${s}:${s === 'iam' ? '' : 'eu-west-1'}:${acc}:${r}`
const res = (type, before, name = 'x', actions = ['update']) => ({ address: `${type}.${name}`, mode: 'managed', type, change: { actions, before, after: actions[0] === 'delete' ? null : before } })
const services = [
  { name: 'api', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'api' } },
  { name: 'jobs', account: 'p', aws: { type: 'lambda', function: 'jobs' } },
  { name: 'api', account: 's', aws: { type: 'ecs', cluster: 'acme', service: 'api' } },
]
const accounts = { p: { accountId: ACCOUNT }, s: { accountId: OTHER } }
const raw = {
  'p::api': { sg: ['sg-api'], subnet: ['subnet-a'], role: [arn('iam', 'role/api')], cluster: [arn('ecs', 'cluster/acme')], taskDefinition: [arn('ecs', 'task-definition/acme-api:7')] },
  'p::jobs': { sg: ['sg-jobs'], subnet: ['subnet-b'], role: [arn('iam', 'role/jobs')] },
  's::api': { sg: ['sg-api-staging'], role: [arn('iam', 'role/api', OTHER)], cluster: [arn('ecs', 'cluster/acme', OTHER)], taskDefinition: [arn('ecs', 'task-definition/acme-api:9', OTHER)] },
}
const refs = Object.fromEntries(Object.entries(raw).map(([k, r]) => [k, serviceRefs(r)]))
const fleet = { services, accounts, refs }
const one = (r, f = fleet) => mapPlanResources({ resource_changes: [].concat(r) }, f)[0]
const ids = (m) => m.targets.map((t) => t.service.id)

test('cross-state: a shared resource reaches the services of other states', () => {
  const m = one(res('aws_security_group', { id: 'sg-api' }))
  assert.deepEqual(ids(m), ['p::api'])
  assert.deepEqual([m.targets[0].relation, m.targets[0].link, m.targets[0].through], ['used-by', 'aws', []])
  assert.deepEqual(ids(one(res('aws_subnet', { id: 'subnet-b' }))), ['p::jobs'])
  assert.deepEqual(ids(one(res('aws_iam_role', { name: 'api', arn: arn('iam', 'role/api') }))), ['p::api'])
  assert.deepEqual(ids(one(res('aws_ecs_cluster', { name: 'acme', arn: arn('ecs', 'cluster/acme', OTHER) }))), ['s::api'])
  // Without the references of the fleet, it can only say that this plan has no service.
  assert.equal(one(res('aws_security_group', { id: 'sg-api' }), { services, accounts }).reason, 'no-user-in-plan')
  assert.equal(one(res('aws_security_group', { id: 'sg-nobody' })).reason, 'no-user-found')
})

test('cross-state: a route reaches the services of its subnets, a NAT gateway through the route', () => {
  const plan = [
    res('aws_nat_gateway', { id: 'nat-1' }),
    res('aws_route', { route_table_id: 'rtb-1', nat_gateway_id: 'nat-1' }),
    res('aws_route_table', { id: 'rtb-1', route: [] }),
    res('aws_route_table_association', { route_table_id: 'rtb-1', subnet_id: 'subnet-b' }),
  ]
  for (const m of mapPlanResources({ resource_changes: plan }, fleet)) assert.deepEqual(ids(m), ['p::jobs'])
  assert.deepEqual(one(plan).targets[0].through, ['aws_route.x', 'aws_route_table_association.x'])
})

test('cross-state: a name needs the account, an id or an ARN does not', () => {
  const policy = res('aws_iam_role_policy', { role: 'api' })
  const inProduction = res('aws_iam_role', { name: 'z', arn: arn('iam', 'role/z') }, 'z')
  assert.deepEqual(ids(one([policy, inProduction])), ['p::api'], 'the other ARNs of the plan tell the account')
  const unsure = one(policy)
  assert.equal(unsure.status, 'ambiguous')
  assert.deepEqual(unsure.candidates, ['p::api', 's::api'])
  assert.deepEqual(ids(one(policy, { ...fleet, account: 's' })), ['s::api'])
})

test('cross-state: a group no service uses is linked to those with a rule to it', () => {
  // The group of the VPC endpoints: no service is in it, and the outbound rules live with each service.
  const withRules = { ...raw, 'p::api': { ...raw['p::api'], sgVerso: ['sg-endpoints'] }, 'p::jobs': { ...raw['p::jobs'], sgVerso: ['sg-api'] } }
  const f = { ...fleet, refs: Object.fromEntries(Object.entries(withRules).map(([k, r]) => [k, serviceRefs(r)])) }
  const group = one(res('aws_security_group', { id: 'sg-endpoints' }), f)
  assert.deepEqual([ids(group), group.targets[0].link], [['p::api'], 'aws-rule'])
  const inbound = one(res('aws_vpc_security_group_ingress_rule', { security_group_id: 'sg-endpoints', cidr_ipv4: '10.0.0.0/8' }), f)
  assert.deepEqual(ids(inbound), ['p::api'])
  // A group with its own service: who connects to it is a dependent, not something this change touches.
  assert.deepEqual(ids(one(res('aws_security_group', { id: 'sg-api' }), f)), ['p::api'])
  const text = formatPlanImpact(analyzePlanImpact({ resource_changes: [res('aws_security_group', { id: 'sg-endpoints', name: 'a' }, 'x', ['delete']), res('aws_security_group', { id: 'sg-nobody' }, 'y', ['delete'])] }, { ...f, edges: [] }))
  assert.match(text, /delete aws_security_group\.x {2}\(has a network rule to it, in AWS\)/)
  assert.match(text, /aws_security_group\.y: no monitored service is known to use it, or to have a rule to it \(rules by address range are not checked\)/)
})

test('cross-state: the same link, when the rule is written in the plan', () => {
  const f = { ...fleet, refs: null }
  const service = res('aws_ecs_service', { name: 'api', cluster: arn('ecs', 'cluster/acme'), arn: arn('ecs', 'service/acme/api'), network_configuration: [{ security_groups: ['sg-api'] }] })
  const group = res('aws_security_group', { id: 'sg-endpoints' })
  for (const [type, rule] of [
    ['aws_vpc_security_group_egress_rule', { security_group_id: 'sg-api', referenced_security_group_id: 'sg-endpoints' }],
    ['aws_vpc_security_group_ingress_rule', { security_group_id: 'sg-endpoints', referenced_security_group_id: 'sg-api' }],
    ['aws_security_group_rule', { type: 'egress', security_group_id: 'sg-api', source_security_group_id: 'sg-endpoints' }],
  ]) {
    const m = one([group, res(type, rule, 'to_endpoints'), service], f)
    assert.deepEqual([ids(m), m.targets[0].through], [['p::api'], [`${type}.to_endpoints`, 'aws_ecs_service.x']], type)
  }
  const inline = res('aws_security_group', { id: 'sg-endpoints', ingress: [{ security_groups: ['sg-api'] }] })
  assert.deepEqual(ids(one([inline, service], f)), ['p::api'])
})

test('cross-state: when the plan has the link too, the plan explains it', () => {
  const service = res('aws_ecs_service', { name: 'api', cluster: arn('ecs', 'cluster/acme'), arn: arn('ecs', 'service/acme/api'), network_configuration: [{ security_groups: ['sg-api'] }] })
  const m = one([res('aws_security_group', { id: 'sg-api' }), service])
  assert.deepEqual([ids(m), m.targets[0].link, m.targets[0].through], [['p::api'], undefined, ['aws_ecs_service.x']])
})

test('cross-state: the report says where the link comes from, and when it could not look', () => {
  const plan = { resource_changes: [res('aws_security_group', { id: 'sg-api', name: 'a' }, 'x', ['delete'])] }
  const seen = formatPlanImpact(analyzePlanImpact(plan, { ...fleet, edges: [] }))
  assert.match(seen, /· p::api \(ecs\): changed\n {4}delete aws_security_group\.x {2}\(used in AWS\)/)
  assert.doesNotMatch(seen, /other Terraform states/)
  const blind = analyzePlanImpact(plan, { services, accounts, edges: [] })
  assert.equal(blind.references, 'plan')
  assert.match(formatPlanImpact(blind), /Services of other Terraform states were not checked/)
})

test('cross-state: the inventory carries the links, and an older one still works', () => {
  const file = JSON.parse(JSON.stringify(buildInventory({ services, accounts, edges: [], refs: raw })))
  assert.deepEqual(readInventory(file).refs, refs)
  for (const s of file.services) delete s.refs
  assert.equal(readInventory(file).refs, null)
})

test('topology: references cost no extra call, and /api/topology does not deliver them', async () => {
  const flotta = [
    { name: 'jobs', account: 'p', aws: { type: 'lambda', function: 'jobs' } },
    { name: 'api', account: 'p', aws: { type: 'ecs', cluster: 'acme', service: 'api' } },
    { name: 'web', account: 'p', aws: { type: 'alb', name: 'web' } },
    { name: 'db', account: 'p', aws: { type: 'rds', instance: 'db' } },
  ]
  const giro = async (opzioni) => {
    const finto = awsFinto({
      GetFunctionConfigurationCommand: { Role: 'r-jobs', VpcConfig: { SecurityGroupIds: ['sg-jobs'], SubnetIds: ['subnet-b'] } },
      DescribeServicesCommand: { services: [{ clusterArn: 'c-arn', taskDefinition: 'td:1', loadBalancers: [{ targetGroupArn: 'tg-1' }], networkConfiguration: { awsvpcConfiguration: { securityGroups: ['sg-api'], subnets: ['subnet-a'] } } }] },
      DescribeTaskDefinitionCommand: { taskDefinition: { taskRoleArn: 'r-api', executionRoleArn: 'r-exec', containerDefinitions: [] } },
      DescribeLoadBalancersCommand: { LoadBalancers: [{ LoadBalancerArn: 'lb', LoadBalancerName: 'web', SecurityGroups: ['sg-web'], AvailabilityZones: [{ SubnetId: 'subnet-p' }] }] },
      DescribeDBInstancesCommand: { DBInstances: [{ VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-db' }] }] },
      DescribeSecurityGroupsCommand: { SecurityGroups: [{ GroupId: 'sg-api', IpPermissionsEgress: [{ UserIdGroupPairs: [{ GroupId: 'sg-endpoints' }] }] }] },
    })
    try {
      return { t: await deduceTopology(flotta, { p: {} }, opzioni), chiamate: [...finto.chiamate].sort() }
    } finally {
      finto.ripristina()
    }
  }
  const senza = await giro({ iam: false })
  const con = await giro({ iam: false, riferimenti: true })
  assert.deepEqual(con.chiamate, senza.chiamate)
  assert.ok(!('refs' in senza.t))
  assert.deepEqual(con.t.edges, senza.t.edges)
  assert.deepEqual(con.t.refs, {
    'p::api': { subnet: ['subnet-a'], role: ['r-api', 'r-exec'], cluster: ['c-arn'], taskDefinition: ['td:1'], targetGroup: ['tg-1'], sg: ['sg-api'], sgVerso: ['sg-endpoints'] },
    'p::web': { sg: ['sg-web'], subnet: ['subnet-p'] },
    'p::jobs': { subnet: ['subnet-b'], role: ['r-jobs'], sg: ['sg-jobs'] },
    'p::db': { sg: ['sg-db'] },
  })
})
