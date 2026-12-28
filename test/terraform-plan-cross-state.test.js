import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapPlanResources, serviceRefs } from '../server/terraform/planMapping.js'
import { analyzePlanImpact, formatPlanImpact } from '../server/terraform/planImpact.js'
import { buildInventory, readInventory } from '../server/terraform/inventory.js'
import { deduceTopology } from '../server/topology/deduce.js'
import { hostCitati, ruoliCitati } from '../server/topology/env.js'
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

test('cross-state: a role that a service assumes, even in another account', () => {
  // `jobs` runs in `p` and assumes the role `Export` of `s`. In `p` there is another role with that name.
  const f = { ...fleet, refs: { ...refs, 'p::jobs': serviceRefs({ role: [arn('iam', 'role/jobs'), arn('iam', 'role/ops/Export', OTHER)] }) } }
  const role = (acc) => res('aws_iam_role', { name: 'Export', arn: arn('iam', 'role/ops/Export', acc) })
  const policy = res('aws_iam_role_policy', { role: 'Export' })
  const inAccount = (acc) => res('aws_iam_role', { name: 'z', arn: arn('iam', 'role/z', acc) }, 'z')
  assert.deepEqual(ids(one(role(OTHER), f)), ['p::jobs'])
  assert.deepEqual(ids(one([policy, inAccount(OTHER)], f)), ['p::jobs'])
  assert.deepEqual(ids(one(policy, { ...f, account: 's' })), ['p::jobs'], 'the account of the role, not of the service')
  // The homonym of its own account is another role.
  assert.deepEqual(ids(one(role(ACCOUNT), f)), [])
  assert.deepEqual(ids(one([policy, inAccount(ACCOUNT)], f)), [])
  assert.deepEqual(ids(one(policy, { ...f, account: 'p' })), [])
  // An inventory exported before has the name alone: the account of the service, as it was.
  const old = { ...fleet, refs: { 'p::jobs': ['role-name/jobs'], 's::api': ['role-name/jobs'] } }
  assert.deepEqual(ids(one([res('aws_iam_role_policy', { role: 'jobs' }), inAccount(OTHER)], old)), ['s::api'])
})

test('topology: the roles named in the environment keep their case, and only roles are kept', () => {
  assert.deepEqual(ruoliCitati([
    { nome: 'EXPORT_ASSUME_ROLE_ARN', valore: 'arn:aws:iam::111122223333:role/ops/ExportWriter' },
    { nome: 'TARGETS', valore: '{"a":{"roleArn":"arn:aws:iam::444455556666:role/Reader"},"b":{"roleArn":"arn:aws:iam::444455556666:role/Writer"}}' },
    { nome: 'LIST', valore: 'arn:aws:iam::111122223333:role/one,arn:aws:iam::111122223333:role/two' },
    { nome: 'CONF', valore: 'a: 1\n# arn:aws:iam::111122223333:role/commented\n' },
    { nome: 'OTHER', valore: 'arn:aws:iam::111122223333:policy/acme arn:aws:sqs:eu-west-1:111122223333:acme-jobs' },
  ]), [
    'arn:aws:iam::111122223333:role/ops/ExportWriter',
    'arn:aws:iam::444455556666:role/Reader',
    'arn:aws:iam::444455556666:role/Writer',
    'arn:aws:iam::111122223333:role/one',
    'arn:aws:iam::111122223333:role/two',
  ])
})

test('topology: a cache has its security groups, alone or as a replication group', async () => {
  const flotta = [
    { name: 'jobs', account: 'p', aws: { type: 'lambda', function: 'jobs' } },
    { name: 'sessions', account: 'p', aws: { type: 'elasticache', replicationGroup: 'sessions' } },
    { name: 'pages', account: 'p', aws: { type: 'elasticache', cluster: 'pages' } },
  ]
  const finto = awsFinto({
    GetFunctionConfigurationCommand: {
      Role: arn('iam', 'role/jobs'),
      VpcConfig: { SecurityGroupIds: ['sg-jobs'] },
      Environment: { Variables: { EXPORT_ASSUME_ROLE_ARN: arn('iam', 'role/ExportWriter', OTHER), API_TOKEN: 'not-to-be-kept' } },
    },
    DescribeReplicationGroupsCommand: ({ ReplicationGroupId: g }) => ({ ReplicationGroups: [{ MemberClusters: [`${g}-001`, `${g}-002`] }] }),
    DescribeCacheClustersCommand: ({ CacheClusterId: c }) => ({ CacheClusters: [{ SecurityGroups: [{ SecurityGroupId: { 'sessions-001': 'sg-sessions', pages: 'sg-pages' }[c], Status: 'active' }] }] }),
    DescribeSecurityGroupsCommand: { SecurityGroups: [{ GroupId: 'sg-sessions', IpPermissions: [{ UserIdGroupPairs: [{ GroupId: 'sg-jobs' }] }] }] },
  })
  let t
  try {
    t = await deduceTopology(flotta, { p: {} }, { iam: false, riferimenti: true })
  } finally {
    finto.ripristina()
  }
  assert.deepEqual(t.refs, {
    'p::jobs': { role: [arn('iam', 'role/jobs'), arn('iam', 'role/ExportWriter', OTHER)], sg: ['sg-jobs'] },
    'p::sessions': { sg: ['sg-sessions'] },
    'p::pages': { sg: ['sg-pages'] },
  })
  assert.deepEqual(t.edges, [{ source: 'p::jobs', target: 'p::sessions', vias: ['net'] }])

  // From the plan to the report, through the exported file: a rule removed from the group of the cache.
  const file = JSON.stringify(buildInventory({ services: flotta, accounts: { p: { accountId: ACCOUNT } }, edges: t.edges, refs: t.refs }))
  assert.doesNotMatch(file, /not-to-be-kept/)
  const rule = res('aws_vpc_security_group_ingress_rule', { security_group_id: 'sg-sessions', referenced_security_group_id: 'sg-other' }, 'x', ['delete'])
  const report = analyzePlanImpact({ resource_changes: [rule] }, readInventory(JSON.parse(file)))
  assert.match(formatPlanImpact(report), /· p::sessions \(elasticache\): changed\n {4}delete aws_vpc_security_group_ingress_rule\.x/)
  assert.match(formatPlanImpact(report), /1 service may depend on it: 1 directly; 1 inferred/)
})

test('topology: only the host names of AWS resources are kept from the environment', () => {
  assert.deepEqual(hostCitati([
    { nome: 'DATABASE_URL', valore: 'postgres://u:p@Orders.abc123.eu-west-1.rds.amazonaws.com:5432/orders' },
    { nome: 'CONF', valore: '{"redis":"rediss://master.sessions.abc123.euw1.cache.amazonaws.com:6379"}' },
    { nome: 'API', valore: 'http://internal-acme-int-1.eu-west-1.elb.amazonaws.com:8000/v1' },
    { nome: 'OTHER', valore: 'https://sqs.eu-west-1.amazonaws.com/111122223333/acme-jobs https://api.partner.example' },
  ]), [
    'orders.abc123.eu-west-1.rds.amazonaws.com',
    'master.sessions.abc123.euw1.cache.amazonaws.com',
    'internal-acme-int-1.eu-west-1.elb.amazonaws.com',
  ])
})

test('cross-state: a database nobody monitors is linked to who has its address', () => {
  const address = 'orders.abc123.eu-west-1.rds.amazonaws.com'
  const f = { ...fleet, refs: { ...refs, 'p::jobs': serviceRefs({ host: [address] }), 's::api': serviceRefs({ host: ['another.abc123.eu-west-1.rds.amazonaws.com'] }) } }
  const database = { identifier: 'orders', arn: arn('rds', 'db:orders'), address, endpoint: `${address}:5432` }
  const m = one(res('aws_db_instance', database, 'x', ['delete']), f)
  assert.deepEqual([m.status, ids(m), m.targets[0].link], ['mapped', ['p::jobs'], 'aws-host'])
  // An address is unique: the option about the account does not hide a service of another one.
  assert.deepEqual(ids(one(res('aws_db_instance', database), { ...f, account: 's' })), ['p::jobs'])
  // The port alone, a reader, a cache, a search domain, a load balancer: every way AWS writes an address.
  for (const [type, values] of [
    ['aws_db_instance', { identifier: 'orders', endpoint: `${address}:5432` }],
    ['aws_rds_cluster', { cluster_identifier: 'orders', endpoint: 'writer', reader_endpoint: address }],
    ['aws_elasticache_replication_group', { replication_group_id: 'orders', primary_endpoint_address: address.toUpperCase() }],
    ['aws_elasticache_cluster', { cluster_id: 'orders', cache_nodes: [{ address }] }],
    ['aws_opensearch_domain', { domain_name: 'orders', endpoint: `https://${address}` }],
    ['aws_lb', { name: 'orders', dns_name: address }],
  ]) assert.deepEqual(ids(one(res(type, values), f)), ['p::jobs'], type)
  assert.equal(one(res('aws_db_instance', { identifier: 'nobody', address: 'nobody.abc123.eu-west-1.rds.amazonaws.com' }), f).reason, 'not-monitored')
  assert.equal(one(res('aws_db_instance', database), { ...f, refs: null }).reason, 'not-monitored')

  const report = analyzePlanImpact({ resource_changes: [res('aws_db_instance', database, 'x', ['delete'])] }, { ...f, edges: [] })
  assert.match(formatPlanImpact(report), /· p::jobs \(lambda\): changed\n {4}delete aws_db_instance\.x {2}\(has its address in an environment variable\)/)
  assert.doesNotMatch(formatPlanImpact(report), /Not linked to a service/)

  // When it is monitored, who has its address is a dependent: the topology says so, with its evidence.
  const monitored = { ...f, services: [...services, { name: 'orders', account: 'p', aws: { type: 'rds', instance: 'orders' } }] }
  assert.deepEqual(ids(one(res('aws_db_instance', database, 'x', ['delete']), monitored)), ['p::orders'])
})

test('cross-state: a queue nobody monitors is linked to who reads it and who writes to it', () => {
  const queue = arn('sqs', 'acme-jobs')
  const f = { ...fleet, refs: { ...refs, 'p::jobs': serviceRefs({ source: [queue] }), 's::api': serviceRefs({ source: [arn('sqs', 'acme-jobs-v2')] }) } }
  const m = one(res('aws_sqs_queue', { name: 'acme-jobs', arn: queue }, 'x', ['delete']), f)
  assert.deepEqual([m.status, ids(m), m.targets[0].link], ['mapped', ['p::jobs'], 'aws-source'])
  // What configures the queue knows only its URL.
  const url = `https://sqs.eu-west-1.amazonaws.com/${ACCOUNT}/acme-jobs`
  assert.deepEqual(ids(one(res('aws_sqs_queue_policy', { queue_url: url }), f)), ['p::jobs'])
  assert.equal(one(res('aws_sqs_queue_policy', { queue_url: 'acme-jobs' }), f).reason, 'not-monitored')

  // A stream of a table is the table; a stream and a topic have their own ARN.
  const uses = (source) => ({ ...fleet, refs: { 'p::jobs': serviceRefs({ source: [source] }) } })
  for (const [type, own, used] of [
    ['aws_dynamodb_table', arn('dynamodb', 'table/Acme'), arn('dynamodb', 'table/Acme/stream/2026-01-01T00:00:00.000')],
    ['aws_kinesis_stream', arn('kinesis', 'stream/acme'), arn('kinesis', 'stream/acme')],
    ['aws_sns_topic', arn('sns', 'acme'), arn('sns', 'acme')],
  ]) assert.deepEqual(ids(one(res(type, { name: 'acme', arn: own }), uses(used))), ['p::jobs'], type)

  const report = analyzePlanImpact({ resource_changes: [res('aws_sqs_queue', { name: 'acme-jobs', arn: queue }, 'x', ['delete'])] }, { ...f, edges: [] })
  assert.match(formatPlanImpact(report), /delete aws_sqs_queue\.x {2}\(is triggered by it, or names it in an environment variable\)/)

  // When it is monitored, its users are its dependents: the topology lists them.
  const monitored = { ...f, services: [...services, { name: 'acme-jobs', account: 'p', aws: { type: 'sqs', queue: 'acme-jobs' } }] }
  assert.deepEqual(ids(one(res('aws_sqs_queue', { name: 'acme-jobs', arn: queue }), monitored)), ['p::acme-jobs'])
})

test('topology: who is triggered by a queue and who names it are both kept, the rest of the environment is not', async () => {
  const queue = arn('sqs', 'acme-jobs')
  const finto = awsFinto({
    GetFunctionConfigurationCommand: ({ FunctionName }) => ({ Environment: { Variables: FunctionName === 'writer' ? { QUEUE_URL: `https://sqs.eu-west-1.amazonaws.com/${ACCOUNT}/acme-jobs`, TOKEN: 'not-to-be-kept' } : {} } }),
    ListEventSourceMappingsCommand: ({ FunctionName }) => ({ EventSourceMappings: FunctionName === 'reader' ? [{ EventSourceArn: queue }] : [] }),
  })
  const lambda = (name) => ({ name, account: 'p', aws: { type: 'lambda', function: name } })
  const flotta = [lambda('reader'), lambda('writer'), lambda('other')]
  const t = await deduceTopology(flotta, { p: { accountId: ACCOUNT } }, { iam: false, riferimenti: true }).finally(() => finto.ripristina())
  const file = JSON.stringify(buildInventory({ services: flotta, accounts: { p: { accountId: ACCOUNT } }, edges: t.edges, refs: t.refs }))
  assert.doesNotMatch(file, /not-to-be-kept/)
  const m = one(res('aws_sqs_queue', { name: 'acme-jobs', arn: queue }), readInventory(JSON.parse(file)))
  assert.deepEqual(ids(m), ['p::reader', 'p::writer'])
})
