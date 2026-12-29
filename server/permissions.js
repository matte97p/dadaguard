// THE AWS PERMISSIONS of Dadaguard: every IAM action it can use, why, and what is lost without it. Data only: nothing
// here changes what the code calls. `test/permissions.test.js` compares it with the AWS commands in the code, both
// ways, and `npm run docs:permissions` writes from here `docs/permissions.md`, the JSON policy and its profiles.
//
// In English because it ends up as it is in the public documentation.

// `without` = what the reader sees if the profile is left out. Never "healthy": see the tests of the check contract.
export const PROFILES = {
  core: { title: 'Core', required: true, about: 'Discovery of the services, their state, version, alarms and backups.', without: 'Dadaguard has nothing to show.' },
  topology: { title: 'Topology', about: 'Who depends on whom, the network map, and the impact of a Terraform plan.', without: 'Missing dependencies, listed as not read.' },
  logs: { title: 'Logs', about: 'Recent log lines, and the history of scheduled jobs.', without: 'No log lines. The outcome of a scheduled job can be `unknown`.' },
  changes: { title: 'Changes', about: 'Who changed a resource, its events, deployments and the history of the alarms.', without: 'Empty pages for deployments and changes. No author next to a version.' },
  security: { title: 'Security', about: 'Open ports, broad IAM policies, users, certificates, and who has access through Identity Center.', without: 'The `security` check is `unknown`.' },
  secrets: { title: 'Secrets', about: 'Which parameters exist in SSM. It keeps the names only.', without: 'No row for the `secrets` check, or `unknown` when a path is declared.' },
  cost: { title: 'Cost', about: 'Spend, budgets, waste, efficiency and quotas.', without: 'The cost pages say that they could not read.' },
  messages: { title: 'Alarm messages', about: 'The details in the messages about an alarm: which log group it comes from, who owns it.', without: 'Messages without those details.' },
  organizations: { title: 'Organizations', about: 'Finds the accounts by itself. Only in the account that lists them.', without: 'Accounts must be declared in `services.yaml`.' },
  'terraform-state': { title: 'Terraform state', about: 'Compares AWS with the state. Only on the bucket of the state.', without: 'The `drift` check is `unknown`, or has no row if no bucket is declared.', bucket: 'REPLACE_WITH_YOUR_TF_STATE_BUCKET' },
  'alb-logs': { title: 'Load balancer logs', about: 'Latency for each path, from the access logs. Only on the bucket of the logs.', without: 'No latency for each path.', bucket: 'REPLACE_WITH_YOUR_ALB_LOGS_BUCKET' },
}

// action → [profiles that need it, why]. The first profile is the one that carries it in the complete policy.
const all = {
  'ecs:ListClusters': ['core', 'find the ECS services'],
  'ecs:ListServices': ['core', 'find the ECS services'],
  'ecs:DescribeServices': ['core topology', 'desired and running tasks, deployments, network'],
  'ecs:DescribeTaskDefinition': ['core topology', 'image that runs, roles, variables that name other services'],
  'ecs:ListTasks': ['core', 'tasks that run now, or stopped a short time ago'],
  'ecs:DescribeTasks': ['core', 'health of each task, and why it stopped'],
  'lambda:ListFunctions': ['core', 'find the functions'],
  'lambda:GetFunction': ['core', 'state of the last update, and tags'],
  'lambda:GetFunctionConfiguration': ['core topology', 'version, timeout, network, variables that name other services'],
  'lambda:GetAlias': ['core', 'version behind an alias'],
  'lambda:ListTags': ['core', 'tags of a function: `GetFunction` returns them only with this'],
  'autoscaling:DescribeAutoScalingGroups': ['core', 'find the groups, and count healthy instances'],
  'rds:DescribeDBClusters': ['core topology', 'state and address of a cluster'],
  'rds:DescribeDBInstances': ['core topology', 'state and address of an instance'],
  'rds:DescribeDBClusterSnapshots': ['core', 'age of the last backup'],
  'rds:DescribeDBSnapshots': ['core', 'age of the last backup'],
  'acm:DescribeCertificate': ['core security', 'expiry of a certificate'],
  'elasticloadbalancing:DescribeLoadBalancers': ['core topology', 'find the load balancers, state, exposure'],
  'elasticloadbalancing:DescribeTargetGroups': ['core topology', 'who is behind a load balancer'],
  'elasticloadbalancing:DescribeTargetHealth': ['core topology', 'healthy targets'],
  'ec2:DescribeInstances': ['core topology', 'state of an instance, and its network'],
  'ec2:DescribeInstanceStatus': ['core', 'status checks of an instance'],
  'cloudwatch:GetMetricData': ['core', 'errors, latency and use of the resources'],
  'cloudwatch:ListMetrics': ['core', 'find the Bedrock models in use'],
  'cloudwatch:DescribeAlarms': ['core', 'alarms that are firing'],
  'bedrock:ListInferenceProfiles': ['core', 'names of the inference profiles'],
  'tag:GetResources': ['core', 'tags `dadaguard:*`: team, channel, runbook, objective'],
  'scheduler:ListSchedules': ['core', 'find the scheduled jobs'],
  'scheduler:GetSchedule': ['core', 'target, cadence and state of a schedule'],
  'events:ListRules': ['core', 'find the scheduled jobs'],
  'events:ListTargetsByRule': ['core', 'what a rule starts'],
  'sqs:GetQueueUrl': ['core', 'state of a queue'],
  'sqs:GetQueueAttributes': ['core', 'depth of a queue. It does not read messages'],
  'dynamodb:DescribeTable': ['core', 'state of a table. It does not read items'],
  'elasticache:DescribeCacheClusters': ['core topology', 'state and address of a cache'],
  'elasticache:DescribeReplicationGroups': ['core topology', 'state and address of a cache'],
  'states:DescribeStateMachine': ['core topology', 'state of a state machine, and what it calls'],
  'states:ListExecutions': ['core', 'outcome of the last executions'],
  'eks:DescribeCluster': ['core', 'state of a cluster'],
  'cloudfront:GetDistribution': ['core', 'state and domains of a distribution'],
  'sns:GetTopicAttributes': ['core', 'state of a topic'],
  'kinesis:DescribeStreamSummary': ['core', 'state of a stream. It does not read records'],
  's3:ListBucket': ['core', 'does the bucket exist (`HeadBucket`). It also allows listing the names of the objects', 'terraform-state alb-logs'],
  's3:GetBucketPolicyStatus': ['core security', 'is the bucket public'],

  'lambda:ListEventSourceMappings': ['topology', 'queue or stream that starts a function'],
  'elasticloadbalancing:DescribeListeners': ['topology cost', 'which port leads to which service'],
  'elasticloadbalancing:DescribeRules': ['topology', 'which path leads to which service'],
  'ec2:DescribeSecurityGroups': ['topology security', 'who can reach whom, and ports open to the internet'],
  'ec2:DescribeSubnets': ['topology', 'network map'],
  'ec2:DescribeVpcs': ['topology', 'network map'],
  'ec2:DescribeInternetGateways': ['topology', 'network map'],
  'ec2:DescribeNatGateways': ['topology cost', 'network map, and gateways nobody uses'],
  'iam:ListAttachedRolePolicies': ['topology security', 'what the role of a service can reach, and how broad it is'],
  'iam:ListRolePolicies': ['topology security', 'what the role of a service can reach, and how broad it is'],
  'iam:GetRolePolicy': ['topology security', 'what the role of a service can reach, and how broad it is'],
  'iam:GetPolicy': ['topology security', 'what the role of a service can reach, and how broad it is'],
  'iam:GetPolicyVersion': ['topology security', 'what the role of a service can reach, and how broad it is'],

  'logs:FilterLogEvents': ['logs messages', 'log lines'],
  'logs:DescribeLogGroups': ['logs messages', 'find the log group, and its age'],
  'logs:DescribeLogStreams': ['logs', 'runs of a scheduled job'],

  'cloudtrail:LookupEvents': ['changes', 'who changed what, and when'],
  'cloudwatch:DescribeAlarmHistory': ['changes messages', 'when an alarm started and stopped'],
  'rds:DescribeEvents': ['changes', 'recent events of a database'],
  'autoscaling:DescribeScalingActivities': ['changes', 'recent events of a group'],
  'codebuild:ListProjects': ['changes', 'deployments made with CodeBuild'],
  'codebuild:ListBuildsForProject': ['changes', 'deployments made with CodeBuild'],
  'codebuild:BatchGetBuilds': ['changes', 'outcome, duration and author of a build'],

  'iam:ListPolicies': ['security', 'broad policies in the account'],
  'iam:ListEntitiesForPolicy': ['security', 'who has a policy'],
  'iam:ListUsers': ['security', 'users without a second factor'],
  'iam:ListMFADevices': ['security', 'users without a second factor'],
  'iam:GetLoginProfile': ['security', 'does the user have a console password. Without one a second factor makes no sense'],
  'iam:ListAccessKeys': ['security', 'old access keys'],
  'iam:SimulatePrincipalPolicy': ['security', 'the self check: which of these permissions the role really has'],
  'acm:ListCertificates': ['security', 'certificates close to expiry'],
  's3:GetBucketPublicAccessBlock': ['security', 'is public access to the bucket blocked'],
  'secretsmanager:ListSecrets': ['security', 'secrets nobody rotates. Names and dates, never values'],
  'sso:ListInstances': ['security', 'who has access through Identity Center'],
  'sso:ListPermissionSets': ['security', 'who has access through Identity Center'],
  'sso:DescribePermissionSet': ['security', 'who has access through Identity Center'],
  'sso:ListAccountsForProvisionedPermissionSet': ['security', 'who has access through Identity Center'],
  'sso:ListAccountAssignments': ['security', 'who has access through Identity Center'],
  'sso:GetInlinePolicyForPermissionSet': ['security', 'what that access allows'],
  'sso:ListManagedPoliciesInPermissionSet': ['security', 'what that access allows'],
  'sso:ListCustomerManagedPolicyReferencesInPermissionSet': ['security', 'what that access allows'],
  'identitystore:DescribeUser': ['security', 'names behind an assignment'],
  'identitystore:DescribeGroup': ['security', 'names behind an assignment'],
  'identitystore:ListGroupMemberships': ['security', 'names behind an assignment'],

  'ssm:GetParametersByPath': ['secrets', 'which parameters exist. It also allows reading the values that are not encrypted: Dadaguard drops them'],
  'ssm:DescribeParameters': ['secrets', 'when a parameter changed'],

  'ce:GetCostAndUsage': ['cost', 'spend'],
  'ce:GetCostCategories': ['cost', 'spend by category'],
  'ce:GetSavingsPlansCoverage': ['cost', 'spend covered by a Savings Plan'],
  'ce:GetAnomalies': ['cost', 'anomalies found by AWS. Only in the account that pays'],
  'budgets:ViewBudget': ['cost', 'budgets and their use'],
  'freetier:GetFreeTierUsage': ['cost', 'use of the free tier'],
  'pricing:GetProducts': ['cost', 'list prices'],
  'application-autoscaling:DescribeScalableTargets': ['cost', 'minimum and maximum of a service'],
  'application-autoscaling:DescribeScheduledActions': ['cost', 'planned shutdowns'],
  'ec2:DescribeInstanceTypes': ['cost', 'memory of an instance class'],
  'ec2:DescribeAddresses': ['cost', 'addresses nobody uses'],
  'ec2:DescribeVolumes': ['cost', 'volumes nobody uses'],
  'servicequotas:ListServiceQuotas': ['cost', 'quotas close to the limit'],

  'cloudwatch:ListTagsForResource': ['messages', 'team and severity of an alarm'],
  'logs:DescribeMetricFilters': ['messages', 'log group an alarm comes from'],
  'logs:StartQuery': ['messages logs', 'log lines around an alarm, and access through Teleport'],
  'logs:GetQueryResults': ['messages logs', 'log lines around an alarm, and access through Teleport'],
  'logs:StopQuery': ['messages', 'stops a query that takes too long'],

  'organizations:ListAccounts': ['organizations security', 'accounts of the organization'],

  's3:GetObject': ['terraform-state alb-logs', 'reads the state, or the access logs'],
  'elasticloadbalancing:DescribeLoadBalancerAttributes': ['alb-logs', 'where the access logs are'],
}

// The third item is for the profiles where the action is only on their bucket, besides the first ones on everything.
export const ACTIONS = Object.fromEntries(
  Object.entries(all).map(([action, [profiles, why, onBucket = '']]) => [action, { profiles: [...profiles.split(' '), ...onBucket.split(' ').filter(Boolean)], why }]),
)

// Writes exist, and they are NOT in the read-only policy: who turns on the feature grants them, on that resource only.
export const WRITES = {
  'sqs:ReceiveMessage': 'messages about alarms and events, from a queue made for Dadaguard',
  'sqs:DeleteMessage': 'the same messages, once they are handled',
  'ssm:PutParameter': '`npm run config:push`, started by a person with their own credentials',
  'ecs:UpdateService': '`npm run config:push`, to restart Dadaguard with the new configuration',
}

// Calls that need no permission.
export const FREE = ['sts:GetCallerIdentity']

// Actions that IAM can limit to a resource, according to the AWS Service Authorization Reference (read on 2026-12-28).
// For the others the only valid `Resource` is `*`.
export const CAN_BE_LIMITED = new Set([
  'acm:DescribeCertificate', 'bedrock:ListInferenceProfiles', 'budgets:ViewBudget', 'ce:GetAnomalies',
  'ce:GetCostAndUsage', 'ce:GetCostCategories', 'cloudfront:GetDistribution', 'cloudwatch:DescribeAlarmHistory',
  'cloudwatch:DescribeAlarms', 'cloudwatch:GetMetricData', 'cloudwatch:ListMetrics',
  'cloudwatch:ListTagsForResource', 'codebuild:BatchGetBuilds', 'codebuild:ListBuildsForProject',
  'dynamodb:DescribeTable', 'ecs:DescribeServices', 'ecs:DescribeTasks', 'ecs:ListTasks', 'eks:DescribeCluster',
  'elasticache:DescribeCacheClusters', 'elasticache:DescribeReplicationGroups', 'events:ListTargetsByRule',
  'iam:GetLoginProfile', 'iam:GetPolicy', 'iam:GetPolicyVersion', 'iam:GetRolePolicy', 'iam:ListAccessKeys', 'iam:ListAttachedRolePolicies',
  'iam:ListEntitiesForPolicy', 'iam:ListMFADevices', 'iam:ListRolePolicies', 'iam:SimulatePrincipalPolicy',
  'identitystore:DescribeGroup', 'identitystore:DescribeUser', 'identitystore:ListGroupMemberships',
  'kinesis:DescribeStreamSummary', 'lambda:GetAlias', 'lambda:GetFunction', 'lambda:GetFunctionConfiguration',
  'lambda:ListTags', 'logs:DescribeLogStreams', 'logs:DescribeMetricFilters', 'logs:FilterLogEvents',
  'logs:GetQueryResults', 'logs:StartQuery', 'rds:DescribeDBClusterSnapshots', 'rds:DescribeDBClusters',
  'rds:DescribeDBInstances', 'rds:DescribeDBSnapshots', 'scheduler:GetSchedule', 'sns:GetTopicAttributes',
  'sqs:GetQueueAttributes', 'sqs:GetQueueUrl', 'ssm:GetParametersByPath', 'sso:DescribePermissionSet',
  'sso:GetInlinePolicyForPermissionSet', 'sso:ListAccountAssignments', 'sso:ListAccountsForProvisionedPermissionSet',
  'sso:ListCustomerManagedPolicyReferencesInPermissionSet', 'sso:ListManagedPoliciesInPermissionSet',
  'sso:ListPermissionSets', 'states:DescribeStateMachine', 'states:ListExecutions',
])

// From an SDK command to the IAM action. They almost always have the same name.
const PREFIX = {
  'application-auto-scaling': 'application-autoscaling',
  'auto-scaling': 'autoscaling',
  'cloudwatch-logs': 'logs',
  'cost-explorer': 'ce',
  'elastic-load-balancing-v2': 'elasticloadbalancing',
  eventbridge: 'events',
  'resource-groups-tagging-api': 'tag',
  'secrets-manager': 'secretsmanager',
  'service-quotas': 'servicequotas',
  sfn: 'states',
  'sso-admin': 'sso',
}
const NAME = {
  'budgets:DescribeBudgets': 'budgets:ViewBudget',
  's3:HeadBucket': 's3:ListBucket',
  's3:ListObjectsV2': 's3:ListBucket',
  's3:GetPublicAccessBlock': 's3:GetBucketPublicAccessBlock',
  'sqs:DeleteMessageBatch': 'sqs:DeleteMessage',
}
export function actionOf(client, command) {
  const action = `${PREFIX[client] ?? client}:${command.replace(/Command$/, '')}`
  return NAME[action] ?? action
}

// One statement for each profile. With one profile it is the policy of that profile alone; without, the complete one,
// where an action is written once.
export function policy(only = null) {
  const statements = Object.entries(PROFILES)
    .filter(([p]) => !only || p === only)
    .map(([p, { bucket }]) => {
      const mine = Object.keys(ACTIONS).filter((a) => ACTIONS[a].profiles.includes(p))
      const here = (a) => (only ? true : ACTIONS[a].profiles[0] === p)
      const sid = p.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('')
      const onAll = mine.filter((a) => !(bucket && a.startsWith('s3:')) && here(a))
      return [
        ...(onAll.length ? [{ Sid: `${sid}ReadOnly`, Effect: 'Allow', Action: onAll, Resource: '*' }] : []),
        ...(bucket ? [{ Sid: `${sid}BucketReadOnly`, Effect: 'Allow', Action: mine.filter((a) => a.startsWith('s3:')), Resource: [`arn:aws:s3:::${bucket}`, `arn:aws:s3:::${bucket}/*`] }] : []),
      ]
    })
  return { Version: '2012-10-17', Statement: statements.flat() }
}
