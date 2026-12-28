// CONTRATTO DEI CHECK, versione 1: che cosa promette ogni check a chi legge `/api/status` senza passare
// dalla dashboard (CLI, CI, Grafana, integrazioni). È un registro di DATI: i check non lo importano e
// non cambia nessun risultato. Lo tengono vero i test (`test/check-contract.test.js`), che eseguono ogni
// check, e da qui si genera la tabella di `docs/check-contract.md` (`npm run docs:checks`).
//
// La FORMA di un risultato sta in `docs/schema/check-result.v1.json`; qui sta il SIGNIFICATO. In inglese
// perché finisce tale e quale nella documentazione pubblica.
//
// Compatibilità: aggiungere un check, un campo facoltativo o un motivo di omissione è additivo. Togliere
// o rinominare una chiave, uno stato o un campo, o cambiarne il senso, vuole una versione nuova.
export const CONTRACT_VERSION = 1

// Nell'ordine di gravità con cui si aggregano; idle, disabled e unknown pesano uguale.
export const STATUSES = ['up', 'idle', 'disabled', 'unknown', 'degraded', 'down']

// Perché un check non emette nessuna riga (`null`). Nessuno dei tre vuol dire «sano».
export const OMISSIONS = {
  'not-applicable': 'the check does not concern this service',
  'no-finding': 'the source was read and there is nothing to report',
  'no-data': 'an optional source has nothing about this service, or could not be read',
}

export const REGISTRY = {
  liveness: {
    purpose: 'Does the HTTP endpoint answer, and how fast?',
    appliesTo: 'services with a `healthUrl`',
    statuses: ['up', 'unknown', 'degraded', 'down'],
    omission: { 'not-applicable': 'no `healthUrl`' },
    sources: ['HTTP GET on `healthUrl`'],
    permissions: [],
    limits: ['A redirect to a login page or to another host is `unknown`: the probe saw the door, not the application.'],
  },
  version: {
    purpose: 'Which build is running, and is it the expected one?',
    appliesTo: 'ECS, scheduled ECS, Lambda, EC2, and any service with an expected version',
    statuses: ['up', 'unknown', 'degraded'],
    omission: {
      'not-applicable': 'no expected version and no build metadata for this resource type',
      'no-data': 'other AWS types: CloudTrail has no recent change for the resource, or could not be read',
    },
    sources: ['ECS, Lambda and EC2 metadata', 'CloudTrail', '`healthUrl` or `expectedVersionUrl`, when declared'],
    permissions: ['ecs:DescribeServices', 'ecs:DescribeTaskDefinition', 'lambda:GetFunctionConfiguration', 'lambda:GetAlias', 'ec2:DescribeInstances', 'cloudtrail:LookupEvents'],
    limits: ['Without an expected version `up` is informative: it says what runs, not that it is right. When a comparison was made, `expected` is present.'],
  },
  runtime: {
    purpose: 'Does the real state of the resource match the desired one?',
    appliesTo: 'services with an `aws.type`',
    statuses: ['up', 'idle', 'disabled', 'unknown', 'degraded', 'down'],
    omission: { 'not-applicable': 'no `aws.type`' },
    sources: ['the Describe/Get API of the resource type', 'CloudWatch metrics', 'CloudWatch Logs for scheduled ECS tasks'],
    permissions: {
      ecs: ['ecs:DescribeServices', 'elasticloadbalancing:DescribeLoadBalancers', 'elasticloadbalancing:DescribeTargetGroups', 'elasticloadbalancing:DescribeTargetHealth'],
      'ecs-scheduled': ['ecs:DescribeTaskDefinition', 'ecs:ListTasks', 'ecs:DescribeTasks', 'logs:DescribeLogStreams', 'logs:DescribeLogGroups', 'logs:FilterLogEvents', 'cloudwatch:DescribeAlarms', 'cloudwatch:GetMetricData', 'ssm:DescribeParameters'],
      asg: ['autoscaling:DescribeAutoScalingGroups'],
      lambda: ['lambda:GetFunctionConfiguration', 'lambda:GetFunction', 'lambda:GetAlias', 'cloudwatch:GetMetricData', 'logs:DescribeLogGroups'],
      rds: ['rds:DescribeDBClusters', 'rds:DescribeDBInstances'],
      alb: ['elasticloadbalancing:DescribeLoadBalancers', 'elasticloadbalancing:DescribeTargetGroups', 'elasticloadbalancing:DescribeTargetHealth'],
      ec2: ['ec2:DescribeInstances', 'ec2:DescribeInstanceStatus'],
      sqs: ['sqs:GetQueueUrl', 'sqs:GetQueueAttributes'],
      dynamodb: ['dynamodb:DescribeTable'],
      elasticache: ['elasticache:DescribeCacheClusters', 'elasticache:DescribeReplicationGroups'],
      acm: ['acm:DescribeCertificate'],
      apigateway: ['cloudwatch:GetMetricData'],
      sfn: ['states:DescribeStateMachine', 'states:ListExecutions'],
      eks: ['eks:DescribeCluster'],
      cloudfront: ['cloudfront:GetDistribution'],
      sns: ['sns:GetTopicAttributes'],
      s3: ['s3:ListBucket', 's3:GetBucketPolicyStatus'],
      kinesis: ['kinesis:DescribeStreamSummary'],
      bedrock: ['cloudwatch:GetMetricData'],
      opensearch: ['cloudwatch:GetMetricData'],
      ses: ['cloudwatch:GetMetricData'],
      sagemaker: ['cloudwatch:GetMetricData'],
    },
    limits: [
      'Lambda: if the configuration cannot be read, the duration is not compared with the timeout.',
    ],
  },
  drift: {
    purpose: 'Do the key attributes declared in Terraform match AWS?',
    appliesTo: 'Lambda functions in an account with a Terraform state',
    statuses: ['up', 'unknown', 'degraded'],
    omission: {
      'not-applicable': 'not a Lambda function, or the account has no Terraform state',
      'no-data': 'the function is not in the state that was read',
    },
    sources: ['Terraform state in S3', 'Lambda configuration'],
    permissions: ['s3:GetObject', 's3:ListBucket', 'lambda:GetFunctionConfiguration'],
    limits: ['Compares runtime, memory, timeout and handler only. `up` does not mean that a full plan would be empty.'],
  },
  secrets: {
    purpose: 'Do the secrets of the service exist?',
    appliesTo: 'services with `ssm.path` or `doppler`, or whose name matches the SSM convention',
    statuses: ['up', 'unknown', 'degraded'],
    omission: {
      'not-applicable': 'no secret source declared and no SSM index for the account',
      'no-data': 'the SSM index has no parameter under the name of the service, or could not be read',
    },
    sources: ['SSM Parameter Store', 'the Doppler CLI, local use only'],
    permissions: ['ssm:GetParametersByPath'],
    limits: ['Reads names only, never values: a secret that exists but is empty or wrong is `up`.'],
  },
  security: {
    purpose: 'Is a sensitive port open to the internet, or an IAM policy too broad?',
    appliesTo: 'services that declare security groups or an IAM role',
    statuses: ['up', 'unknown', 'degraded'],
    omission: { 'not-applicable': 'no security group and no role declared' },
    sources: ['EC2 security groups', 'IAM role policies'],
    permissions: ['ec2:DescribeSecurityGroups', 'iam:ListAttachedRolePolicies', 'iam:ListRolePolicies', 'iam:GetPolicy', 'iam:GetPolicyVersion', 'iam:GetRolePolicy'],
    limits: ['`up` covers these two controls only. With a finding and an incomplete read, the status is `degraded` and `reason` says what is missing.'],
  },
  alarms: {
    purpose: 'Is a CloudWatch alarm firing for this resource?',
    appliesTo: 'services with an AWS resource identifier',
    statuses: ['unknown', 'degraded'],
    omission: {
      'not-applicable': 'no resource identifier, or no account to read alarms from',
      'no-finding': 'alarms were read and none is firing for this resource',
    },
    sources: ['CloudWatch alarms in the ALARM state, read once per account'],
    permissions: ['cloudwatch:DescribeAlarms'],
    limits: [
      'Never `up`: a missing row does not say that alarms exist.',
      'The match is made on alarm dimensions. Autoscaling alarms are excluded, and only the region of the account is read.',
    ],
  },
  backups: {
    purpose: 'How old is the last RDS snapshot?',
    appliesTo: 'RDS clusters and instances',
    statuses: ['up', 'unknown', 'degraded', 'down'],
    omission: { 'not-applicable': 'not an RDS cluster or instance' },
    sources: ['RDS snapshots'],
    permissions: ['rds:DescribeDBClusterSnapshots', 'rds:DescribeDBSnapshots'],
    limits: ['Says that a snapshot exists, not that it can be restored.'],
  },
}
