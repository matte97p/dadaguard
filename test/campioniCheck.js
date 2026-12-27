// I CAMPIONI del contratto: per ogni check, un caso per ogni stato e per ogni omissione che il registro
// dichiara; per `runtime`, almeno un caso sano per ogni tipo di risorsa. Girano sul codice vero, con AWS
// finto (vedi awsFinto.js). Chi aggiunge un check o un tipo aggiunge qui i suoi.
import { makeT } from '../server/i18n.js'
import { negato, errore } from './awsFinto.js'

const adesso = Date.now()
const min = (n) => new Date(adesso - n * 60_000)
const giorni = (n) => new Date(adesso - n * 86_400_000)
const ARN = (servizio, nome) => `arn:aws:${servizio}:eu-west-1:123456789012:${nome}`

// CloudWatch finto: risponde per NOME di metrica; una metrica non nominata non ha punti.
const metriche = (valori) => ({
  GetMetricDataCommand: ({ MetricDataQueries }) => ({
    MetricDataResults: MetricDataQueries.map((q) => {
      const v = valori[q.MetricStat.Metric.MetricName]
      return { Id: q.Id, Values: v == null ? [] : [v], Timestamps: v == null ? [] : [min(5)] }
    }),
  }),
})

const http = (status, headers = {}) => async () => ({ status, headers: new Headers(headers) })
const sonda = (fetchImpl) => ({ service: { healthUrl: 'https://api.example.com/health' }, ctx: { fetchImpl } })
const tfLambda = (nome, attrs) => ({ tf: { attrs: { lambda: { [nome]: attrs } } } })
const conf = (extra = {}) => ({ Runtime: 'nodejs22.x', MemorySize: 512, Timeout: 30, Handler: 'index.handler', Version: '7', LastModified: giorni(3).toISOString(), ...extra })
const doc = (Action) => encodeURIComponent(JSON.stringify({ Statement: [{ Effect: 'Allow', Action, Resource: 'arn:aws:s3:::b/*' }] }))
const sg = (CidrIp) => ({ DescribeSecurityGroupsCommand: { SecurityGroups: [{ GroupId: 'sg-1', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp }] }] }] } })
const ruolo = { ListAttachedRolePoliciesCommand: { AttachedPolicies: [] }, ListRolePoliciesCommand: { PolicyNames: ['app'] }, GetRolePolicyCommand: { PolicyDocument: doc('s3:GetObject') } }
const conSicurezza = { aws: { type: 'ecs', securityGroupIds: ['sg-1'], roleName: 'app' } }
const allarme = (extra = {}) => ({ AlarmName: 'api-5xx', Dimensions: [{ Name: 'ServiceName', Value: 'api' }], ...extra })
const ecsApi = { aws: { type: 'ecs', cluster: 'prod', service: 'api' } }
const rds = { aws: { type: 'rds', instance: 'db' } }

// `atteso` è lo stato, oppure `{ omesso: <motivo> }` quando il check non emette nessuna riga.
export const CAMPIONI = {
  liveness: [
    { nome: 'risponde 200', ...sonda(http(200)), atteso: 'up' },
    { nome: 'risponde 404', ...sonda(http(404)), atteso: 'degraded' },
    { nome: 'risponde 503', ...sonda(http(503)), atteso: 'down' },
    { nome: 'connessione rifiutata', ...sonda(async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) }), atteso: 'down' },
    { nome: 'dietro un login', ...sonda(http(302, { location: 'https://acme.okta.com/login' })), atteso: 'unknown' },
    { nome: 'nessun healthUrl', service: {}, atteso: { omesso: 'not-applicable' } },
  ],
  version: [
    { nome: 'lambda, versione attesa', service: { expectedVersion: '7', aws: { type: 'lambda', function: 'v-ok' } }, aws: { GetFunctionConfigurationCommand: conf(), LookupEventsCommand: { Events: [] } }, atteso: 'up' },
    { nome: 'lambda, versione diversa', service: { expectedVersion: '8', aws: { type: 'lambda', function: 'v-ko' } }, aws: { GetFunctionConfigurationCommand: conf(), LookupEventsCommand: { Events: [] } }, atteso: 'degraded' },
    { nome: 'ecs, cosa gira e da quando', service: { aws: { type: 'ecs', cluster: 'prod', service: 'v-ecs' } }, aws: { DescribeServicesCommand: { services: [{ taskDefinition: 'td:4', deployments: [{ status: 'PRIMARY', createdAt: giorni(1), taskDefinition: 'td:4' }] }] }, DescribeTaskDefinitionCommand: { taskDefinition: { revision: 4, containerDefinitions: [{ name: 'app', image: 'repo/app:v3' }] } } }, atteso: 'up' },
    { nome: 'permesso negato', service: { aws: { type: 'lambda', function: 'v-negata' } }, atteso: 'unknown' },
    { nome: 'nessun atteso e nessun tipo AWS', service: {}, atteso: { omesso: 'not-applicable' } },
    { nome: 'sqs senza eventi CloudTrail', service: { aws: { type: 'sqs', queue: 'v-coda' } }, aws: { LookupEventsCommand: { Events: [] } }, atteso: { omesso: 'no-data' } },
  ],
  drift: [
    { nome: 'allineato', service: { aws: { type: 'lambda', function: 'd-ok' } }, ctx: tfLambda('d-ok', { memory_size: 512 }), aws: { GetFunctionConfigurationCommand: conf() }, atteso: 'up' },
    { nome: 'memoria diversa', service: { aws: { type: 'lambda', function: 'd-ko' } }, ctx: tfLambda('d-ko', { memory_size: 1024 }), aws: { GetFunctionConfigurationCommand: conf() }, atteso: 'degraded' },
    { nome: 'state illeggibile', service: { aws: { type: 'lambda', function: 'd-state' } }, ctx: { tf: { error: 'negato' } }, atteso: 'unknown' },
    { nome: 'non è una lambda', service: rds, atteso: { omesso: 'not-applicable' } },
    { nome: 'funzione fuori dallo state', service: { aws: { type: 'lambda', function: 'd-fuori' } }, ctx: { tf: { attrs: { lambda: {} } } }, atteso: { omesso: 'no-data' } },
  ],
  secrets: [
    { nome: 'parametri presenti', service: { ssm: { path: '/acme/prod/api' } }, aws: { GetParametersByPathCommand: { Parameters: [{ Name: '/acme/prod/api/DB_URL' }] } }, atteso: 'up' },
    { nome: 'nessun parametro', service: { ssm: { path: '/acme/prod/api' } }, aws: { GetParametersByPathCommand: { Parameters: [] } }, atteso: 'degraded' },
    { nome: 'permesso negato', service: { ssm: { path: '/acme/prod/api' } }, atteso: 'unknown' },
    { nome: 'nessuna fonte', service: { name: 'api' }, atteso: { omesso: 'not-applicable' } },
    { nome: 'indice senza questo servizio', service: { name: 'api' }, ctx: { env: 'prod', secretsIndex: { base: '/acme/prod', byComponent: { altro: 2 } } }, atteso: { omesso: 'no-data' } },
  ],
  security: [
    { nome: 'tutto letto e pulito', service: conSicurezza, aws: { ...sg('10.0.0.0/8'), ...ruolo }, atteso: 'up' },
    { nome: 'ssh aperto a internet', service: conSicurezza, aws: { ...sg('0.0.0.0/0'), ...ruolo }, atteso: 'degraded' },
    { nome: 'ssh aperto e IAM non leggibile', service: conSicurezza, aws: sg('0.0.0.0/0'), atteso: 'degraded' },
    { nome: 'SG puliti ma IAM non leggibile', service: conSicurezza, aws: sg('10.0.0.0/8'), atteso: 'unknown' },
    { nome: 'niente da correlare', service: ecsApi, atteso: { omesso: 'not-applicable' } },
  ],
  alarms: [
    { nome: 'un allarme attivo', service: ecsApi, ctx: { alarms: [allarme()] }, atteso: 'degraded' },
    { nome: 'già detto dal suo notifier', service: ecsApi, ctx: { alarms: [allarme({ AlarmActions: [ARN('sns', 'ops')] })] }, atteso: 'degraded' },
    { nome: 'misti', service: ecsApi, ctx: { alarms: [allarme(), allarme({ AlarmActions: [ARN('sns', 'ops')] })] }, atteso: 'degraded' },
    { nome: 'lettura fallita', service: ecsApi, ctx: { alarms: null }, atteso: 'unknown' },
    { nome: 'nessun identificatore', service: {}, ctx: { alarms: [allarme()] }, atteso: { omesso: 'not-applicable' } },
    { nome: 'letti, nessuno attivo', service: ecsApi, ctx: { alarms: [] }, atteso: { omesso: 'no-finding' } },
  ],
  backups: [
    { nome: 'snapshot di ieri', service: rds, aws: { DescribeDBSnapshotsCommand: { DBSnapshots: [{ SnapshotCreateTime: giorni(1) }] } }, atteso: 'up' },
    { nome: 'snapshot vecchio', service: rds, aws: { DescribeDBSnapshotsCommand: { DBSnapshots: [{ SnapshotCreateTime: giorni(9) }] } }, atteso: 'degraded' },
    { nome: 'nessuno snapshot', service: rds, aws: { DescribeDBSnapshotsCommand: { DBSnapshots: [] } }, atteso: 'down' },
    { nome: 'permesso negato', service: rds, atteso: 'unknown' },
    { nome: 'non è un RDS', service: ecsApi, atteso: { omesso: 'not-applicable' } },
  ],
  runtime: [
    { nome: 'nessun tipo AWS', service: {}, atteso: { omesso: 'not-applicable' } },
    { nome: 'tipo non supportato', service: { aws: { type: 'mainframe' } }, atteso: 'unknown' },
    ...Object.entries({
      ecs: [
        { nome: '2/2 task', cfg: { cluster: 'prod', service: 'r-ok' }, aws: { DescribeServicesCommand: { services: [{ desiredCount: 2, runningCount: 2, deployments: [{ status: 'PRIMARY', createdAt: giorni(1) }] }] } }, atteso: 'up' },
        { nome: '0/2 task', cfg: { cluster: 'prod', service: 'r-ko' }, aws: { DescribeServicesCommand: { services: [{ desiredCount: 2, runningCount: 0, deployments: [{ status: 'PRIMARY', createdAt: giorni(1) }] }] } }, atteso: 'down' },
        {
          nome: 'task su, un target fuori',
          cfg: { cluster: 'prod', service: 'r-target' },
          aws: {
            // Il target group porta il nome del servizio: la salute dei target resta in cache per ARN.
            DescribeServicesCommand: ({ services: [nome] }) => ({ services: [{ desiredCount: 2, runningCount: 2, loadBalancers: [{ targetGroupArn: ARN('elasticloadbalancing', `targetgroup/${nome}/1`) }], deployments: [{ status: 'PRIMARY', createdAt: giorni(1) }] }] }),
            DescribeTargetHealthCommand: { TargetHealthDescriptions: [{ Target: { Id: 'a' }, TargetHealth: { State: 'healthy' } }, { Target: { Id: 'b' }, TargetHealth: { State: 'unhealthy', Reason: 'Target.Timeout' } }] },
          },
          atteso: 'degraded',
        },
      ],
      'ecs-scheduled': [
        {
          nome: 'ultima corsa riuscita',
          cfg: { cluster: 'prod', taskDefinition: ARN('ecs', 'task-definition/cron:1'), schedule: 'daily', scheduleExpr: 'cron(0 3 * * ? *)', scheduleMinutes: 1440 },
          aws: {
            DescribeTaskDefinitionCommand: { taskDefinition: { containerDefinitions: [{ logConfiguration: { options: { 'awslogs-group': '/ecs/cron' } } }] } },
            DescribeLogStreamsCommand: { logStreams: [{ logStreamName: 'ecs/app/1', firstEventTimestamp: +min(65), lastEventTimestamp: +min(60) }] },
            FilterLogEventsCommand: { events: [] },
          },
          atteso: 'up',
        },
        { nome: 'schedule spento', cfg: { taskDefinition: 'cron:1', schedule: 'daily', scheduleState: 'DISABLED' }, atteso: 'disabled' },
      ],
      asg: [
        { nome: 'tutte sane', cfg: { asg: 'web' }, aws: { DescribeAutoScalingGroupsCommand: { AutoScalingGroups: [{ DesiredCapacity: 1, Instances: [{ HealthStatus: 'Healthy', LifecycleState: 'InService' }] }] } }, atteso: 'up' },
        { nome: 'capacità zero', cfg: { asg: 'web' }, aws: { DescribeAutoScalingGroupsCommand: { AutoScalingGroups: [{ DesiredCapacity: 0, Instances: [] }] } }, atteso: 'idle' },
      ],
      lambda: [
        { nome: 'invocata senza errori', cfg: { function: 'r-ok' }, aws: { ...metriche({ Invocations: 200, Errors: 0, Throttles: 0, Duration: 120 }), GetFunctionConfigurationCommand: conf() }, atteso: 'up' },
        { nome: 'quasi tutte in errore', cfg: { function: 'r-ko' }, aws: { ...metriche({ Invocations: 200, Errors: 150, Throttles: 0, Duration: 120 }), GetFunctionConfigurationCommand: conf() }, atteso: 'degraded' },
        { nome: 'cron eseguito', cfg: { function: 'r-cron', schedule: 'daily', scheduleExpr: 'cron(0 3 * * ? *)' }, aws: metriche({ Invocations: 1, Errors: 0, Throttles: 0, Duration: 900 }), atteso: 'up' },
        { nome: 'cron mai partito', cfg: { function: 'r-cron-ko', schedule: 'daily' }, aws: { ...metriche({}), GetFunctionConfigurationCommand: conf(), DescribeLogGroupsCommand: { logGroups: [] } }, atteso: 'down' },
      ],
      rds: [{ nome: 'istanza disponibile', cfg: { instance: 'db' }, aws: { DescribeDBInstancesCommand: { DBInstances: [{ DBInstanceStatus: 'available', Engine: 'postgres' }] } }, atteso: 'up' },
        { nome: 'cluster con un reader fuori', cfg: { cluster: 'db' }, aws: { DescribeDBClustersCommand: { DBClusters: [{ Status: 'available', Engine: 'aurora', DBClusterMembers: [] }] }, DescribeDBInstancesCommand: { DBInstances: [{ DBInstanceIdentifier: 'a', DBInstanceStatus: 'available' }, { DBInstanceIdentifier: 'b', DBInstanceStatus: 'rebooting' }] } }, atteso: 'degraded' }],
      alb: [{
        nome: 'target sano',
        cfg: { name: 'web' },
        aws: {
          DescribeLoadBalancersCommand: { LoadBalancers: [{ LoadBalancerArn: 'lb', State: { Code: 'active' }, Scheme: 'internet-facing', DNSName: 'web.example.com' }] },
          DescribeTargetGroupsCommand: { TargetGroups: [{ TargetGroupArn: 'tg', HealthCheckPath: '/health' }] },
          DescribeTargetHealthCommand: { TargetHealthDescriptions: [{ Target: { Id: 'a' }, TargetHealth: { State: 'healthy' } }] },
        },
        atteso: 'up',
      }],
      ec2: [{ nome: 'in esecuzione', cfg: { instanceId: 'i-1' }, aws: { DescribeInstancesCommand: { Reservations: [{ Instances: [{ State: { Name: 'running' } }] }] }, DescribeInstanceStatusCommand: { InstanceStatuses: [{ SystemStatus: { Status: 'ok' }, InstanceStatus: { Status: 'ok' } }] } }, atteso: 'up' }],
      sqs: [{ nome: 'coda corta', cfg: { queue: 'jobs' }, aws: { GetQueueUrlCommand: { QueueUrl: 'https://sqs.example.com/jobs' }, GetQueueAttributesCommand: { Attributes: { ApproximateNumberOfMessages: '3', ApproximateNumberOfMessagesNotVisible: '1' } } }, atteso: 'up' }],
      dynamodb: [{ nome: 'tabella attiva', cfg: { table: 't' }, aws: { DescribeTableCommand: { Table: { TableStatus: 'ACTIVE', ItemCount: 10 } } }, atteso: 'up' }],
      elasticache: [{ nome: 'nodo disponibile', cfg: { cluster: 'c' }, aws: { DescribeCacheClustersCommand: { CacheClusters: [{ CacheClusterStatus: 'available', Engine: 'redis', NumCacheNodes: 1 }] } }, atteso: 'up' }],
      acm: [{ nome: 'scade fra un anno', cfg: { arn: ARN('acm', 'certificate/1') }, aws: { DescribeCertificateCommand: { Certificate: { NotAfter: giorni(-365), DomainName: 'example.com' } } }, atteso: 'up' }],
      apigateway: [{ nome: 'nessun 5xx', cfg: { apiName: 'api' }, aws: metriche({ Count: 100, '5XXError': 0 }), atteso: 'up' }],
      sfn: [{ nome: 'nessuna esecuzione fallita', cfg: { arn: ARN('states', 'stateMachine:s') }, aws: { DescribeStateMachineCommand: { status: 'ACTIVE' }, ListExecutionsCommand: { executions: [] } }, atteso: 'up' }],
      eks: [{ nome: 'cluster attivo', cfg: { cluster: 'k' }, aws: { DescribeClusterCommand: { cluster: { status: 'ACTIVE', version: '1.33' } } }, atteso: 'up' }],
      cloudfront: [{ nome: 'distribuita', cfg: { id: 'E1' }, aws: { GetDistributionCommand: { Distribution: { Status: 'Deployed', DomainName: 'd1.example.com', DistributionConfig: { Enabled: true } } } }, atteso: 'up' }],
      sns: [{ nome: 'topic letto', cfg: { arn: ARN('sns', 't') }, aws: { GetTopicAttributesCommand: { Attributes: { SubscriptionsConfirmed: '2' } } }, atteso: 'up' }],
      s3: [{ nome: 'senza bucket policy', cfg: { bucket: 'b' }, aws: { HeadBucketCommand: {}, GetBucketPolicyStatusCommand: errore('NoSuchBucketPolicy') }, atteso: 'up' },
        { nome: 'esposizione non leggibile', cfg: { bucket: 'b' }, aws: { HeadBucketCommand: {}, GetBucketPolicyStatusCommand: negato() }, atteso: 'unknown' }],
      kinesis: [{ nome: 'stream attivo', cfg: { stream: 's' }, aws: { DescribeStreamSummaryCommand: { StreamDescriptionSummary: { StreamStatus: 'ACTIVE', OpenShardCount: 2 } } }, atteso: 'up' }],
      bedrock: [{ nome: 'chiamato senza errori', cfg: { model: 'm-ok' }, aws: metriche({ Invocations: 100, InvocationLatency: 800, InputTokenCount: 10, OutputTokenCount: 10 }), atteso: 'up' },
        { nome: 'nessuna chiamata', cfg: { model: 'm-idle' }, aws: metriche({}), atteso: 'idle' }],
      opensearch: [{ nome: 'cluster verde', cfg: { domain: 'd' }, aws: metriche({ 'ClusterStatus.red': 0, 'ClusterStatus.yellow': 0, Nodes: 3 }), atteso: 'up' }],
      ses: [{ nome: 'invii senza rimbalzi', cfg: {}, aws: metriche({ Send: 1000, Bounce: 0, Complaint: 0 }), atteso: 'up' }],
      sagemaker: [{ nome: 'invocato senza errori', cfg: { endpoint: 'e' }, aws: metriche({ Invocations: 10, ModelLatency: 5000 }), atteso: 'up' }],
    }).flatMap(([type, casi]) => casi.map(({ cfg, nome, ...c }) => ({ ...c, nome: `${type}: ${nome}`, service: { name: `svc-${type}`, aws: { type, ...cfg } } }))),
  ],
}

export const contesto = (extra = {}, lang = 'en') => ({ t: makeT(lang), region: 'eu-west-1', ...extra })
