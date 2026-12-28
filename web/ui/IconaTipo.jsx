import {
  AlertOutlined,
  ApartmentOutlined,
  BellOutlined,
  CloudOutlined,
  CloudServerOutlined,
  ContainerOutlined,
  DatabaseOutlined,
  DeploymentUnitOutlined,
  DollarOutlined,
  FieldTimeOutlined,
  FunctionOutlined,
  GlobalOutlined,
  HddOutlined,
  HourglassOutlined,
  IdcardOutlined,
  KeyOutlined,
  LinkOutlined,
  NodeIndexOutlined,
  ReloadOutlined,
  RobotOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SafetyOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'

// L'icona accanto al nome di una riga: dice DA DOVE arriva prima di leggerla. Una famiglia sola di
// disegni per i tipi di servizio, i segnali della home e le categorie di Sicurezza: prima erano sigle
// di tre lettere (KIN, RED, SFN) mescolate a emoji, e andavano imparate a memoria.
const ICONE = {
  lambda: FunctionOutlined,
  ecs: ContainerOutlined,
  'ecs-scheduled': FieldTimeOutlined,
  'cloudflare-worker': CloudOutlined,
  acm: SafetyCertificateOutlined,
  s3: HddOutlined,
  rds: DatabaseOutlined,
  kinesis: NodeIndexOutlined,
  sfn: ApartmentOutlined,
  ec2: CloudServerOutlined,
  alb: DeploymentUnitOutlined,
  elasticache: ThunderboltOutlined,
  bedrock: RobotOutlined,
  sqs: NodeIndexOutlined,
  sns: NodeIndexOutlined,
  dynamodb: DatabaseOutlined,
  opensearch: DatabaseOutlined,
  esterno: GlobalOutlined,
  deploy: RocketOutlined,
  'slow-build': HourglassOutlined,
  cron: FieldTimeOutlined,
  web: GlobalOutlined,
  spesa: DollarOutlined,
  budget: DollarOutlined,
  anomaly: DollarOutlined,
  restart: ReloadOutlined,
  waf: SafetyOutlined,
  alarm: BellOutlined,
  public: GlobalOutlined,
  expiring: SafetyCertificateOutlined,
  secret: KeyOutlined,
  iam: IdcardOutlined,
  database: DatabaseOutlined,
  compute: CloudServerOutlined,
  llms: RobotOutlined,
  link: LinkOutlined,
}

export default function IconaTipo({ tipo, livello }) {
  const Icona = ICONE[tipo] ?? AlertOutlined
  return (
    <span className={`ui-kicon ${livello ? `ui-k-${livello}` : ''}`.trim()} aria-hidden="true">
      <Icona />
    </span>
  )
}
