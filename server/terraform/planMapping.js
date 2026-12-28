// From the resources of a Terraform plan to the services Dadaguard monitors.
//
// Pure: takes the raw plan and the services, calls nothing. It reads `before`/`after` to find the
// identity of a resource, and never returns those values: only plan addresses and the names Dadaguard
// already has for its own services.
//
// The rule that matters: AN EXACT IDENTITY OR NOTHING. No substring, no similar names, no "probably this
// one". A resource that cannot be matched is reported with the reason; two possible services are
// reported as ambiguous. A wrong service in this report is worse than a missing one: the first makes
// people conclude something false, the second is visible.
import { topologyNodeId } from '../../shared/nodeId.js'

const tail = (v) => String(v).split(/[:/]/).filter(Boolean).pop() ?? null
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
const text = (v) => (typeof v === 'string' && v ? v : null)
const block = (v) => (Array.isArray(v) ? v[0] : v) ?? {}

// `…:task-definition/family:12`, `family:12` or `family` → family.
const family = (v) => (text(v) ? String(v).split('/').pop().split(':')[0] : null)
// `…:function:name[:qualifier]`, or the bare name.
const functionName = (v) => {
  if (!text(v)) return null
  const i = v.indexOf(':function:')
  if (i >= 0) return v.slice(i + ':function:'.length).split(':')[0] || null
  return v.startsWith('arn:') ? null : v.split(':')[0]
}
// `…:loadbalancer/app/<name>/<id>` and `…:listener/app/<name>/<lb>/<id>` → name. It is unique per account
// and region, so it identifies the load balancer as well as the ARN does.
const lbName = (v) => {
  if (!text(v)) return null
  const m = /:(?:loadbalancer|listener|listener-rule)\/(?:app|net|gwy)\/([^/]+)\//.exec(v)
  return m ? m[1] : v.startsWith('arn:') ? null : v
}
const ecsKey = (cluster, service) => (text(cluster) && text(service) ? `${tail(cluster)}/${tail(service)}` : null)
const pre = (p, v) => (text(v) ? `${p}/${v}` : null)

// The identity of a monitored service, by `aws.type`, in the same canonical form as the plan side below.
const SERVICE_KEYS = {
  lambda: (a) => functionName(a.function),
  ecs: (a) => ecsKey(a.cluster, a.service),
  'ecs-scheduled': (a) => family(a.taskDefinition),
  asg: (a) => text(a.asg),
  rds: (a) => pre('cluster', a.cluster) ?? pre('instance', a.instance),
  alb: (a) => lbName(a.arn) ?? lbName(a.name),
  ec2: (a) => text(a.instanceId),
  sqs: (a) => (text(a.queue) ? tail(a.queue) : null),
  dynamodb: (a) => text(a.table),
  elasticache: (a) => pre('group', a.replicationGroup) ?? pre('cluster', a.cluster),
  acm: (a) => text(a.arn),
  apigateway: (a) => text(a.apiName),
  sfn: (a) => text(a.arn),
  eks: (a) => text(a.cluster),
  cloudfront: (a) => text(a.id),
  sns: (a) => text(a.arn),
  s3: (a) => text(a.bucket),
  kinesis: (a) => text(a.stream),
  opensearch: (a) => text(a.domain),
  sagemaker: (a) => text(a.endpoint),
}

const sg = (v) => list(v).map((id) => pre('sg', id))
// `endpoint` can carry the port, and a search domain can write it as a URL.
const host = (...v) => v.map((x) => pre('host', text(x)?.toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[:/]/)[0]))
// A queue, a stream, a table or a topic has no host of its own: whoever uses it names its ARN, or is triggered by
// it. The stream of a table counts as the table. Environments are read in lower case, so everything is.
const source = (...v) => v.map((x) => pre('source', text(x)?.startsWith('arn:') ? x.toLowerCase().replace(/\/stream\/.*$/, '') : null))
const queueArn = (url) => {
  const m = /^https?:\/\/sqs\.([a-z0-9-]+)\.amazonaws\.com\/(\d{12})\/([\w.-]+)$/.exec(text(url) ?? '')
  return m ? `arn:aws:sqs:${m[1]}:${m[2]}:${m[3]}` : null
}
const subnet = (v) => list(v).map((id) => pre('subnet', id))
const kms = (v) => [pre('kms', v)]
// A role is referred to by ARN (Lambda, ECS) or by name (the policies attached to it): both, so the two
// kinds of reference meet.
const role = (v) => [pre('role', v), text(v)?.startsWith('arn:') ? pre('role-name', tail(v)) : null]

// What each Terraform type is for us.
//   self    it IS the monitored resource                              → [service type, identity]
//   part    it configures a monitored resource (a policy, a listener) → list of [service type, identity]
//   gives   identifiers other resources of the plan can refer to
//   uses    identifiers this resource refers to
//   hosts   the addresses it answers at, or its ARN when it has none: whoever has one in its environment uses it
//   points  network rules it contains, as { to, from } security groups; `destination` is the group it is about
// `gives`/`uses` connect what no service declares (a security group, a role, a task definition) to the
// services that use it, through references written in the plan itself.
// The target of a schedule: a task definition, a function, or something we do not monitor.
const scheduled = (td, arn) => (td ? [['ecs-scheduled', td]] : text(arn)?.includes(':function:') ? [['lambda', functionName(arn)]] : [])
// What an autoscaling rule moves: `service/<cluster>/<service>`, `table/<name>`, `cluster:<name>`.
function scaled(a) {
  const id = text(a.resource_id) ?? ''
  const [kind, x, y] = id.split('/')
  if (kind === 'service') return [['ecs', ecsKey(x, y)]]
  if (kind === 'table') return [['dynamodb', text(x)]]
  if (id.startsWith('cluster:')) return [['rds', pre('cluster', id.slice('cluster:'.length))]]
  return id ? [] : [['ecs', null]]
}
const rule = (bus, name) => (text(name) ? `rule/${text(bus) ? tail(bus) : 'default'}/${name}` : null)
const hops = (a) => [pre('hop', a?.nat_gateway_id), pre('hop', a?.gateway_id), pre('hop', a?.vpc_peering_connection_id)]
const bothGroups = (a) => [...sg(a.security_group_id), ...sg(a.referenced_security_group_id)]
const queuePart = { part: (a) => [['sqs', text(a.queue_url) ? tail(a.queue_url) : null]], hosts: (a) => source(queueArn(a.queue_url)) }
const s3Part = { part: (a) => [['s3', text(a.bucket)]] }
const TYPES = {
  aws_lambda_function: {
    self: (a) => ['lambda', text(a.function_name)],
    uses: (a) => [...role(a.role), ...sg(block(a.vpc_config).security_group_ids), ...subnet(block(a.vpc_config).subnet_ids), ...kms(a.kms_key_arn)],
  },
  aws_lambda_alias: { part: (a) => [['lambda', functionName(a.function_name)]] },
  aws_lambda_permission: { part: (a) => [['lambda', functionName(a.function_name)]] },
  aws_lambda_event_source_mapping: { part: (a) => [['lambda', functionName(a.function_arn) ?? functionName(a.function_name)]] },
  aws_lambda_function_event_invoke_config: { part: (a) => [['lambda', functionName(a.function_name)]] },
  aws_lambda_function_url: { part: (a) => [['lambda', functionName(a.function_name)]] },
  aws_lambda_provisioned_concurrency_config: { part: (a) => [['lambda', functionName(a.function_name)]] },

  aws_ecs_service: {
    self: (a) => ['ecs', ecsKey(a.cluster, a.name)],
    uses: (a) => [
      pre('ecs-cluster', a.cluster),
      pre('taskdef', family(a.task_definition)),
      ...sg(block(a.network_configuration).security_groups),
      ...subnet(block(a.network_configuration).subnets),
      ...list(a.load_balancer).map((l) => pre('tg', l?.target_group_arn)),
    ],
  },
  // A service refers to its cluster by ARN, or by name when it was imported that way.
  aws_ecs_cluster: { gives: (a) => [pre('ecs-cluster', a.arn), pre('ecs-cluster', a.name)] },
  aws_appautoscaling_target: { part: scaled },
  aws_appautoscaling_policy: { part: scaled },
  aws_appautoscaling_scheduled_action: { part: scaled },
  aws_ecs_task_definition: {
    part: (a) => [['ecs-scheduled', text(a.family)]],
    gives: (a) => [pre('taskdef', a.family)],
    uses: (a) => [...role(a.task_role_arn), ...role(a.execution_role_arn)],
  },
  aws_scheduler_schedule: {
    part: (a) => {
      const target = block(a.target)
      const td = family(block(target.ecs_parameters).task_definition_arn)
      return scheduled(td, target.arn)
    },
  },
  aws_cloudwatch_event_rule: { gives: (a) => [rule(a.event_bus_name, a.name)] },
  aws_cloudwatch_event_target: {
    attaches: (a) => [rule(a.event_bus_name, a.rule)],
    part: (a) => {
      const td = family(block(a.ecs_target).task_definition_arn)
      return scheduled(td, a.arn)
    },
  },

  aws_autoscaling_group: {
    self: (a) => ['asg', text(a.name)],
    uses: (a) => [pre('lt', block(a.launch_template).id), ...subnet(a.vpc_zone_identifier), ...list(a.target_group_arns).map((t) => pre('tg', t))],
  },
  aws_launch_template: {
    gives: (a) => [pre('lt', a.id)],
    uses: (a) => [...sg(a.vpc_security_group_ids), pre('profile', block(a.iam_instance_profile).name), pre('profile', block(a.iam_instance_profile).arn)],
  },
  aws_instance: { self: (a) => ['ec2', text(a.id)], uses: (a) => [...sg(a.vpc_security_group_ids), pre('subnet', a.subnet_id), pre('profile', a.iam_instance_profile)] },
  aws_volume_attachment: { part: (a) => [['ec2', text(a.instance_id)]] },
  aws_eip_association: { part: (a) => (text(a.instance_id) ? [['ec2', a.instance_id]] : []) },

  aws_db_instance: { self: (a) => ['rds', pre('instance', a.identifier)], uses: (a) => [...sg(a.vpc_security_group_ids), ...kms(a.kms_key_id), pre('db-params', a.parameter_group_name)], hosts: (a) => host(a.address, a.endpoint) },
  aws_rds_cluster: { self: (a) => ['rds', pre('cluster', a.cluster_identifier)], uses: (a) => [...sg(a.vpc_security_group_ids), ...kms(a.kms_key_id), pre('cluster-params', a.db_cluster_parameter_group_name)], hosts: (a) => host(a.endpoint, a.reader_endpoint) },
  aws_rds_cluster_instance: {
    self: (a) => ['rds', pre('instance', a.identifier)],
    part: (a) => [['rds', pre('cluster', a.cluster_identifier)]],
    uses: (a) => [pre('db-params', a.db_parameter_group_name)],
    hosts: (a) => host(a.endpoint),
  },
  aws_rds_cluster_endpoint: { part: (a) => [['rds', pre('cluster', a.cluster_identifier)]], hosts: (a) => host(a.endpoint) },
  aws_db_parameter_group: { gives: (a) => [pre('db-params', a.name)] },
  aws_rds_cluster_parameter_group: { gives: (a) => [pre('cluster-params', a.name)] },

  aws_lb: { self: (a) => ['alb', lbName(a.arn) ?? text(a.name)], uses: (a) => [...sg(a.security_groups), ...subnet(a.subnets)], hosts: (a) => host(a.dns_name) },
  aws_lb_listener: { part: (a) => [['alb', lbName(a.load_balancer_arn)]], uses: (a) => list(a.default_action).map((d) => pre('tg', d?.target_group_arn)) },
  aws_lb_listener_certificate: { part: (a) => [['alb', lbName(a.listener_arn)]] },
  aws_lb_listener_rule: { part: (a) => [['alb', lbName(a.listener_arn)]], uses: (a) => list(a.action).map((d) => pre('tg', d?.target_group_arn)) },
  aws_lb_target_group: { part: (a) => list(a.load_balancer_arns).map((arn) => ['alb', lbName(arn)]), gives: (a) => [pre('tg', a.arn)] },

  aws_lb_target_group_attachment: {
    part: (a) => (text(a.target_id)?.startsWith('i-') ? [['ec2', a.target_id]] : []),
    uses: (a) => [pre('tg', a.target_group_arn)],
    extends: true,
  },

  aws_sqs_queue: { self: (a) => ['sqs', text(a.name)], uses: (a) => kms(a.kms_master_key_id), hosts: (a) => source(a.arn) },
  aws_sqs_queue_policy: queuePart,
  aws_sqs_queue_redrive_policy: queuePart,
  aws_sqs_queue_redrive_allow_policy: queuePart,
  aws_dynamodb_table: { self: (a) => ['dynamodb', text(a.name)], uses: (a) => kms(block(a.server_side_encryption).kms_key_arn), hosts: (a) => source(a.arn) },
  aws_elasticache_replication_group: { self: (a) => ['elasticache', pre('group', a.replication_group_id)], uses: (a) => [...sg(a.security_group_ids), ...kms(a.kms_key_id), pre('cache-params', a.parameter_group_name)], hosts: (a) => host(a.primary_endpoint_address, a.reader_endpoint_address, a.configuration_endpoint_address) },
  aws_elasticache_parameter_group: { gives: (a) => [pre('cache-params', a.name)] },
  aws_elasticache_cluster: {
    self: (a) => ['elasticache', pre('cluster', a.cluster_id)],
    part: (a) => (text(a.replication_group_id) ? [['elasticache', pre('group', a.replication_group_id)]] : []),
    uses: (a) => sg(a.security_group_ids),
    hosts: (a) => host(a.cluster_address, a.configuration_endpoint, ...list(a.cache_nodes).map((n) => n?.address)),
  },
  aws_acm_certificate: { self: (a) => ['acm', text(a.arn)] },
  aws_api_gateway_rest_api: { self: (a) => ['apigateway', text(a.name)] },
  aws_sfn_state_machine: { self: (a) => ['sfn', text(a.arn)], uses: (a) => role(a.role_arn) },
  aws_eks_cluster: { self: (a) => ['eks', text(a.name)], uses: (a) => [...role(a.role_arn), ...sg(block(a.vpc_config).security_group_ids), ...subnet(block(a.vpc_config).subnet_ids)] },
  aws_cloudfront_distribution: { self: (a) => ['cloudfront', text(a.id)] },
  aws_sns_topic: { self: (a) => ['sns', text(a.arn)], hosts: (a) => source(a.arn) },
  aws_sns_topic_policy: { part: (a) => [['sns', text(a.arn)]], hosts: (a) => source(a.arn) },
  aws_sns_topic_subscription: { part: (a) => [['sns', text(a.topic_arn)]] },
  aws_kinesis_stream: { self: (a) => ['kinesis', text(a.name)], hosts: (a) => source(a.arn) },
  aws_opensearch_domain: { self: (a) => ['opensearch', text(a.domain_name)], uses: (a) => [...sg(block(a.vpc_options).security_group_ids), ...kms(block(a.encrypt_at_rest).kms_key_id)], hosts: (a) => host(a.endpoint) },
  aws_sagemaker_endpoint: { self: (a) => ['sagemaker', text(a.name)] },

  aws_s3_bucket: { self: (a) => ['s3', text(a.bucket)] },
  aws_s3_bucket_acl: s3Part,
  aws_s3_bucket_cors_configuration: s3Part,
  aws_s3_bucket_lifecycle_configuration: s3Part,
  aws_s3_bucket_logging: s3Part,
  aws_s3_bucket_notification: s3Part,
  aws_s3_bucket_object_lock_configuration: s3Part,
  aws_s3_bucket_ownership_controls: s3Part,
  aws_s3_bucket_policy: s3Part,
  aws_s3_bucket_public_access_block: s3Part,
  aws_s3_bucket_replication_configuration: s3Part,
  aws_s3_bucket_server_side_encryption_configuration: s3Part,
  aws_s3_bucket_versioning: s3Part,
  aws_s3_bucket_website_configuration: s3Part,

  aws_security_group: {
    gives: (a) => sg(a.id),
    // Rules written inside the group itself.
    points: (a) => [
      ...list(a.egress).flatMap((r) => list(r?.security_groups).map((to) => ({ to, from: a.id }))),
      ...list(a.ingress).flatMap((r) => list(r?.security_groups).map((from) => ({ to: a.id, from }))),
    ],
    destination: (a) => a.id,
  },
  // A rule concerns BOTH groups. «Redis accepts the API» is written on the group of Redis, often from the
  // plan of the API: removing it cuts the API off, and Redis is not even in that plan.
  aws_security_group_rule: {
    uses: (a) => [...sg(a.security_group_id), ...sg(a.source_security_group_id)],
    extends: true,
    points: (a) => [a.type === 'egress' ? { to: a.source_security_group_id, from: a.security_group_id } : { to: a.security_group_id, from: a.source_security_group_id }],
    destination: (a) => a.security_group_id,
  },
  aws_vpc_security_group_ingress_rule: {
    uses: bothGroups,
    extends: true,
    points: (a) => [{ to: a.security_group_id, from: a.referenced_security_group_id }],
    destination: (a) => a.security_group_id,
  },
  aws_vpc_security_group_egress_rule: {
    uses: bothGroups,
    extends: true,
    points: (a) => [{ to: a.referenced_security_group_id, from: a.security_group_id }],
    destination: (a) => a.security_group_id,
  },
  aws_subnet: { gives: (a) => subnet(a.id) },
  // The way out of a subnet. A route belongs to a table, a table to its subnets, and what it points to (a
  // NAT gateway, a peering) reaches the services from there.
  aws_route_table: { gives: (a) => [pre('rtb', a.id)], uses: (a) => list(a.route).flatMap(hops) },
  aws_route: { uses: (a) => [pre('rtb', a.route_table_id)], extends: true, attaches: hops },
  aws_route_table_association: { uses: (a) => subnet(a.subnet_id), extends: true, attaches: (a) => [pre('rtb', a.route_table_id)] },
  aws_nat_gateway: { gives: (a) => [pre('hop', a.id)] },
  aws_internet_gateway: { gives: (a) => [pre('hop', a.id)] },
  aws_vpc_peering_connection: { gives: (a) => [pre('hop', a.id)] },
  aws_kms_key: { gives: (a) => kms(a.arn) },

  aws_iam_role: { gives: (a) => [...role(a.arn), pre('role-name', a.name)] },
  aws_iam_role_policy: { uses: (a) => [pre('role-name', a.role)], extends: true },
  aws_iam_role_policy_attachment: { uses: (a) => [pre('role-name', a.role)], extends: true, attaches: (a) => [pre('policy', a.policy_arn)] },
  aws_iam_instance_profile: { gives: (a) => [pre('profile', a.name), pre('profile', a.arn)], uses: (a) => [pre('role-name', a.role)] },
  aws_iam_policy: { gives: (a) => [pre('policy', a.arn)] },
}
TYPES.aws_alb = TYPES.aws_lb
TYPES.aws_alb_listener = TYPES.aws_lb_listener
TYPES.aws_alb_listener_rule = TYPES.aws_lb_listener_rule
TYPES.aws_alb_target_group = TYPES.aws_lb_target_group
TYPES.aws_elasticsearch_domain = TYPES.aws_opensearch_domain

// What a service uses according to AWS (`refs` of the topology), in the same identifiers as `uses`. The name of
// a role also carries its account (`role-name/<name>:<account>`), because a service can assume a role of
// another account: the account of the service would be the wrong one. `:` cannot be in the name of a role.
const serviceRole = (v) => role(v).map((id) => (id?.startsWith('role-name/') && place(v).account ? `${id}:${place(v).account}` : id))
export function serviceRefs(raw = {}) {
  return clean([
    ...sg(raw.sg),
    ...list(raw.sgVerso).map((id) => pre('sg-to', id)),
    ...subnet(raw.subnet),
    ...list(raw.role).flatMap(serviceRole),
    ...list(raw.kms).flatMap(kms),
    ...list(raw.cluster).flatMap((c) => [pre('ecs-cluster', c), pre('ecs-cluster', tail(c))]),
    ...list(raw.taskDefinition).map((t) => pre('taskdef', family(t))),
    ...list(raw.targetGroup).map((t) => pre('tg', t)),
    ...host(...list(raw.host)),
    ...source(...list(raw.source)),
  ])
}

export const SUPPORTED_TYPES = Object.keys(TYPES).sort()

const ARN = /^arn:[^:]+:[^:]*:([^:]*):(\d{12}):/
const place = (arn) => {
  const m = ARN.exec(text(arn) ?? '')
  return m ? { region: m[1] || null, account: m[2] } : { region: null, account: null }
}
export const accountIdOf = (a) => text(String(a?.accountId ?? '')) ?? /^arn:[^:]+:iam::(\d{12}):/.exec(a?.roleArn ?? '')?.[1] ?? null

// Values marked sensitive are not read, not even to look for a match.
function readable(values, sensitive) {
  if (!values || typeof values !== 'object') return null
  if (sensitive === true) return {}
  if (!sensitive || typeof sensitive !== 'object') return values
  return Object.fromEntries(Object.entries(values).filter(([k]) => sensitive[k] !== true))
}

const clean = (ids) => [...new Set((ids ?? []).filter(Boolean))]

// One entry per `resource_changes` item, in the same order:
//   { status, reason?, candidates?, targets: [{ service, relation, through, account, link? }] }
//
// status     mapped | new | ambiguous | unmapped
// relation   self       the resource is the service
//            part-of    it configures the service
//            used-by    the service refers to it, directly or through `through` (plan addresses)
// account    how we know it is the right account: `arn`, `option`, or `assumed` when nothing says so
// link       `aws` when the last step is not written in the plan but read from AWS; `aws-rule` when the service
//            does not use the security group, but has a network rule to it; `aws-host` when nobody monitors the
//            resource, and the service has its address in an environment variable; `aws-source` is the same for a
//            queue, a stream, a table or a topic, by ARN: the service names it, or is triggered by it
//
// `refs` (service id → identifiers it uses, from `serviceRefs`) is what links a plan to services that live
// in ANOTHER state: with one state per layer, the network plan does not contain a single service.
export function mapPlanResources(plan, { services = [], accounts = {}, refs = null, account = null } = {}) {
  const items = (plan?.resource_changes ?? []).map((r) => {
    const before = readable(r?.change?.before, r?.change?.before_sensitive)
    const after = readable(r?.change?.after, r?.change?.after_sensitive)
    // `before` is the resource that exists today; `after` only matters when it is about to be created,
    // or when an attached resource moves from one parent to another.
    return { address: r?.address ?? null, spec: r?.mode === 'data' ? null : TYPES[r?.type], managed: r?.mode !== 'data', now: before ?? after ?? {}, both: [before, after].filter(Boolean), creating: !before }
  })

  // The account of the plan, when every ARN in it agrees. With two, each resource speaks for itself.
  // Data sources are left out: they often read another account on purpose.
  const ids = new Set(items.filter((i) => i.managed).map((i) => place(i.now.arn).account).filter(Boolean))
  const planAccount = ids.size === 1 ? [...ids][0] : null
  // Names are unique only within an account: these identifiers can be plain names, the others cannot.
  const namesAreSafe = ids.size <= 1
  const isName = (id) => /^(role-name|taskdef|ecs-cluster|profile|rule|db-params|cluster-params|cache-params)\/(?!arn:)/.test(id)
  const usable = (id) => namesAreSafe || !isName(id)

  const index = new Map()
  for (const s of services) {
    const id = SERVICE_KEYS[s.aws?.type]?.(s.aws)
    if (!id) continue
    const k = `${s.aws.type}|${id}`
    index.set(k, [...(index.get(k) ?? []), s])
  }

  const find = ([type, id], item) => {
    if (!id) return { missing: true }
    const where = place(item.now.arn)
    const wanted = where.account ?? planAccount
    const known = []
    for (const s of index.get(`${type}|${id}`) ?? []) {
      if (account && s.account !== account) continue
      const conf = accounts[s.account] ?? {}
      const real = accountIdOf(conf) ?? place(s.aws.arn).account
      if (wanted && real && wanted !== real) continue
      const region = s.aws.region ?? place(s.aws.arn).region ?? conf.region ?? null
      // us-east-1 is also where global resources live, so only two real regions can disagree.
      if (where.region && region && where.region !== region && type !== 'cloudfront') continue
      known.push({ service: s, account: wanted && real ? 'arn' : account ? 'option' : 'assumed' })
    }
    // The same service declared twice is one service, not an ambiguity.
    return { known: [...new Map(known.map((x) => [topologyNodeId(x.service.name, x.service.account), x])).values()] }
  }

  const outside = new Map()
  for (const s of refs ? services : []) {
    for (const id of refs[topologyNodeId(s.name, s.account)] ?? []) {
      const [, ref, owner = null] = /^(role-name\/[^:]+):(\d{12})$/.exec(id) ?? [null, id]
      outside.set(ref, [...(outside.get(ref) ?? []), { s, owner }])
    }
  }
  const chosen = account ? accountIdOf(accounts[account]) : null
  // Services that use `ref` according to AWS. An id or an ARN is unique everywhere; a name is not, and
  // needs the account like everything else.
  const usersInAws = (ref, item) => {
    const wanted = place(item.now.arn).account ?? planAccount
    const known = []
    for (const { s, owner } of outside.get(ref) ?? []) {
      // IAM is global, and an ARN says whose role it is: the service can live in another account. An address
      // belongs to one resource only, whoever calls it.
      const anywhere = ref.startsWith('role/arn:') || ref.startsWith('host/') || ref.startsWith('source/') || (owner && chosen === owner)
      if (account && !anywhere && (s.account !== account || (owner && chosen))) continue
      if (!isName(ref)) {
        known.push({ service: s, account: 'arn' })
        continue
      }
      const real = owner ?? accountIdOf(accounts[s.account]) ?? place(s.aws?.arn).account
      if (wanted && real && wanted !== real) continue
      known.push({ service: s, owner, account: wanted && real ? 'arn' : account ? 'option' : 'assumed' })
    }
    const doubtful = new Set(known.filter((k) => k.account === 'assumed').map((k) => k.owner ?? k.service.account)).size > 1
    return { known, doubtful }
  }

  const users = new Map()
  const pointers = new Map()
  const add = (map, id, i) => map.set(id, [...(map.get(id) ?? []), i])
  items.forEach((item, i) => {
    if (!item.spec) return
    if (!item.spec.extends) for (const id of clean(item.spec.uses?.(item.now))) if (usable(id)) add(users, id, i)
    for (const id of clean(item.spec.attaches?.(item.now))) if (usable(id)) add(users, id, i)
    for (const { to, from } of item.spec.points?.(item.now) ?? []) {
      if (text(to) && text(from) && to !== from) pointers.set(to, [...(pointers.get(to) ?? []), { from, address: item.address }])
    }
  })

  return items.map((item) => {
    if (!item.managed) return { status: 'unmapped', reason: 'data-source', targets: [] }
    if (!item.spec) return { status: 'unmapped', reason: 'unsupported-type', targets: [] }

    const targets = new Map()
    const ambiguous = new Set()
    let missing = false
    const keep = (hit, relation, through) => {
      if (hit.missing) return (missing = true)
      if (hit.known.length > 1) return hit.known.forEach((x) => ambiguous.add(topologyNodeId(x.service.name, x.service.account)))
      for (const { service, account: how } of hit.known) {
        const id = topologyNodeId(service.name, service.account)
        if (!targets.has(id)) targets.set(id, { service: { id, name: service.name, account: service.account ?? null, type: service.aws.type }, relation, through, account: how })
      }
    }

    const direct = (it, through = []) => {
      if (it.spec.self) keep(find(it.spec.self(it.now), it), through.length ? 'used-by' : 'self', through)
      const parents = new Map(it.both.flatMap((a) => it.spec.part?.(a) ?? []).map((p) => [p.join('|'), p]))
      // An identity that is unknown in `after` but known in `before` is not missing.
      const good = [...parents.values()].filter(([, id]) => id)
      for (const p of good.length ? good : parents.values()) keep(find(p, it), through.length ? 'used-by' : 'part-of', through)
    }
    direct(item)

    // Who refers to it, through the plan. Stops at the first monitored service on each path: beyond that
    // point it is the topology that speaks, with its own evidence.
    const seen = new Set([item])
    const elsewhere = new Map()
    const start = item.spec.extends ? item.both.flatMap((a) => item.spec.uses(a)) : item.spec.gives?.(item.now)
    const looked = item.spec.extends || item.spec.gives ? clean(start).length > 0 : null
    const walk = (queue) => {
      while (queue.length) {
        const { ids, through } = queue.shift()
        for (const ref of ids) {
          const inAws = usersInAws(ref, item)
          for (const { service, account: how } of inAws.known) {
            const id = topologyNodeId(service.name, service.account)
            if (inAws.doubtful) ambiguous.add(id)
            else elsewhere.set(id, elsewhere.get(id) ?? { service: { id, name: service.name, account: service.account ?? null, type: service.aws?.type ?? null }, relation: 'used-by', through, account: how, link: 'aws' })
          }
          for (const i of users.get(ref) ?? []) {
            const user = items[i]
            if (seen.has(user)) continue
            seen.add(user)
            const path = [...through, user.address]
            const found = targets.size
            direct(user, path)
            if (targets.size > found && user.spec.self) continue
            const next = user.spec.extends ? user.spec.uses(user.now) : user.spec.gives?.(user.now)
            queue.push({ ids: clean(next).filter(usable), through: path })
          }
        }
      }
    }
    walk([{ ids: clean(start).filter(usable), through: [] }])
    // The plan explains a link better than AWS does (it names the steps): AWS adds only what is missing.
    const merge = () => { for (const [id, t] of elsewhere) if (!targets.has(id)) targets.set(id, t) }
    merge()

    // A security group no service uses, such as the one of the VPC endpoints: what matters is who has a rule
    // to it. Only then: for a group that has its own service, those are its dependents, and the topology
    // already lists them.
    const group = text(item.spec.destination?.(item.now))
    if (group && !targets.size && !ambiguous.size) {
      for (const { service, account: how } of usersInAws(pre('sg-to', group), item).known) {
        const id = topologyNodeId(service.name, service.account)
        elsewhere.set(id, { service: { id, name: service.name, account: service.account ?? null, type: service.aws?.type ?? null }, relation: 'used-by', through: [], account: how, link: 'aws-rule' })
      }
      walk((pointers.get(group) ?? []).map(({ from, address }) => ({ ids: sg(from), through: address === item.address ? [] : [address] })))
      merge()
    }

    // A database, or a queue, nobody monitors: nobody can say how it is, but who has its address is known. Only then: when it
    // is monitored, those are its dependents, and the topology already lists them.
    if (item.spec.hosts && !targets.size && !ambiguous.size) {
      for (const address of clean(item.spec.hosts(item.now))) {
        for (const { service, account: how } of usersInAws(address, item).known) {
          const id = topologyNodeId(service.name, service.account)
          elsewhere.set(id, { service: { id, name: service.name, account: service.account ?? null, type: service.aws?.type ?? null }, relation: 'used-by', through: [], account: how, link: address.startsWith('source/') ? 'aws-source' : 'aws-host' })
        }
      }
      merge()
    }

    const found = [...targets.values()]
    if (found.length) return { status: 'mapped', targets: found, ...(ambiguous.size ? { candidates: [...ambiguous].sort() } : {}) }
    if (ambiguous.size) return { status: 'ambiguous', reason: 'several-services-match', candidates: [...ambiguous].sort(), targets: [] }
    if (item.creating && (item.spec.self || !(item.spec.part || item.spec.extends))) return { status: 'new', targets: [] }
    if (looked === false || (missing && looked === null)) return { status: 'unmapped', reason: 'identity-unknown', targets: [] }
    if (looked && !item.spec.self && !item.spec.part) return { status: 'unmapped', reason: refs ? 'no-user-found' : 'no-user-in-plan', targets: [] }
    return { status: 'unmapped', reason: 'not-monitored', targets: [] }
  })
}
