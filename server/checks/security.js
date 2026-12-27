// Segnale #11 — security quick-win (read-only). Due controlli, entrambi correlati al
// servizio solo quando c'è un aggancio onesto (niente euristiche che inventano legami):
//
//  (a) Security Group aperti: regole ingress con 0.0.0.0/0 o ::/0 su porte sensibili.
//      Si applica ai servizi che dichiarano i loro SG: `aws.securityGroupIds: [sg-…]`
//      (o `securityGroupIds` a livello di servizio). Permesso: ec2:DescribeSecurityGroups
//      (già concesso al ruolo per la topologia).
//
//  (b) IAM wildcard: il ruolo del servizio ha policy con Action:"*" o Resource:"*" ampie.
//      Si applica se il servizio dichiara `aws.roleName` (o `iamRole`). Permessi IAM read:
//      iam:ListAttachedRolePolicies, iam:GetPolicy, iam:GetPolicyVersion, iam:GetRolePolicy,
//      iam:ListRolePolicies.
//
// Degrada con grazia: permessi mancanti / API in errore → unknown (non rompe la card).
// Status: degraded se trova aperture, up se pulito, unknown/null se non correlabile.
import { EC2Client, DescribeSecurityGroupsCommand } from '@aws-sdk/client-ec2'
import {
  IAMClient,
  ListAttachedRolePoliciesCommand,
  ListRolePoliciesCommand,
  GetRolePolicyCommand,
  GetPolicyCommand,
  GetPolicyVersionCommand,
} from '@aws-sdk/client-iam'
import { clientOpts } from '../runtime/awsClient.js'
import { truncateList } from '../util/format.js'

export const key = 'security'


// Porte “sensibili”: pannelli/DB/SSH che non dovrebbero stare su 0.0.0.0/0.
// 22 SSH · 3389 RDP · 3306 MySQL · 5432 Postgres · 6379 Redis · 27017 Mongo · 9200 ES.
const SENSITIVE = new Set([22, 3389, 3306, 5432, 6379, 27017, 9200, 1433, 5984, 11211])
const OPEN_V4 = '0.0.0.0/0'
const OPEN_V6 = '::/0'

export async function run(service, ctx, deps = {}) {
  const t = ctx?.t ?? ((k) => k)
  const cfg = service.aws ?? {}
  const aws = {
    profile: ctx?.profile,
    roleArn: ctx?.roleArn,
    externalId: ctx?.externalId,
    region: cfg.region ?? ctx?.region,
  }

  const sgIds = cfg.securityGroupIds ?? service.securityGroupIds ?? []
  const roleName = cfg.roleName ?? service.iamRole ?? null

  // Niente da correlare onestamente → segnale non applicabile a questo servizio.
  if (!sgIds.length && !roleName) return null

  const findings = []
  const incomplete = []
  const readSg = deps.openSgRules ?? openSgRules
  const readIam = deps.roleWildcards ?? roleWildcards

  // I due rami sono indipendenti: il fallimento di uno non deve impedire di trovare un problema noto
  // nell'altro. Un risultato pulito è valido solo se tutte le fonti applicabili sono state lette.
  if (sgIds.length) {
    try {
      const open = await readSg(sgIds, aws, t)
      if (open.length) findings.push(t('security.sgopen', { n: open.length, list: truncateList(open) }))
    } catch {
      incomplete.push(t('security.sgUnavailable'))
    }
  }

  if (roleName) {
    try {
      const result = await readIam(roleName, aws)
      const wide = Array.isArray(result) ? result : result?.wide ?? []
      if (wide.length) {
        // Anche qui col tetto: il conteggio resta quello reale, l'elenco è solo abbreviato.
        findings.push(t('security.iamwildcard', { n: wide.length, list: truncateList(wide) }))
      }
      if (!Array.isArray(result) && result?.incomplete) incomplete.push(t('security.iamIncomplete'))
    } catch {
      incomplete.push(t('security.iamUnavailable'))
    }
  }

  if (findings.length) {
    return {
      key,
      status: 'degraded',
      summary: findings.join(' · '),
      ...(incomplete.length ? { reason: incomplete.join(' · ') } : {}),
    }
  }
  if (incomplete.length) return { key, status: 'unknown', reason: incomplete.join(' · ') }
  return { key, status: 'up', summary: t('security.clean') }
}

// Regole ingress aperte a internet su porte sensibili. Ritorna etichette tipo "porta 22".
async function openSgRules(sgIds, aws, t) {
  const ec2 = new EC2Client(clientOpts(aws))
  const out = await ec2.send(new DescribeSecurityGroupsCommand({ GroupIds: sgIds }))
  const labels = []
  for (const sg of out.SecurityGroups ?? []) {
    for (const perm of sg.IpPermissions ?? []) {
      const open =
        (perm.IpRanges ?? []).some((r) => r.CidrIp === OPEN_V4) ||
        (perm.Ipv6Ranges ?? []).some((r) => r.CidrIpv6 === OPEN_V6)
      if (!open) continue
      // -1 / null = tutte le porte (sempre sensibile); altrimenti solo le porte note.
      const allPorts = perm.IpProtocol === '-1' || perm.FromPort == null
      if (allPorts) {
        labels.push(t('security.allports'))
        continue
      }
      for (let p = perm.FromPort; p <= perm.ToPort; p++) {
        if (SENSITIVE.has(p)) labels.push(t('security.port', { p }))
      }
    }
  }
  return [...new Set(labels)]
}

// Policy (managed attached + inline) del ruolo con Action:"*" o Resource:"*" su Allow.
// Ritorna i nomi delle policy “larghe”.
export async function roleWildcards(roleName, aws, iamClient = null) {
  const iam = iamClient ?? new IAMClient(clientOpts(aws))
  const wide = []
  let incomplete = false

  // Managed attached. Ogni policy non leggibile riduce la copertura, non diventa un falso «pulito».
  let attached = []
  try {
    attached = (await iam.send(new ListAttachedRolePoliciesCommand({ RoleName: roleName }))).AttachedPolicies ?? []
  } catch {
    incomplete = true
  }
  for (const p of attached) {
    try {
      const meta = await iam.send(new GetPolicyCommand({ PolicyArn: p.PolicyArn }))
      const ver = meta.Policy?.DefaultVersionId
      if (!ver) {
        incomplete = true
        continue
      }
      const v = await iam.send(new GetPolicyVersionCommand({ PolicyArn: p.PolicyArn, VersionId: ver }))
      if (docHasWildcard(v.PolicyVersion?.Document)) wide.push(p.PolicyName ?? p.PolicyArn)
    } catch {
      incomplete = true
    }
  }

  // Inline. Anche un errore nell'elenco significa che non possiamo dichiarare completa la scansione.
  let inline = []
  try {
    inline = (await iam.send(new ListRolePoliciesCommand({ RoleName: roleName }))).PolicyNames ?? []
  } catch {
    incomplete = true
  }
  for (const name of inline) {
    try {
      const doc = await iam.send(new GetRolePolicyCommand({ RoleName: roleName, PolicyName: name }))
      if (docHasWildcard(doc.PolicyDocument)) wide.push(name)
    } catch {
      incomplete = true
    }
  }

  return { wide: [...new Set(wide)], incomplete }
}

// Il documento policy (URL-encoded o JSON) ha uno statement Allow con Action:"*" o Resource:"*".
function docHasWildcard(document) {
  if (!document) return false
  let doc
  try {
    doc = typeof document === 'string' ? JSON.parse(decodeURIComponent(document)) : document
  } catch {
    try {
      doc = JSON.parse(document)
    } catch {
      return false
    }
  }
  const stmts = Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement].filter(Boolean)
  const has = (x) => (Array.isArray(x) ? x.includes('*') : x === '*')
  return stmts.some((s) => s && s.Effect === 'Allow' && (has(s.Action) || has(s.Resource)))
}
