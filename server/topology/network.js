// Topologia di RETE (seconda vista): dove vive ogni servizio a livello di rete — VPC → subnet,
// security group, ed egress della VPC (NAT/IGW). Read-only: un servizio senza VPC (tipico delle Lambda
// non-VPC) NON sparisce, finisce nel gruppo "senza VPC". Uno che AWS non ci ha lasciato leggere sta in un
// gruppo suo: dirlo "senza VPC" sarebbe un'affermazione, e nessuno l'ha verificata.
//
// Permessi: oltre a quelli runtime già concessi, servono ec2:DescribeSubnets, ec2:DescribeVpcs,
// ec2:DescribeInternetGateways (DescribeSecurityGroups e DescribeNatGateways già concessi).
import { LambdaClient, GetFunctionConfigurationCommand } from '@aws-sdk/client-lambda'
import { RDSClient, DescribeDBInstancesCommand } from '@aws-sdk/client-rds'
import { ECSClient, DescribeServicesCommand } from '@aws-sdk/client-ecs'
import {
  EC2Client,
  DescribeInstancesCommand,
  DescribeSubnetsCommand,
  DescribeVpcsCommand,
  DescribeNatGatewaysCommand,
  DescribeInternetGatewaysCommand,
} from '@aws-sdk/client-ec2'
import { ElasticLoadBalancingV2Client, DescribeLoadBalancersCommand } from '@aws-sdk/client-elastic-load-balancing-v2'
import { clientOpts } from '../runtime/awsClient.js'
import { topologyNodeId } from '../../shared/nodeId.js'
import { registroLetture } from './letture.js'
import { awsFor, perRegione } from './regioni.js'

const nameTag = (tags) => (tags ?? []).find((t) => t.Key === 'Name')?.Value || null

// Stanno quasi sempre in una VPC, ma qui non si legge quale. Dirli «senza VPC» sarebbe inventato.
const NON_LETTI_QUI = new Set(['elasticache', 'opensearch', 'asg', 'sagemaker'])

// Collocazione di rete di un servizio: { subnetIds }, o null se non si sa. vpcId si deriva dalle subnet. Se AWS non
// risponde lancia: decide chi chiama, che sa segnarlo.
async function placement(service, aws) {
  const cfg = service.aws ?? {}
  if (NON_LETTI_QUI.has(cfg.type)) return null
  // Un task schedulato: la rete la dice lo schedule, letto in discovery. Dichiarato a mano può non averla.
  if (cfg.type === 'ecs-scheduled') return service.rete ? { subnetIds: service.rete.subnet ?? [] } : null
  if (cfg.type === 'lambda') {
    const c = await new LambdaClient(clientOpts(aws)).send(
      new GetFunctionConfigurationCommand({ FunctionName: cfg.function }),
    )
    const v = c.VpcConfig
    return { subnetIds: v?.SubnetIds ?? [] }
  }
  if (cfg.type === 'rds') {
    const rds = new RDSClient(clientOpts(aws))
    const o = cfg.cluster
      ? await rds.send(new DescribeDBInstancesCommand({ Filters: [{ Name: 'db-cluster-id', Values: [cfg.cluster] }] }))
      : await rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: cfg.instance }))
    const i = o.DBInstances?.[0]
    const subs = (i?.DBSubnetGroup?.Subnets ?? []).map((s) => s.SubnetIdentifier).filter(Boolean)
    return { subnetIds: subs }
  }
  if (cfg.type === 'ecs') {
    const o = await new ECSClient(clientOpts(aws)).send(
      new DescribeServicesCommand({ cluster: cfg.cluster, services: [cfg.service] }),
    )
    const net = o.services?.[0]?.networkConfiguration?.awsvpcConfiguration
    return { subnetIds: net?.subnets ?? [] }
  }
  if (cfg.type === 'alb') {
    const o = await new ElasticLoadBalancingV2Client(clientOpts(aws)).send(
      new DescribeLoadBalancersCommand(cfg.arn ? { LoadBalancerArns: [cfg.arn] } : { Names: [cfg.name] }),
    )
    return { subnetIds: (o.LoadBalancers?.[0]?.AvailabilityZones ?? []).map((z) => z.SubnetId).filter(Boolean) }
  }
  if (cfg.type === 'ec2') {
    const o = await new EC2Client(clientOpts(aws)).send(new DescribeInstancesCommand({ InstanceIds: [cfg.instanceId] }))
    const inst = o.Reservations?.[0]?.Instances?.[0]
    return { subnetIds: inst?.SubnetId ? [inst.SubnetId] : [] }
  }
  return { subnetIds: [] }
}

// Egress della VPC: ha un NAT gateway? un internet gateway? `null` = non letto, che non è «non c'è».
async function vpcEgress(ec2, vpcId, account, leggi) {
  const n = await leggi('NAT gateways', { account }, () =>
    ec2.send(new DescribeNatGatewaysCommand({ Filter: [{ Name: 'vpc-id', Values: [vpcId] }] })),
  )
  const g = await leggi('internet gateways', { account }, () =>
    ec2.send(new DescribeInternetGatewaysCommand({ Filters: [{ Name: 'attachment.vpc-id', Values: [vpcId] }] })),
  )
  return {
    nat: n && (n.NatGateways ?? []).filter((x) => x.State === 'available').length,
    igw: g && (g.InternetGateways ?? []).length > 0,
  }
}

// Costruisce la mappa per UN account in UNA region: { vpcs: [{id,name,cidr,nat,igw,subnets:[{id,name,az,public,services[]}]}], noVpc, nonLetti }.
// `noVpc` = AWS ha risposto, e non è in una VPC. `nonLetti` = non sappiamo dove sta.
async function regionNetwork({ account: accountKey, aws, services, cosa }, accounts, leggi) {
  const ec2 = new EC2Client(clientOpts(aws))

  // 1) collocazione per servizio
  const placed = await Promise.all(
    services.map(async (s) => {
      const chi = { account: accountKey, service: topologyNodeId(s.name, s.account) }
      const dove = await leggi('network placement', chi, () => placement(s, awsFor(s, accounts)))
      return { name: s.name, type: s.aws?.type ?? null, letto: Boolean(dove), subnetIds: dove?.subnetIds ?? [] }
    }),
  )

  // 2) risolvi le subnet (→ VPC, AZ, pubblica?) in un colpo
  const allSubnets = [...new Set(placed.flatMap((p) => p.subnetIds))]
  const subnetInfo = new Map() // subnetId → {vpcId, az, name, public}
  if (allSubnets.length) {
    const o = await leggi(cosa('subnets'), { account: accountKey }, () => ec2.send(new DescribeSubnetsCommand({ SubnetIds: allSubnets })))
    for (const s of o?.Subnets ?? [])
      subnetInfo.set(s.SubnetId, { vpcId: s.VpcId, az: s.AvailabilityZone, name: nameTag(s.Tags), public: !!s.MapPublicIpOnLaunch })
  }

  // 3) raggruppa i servizi per VPC → subnet. Si porta dietro il TIPO, non solo il nome: la vista di rete
  // disegna le stesse card della mappa (icona, tipo, colore dello stato), e senza il tipo restava una
  // lista di stringhe che non si poteva rendere come il resto della pagina.
  const vpcs = new Map() // vpcId → Map<subnetId, Map<nome, tipo>>
  const noVpc = []
  const nonLetti = []
  for (const p of placed) {
    const sub = p.subnetIds.map((id) => subnetInfo.get(id)).find((x) => x?.vpcId)
    if (!sub) {
      // Ha delle subnet ma non si sa di quale VPC: non è «senza VPC».
      ;(p.letto && !p.subnetIds.length ? noVpc : nonLetti).push({ name: p.name, type: p.type })
      continue
    }
    if (!vpcs.has(sub.vpcId)) vpcs.set(sub.vpcId, new Map())
    const subMap = vpcs.get(sub.vpcId)
    // metti il servizio nella sua prima subnet nota (per chiarezza visiva)
    const sid = p.subnetIds.find((id) => subnetInfo.get(id)?.vpcId === sub.vpcId)
    if (!subMap.has(sid)) subMap.set(sid, new Map())
    subMap.get(sid).set(p.name, p.type)
  }

  // 4) nomi/CIDR VPC + egress
  const vpcMeta = new Map()
  if (vpcs.size) {
    const o = await leggi(cosa('VPCs'), { account: accountKey }, () => ec2.send(new DescribeVpcsCommand({ VpcIds: [...vpcs.keys()] })))
    for (const v of o?.Vpcs ?? []) vpcMeta.set(v.VpcId, { name: nameTag(v.Tags), cidr: v.CidrBlock }) // senza nome: l'id
  }

  const vpcOut = []
  for (const [vpcId, subMap] of vpcs) {
    const egress = await vpcEgress(ec2, vpcId, accountKey, (what, ...resto) => leggi(cosa(what), ...resto))
    vpcOut.push({
      id: vpcId,
      name: vpcMeta.get(vpcId)?.name ?? null,
      cidr: vpcMeta.get(vpcId)?.cidr ?? null,
      nat: egress.nat,
      igw: egress.igw,
      subnets: [...subMap].map(([id, mappa]) => ({
        id,
        name: subnetInfo.get(id)?.name ?? null,
        az: subnetInfo.get(id)?.az ?? null,
        public: subnetInfo.get(id)?.public ?? false,
        services: [...mappa].map(([name, type]) => ({ name, type })),
      })),
    })
  }
  return { vpcs: vpcOut, noVpc, nonLetti }
}

// Mappa di rete completa, per account. Servizi senza account o senza VPC raggruppati a parte.
// `unread` = le letture non riuscite, come nella topologia.
export async function networkTopology(services, accounts, { letture = registroLetture() } = {}) {
  const out = new Map()
  for (const s of services) {
    const k = s.account ?? '__none__'
    if (out.has(k)) continue
    const a = accounts[k]
    out.set(k, { account: k, label: a?.label ?? k, ...(a ? { color: a.color ?? null } : {}), vpcs: [], noVpc: [], nonLetti: [] })
  }
  const conosciuto = (s) => Boolean(accounts[s.account])
  // Senza un account non si sa con quali credenziali leggere.
  for (const s of services) if (!conosciuto(s)) out.get(s.account ?? '__none__').nonLetti.push({ name: s.name, type: s.aws?.type ?? s.type ?? null })
  const gruppi = perRegione(services.filter(conosciuto), accounts)
  const letti = await Promise.all(gruppi.map((g) => regionNetwork(g, accounts, letture.leggi)))
  letti.forEach((rete, i) => {
    const a = out.get(gruppi[i].account)
    for (const k of ['vpcs', 'noVpc', 'nonLetti']) a[k].push(...rete[k])
  })
  return { accounts: [...out.values()], unread: letture.elenco() }
}
