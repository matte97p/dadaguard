import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mapPlanResources, SUPPORTED_TYPES } from '../server/terraform/planMapping.js'
import { parseTerraformPlan } from '../server/terraform/planJson.js'

const fixture = (n) => JSON.parse(readFileSync(new URL(`./fixtures/terraform/${n}.json`, import.meta.url), 'utf8'))
const plan = fixture('plan')
const inventory = fixture('inventory')

const brief = (m) => (m.status === 'mapped' ? m.targets.map((t) => `${t.service.id} ${t.relation}`) : [`${m.status}${m.reason ? `: ${m.reason}` : ''}`])
const byAddress = (p, inv) => Object.fromEntries(mapPlanResources(p, inv).map((m, i) => [p.resource_changes[i].address, m]))
const res = (type, before, extra = {}) => ({ address: `${type}.x`, mode: 'managed', type, change: { actions: ['update'], before, after: before, ...extra } })
const one = (r, inv) => mapPlanResources({ resource_changes: [].concat(r) }, inv)[0]
const svc = (name, account, aws) => ({ name, account, aws })
const fn = (account, id) => `arn:aws:lambda:eu-west-1:${account}:function:${id}`

test('mapping: every resource of a realistic plan lands where it should', () => {
  const got = Object.fromEntries(Object.entries(byAddress(plan, inventory)).map(([k, m]) => [k, brief(m)]))
  assert.deepEqual(got, {
    'module.api.aws_ecs_service.this': ['production::api self'],
    'module.api.aws_ecs_task_definition.this': ['production::api used-by'],
    'module.api.aws_iam_role.task': ['production::api used-by'],
    'module.api.aws_iam_role_policy_attachment.queue': ['production::api used-by'],
    'module.api.aws_iam_policy.queue': ['production::api used-by'],
    'module.api.aws_security_group.this': ['production::api used-by'],
    'module.data.aws_db_instance.main': ['production::main-db self'],
    'aws_lb.public': ['production::acme-public self'],
    'aws_lb_target_group.api': ['production::acme-public part-of', 'production::api used-by'],
    'aws_lb_listener_rule.api': ['production::acme-public part-of'],
    'aws_lambda_function.jobs["thumbs"]': ['production::acme-thumbs self'],
    'aws_lambda_function.jobs["old"]': ['production::acme-old self'],
    'aws_lambda_function.jobs["new"]': ['new'],
    'aws_scheduler_schedule.report': ['production::acme-report part-of'],
    'aws_s3_bucket.assets': ['production::assets self'],
    'aws_s3_bucket_public_access_block.assets': ['production::assets part-of'],
    'aws_cloudwatch_log_group.api': ['unmapped: unsupported-type'],
    'aws_instance.bastion': ['production::bastion self'],
    'aws_sqs_queue.jobs': ['unmapped: not-monitored'],
    'data.aws_iam_policy_document.queue': ['unmapped: data-source'],
  })
})

test('mapping: a chain of references says which plan resources it went through', () => {
  const m = byAddress(plan, inventory)['module.api.aws_iam_policy.queue']
  assert.deepEqual(m.targets[0].through, [
    'module.api.aws_iam_role_policy_attachment.queue',
    'module.api.aws_ecs_task_definition.this',
    'module.api.aws_ecs_service.this',
  ])
})

test('mapping: no plan value comes out, only addresses and service names', () => {
  const out = JSON.stringify(mapPlanResources(plan, inventory))
  assert.doesNotMatch(out, /hunter2|arn:|sg-0|111122223333|storage_encrypted/)
})

test('mapping: a name that only looks similar is not a match', () => {
  const services = [svc('api', 'p', { type: 'lambda', function: 'acme-api' })]
  for (const function_name of ['acme-api-v2', 'acme', 'ACME-API', 'api']) {
    assert.deepEqual(brief(one(res('aws_lambda_function', { function_name }), { services })), ['unmapped: not-monitored'])
  }
})

test('mapping: same name in two accounts → the ARN decides', () => {
  const services = ['staging', 'production'].map((a) => svc('jobs', a, { type: 'lambda', function: 'jobs' }))
  const accounts = { staging: { roleArn: 'arn:aws:iam::444455556666:role/ro' }, production: { accountId: '111122223333' } }
  const m = one(res('aws_lambda_function', { function_name: 'jobs', arn: fn('444455556666', 'jobs') }), { services, accounts })
  assert.deepEqual(brief(m), ['staging::jobs self'])
  assert.equal(m.targets[0].account, 'arn')
})

test('mapping: same name in two accounts and nothing to tell them apart → ambiguous, with the candidates', () => {
  const services = ['staging', 'production'].map((a) => svc('jobs', a, { type: 'lambda', function: 'jobs' }))
  const r = res('aws_lambda_function', { function_name: 'jobs' })
  const m = one(r, { services })
  assert.equal(m.status, 'ambiguous')
  assert.deepEqual(m.candidates, ['production::jobs', 'staging::jobs'])
  assert.deepEqual(m.targets, [], 'never attached to one of them')
  const chosen = one(r, { services, account: 'staging' })
  assert.deepEqual([brief(chosen)[0], chosen.targets[0].account], ['staging::jobs self', 'option'])
})

test('mapping: a service of another account or region is not a match, even if it is the only one', () => {
  const services = [svc('jobs', 'staging', { type: 'lambda', function: 'jobs' })]
  const r = res('aws_lambda_function', { function_name: 'jobs', arn: fn('111122223333', 'jobs') })
  assert.equal(one(r, { services, accounts: { staging: { accountId: '444455556666' } } }).reason, 'not-monitored')
  assert.equal(one(r, { services, accounts: { staging: { accountId: '111122223333', region: 'us-east-1' } } }).reason, 'not-monitored')
  // Nothing known about the account: it matches, and says that the account is an assumption.
  assert.equal(one(r, { services }).targets[0].account, 'assumed')
})

test('mapping: the account of the plan also covers resources without an ARN of their own', () => {
  const services = ['staging', 'production'].map((a) => svc('assets', a, { type: 's3', bucket: 'assets' }))
  const accounts = { staging: { accountId: '444455556666' }, production: { accountId: '111122223333' } }
  const bucket = res('aws_s3_bucket_policy', { bucket: 'assets' })
  const other = (id) => res('aws_lambda_function', { function_name: 'x', arn: fn(id, 'x') })
  assert.deepEqual(brief(one([bucket, other('111122223333')], { services, accounts })), ['production::assets part-of'])
  // Two accounts in one plan: the bucket could be in either.
  assert.equal(one([bucket, other('111122223333'), other('444455556666')], { services, accounts }).status, 'ambiguous')
})

test('mapping: with two accounts in a plan, equal role names do not connect', () => {
  const services = [svc('jobs', 'p', { type: 'lambda', function: 'jobs' })]
  const lambda = res('aws_lambda_function', { function_name: 'jobs', arn: fn('111122223333', 'jobs'), role: 'arn:aws:iam::111122223333:role/app' })
  const policy = res('aws_iam_role_policy', { role: 'app' })
  assert.deepEqual(brief(one([policy, lambda], { services })), ['p::jobs used-by'])
  const foreign = res('aws_lambda_function', { function_name: 'y', arn: fn('444455556666', 'y') })
  assert.equal(one([policy, lambda, foreign], { services }).status, 'unmapped')
})

test('mapping: an identity that is unknown or sensitive is reported, not guessed', () => {
  const services = [svc('jobs', 'p', { type: 'lambda', function: 'jobs' })]
  const hidden = res('aws_lambda_permission', { function_name: 'jobs' }, { before_sensitive: { function_name: true }, after_sensitive: { function_name: true } })
  assert.equal(one(hidden, { services }).reason, 'identity-unknown')
  const pending = { address: 'aws_s3_bucket_policy.x', mode: 'managed', type: 'aws_s3_bucket_policy', change: { actions: ['create'], before: null, after: {}, after_unknown: { bucket: true } } }
  assert.equal(one(pending, { services }).reason, 'identity-unknown')
})

test('mapping: an attached resource that moves touches both the old and the new parent', () => {
  const services = ['a', 'b'].map((n) => svc(n, 'p', { type: 's3', bucket: n }))
  const r = res('aws_s3_bucket_policy', { bucket: 'a' })
  r.change.after = { bucket: 'b' }
  assert.deepEqual(brief(one(r, { services })), ['p::a part-of', 'p::b part-of'])
})

test('mapping: a service declared twice is one service', () => {
  const s = svc('jobs', 'p', { type: 'lambda', function: 'jobs' })
  assert.deepEqual(brief(one(res('aws_lambda_function', { function_name: 'jobs' }), { services: [s, { ...s }] })), ['p::jobs self'])
})

test('mapping: a circular reference ends', () => {
  const services = [svc('x', 'p', { type: 'ec2', instanceId: 'i-1' })]
  const a = res('aws_iam_role', { name: 'a', arn: 'arn:aws:iam::111122223333:role/a' })
  const td = res('aws_ecs_task_definition', { family: 'f', task_role_arn: 'arn:aws:iam::111122223333:role/a' })
  assert.equal(one([a, td, td], { services }).status, 'unmapped')
})

// Each supported type that IS a service finds it by its real identity: the same resource, written the way
// Terraform writes it and the way Dadaguard writes it.
test('mapping: every monitored resource type has a working identity', () => {
  const A = (s, r) => `arn:aws:${s}:eu-west-1:111122223333:${r}`
  const lb = A('elasticloadbalancing', 'loadbalancer/app/web/50dc6c495c0c9188')
  const cases = [
    ['aws_lambda_function', { function_name: 'f' }, { type: 'lambda', function: 'f' }],
    ['aws_ecs_service', { name: 's', cluster: A('ecs', 'cluster/c') }, { type: 'ecs', cluster: 'c', service: 's' }],
    ['aws_autoscaling_group', { name: 'g' }, { type: 'asg', asg: 'g' }],
    ['aws_instance', { id: 'i-1' }, { type: 'ec2', instanceId: 'i-1' }],
    ['aws_db_instance', { identifier: 'd' }, { type: 'rds', instance: 'd' }],
    ['aws_rds_cluster', { cluster_identifier: 'd' }, { type: 'rds', cluster: 'd' }],
    ['aws_lb', { name: 'web', arn: lb }, { type: 'alb', name: 'web' }],
    ['aws_alb', { name: 'web', arn: lb }, { type: 'alb', arn: lb }],
    ['aws_sqs_queue', { name: 'q' }, { type: 'sqs', queue: 'https://sqs.eu-west-1.amazonaws.com/111122223333/q' }],
    ['aws_dynamodb_table', { name: 't' }, { type: 'dynamodb', table: 't' }],
    ['aws_elasticache_replication_group', { replication_group_id: 'r' }, { type: 'elasticache', replicationGroup: 'r' }],
    ['aws_elasticache_cluster', { cluster_id: 'r' }, { type: 'elasticache', cluster: 'r' }],
    ['aws_acm_certificate', { arn: A('acm', 'certificate/1') }, { type: 'acm', arn: A('acm', 'certificate/1') }],
    ['aws_api_gateway_rest_api', { name: 'a' }, { type: 'apigateway', apiName: 'a' }],
    ['aws_sfn_state_machine', { arn: A('states', 'stateMachine:m') }, { type: 'sfn', arn: A('states', 'stateMachine:m') }],
    ['aws_eks_cluster', { name: 'k' }, { type: 'eks', cluster: 'k' }],
    ['aws_cloudfront_distribution', { id: 'E1' }, { type: 'cloudfront', id: 'E1' }],
    ['aws_sns_topic', { arn: A('sns', 't') }, { type: 'sns', arn: A('sns', 't') }],
    ['aws_s3_bucket', { bucket: 'b' }, { type: 's3', bucket: 'b' }],
    ['aws_kinesis_stream', { name: 's' }, { type: 'kinesis', stream: 's' }],
    ['aws_opensearch_domain', { domain_name: 'd' }, { type: 'opensearch', domain: 'd' }],
    ['aws_elasticsearch_domain', { domain_name: 'd' }, { type: 'opensearch', domain: 'd' }],
    ['aws_sagemaker_endpoint', { name: 'e' }, { type: 'sagemaker', endpoint: 'e' }],
  ]
  for (const [type, before, aws] of cases) {
    assert.ok(SUPPORTED_TYPES.includes(type), type)
    assert.deepEqual(brief(one(res(type, before), { services: [svc('x', 'p', aws)] })), ['p::x self'], type)
  }
})

test('mapping: a network rule concerns both groups, even when the other side is in another plan', () => {
  // The rule that lets the API reach Redis is on the group of Redis, but it lives in the plan of the API.
  const services = [svc('api', 'p', { type: 'ecs', cluster: 'c', service: 'api' })]
  const api = res('aws_ecs_service', { name: 'api', cluster: 'c', network_configuration: [{ security_groups: ['sg-api'] }] })
  const opened = { security_group_id: 'sg-redis', referenced_security_group_id: 'sg-api' }
  assert.deepEqual(brief(one([res('aws_vpc_security_group_ingress_rule', opened), api], { services })), ['p::api used-by'])
  const old = { security_group_id: 'sg-redis', source_security_group_id: 'sg-api' }
  assert.deepEqual(brief(one([res('aws_security_group_rule', old), api], { services })), ['p::api used-by'])
  const other = { security_group_id: 'sg-redis', referenced_security_group_id: 'sg-worker' }
  assert.equal(one([res('aws_vpc_security_group_ingress_rule', other), api], { services }).reason, 'no-user-in-plan')
})

test('mapping: resources attached to a service, or shared by it, one by one', () => {
  const A = (s, r) => `arn:aws:${s}:eu-west-1:111122223333:${r}`
  const listener = A('elasticloadbalancing', 'listener/app/web/50dc6c495c0c9188/0467ef3c8400ae65')
  const ecs = [{ type: 'ecs', cluster: 'c', service: 's' }, 'aws_ecs_service', { name: 's', cluster: A('ecs', 'cluster/c') }]
  const ec2 = [{ type: 'ec2', instanceId: 'i-1' }, 'aws_instance', { id: 'i-1', iam_instance_profile: 'prof' }]
  const db = [{ type: 'rds', cluster: 'd' }, 'aws_rds_cluster', { cluster_identifier: 'd', db_cluster_parameter_group_name: 'pg' }]
  const fnc = [{ type: 'lambda', function: 'f' }, 'aws_lambda_function', { function_name: 'f' }]
  const cases = [
    ['aws_appautoscaling_target', { resource_id: 'service/c/s' }, ecs, 'part-of'],
    ['aws_appautoscaling_policy', { resource_id: 'service/c/s' }, ecs, 'part-of'],
    ['aws_ecs_cluster', { name: 'c', arn: A('ecs', 'cluster/c') }, ecs, 'used-by'],
    ['aws_lb_listener_certificate', { listener_arn: listener }, [{ type: 'alb', name: 'web' }], 'part-of'],
    ['aws_lb_target_group_attachment', { target_group_arn: 'tg', target_id: 'i-1' }, ec2, 'part-of'],
    ['aws_volume_attachment', { instance_id: 'i-1' }, ec2, 'part-of'],
    ['aws_iam_instance_profile', { name: 'prof', role: 'r' }, ec2, 'used-by'],
    ['aws_rds_cluster_parameter_group', { name: 'pg' }, db, 'used-by'],
    ['aws_rds_cluster_endpoint', { cluster_identifier: 'd' }, db, 'part-of'],
    ['aws_lambda_function_url', { function_name: 'f' }, fnc, 'part-of'],
    ['aws_sqs_queue_redrive_allow_policy', { queue_url: 'https://sqs.eu-west-1.amazonaws.com/111122223333/q' }, [{ type: 'sqs', queue: 'q' }], 'part-of'],
    ['aws_s3_bucket_object_lock_configuration', { bucket: 'b' }, [{ type: 's3', bucket: 'b' }], 'part-of'],
  ]
  for (const [type, before, [aws, ownerType, owner], relation] of cases) {
    const plan = [res(type, before), ...(ownerType ? [res(ownerType, owner)] : [])]
    assert.deepEqual(brief(one(plan, { services: [svc('x', 'p', aws)] })), [`p::x ${relation}`], type)
  }
})

test('mapping: a schedule rule reaches the function through its target, and only on the same bus', () => {
  const services = [svc('f', 'p', { type: 'lambda', function: 'f' })]
  const target = (bus) => res('aws_cloudwatch_event_target', { rule: 'nightly', event_bus_name: bus, arn: 'arn:aws:lambda:eu-west-1:111122223333:function:f' })
  const m = one([res('aws_cloudwatch_event_rule', { name: 'nightly', event_bus_name: 'default' }), target('default')], { services })
  assert.deepEqual([brief(m)[0], m.targets[0].through], ['p::f used-by', ['aws_cloudwatch_event_target.x']])
  assert.equal(one([res('aws_cloudwatch_event_rule', { name: 'nightly', event_bus_name: 'other' }), target('default')], { services }).status, 'unmapped')
})

test('mapping: a role reaches an instance through its profile', () => {
  const services = [svc('box', 'p', { type: 'ec2', instanceId: 'i-1' })]
  const plan = [res('aws_iam_role_policy', { role: 'r' }), res('aws_iam_instance_profile', { name: 'prof', role: 'r' }), res('aws_instance', { id: 'i-1', iam_instance_profile: 'prof' })]
  assert.deepEqual(brief(one(plan, { services })), ['p::box used-by'])
})

test('plan JSON: an unsupported major format is refused, a newer minor is not', () => {
  assert.throws(() => parseTerraformPlan({ format_version: '2.0', resource_changes: [] }), /format_version 2\.x is not supported/)
  assert.doesNotThrow(() => parseTerraformPlan({ format_version: '1.9', resource_changes: [] }))
  assert.doesNotThrow(() => parseTerraformPlan({ resource_changes: [] }))
})

test('plan JSON: a deposed object is told apart from the live resource', () => {
  const out = parseTerraformPlan(plan).changes
  assert.deepEqual(out.filter((c) => c.deposed).map((c) => c.address), ['aws_instance.bastion'])
})
