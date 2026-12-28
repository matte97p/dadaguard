// Deduzione automatica delle dipendenze tra servizi, SENZA che l'utente dichiari nulla
// (config-free → adatto a un uso "quasi-SaaS"). Sorgenti, tutte read-only e best-effort:
//
//   env   — variabili d'ambiente che CITANO l'identificativo di un altro servizio (endpoint RDS,
//           nome funzione, URL coda). Chi cita dipende da chi è citato. Lette dalle Lambda
//           (GetFunctionConfiguration) E dalle task definition ECS (DescribeTaskDefinition):
//           così anche uno stack ECS/Fargate — non solo serverless — mostra le sue dipendenze. Vale
//           anche per i task schedulati, che non hanno un servizio ma hanno una task definition.
//   event — event source mapping Lambda (SQS/Kinesis/DynamoDB/MSK): la Lambda è innescata
//           dalla sorgente → ne dipende. Permesso: lambda:ListEventSourceMappings.
//   flow  — Step Functions: le risorse (ARN) citate nella definizione della macchina a stati
//           sono i task che orchestra → dipende da esse. Permesso: states:DescribeStateMachine.
//   lb    — Application Load Balancer: i servizi dietro i suoi target group (ECS via
//           loadBalancers, EC2 via target di tipo instance) sono ciò che l'ALB serve → ne dipende.
//           Permessi: elasticloadbalancing:DescribeTargetGroups/DescribeTargetHealth.
//   iam   — policy del ruolo (inline + customer-managed): le Resource a cui il servizio può accedere
//           → dipendenza. È il segnale più affidabile quando le connessioni passano per Secrets
//           Manager (l'endpoint non è nelle env, ma il permesso IAM verso la risorsa resta esplicito).
//           Permessi: iam:ListRolePolicies/GetRolePolicy/ListAttachedRolePolicies/GetPolicy/GetPolicyVersion.
//   net   — regole di ingress dei security group: se l'SG del servizio T ammette come
//           sorgente l'SG del servizio A, allora A può raggiungere T → A dipende da T.
//           Permesso: ec2:DescribeSecurityGroups (+ describe già concessi per i singoli tipi).
//
// Ogni lettura passa da `leggi` (vedi letture.js): un permesso mancante non rompe nulla, non produce quegli
// archi, e finisce in `unread` insieme al motivo. I VALORI delle env var sono usati solo per il match a runtime e
// non vengono MAI restituiti al client né salvati (coerente con "secret solo per nome"). Due eccezioni:
// gli ARN dei ruoli IAM e gli host AWS citati (un database, una cache), che con `riferimenti: true` finiscono in
// `refs` (e quindi nell'inventario di plan:impact, mai nel browser). Sono identificativi che AWS dice in chiaro.
import {
  LambdaClient,
  GetFunctionConfigurationCommand,
  ListEventSourceMappingsCommand,
} from '@aws-sdk/client-lambda'
import { RDSClient, DescribeDBClustersCommand, DescribeDBInstancesCommand } from '@aws-sdk/client-rds'
import { ECSClient, DescribeServicesCommand, DescribeTaskDefinitionCommand } from '@aws-sdk/client-ecs'
import { EC2Client, DescribeInstancesCommand, DescribeSecurityGroupsCommand } from '@aws-sdk/client-ec2'
import { ElastiCacheClient, DescribeCacheClustersCommand, DescribeReplicationGroupsCommand } from '@aws-sdk/client-elasticache'
import { SFNClient, DescribeStateMachineCommand } from '@aws-sdk/client-sfn'
import {
  ElasticLoadBalancingV2Client,
  DescribeLoadBalancersCommand,
  DescribeTargetGroupsCommand,
  DescribeTargetHealthCommand,
  DescribeListenersCommand,
  DescribeRulesCommand,
} from '@aws-sdk/client-elastic-load-balancing-v2'
import {
  IAMClient,
  ListRolePoliciesCommand,
  GetRolePolicyCommand,
  ListAttachedRolePoliciesCommand,
  GetPolicyCommand,
  GetPolicyVersionCommand,
} from '@aws-sdk/client-iam'
import { clientOpts } from '../runtime/awsClient.js'
import { mapLimit } from '../util/pool.js'
import { registroLetture } from './letture.js'
import { awsFor, perRegione } from './regioni.js'
import { CAMPI_IDENTITA } from './identita.js'
import { arnCitati, dominio, famigliaTask, hostCitati, sorgentiCitate, ruoliCitati, servizioCitato, testoEnv } from './env.js'

// Tetto alle chiamate in volo. `Promise.all` su tutti i servizi ne apriva 78 insieme, e sopra ~10
// richieste al secondo per account AWS non risponde più veloce: mette in coda e fa ritentare, quindi il
// tetto rende il giro PIÙ rapido, non più lento (misurato altrove in questo repo: la stessa query passa
// da 600ms a 4,8s con 26 richieste insieme).
const LIMITE = 8

// Un elenco AWS arriva a pagine. Se ne manca una manca l'elenco: mezzo elenco si leggerebbe come uno intero.
async function tuttePagine(chiedi, prendi, prossima = (o) => o.NextMarker) {
  const tutti = []
  let Marker
  do {
    const o = await chiedi(Marker ? { Marker } : {})
    tutti.push(...(prendi(o) ?? []))
    Marker = prossima(o)
  } while (Marker)
  return tutti
}
const prossimaIam = (o) => (o.IsTruncated ? o.Marker : null)

// Stringhe che, se trovate altrove, implicano "dipende da QUESTO servizio".
// Token < 5 caratteri scartati: troppo corti → rischio di falso positivo nel substring match.
// Esportata per i test: su un servizio ECS non tocca AWS (solo `rds` chiede l'endpoint), quindi la
// regola sugli identificativi condivisi si prova senza rete.
export async function identifiers(service, aws, leggi = registroLetture().leggi) {
  const cfg = service.aws ?? {}
  // Il nome del servizio + ogni nome/ARN/id di risorsa dichiarato nel cfg (vedi identita.js).
  // Così il match "per ARN" (event source, Step Functions, IAM) copre tutti i tipi senza casistiche
  // per tipo. Dagli ARN estraiamo anche il nome-risorsa finale (dopo l'ultimo : o /).
  const ids = [service.name]
  // Il CLUSTER non identifica un servizio: lo CONDIVIDE con tutti gli altri del cluster. Finché stava
  // qui dentro, ogni valore che nominasse `acme-production` (una env var, un ARN in una policy) faceva
  // match con OGNI membro, e da una sola menzione nascevano nove archi.
  //
  // Non e' una micro-ottimizzazione: sui dati veri erano 87 archi su 104. Il fanout era esattamente 9 in
  // produzione (6 servizi ECS + 3 task schedulati del cluster) e 6 in staging, cioe' il numero dei
  // membri: la firma di un identificativo condiviso, non di una dipendenza. Il grafo delle dipendenze
  // era per l'84% il registro di chi nomina il cluster.
  //
  // La coppia `cluster/servizio` invece resta: quella e' specifica, e compare negli ARN veri.
  const CONDIVISI = cfg.type === 'ecs' || cfg.type === 'ecs-scheduled' ? new Set(['cluster']) : new Set()
  for (const k of CAMPI_IDENTITA) {
    const v = cfg[k]
    if (typeof v !== 'string') continue
    if (CONDIVISI.has(k)) continue
    ids.push(v)
    if (v.startsWith('arn:')) {
      const tail = v.split(/[:/]/).pop()
      if (tail) ids.push(tail)
    }
  }
  if (cfg.type === 'ecs' && cfg.cluster && cfg.service) ids.push(`${cfg.cluster}/${cfg.service}`)
  if (cfg.type === 'rds') {
    // l'endpoint host è l'identificativo più specifico (lo si trova nelle env DB_HOST/DATABASE_URL).
    // Se non è leggibile resta l'id del cluster o dell'istanza.
    await leggi('address', chiE(service), async () => {
      const rds = new RDSClient(clientOpts(aws))
      if (cfg.cluster) {
        const o = await rds.send(new DescribeDBClustersCommand({ DBClusterIdentifier: cfg.cluster }))
        const c = o.DBClusters?.[0]
        if (c?.Endpoint) ids.push(c.Endpoint)
        if (c?.ReaderEndpoint) ids.push(c.ReaderEndpoint)
      } else if (cfg.instance) {
        const o = await rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: cfg.instance }))
        const ep = o.DBInstances?.[0]?.Endpoint?.Address
        if (ep) ids.push(ep)
      }
    })
  }
  return [...new Set(ids)].filter((t) => t && t.length >= 5).map((t) => t.toLowerCase())
}

// Riferimenti che una Lambda "emette": variabili env (solo per il confronto, mai esposte) + ARN delle sorgenti evento.
async function lambdaReferences(service, aws, leggi) {
  const lambda = new LambdaClient(clientOpts(aws))
  let env = []
  let role = null
  let sgs = []
  let usa = {}
  const conf = await leggi('configuration', chiE(service), () => lambda.send(new GetFunctionConfigurationCommand({ FunctionName: service.aws.function })))
  if (conf) {
    env = Object.entries(conf.Environment?.Variables ?? {}).map(([nome, valore]) => ({ nome, valore }))
    role = conf.Role ?? null // ARN del ruolo di esecuzione → sorgente 'iam'
    sgs = conf.VpcConfig?.SecurityGroupIds ?? []
    usa = { subnet: conf.VpcConfig?.SubnetIds, role: [conf.Role], kms: [conf.KMSKeyArn] }
  }
  const mapping = await leggi('event sources', chiE(service), () =>
    tuttePagine((pagina) => lambda.send(new ListEventSourceMappingsCommand({ FunctionName: service.aws.function, ...pagina })), (o) => o.EventSourceMappings),
  )
  const sources = (mapping ?? []).map((m) => m.EventSourceArn).filter(Boolean)
  return { env, sources, role, sgs, usa }
}

// Ciò che una task definition dice di chi la esegue: variabili e ruoli.
async function leggiTaskDefinition(ecs, tdArn, service, leggi) {
  if (!tdArn) return { env: [], roleArn: null, execArn: null }
  const td = (await leggi('configuration', chiE(service), () => ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: tdArn }))))?.taskDefinition
  const env = []
  for (const c of td?.containerDefinitions ?? [])
    for (const e of c.environment ?? []) if (e.value) env.push({ nome: e.name ?? '', valore: e.value })
  return { env, roleArn: td?.taskRoleArn ?? null, execArn: td?.executionRoleArn ?? null } // taskRoleArn → sorgente 'iam'
}

// Un task SCHEDULATO non ha un servizio da leggere: variabili e ruoli stanno nella task definition, security
// group e subnet nello schedule, da cui arrivano con la scoperta (`rete`).
async function taskSchedulatoInfo(s, aws, leggi) {
  const { cluster, taskDefinition } = s.aws
  const usa = { subnet: s.rete?.subnet, cluster: [cluster], taskDefinition: [taskDefinition] }
  const { env, roleArn, execArn } = await leggiTaskDefinition(new ECSClient(clientOpts(aws)), taskDefinition, s, leggi)
  return { env, tgArns: [], roleArn, sgs: s.rete?.sg ?? [], usa: { ...usa, role: [roleArn, execArn] } }
}

// Info ECS lette UNA volta per servizio (una DescribeServices + una DescribeTaskDefinition): env
// delle task definition (per gli archi 'env') e target group agganciati (per gli archi 'lb').
// Accorpate qui apposta per non ripetere le chiamate — il throttling AWS è già un tema noto.
async function ecsInfo(service, aws, leggi) {
  const cfg = service.aws
  const ecs = new ECSClient(clientOpts(aws))
  const so = await leggi('configuration', chiE(service), () => ecs.send(new DescribeServicesCommand({ cluster: cfg.cluster, services: [cfg.service] })))
  const svc = so?.services?.[0]
  if (!svc) return { env: [], tgArns: [], roleArn: null, sgs: [] }
  const tgArns = (svc.loadBalancers ?? []).map((lb) => lb.targetGroupArn).filter(Boolean)
  const tdArn = svc.deployments?.find((d) => d.status === 'PRIMARY')?.taskDefinition ?? svc.taskDefinition
  // Se manca solo la task definition, rete e target group del servizio restano: sono già stati letti.
  const { env, roleArn, execArn } = await leggiTaskDefinition(ecs, tdArn, service, leggi)
  const usa = {
    subnet: svc.networkConfiguration?.awsvpcConfiguration?.subnets,
    role: [roleArn, execArn],
    cluster: [svc.clusterArn],
    taskDefinition: [tdArn],
    targetGroup: tgArns,
  }
  return { env, tgArns, roleArn, sgs: svc.networkConfiguration?.awsvpcConfiguration?.securityGroups ?? [], usa }
}

// ARN citati nel testo (definizione Step Functions, ecc.). Puro e testabile.
export function extractArns(text) {
  return [...String(text ?? '').matchAll(/arn:aws[a-z-]*:[^"'\s,}\]]+/gi)].map((m) => m[0])
}

// Hostname citati in un valore di configurazione: servono a riconoscere i sistemi ESTERNI (un progetto
// Supabase, un cluster ClickHouse, un endpoint Elasticsearch), che non sono risorse AWS e quindi non
// possono comparire fra i servizi tracciati. Prima venivano scartati in silenzio, e il disegno taceva su
// metà dei dati dello stack. Pura/testabile.
// Il dominio di primo livello va nell'elenco: senza, `eu.anthropic.claude-opus-5` (un id di modello)
// passava per un hostname, e nel disegno sarebbe comparso un «sistema esterno» che non esiste.
const TLD = 'com|net|org|io|co|dev|cloud|app|ai|sh|xyz|tech|info|eu|it|de|fr|uk|us'
const HOST = new RegExp(`(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLD})(?![a-z0-9-])`, 'gi')
export function extractHosts(env) {
  return [...new Set([...String(env || '').matchAll(HOST)].map((m) => m[0].toLowerCase()))]
}

// ENDPOINT AWS citati in una configurazione, con la porta quando c'è: `http://internal-…elb.amazonaws.com:8000`.
// È il modo in cui i servizi si chiamano fra loro qui dentro, e nessuna passata lo vedeva: quel valore non
// uguaglia il nome del load balancer (che si chiama `<org>-staging-alb-int`), quindi tutto il traffico
// interno era invisibile e la mappa mostrava servizi affiancati senza una freccia fra loro.
// La porta serve perché su un load balancer interno ogni ascoltatore porta a un servizio diverso: `:8000`
// è il Backend, `:8001` la chat. Senza la porta si collegherebbe chi chiama a TUTTI i servizi dietro quel
// load balancer, che è il fanout falso già visto col nome del cluster.
// Senza porta esplicita vale quella dello schema (http 80, https 443), che è la regola dei browser e dei
// client HTTP: non è una convenzione nostra. Pura/testabile.
const ENDPOINT = /(?:(https?|wss?):\/\/)?([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.amazonaws\.com)(?::(\d{2,5}))?/gi
export function extractEndpoints(env) {
  const out = new Map()
  for (const m of String(env || '').matchAll(ENDPOINT)) {
    const host = m[2].toLowerCase()
    const porta = m[3] ? Number(m[3]) : m[1] ? (m[1] === 'https' || m[1] === 'wss' ? 443 : 80) : null
    const k = `${host}|${porta ?? ''}`
    if (!out.has(k)) out.set(k, { host, porta })
  }
  return [...out.values()]
}

// Chi risponde a quell'indirizzo: i servizi dietro l'ascoltatore su quella porta. Se la porta non si sa o
// non è mappata, l'arco va al load balancer stesso, che è comunque vero e verificabile: «cita questo
// indirizzo». Meglio un arco più corto del vero che un arco inventato verso sei servizi. Pura/testabile.
export function chiRispondeA({ porta }, lb) {
  const dietro = porta != null ? lb.porte.get(porta) : null
  return dietro?.length ? dietro : [lb.key]
}

// Gli identificativi veri della risorsa, senza il nome che il servizio ha qui da noi. Pura.
const nomiRisorsa = (s) => CAMPI_IDENTITA.map((k) => s.aws?.[k]).filter((v) => typeof v === 'string').map((v) => v.toLowerCase())

// Come lo chiama l'API di ECS: cluster e nome, senza ARN né revisione. Pura.
function bersaglioEcs(s) {
  const a = s.aws ?? {}
  const nome = a.type === 'ecs' ? a.service : a.type === 'ecs-scheduled' && a.taskDefinition ? famigliaTask(a.taskDefinition) : null
  return nome ? { nome: nome.toLowerCase(), cluster: a.cluster?.split('/').pop().toLowerCase() ?? null } : null
}

// I domini di casa: quelli degli `healthUrl`. Servono a leggere `backend.acme.com` come «il nostro backend» e
// `backend.fornitore.com` no. I domini condivisi delle piattaforme non sono di nessuno. Pura.
const CONDIVISI_DA_TUTTI = new Set(['amazonaws.com', 'cloudfront.net', 'vercel.app', 'railway.app', 'workers.dev', 'pages.dev', 'herokuapp.com', 'netlify.app', 'supabase.co'])
export function dominiPropri(services) {
  const out = new Set()
  for (const s of services) {
    try {
      const d = dominio(new URL(s.healthUrl).hostname)
      if (d.includes('.') && !CONDIVISI_DA_TUTTI.has(d)) out.add(d)
    } catch {
      /* nessun healthUrl, o non è un indirizzo */
    }
  }
  return out
}

// Match env→servizio (puro, testabile): che cosa conta come prova lo decide env.js. Qui si disambigua per
// account: se c'è un candidato nello STESSO account è quello (uccide le collisioni di nomi tra ambienti);
// se vive solo in un altro account è una dipendenza cross-account VERA (es. lambda staging che legge il DB
// prod) → la tengo.
export function matchEnvTargets(env, self, idList, dominiPropri) {
  const citato = servizioCitato(env, dominiPropri)
  const candidates = idList.filter((t) => t.name !== self.name && citato(t))
  const sameAcct = candidates.filter((t) => t.account === self.account)
  return sameAcct.length ? sameAcct : candidates
}

// Match di un singolo ARN → nome di un servizio tracciato (puro, testabile). Token esatti dell'ARN;
// a parità preferisce il candidato dello stesso account (event source e task SFN stanno di norma lì).
// Ritorna il nome del servizio o null se l'ARN non punta a niente che stiamo monitorando.
export function matchByArn(arn, idList, self) {
  const arnTokens = new Set(String(arn).toLowerCase().split(/[\s:/]+/).filter(Boolean))
  const cands = idList.filter((t) => t.name !== self.name && t.ids.some((tok) => arnTokens.has(tok)))
  const same = cands.filter((t) => t.account === self.account)
  const scelti = same.length ? same : cands
  // AMBIGUO = NESSUNA RISPOSTA. Prima si prendeva `[0]`, cioe' il primo dell'elenco: sui dati veri
  // quell'elenco e' ordinato per servizio e il primo e' sempre lo stesso, quindi tutti gli ARN ambigui
  // di un account finivano addosso al medesimo servizio: che nel disegno risultava il centro
  // dell'architettura (grado in entrata 10 in produzione, 11 in staging) per un artefatto di ordinamento.
  // Un arco inventato e' peggio di un arco mancante: il primo fa concludere il falso, il secondo si vede.
  return scelti.length === 1 ? scelti[0] : null
}

// Identificatore di un servizio nel grafo: sta in ../../shared/nodeId.js, perché la stessa chiave la
// costruisce anche il web quando disegna, e due implementazioni che divergono fondono o sdoppiano i
// nodi in silenzio. Qui si ri-esporta per non cambiare l'API di questo modulo (e i suoi test).
//
// NB non è il `serviceKey` di autodiscover.js (identità della RISORSA aws, per il merge dichiarati/
// scoperti) né quello di notify/diff.js: qui serve l'id di un NODO del grafo, e i tre non sono
// interscambiabili — uno sbaglio di import passerebbe i test e fonderebbe i nodi come prima.
export { topologyNodeId } from '../../shared/nodeId.js'
import { topologyNodeId as nodeId } from '../../shared/nodeId.js'

const keyOf = (s) => nodeId(s.name, s.account)
// A chi appartiene una lettura, per il registro di quelle non riuscite.
const chiE = (s) => ({ account: s.account ?? null, service: keyOf(s) })

// Estrae gli ARN dalle Resource degli statement Allow di un policy document IAM. Puro e testabile.
export function collectResourceArns(policyDoc) {
  const out = new Set()
  const stmts = Array.isArray(policyDoc?.Statement) ? policyDoc.Statement : [policyDoc?.Statement].filter(Boolean)
  for (const st of stmts) {
    if (st.Effect && st.Effect !== 'Allow') continue
    const res = Array.isArray(st.Resource) ? st.Resource : [st.Resource]
    for (const r of res) if (typeof r === 'string' && r.startsWith('arn:')) out.add(r)
  }
  return [...out]
}

// Legge le policy (inline + customer-managed) del ruolo e ne raccoglie gli ARN Resource: a cosa il
// servizio può accedere. È il segnale più ricco quando le connection string stanno in Secrets Manager
// (l'endpoint non è nelle env, ma il permesso IAM verso la risorsa resta esplicito). Cache per ruolo
// (più servizi lo condividono). Le managed AWS-owned (arn:aws:iam::aws:policy/…) sono saltate: danno
// permessi generici (log/metriche), non risorse del cliente. Best effort: senza iam:* niente archi.
//
// In cache va la LETTURA, non il risultato: con otto servizi per volta, quelli che condividono un ruolo
// arrivano insieme, e finché si scriveva alla fine ognuno rileggeva le stesse policy.
function iamResourceArns(roleArn, service, aws, cache, leggi) {
  if (!cache.has(roleArn)) cache.set(roleArn, leggiArnDelRuolo(roleArn, service, aws, leggi))
  return cache.get(roleArn)
}

async function leggiArnDelRuolo(roleArn, service, aws, leggi) {
  const arns = new Set()
  const roleName = roleArn.split('/').pop()
  // `arns` sta fuori: se si ferma a metà, ciò che ha già letto è vero.
  await leggi('role permissions', chiE(service), async () => {
    const iam = new IAMClient(clientOpts(aws))
    const inline = await tuttePagine((pagina) => iam.send(new ListRolePoliciesCommand({ RoleName: roleName, ...pagina })), (o) => o.PolicyNames, prossimaIam)
    for (const name of inline) {
      const p = await iam.send(new GetRolePolicyCommand({ RoleName: roleName, PolicyName: name }))
      try {
        for (const a of collectResourceArns(JSON.parse(decodeURIComponent(p.PolicyDocument)))) arns.add(a)
      } catch {
        /* documento non parsabile */
      }
    }
    const attached = await tuttePagine((pagina) => iam.send(new ListAttachedRolePoliciesCommand({ RoleName: roleName, ...pagina })), (o) => o.AttachedPolicies, prossimaIam)
    for (const ap of attached) {
      if (!ap.PolicyArn || ap.PolicyArn.startsWith('arn:aws:iam::aws:policy/')) continue
      const pol = await iam.send(new GetPolicyCommand({ PolicyArn: ap.PolicyArn }))
      const ver = pol.Policy?.DefaultVersionId
      if (!ver) continue
      const pv = await iam.send(new GetPolicyVersionCommand({ PolicyArn: ap.PolicyArn, VersionId: ver }))
      try {
        for (const a of collectResourceArns(JSON.parse(decodeURIComponent(pv.PolicyVersion?.Document ?? '{}')))) arns.add(a)
      } catch {
        /* documento non parsabile */
      }
    }
  })
  return [...arns]
}

// Security group esposti da un servizio (per la sorgente di rete).
// Lambda ed ECS non passano di qui: i loro arrivano con la configurazione.
async function serviceSecurityGroups(service, aws, leggi) {
  const cfg = service.aws ?? {}
  return leggi('security groups', chiE(service), async () => {
    if (cfg.type === 'rds') {
      const rds = new RDSClient(clientOpts(aws))
      if (cfg.cluster) {
        const o = await rds.send(new DescribeDBClustersCommand({ DBClusterIdentifier: cfg.cluster }))
        return (o.DBClusters?.[0]?.VpcSecurityGroups ?? []).map((g) => g.VpcSecurityGroupId)
      }
      if (cfg.instance) {
        const o = await rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: cfg.instance }))
        return (o.DBInstances?.[0]?.VpcSecurityGroups ?? []).map((g) => g.VpcSecurityGroupId)
      }
    }
    if (cfg.type === 'elasticache') {
      const cache = new ElastiCacheClient(clientOpts(aws))
      let nodo = cfg.cluster
      // Il gruppo non dice i suoi security group: li dicono i nodi, e sono gli stessi per tutti.
      if (cfg.replicationGroup) {
        const o = await cache.send(new DescribeReplicationGroupsCommand({ ReplicationGroupId: cfg.replicationGroup }))
        nodo = o.ReplicationGroups?.[0]?.MemberClusters?.[0]
      }
      if (!nodo) return []
      const o = await cache.send(new DescribeCacheClustersCommand({ CacheClusterId: nodo }))
      return (o.CacheClusters?.[0]?.SecurityGroups ?? []).map((g) => g.SecurityGroupId).filter(Boolean)
    }
    if (cfg.type === 'ec2') {
      const o = await new EC2Client(clientOpts(aws)).send(
        new DescribeInstancesCommand({ InstanceIds: [cfg.instanceId] }),
      )
      return (o.Reservations?.[0]?.Instances?.[0]?.SecurityGroups ?? []).map((g) => g.GroupId)
    }
    return []
  }, [])
}

// Pass di rete: per ogni account e region, mappa SG→servizi e leggi le regole di ingress.
// Se l'SG del servizio T ammette come sorgente l'SG del servizio A → A dipende da T.
// `noti` = i security group già arrivati con la configurazione di Lambda ed ECS: rileggerli voleva dire
// ripetere una chiamata per servizio per un dato che c'era già.
// `nonRispondono` = Lambda e task schedulati. Aprono connessioni e nessuno le apre verso di loro (una Lambda si
// invoca dall'API di AWS, mai dalla sua rete): con il security group in comune con un'app, chi chiama l'app
// risulterebbe dipendere anche da loro.
async function deduceBySecurityGroups(services, accounts, push, leggi, noti = new Map(), nota = () => {}, nonRispondono = new Set()) {
  const sgDi = new Map() // chiave servizio -> i suoi security group
  await mapLimit(services, LIMITE, async (s) => {
    const sgs = noti.get(keyOf(s)) ?? (await serviceSecurityGroups(s, awsFor(s, accounts), leggi))
    if (!sgs.length) return
    nota(keyOf(s), { sg: sgs })
    sgDi.set(keyOf(s), sgs)
  })

  for (const { aws, chi, cosa, services: suoi } of perRegione(services.filter((s) => sgDi.has(keyOf(s))), accounts)) {
    const sgToServices = new Map()
    for (const s of suoi) for (const sg of sgDi.get(keyOf(s))) sgToServices.set(sg, (sgToServices.get(sg) ?? new Set()).add(keyOf(s)))
    const ids = [...sgToServices.keys()]
    const o = await leggi(cosa('security group rules'), chi, () => new EC2Client(clientOpts(aws)).send(new DescribeSecurityGroupsCommand({ GroupIds: ids })))
    for (const g of o?.SecurityGroups ?? []) {
      const targets = sgToServices.get(g.GroupId) // servizi che ESPONGONO questo SG (es. il DB)
      if (!targets) continue
      // Verso quali gruppi possono USCIRE. Serve per i gruppi che non sono di nessun servizio, come quello
      // degli endpoint VPC: chi ci passa si vede solo da qui.
      const verso = (g.IpPermissionsEgress ?? []).flatMap((p) => (p.UserIdGroupPairs ?? []).map((x) => x.GroupId))
      if (verso.length) for (const t of targets) nota(t, { sgVerso: verso })
      for (const perm of g.IpPermissions ?? []) {
        for (const pair of perm.UserIdGroupPairs ?? []) {
          const sources = sgToServices.get(pair.GroupId) // servizi che usano l'SG sorgente (es. l'app)
          if (!sources) continue
          for (const a of sources) for (const t of targets) if (a !== t && !nonRispondono.has(t)) push(a, t, 'net')
        }
      }
    }
  }
}

// I LOAD BALANCER, in una passata sola. Tre cose che vengono tutte dalla stessa lettura, e che prima
// costavano due giri:
//   · gli archi `lb`: chi sta dietro i target group di questo load balancer (ECS via il campo
//     loadBalancers del servizio, EC2 via i target di tipo istanza);
//   · l'INDIRIZZO (DNS) e la mappa porta → servizi dietro quell'ascoltatore, che serve al pass env: qui
//     dentro i servizi si chiamano per indirizzo del load balancer interno, e senza questa mappa quel
//     traffico era invisibile;
//   · lo SCHEME (esposto o interno), che non fa archi ma serve alla lettura del disegno.
// Una `DescribeLoadBalancers` per account e region (elenca tutti i load balancer in un colpo) invece di una per
// load balancer, e le altre letture una volta ciascuna. Best effort in ogni punto: un permesso che manca
// toglie un pezzo di informazione, non fa cadere la deduzione.
async function loadBalancerPass(services, accounts, ecsData, push, leggi, nota = () => {}) {
  const albs = services.filter((s) => s.aws?.type === 'alb' && (s.aws.arn || s.aws.name))
  const perDns = new Map()
  const schemi = new Map()
  if (!albs.length) return { perDns, schemi }

  const ecsByTg = new Map() // `${account}|${targetGroupArn}` -> chiave servizio ECS
  for (const s of services) {
    if (s.aws?.type !== 'ecs') continue
    for (const tg of ecsData.get(keyOf(s))?.tgArns ?? [])
      ecsByTg.set(`${s.account ?? '__none__'}|${tg}`, keyOf(s))
  }
  const ec2ByInstance = new Map() // `${account}|${instanceId}` -> chiave servizio EC2
  for (const s of services)
    if (s.aws?.type === 'ec2' && s.aws.instanceId)
      ec2ByInstance.set(`${s.account ?? '__none__'}|${s.aws.instanceId}`, keyOf(s))

  await mapLimit(perRegione(albs, accounts), LIMITE, async ({ account: acct, aws, chi, cosa, services: lista }) => {
    const client = new ElasticLoadBalancingV2Client(clientOpts(aws))
    const trovati = await leggi(cosa('load balancers'), chi, () =>
      tuttePagine((pagina) => client.send(new DescribeLoadBalancersCommand(pagina)), (o) => o.LoadBalancers),
    )
    if (!trovati) return // niente archi lb, niente indirizzi

    await mapLimit(lista, LIMITE, async (alb) => {
      const lb = trovati.find((x) =>
        alb.aws.arn ? x.LoadBalancerArn === alb.aws.arn : x.LoadBalancerName === alb.aws.name,
      )
      if (!lb?.LoadBalancerArn) return
      const albKey = keyOf(alb)
      schemi.set(albKey, lb.Scheme ?? null)
      nota(albKey, { sg: lb.SecurityGroups, subnet: lb.AvailabilityZones?.map((z) => z.SubnetId) })

      // Ascoltatori: la porta dice CHI risponde a quell'indirizzo (`:8000` il Backend, `:8001` la chat).
      // Senza gli ascoltatori resta l'indirizzo, e l'arco andrà al load balancer stesso; senza le regole restano le
      // azioni di default.
      const porte = new Map()
      const listeners = await leggi('listeners', chiE(alb), () =>
        tuttePagine((pagina) => client.send(new DescribeListenersCommand({ LoadBalancerArn: lb.LoadBalancerArn, ...pagina })), (o) => o.Listeners),
      )
      for (const l of listeners ?? []) {
        const tgs = new Set(arnDeiTarget(l.DefaultActions))
        const regole = await leggi('listener rules', chiE(alb), () =>
          tuttePagine((pagina) => client.send(new DescribeRulesCommand({ ListenerArn: l.ListenerArn, ...pagina })), (o) => o.Rules),
        )
        for (const r of regole ?? []) for (const a of arnDeiTarget(r.Actions)) tgs.add(a)
        const dietro = [...tgs].map((tg) => ecsByTg.get(`${acct}|${tg}`)).filter(Boolean)
        if (l.Port != null && dietro.length) porte.set(l.Port, [...new Set(dietro)])
      }
      if (lb.DNSName) perDns.set(lb.DNSName.toLowerCase(), { key: albKey, scheme: lb.Scheme ?? null, porte })

      // Archi `lb`: chi sta dietro i target group agganciati a questo load balancer.
      const gruppi = await leggi('target groups', chiE(alb), () =>
        tuttePagine((pagina) => client.send(new DescribeTargetGroupsCommand({ LoadBalancerArn: lb.LoadBalancerArn, ...pagina })), (o) => o.TargetGroups),
      )
      for (const tg of gruppi ?? []) {
        const ecsKey = ecsByTg.get(`${acct}|${tg.TargetGroupArn}`)
        if (ecsKey && ecsKey !== albKey) {
          push(albKey, ecsKey, 'lb')
          continue
        }
        if (tg.TargetType !== 'instance') continue
        const th = await leggi('target health', chiE(alb), () => client.send(new DescribeTargetHealthCommand({ TargetGroupArn: tg.TargetGroupArn })))
        for (const d of th?.TargetHealthDescriptions ?? []) {
          const ec2Key = ec2ByInstance.get(`${acct}|${d.Target?.Id}`)
          if (ec2Key && ec2Key !== albKey) push(albKey, ec2Key, 'lb')
        }
      }
    })
  })
  return { perDns, schemi }
}

// I target group citati da un'azione di ascoltatore o di regola, forward multipli compresi. Pura.
export function arnDeiTarget(actions = []) {
  const out = []
  for (const a of actions ?? []) {
    if (a.TargetGroupArn) out.push(a.TargetGroupArn)
    for (const t of a.ForwardConfig?.TargetGroups ?? []) if (t.TargetGroupArn) out.push(t.TargetGroupArn)
  }
  return [...new Set(out)]
}

// Un hostname di terze parti → nodo esterno, raggruppato per DOMINIO REGISTRABILE. Un progetto Supabase
// e un cluster ClickHouse non sono risorse AWS, quindi non possono comparire fra i servizi tracciati: e
// prima venivano scartati in silenzio, cioè il disegno taceva su metà dei dati dello stack. Si raggruppa
// per dominio e non per host perché tre bucket dello stesso provider sono un sistema, non tre.
//
// Gli host `*.amazonaws.com` restano fuori: quelli sono risorse AWS, e se non hanno fatto match con un
// servizio tracciato vuol dire che quel servizio non lo stiamo guardando: dirlo «esterno» sarebbe
// sbagliato. Pura/testabile.
export function esterniDaHost(hosts = []) {
  const out = new Map()
  for (const h of hosts) {
    if (h.endsWith('.amazonaws.com') || h.endsWith('.internal') || h === 'localhost') continue
    const d = dominio(h)
    if (!out.has(d)) out.set(d, { id: `ext:host:${d}`, type: 'esterno', label: d, hosts: [] })
    if (!out.get(d).hosts.includes(h)) out.get(d).hosts.push(h)
  }
  return [...out.values()]
}

// Deduzione completa. Ritorna { edges, extraNodes, nodes, unread }:
//   edges      [{ source, target, vias[], unresolved? }] — source/target sono CHIAVI (`account::nome`), non nomi.
//              `unresolved` = cita un load balancer senza che si sappia chi risponde dietro
//   extraNodes [{ id, type, label }]        — sorgenti evento non tracciate (code/stream), id già unico
//   nodes      [{ id, name, account, type }] — chiave → servizio, per etichettare senza indovinare
//   unread     [{ account, service, what, reason, error }] — ciò che non si è riusciti a leggere: con qualcosa qui
//              dentro, un arco che manca può essere un arco non letto
// `deboli: false` salta le due passate LENTE (IAM e security group). Misurato sulla flotta vera:
// identificativi 1ms · env+eventi 12,9s · load balancer 10,1s · IAM 43,2s · security group 17,5s, cioe'
// 60 secondi su 84 stanno in due passate che producono SOLO archi tratteggiati: «questo ruolo ha il
// permesso su quello», «questo security group ammette quell'altro». Sono veri, ma non sono un flusso, e
// far aspettare un minuto per disegnarli è il motivo per cui la pagina sembrava rotta.
//
// La pagina li chiede dopo, con una seconda chiamata: prima il disegno con le frecce vere, poi le altre.
//
// `iam: false` salta solo la passata sui permessi, che è la più lenta. Serve a chi deve sapere chi soffre
// se qualcosa si ferma: un permesso da solo non propaga (vedi web/topoImpact.js), quindi quegli archi
// verrebbero letti per essere scartati.
//
// `riferimenti: true` aggiunge `refs`: chiave → a quali risorse condivise punta il servizio (security
// group, subnet, ruoli, cluster, task definition…). Sono già dentro le risposte che servono agli archi,
// quindi non costano una chiamata in più. Non sono un default perché `/api/topology` consegna questo
// oggetto al browser, e lì non servono a nessuno.
export async function deduceTopology(services, accounts, { deboli = true, iam = deboli, riferimenti = false, letture } = {}) {
  const { leggi, segna, elenco } = registroLetture(letture)
  const refs = new Map()
  const nota = (chiave, usa) => {
    if (!riferimenti) return
    const r = refs.get(chiave) ?? {}
    for (const [tipo, valori] of Object.entries(usa)) {
      const veri = (valori ?? []).filter(Boolean)
      if (veri.length) r[tipo] = [...new Set([...(r[tipo] ?? []), ...veri])]
    }
    if (Object.keys(r).length) refs.set(chiave, r)
  }
  const idList = await mapLimit(services, LIMITE, async (s) => ({
      type: s.aws?.type,
      nomi: nomiRisorsa(s),
      ecs: bersaglioEcs(s),
      name: s.name,
      account: s.account ?? '__none__', // serve a disambiguare i match tra account diversi
      key: keyOf(s),
      ids: await identifiers(s, awsFor(s, accounts), leggi),
    }))
  // Un `dependsOn` dichiarato cita un NOME, non una chiave: si risolve preferendo lo stesso account,
  // e resta ambiguo solo se quel nome esiste in più account e nessuno è il proprio.
  const resolveDeclared = (name, self) =>
    idList.find((t) => t.name === name && t.account === self.account)?.key ??
    idList.find((t) => t.name === name)?.key ??
    null

  const edges = []
  const extra = new Map()
  const roleByService = new Map() // nome servizio → ARN del ruolo (per la sorgente 'iam')
  const push = (source, target, via) => {
    let e = edges.find((x) => x.source === source && x.target === target)
    if (!e) edges.push((e = { source, target, vias: [] }))
    if (!e.vias.includes(via)) e.vias.push(via)
    return e
  }

  // relazioni dichiarate a mano (se presenti) — restano valide e marcate 'declared'.
  for (const s of services)
    for (const d of s.dependsOn ?? []) {
      const target = resolveDeclared(d, { account: s.account ?? '__none__' })
      if (target) push(keyOf(s), target, 'declared')
    }

  // ECS: leggo env + target group una volta sola per servizio (riusati dai pass env e lb).
  const ecsData = new Map()
  await mapLimit(services .filter((s) => s.aws?.type === 'ecs' && s.aws.cluster && s.aws.service), LIMITE, async (s) => ecsData.set(keyOf(s), await ecsInfo(s, awsFor(s, accounts), leggi)))

  // Due schedule possono lanciare lo stesso task: un nodo solo, una lettura, e le reti di entrambi. Se lancia la
  // task definition di un servizio ne prende anche il nome, e il nodo è quello del servizio: vale ciò che dice lui.
  const schedulati = new Map()
  const altri = new Set(services.filter((s) => s.aws?.type !== 'ecs-scheduled').map(keyOf))
  for (const s of services) {
    if (s.aws?.type !== 'ecs-scheduled' || !s.aws.taskDefinition || altri.has(keyOf(s))) continue
    const gia = schedulati.get(keyOf(s))
    const unione = (k) => [...new Set([...(gia?.rete?.[k] ?? []), ...(s.rete?.[k] ?? [])])]
    schedulati.set(keyOf(s), gia?.rete || s.rete ? { ...s, rete: { sg: unione('sg'), subnet: unione('subnet') } } : s)
  }
  await mapLimit([...schedulati], LIMITE, async ([chiave, s]) => ecsData.set(chiave, await taskSchedulatoInfo(s, awsFor(s, accounts), leggi)))

  // I load balancer PRIMA del giro sulle configurazioni: è lì che i servizi si citano per indirizzo.
  const { perDns, schemi } = await loadBalancerPass(services, accounts, ecsData, push, leggi, nota).catch((err) => {
    segna('load balancers', {}, err)
    return { perDns: new Map(), schemi: new Map() }
  })
  // Chi chiama quell'indirizzo → chi risponde su quella porta. `route` è un puntatore vero come `lb`:
  // l'indirizzo sta nella configurazione e la mappa degli ascoltatori la dà AWS.
  const perEndpoint = (chiave, env) => {
    for (const ep of extractEndpoints(env)) {
      const lb = perDns.get(ep.host)
      if (!lb) continue
      for (const t of chiRispondeA(ep, lb)) {
        if (t === chiave) continue
        const e = push(chiave, t, 'route')
        // Il ripiego sul load balancer: l'indirizzo è vero, ma chi risponde dietro non si sa. Va detto, o chi
        // percorre il grafo prosegue verso tutto ciò che sta dietro le altre porte come se fosse provato.
        if (t === lb.key) e.unresolved = true
      }
    }
  }

  const sgNoti = new Map()
  for (const [chiave, info] of ecsData) {
    if (info.sgs) sgNoti.set(chiave, info.sgs)
    nota(chiave, info.usa ?? {})
  }

  // Tutto ciò che si ricava dalle variabili di un servizio: chi cita, a quale indirizzo, quali terze parti.
  const domini = dominiPropri(services)
  const sorgenti = new Map() // ARN di una sorgente evento non tracciata → id del suo nodo
  const citati = [] // [chiave, ARN citati]: si collegano dopo il giro, quando i nodi ci sono tutti
  const daEnv = (s, self, env) => {
    for (const t of matchEnvTargets(env, self, idList, domini)) push(keyOf(s), t.key, 'env')
    citati.push([keyOf(s), arnCitati(env)])
    nota(keyOf(s), { role: ruoliCitati(env), host: hostCitati(env), source: sorgentiCitate(env) })
    const testo = testoEnv(env)
    perEndpoint(keyOf(s), testo)
    // Sistemi di terze parti nominati nella configurazione (Supabase, ClickHouse, un endpoint di ricerca…):
    // non sono risorse AWS, quindi nessun match poteva riuscire, e finivano nel nulla.
    for (const e of esterniDaHost(extractHosts(testo))) {
      if (!extra.has(e.id)) extra.set(e.id, e)
      push(keyOf(s), e.id, 'env')
    }
  }

  // env (Lambda + ECS) + event source (Lambda).
  await mapLimit(services, LIMITE, async (s) => {
      const type = s.aws?.type
      const self = { name: s.name, account: s.account ?? '__none__' }

      if (type === 'lambda' && s.aws.function) {
        const { env, sources, role, sgs, usa } = await lambdaReferences(s, awsFor(s, accounts), leggi)
        if (role) roleByService.set(keyOf(s), role)
        if (sgs) sgNoti.set(keyOf(s), sgs)
        nota(keyOf(s), usa)
        daEnv(s, self, env)

        for (const arn of sources) {
          const matched = matchByArn(arn, idList, self)
          if (matched) {
            push(keyOf(s), matched.key, 'event')
            continue
          }
          // sorgente non tracciata → nodo esterno (arn:aws:<kind>:region:acct:<name>)
          const parts = arn.split(':')
          const kind = parts[2] || 'evento'
          const resName = parts.slice(5).join(':') || arn
          const id = `ext:${kind}:${resName}`
          if (!extra.has(id)) extra.set(id, { id, type: kind, label: resName })
          sorgenti.set(arn.toLowerCase(), id)
          nota(keyOf(s), { source: [arn] })
          push(keyOf(s), id, 'event')
        }
      } else if (type === 'ecs' || type === 'ecs-scheduled') {
        daEnv(s, self, ecsData.get(keyOf(s))?.env ?? [])
      }
    })

  // Chi SCRIVE su una coda che il grafo conosce solo perché una Lambda la legge. Senza questo arco la coda
  // aveva un consumatore e nessun produttore. L'ARN intero: due code omonime in due account sono due code.
  for (const [chiave, arns] of citati)
    for (const arn of arns) if (sorgenti.has(arn)) push(chiave, sorgenti.get(arn), 'env')

  // Step Functions → risorse citate nella definizione (i task orchestrati).
  await mapLimit(services .filter((s) => s.aws?.type === 'sfn' && s.aws.arn), LIMITE, async (s) => {
        const self = { name: s.name, account: s.account ?? '__none__' }
        const o = await leggi('state machine', chiE(s), () => new SFNClient(clientOpts(awsFor(s, accounts))).send(new DescribeStateMachineCommand({ stateMachineArn: s.aws.arn })))
        for (const arn of extractArns(o?.definition)) {
          const matched = matchByArn(arn, idList, self)
          if (matched) push(keyOf(s), matched.key, 'flow')
        }
      })

  // IAM → risorse a cui il ruolo del servizio può accedere (dipendenza dedotta dai permessi).
  const roleCache = new Map()
  if (iam) {
  await mapLimit(services, LIMITE, async (s) => {
      const type = s.aws?.type
      const roleArn =
        type === 'lambda' ? roleByService.get(keyOf(s)) : type === 'ecs' || type === 'ecs-scheduled' ? ecsData.get(keyOf(s))?.roleArn : null
      if (!roleArn) return
      const self = { name: s.name, account: s.account ?? '__none__' }
      const arns = await iamResourceArns(roleArn, s, awsFor(s, accounts), roleCache, leggi)
      for (const arn of arns) {
        const matched = matchByArn(arn, idList, self)
        if (matched) push(keyOf(s), matched.key, 'iam')
      }
    }).catch((err) => segna('role permissions', {}, err))

  // rete (security group) — best effort, non blocca se manca il permesso.
  }

  const nonRispondono = new Set([...schedulati.keys(), ...services.filter((s) => s.aws?.type === 'lambda').map(keyOf)])
  if (deboli) await deduceBySecurityGroups(services, accounts, push, leggi, sgNoti, nota, nonRispondono).catch((err) => segna('security group rules', {}, err))

  // `nodes` porta la corrispondenza chiave → servizio: la UI non deve ricostruirsi la convenzione
  // della chiave, che è l'errore da cui nasceva la fusione di due servizi omonimi in un nodo solo.
  const nodes = services.map((s) => ({
    id: keyOf(s),
    name: s.name,
    account: s.account ?? null,
    type: s.aws?.type ?? s.type ?? null,
    // Esposto o interno: lo dice AWS, e serve a disegnare il perimetro invece di supporlo.
    ...(schemi.get(keyOf(s)) ? { scheme: schemi.get(keyOf(s)) } : {}),
  }))
  return { edges, extraNodes: [...extra.values()], nodes, unread: elenco(), ...(riferimenti ? { refs: Object.fromEntries(refs) } : {}) }
}
