// Findings di sicurezza/governance aggregati (read-only). Ogni collector ritorna un array di finding:
//   { category, severity: 'high'|'medium'|'low'|'info', account, accountLabel, resource, detail }
// collectFindings() li unisce. Ogni collector è best effort: un permesso mancante non rompe gli altri.
import { EC2Client, DescribeSecurityGroupsCommand } from '@aws-sdk/client-ec2'
import { RDSClient, DescribeDBInstancesCommand } from '@aws-sdk/client-rds'
import { ElasticLoadBalancingV2Client, DescribeLoadBalancersCommand } from '@aws-sdk/client-elastic-load-balancing-v2'
import { S3Client, GetBucketPolicyStatusCommand, GetPublicAccessBlockCommand } from '@aws-sdk/client-s3'
import { ACMClient, ListCertificatesCommand, DescribeCertificateCommand } from '@aws-sdk/client-acm'
import {
  IAMClient,
  ListPoliciesCommand,
  GetPolicyVersionCommand,
  ListUsersCommand,
  ListAccessKeysCommand,
  ListMFADevicesCommand,
} from '@aws-sdk/client-iam'
import { SecretsManagerClient, ListSecretsCommand } from '@aws-sdk/client-secrets-manager'
import { cleanAwsReason, clientOpts } from './runtime/awsClient.js'
import { makeT } from './i18n.js'
import { parseStatements } from './iam.js'

const DAY = 86400000

// Porte che, esposte a 0.0.0.0/0, sono un rischio (80/443 sono normali → non le segnaliamo).
const SENSITIVE_PORTS = { 22: 'SSH', 3389: 'RDP', 3306: 'MySQL', 5432: 'Postgres', 6379: 'Redis', 27017: 'MongoDB', 9200: 'Elasticsearch' }

function awsFor(service, accounts) {
  const a = service.account ? accounts[service.account.key ?? service.account] : null
  return { profile: a?.profile, roleArn: a?.roleArn, externalId: a?.externalId, region: service.aws?.region ?? a?.region }
}
function awsForAccount(acc) {
  return { profile: acc?.profile, roleArn: acc?.roleArn, externalId: acc?.externalId, region: acc?.region || 'us-east-1' }
}

// Una porta/range include una porta sensibile? (from null = tutte le porte)
function hitsSensitivePort(from, to) {
  if (from == null) return true
  return Object.keys(SENSITIVE_PORTS).some((p) => from <= Number(p) && Number(p) <= to)
}

// Superficie pubblica: cosa è raggiungibile da internet.
// `t` di default in italiano e non `identityT`: quello interpola la CHIAVE, quindi un chiamante che
// dimenticasse la lingua stamperebbe `sec.sgOpen` dentro un finding. Il fallback italiano è ciò che
// queste frasi erano prima di passare dal dizionario.
export async function publicSurface(accounts, services, t = makeT()) {
  const findings = []

  // 1) Security group con ingress da 0.0.0.0/0 su porte sensibili (o "tutte") — un pass per account.
  await Promise.all(
    Object.entries(accounts ?? {}).map(async ([key, acc]) => {
      try {
        const ec2 = new EC2Client(clientOpts(awsForAccount(acc)))
        let token
        do {
          const o = await ec2.send(new DescribeSecurityGroupsCommand({ NextToken: token, MaxResults: 1000 }))
          for (const g of o.SecurityGroups ?? []) {
            for (const perm of g.IpPermissions ?? []) {
              const open = (perm.IpRanges ?? []).some((r) => r.CidrIp === '0.0.0.0/0')
              if (!open) continue
              const all = perm.IpProtocol === '-1'
              if (!all && !hitsSensitivePort(perm.FromPort, perm.ToPort)) continue // 80/443 ecc. → normale
              const proto = all ? 'all' : perm.IpProtocol
              const ports = perm.FromPort == null ? 'all' : perm.FromPort === perm.ToPort ? `${perm.FromPort}` : `${perm.FromPort}-${perm.ToPort}`
              findings.push({
                category: 'public',
                severity: 'high',
                account: key,
                accountLabel: acc.label ?? key,
                resource: `${g.GroupId}${g.GroupName ? ` (${g.GroupName})` : ''}`,
                detail: t('sec.sgOpen', { proto, ports }), codice: 'sgOpen', dati: { proto, ports },
              })
            }
          }
          token = o.NextToken
        } while (token)
      } catch {
        /* ec2:DescribeSecurityGroups assente → niente questo controllo */
      }
    }),
  )

  // 2) RDS publicly accessible.
  await Promise.all(
    services
      .filter((s) => s.aws?.type === 'rds' && s.aws.instance)
      .map(async (s) => {
        try {
          const rds = new RDSClient(clientOpts(awsFor(s, accounts)))
          const o = await rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: s.aws.instance }))
          if (o.DBInstances?.[0]?.PubliclyAccessible)
            findings.push({ category: 'public', severity: 'high', account: s.account?.key, accountLabel: s.account?.label, resource: s.name, detail: t('sec.rdsPublic'), codice: 'rdsPublic', link: { view: 'resource', account: s.account?.key, needle: s.name } })
        } catch {
          /* best effort */
        }
      }),
  )

  // 3) ALB internet-facing (informativo: spesso legittimo, ma va saputo).
  await Promise.all(
    services
      .filter((s) => s.aws?.type === 'alb' && (s.aws.arn || s.aws.name))
      .map(async (s) => {
        try {
          const elb = new ElasticLoadBalancingV2Client(clientOpts(awsFor(s, accounts)))
          const o = await elb.send(
            new DescribeLoadBalancersCommand(s.aws.arn ? { LoadBalancerArns: [s.aws.arn] } : { Names: [s.aws.name] }),
          )
          if (o.LoadBalancers?.[0]?.Scheme === 'internet-facing')
            findings.push({ category: 'public', severity: 'info', account: s.account?.key, accountLabel: s.account?.label, resource: s.name, detail: t('sec.albPublic'), codice: 'albPublic', link: { view: 'resource', account: s.account?.key, needle: s.name } })
        } catch {
          /* best effort */
        }
      }),
  )

  // 4) Bucket S3 potenzialmente pubblici (policy pubblica o Public Access Block non completo).
  await Promise.all(
    services
      .filter((s) => s.aws?.type === 's3' && (s.aws.bucket || s.aws.name))
      .map(async (s) => {
        const Bucket = s.aws.bucket || s.aws.name
        try {
          const s3 = new S3Client(clientOpts(awsFor(s, accounts)))
          let pub = false
          let nonLetto = null
          try {
            const o = await s3.send(new GetBucketPolicyStatusCommand({ Bucket }))
            pub = Boolean(o.PolicyStatus?.IsPublic)
          } catch {
            /* nessuna policy o non leggibile */
          }
          if (!pub) {
            try {
              const o = await s3.send(new GetPublicAccessBlockCommand({ Bucket }))
              const c = o.PublicAccessBlockConfiguration
              pub = c ? !(c.BlockPublicAcls && c.BlockPublicPolicy && c.IgnorePublicAcls && c.RestrictPublicBuckets) : true
            } catch (err) {
              // Solo questo errore dice che il blocco non c'è. Un permesso negato o un rallentamento dicono che non lo
              // sappiamo: chiamarlo "bucket senza blocco" sarebbe un allarme inventato.
              if (err?.name === 'NoSuchPublicAccessBlockConfiguration') pub = true
              else nonLetto = cleanAwsReason(err, t)
            }
          }
          if (nonLetto)
            findings.push({ category: 'public', severity: 'info', account: s.account?.key, accountLabel: s.account?.label, resource: s.name, detail: t('sec.s3PabUnread', { reason: nonLetto }), codice: 's3PabUnread', dati: { reason: nonLetto }, link: { view: 'resource', account: s.account?.key, needle: s.name } })
          if (pub)
            findings.push({ category: 'public', severity: 'high', account: s.account?.key, accountLabel: s.account?.label, resource: s.name, detail: t('sec.s3NoPab'), codice: 's3NoPab', link: { view: 'resource', account: s.account?.key, needle: s.name } })
        } catch {
          /* best effort */
        }
      }),
  )

  return findings
}

// Scadenze: certificati ACM entro 30 giorni (o già scaduti). Un pass per account.
export async function expiring(accounts, t = makeT()) {
  const findings = []
  const now = Date.now()
  await Promise.all(
    Object.entries(accounts ?? {}).map(async ([key, acc]) => {
      try {
        const acm = new ACMClient(clientOpts(awsForAccount(acc)))
        let token
        do {
          const o = await acm.send(new ListCertificatesCommand({ NextToken: token, MaxItems: 100 }))
          for (const c of o.CertificateSummaryList ?? []) {
            let notAfter = c.NotAfter
            if (!notAfter) {
              try {
                notAfter = (await acm.send(new DescribeCertificateCommand({ CertificateArn: c.CertificateArn }))).Certificate?.NotAfter
              } catch {
                /* non leggibile */
              }
            }
            if (!notAfter) continue
            const days = Math.round((new Date(notAfter).getTime() - now) / DAY)
            if (days > 30) continue
            findings.push({
              category: 'expiring',
              severity: days <= 7 ? 'high' : 'medium',
              account: key,
              accountLabel: acc.label ?? key,
              resource: c.DomainName || c.CertificateArn,
              detail: days < 0 ? t('sec.certExpired', { n: -days }) : t('sec.certExpiring', { n: days }),
              codice: days < 0 ? 'certExpired' : 'certExpiring',
              dati: { n: Math.abs(days) },
            })
          }
          token = o.NextToken
        } while (token)
      } catch {
        /* acm:ListCertificates assente → niente questo controllo */
      }
    }),
  )
  return findings
}

// Igiene IAM: policy troppo larghe (wildcard), utenti senza MFA, access key non ruotate.
export async function iamHygiene(accounts, t = makeT()) {
  const findings = []
  const now = Date.now()
  await Promise.all(
    Object.entries(accounts ?? {}).map(async ([key, acc]) => {
      const label = acc.label ?? key
      const iam = new IAMClient(clientOpts(awsForAccount(acc)))

      try {
        let marker
        do {
          const o = await iam.send(new ListPoliciesCommand({ Scope: 'Local', OnlyAttached: true, MaxItems: 200, Marker: marker }))
          for (const p of o.Policies ?? []) {
            if (!p.DefaultVersionId) continue
            try {
              const pv = await iam.send(new GetPolicyVersionCommand({ PolicyArn: p.Arn, VersionId: p.DefaultVersionId }))
              const stmts = parseStatements(JSON.parse(decodeURIComponent(pv.PolicyVersion?.Document ?? '{}')))
              const wildAction = stmts.some((s) => s.actions.includes('*'))
              const wildBoth = stmts.some((s) => s.actions.includes('*') && s.resources.includes('*'))
              if (wildBoth)
                findings.push({ category: 'iam', severity: 'high', account: key, accountLabel: label, resource: p.PolicyName, detail: t('sec.policyAdmin'), codice: 'policyAdmin', link: { view: 'policy', account: key, arn: p.Arn } })
              else if (wildAction)
                findings.push({ category: 'iam', severity: 'medium', account: key, accountLabel: label, resource: p.PolicyName, detail: t('sec.policyWildAction'), codice: 'policyWildAction', link: { view: 'policy', account: key, arn: p.Arn } })
            } catch {
              /* documento non parsabile */
            }
          }
          marker = o.IsTruncated ? o.Marker : undefined
        } while (marker)
      } catch {
        /* niente policy leggibili */
      }

      try {
        let marker
        do {
          const o = await iam.send(new ListUsersCommand({ Marker: marker, MaxItems: 200 }))
          await Promise.all(
            (o.Users ?? []).map(async (u) => {
              try {
                const mfa = await iam.send(new ListMFADevicesCommand({ UserName: u.UserName }))
                if ((mfa.MFADevices ?? []).length === 0)
                  findings.push({ category: 'iam', severity: 'medium', account: key, accountLabel: label, resource: u.UserName, detail: t('sec.userNoMfa'), codice: 'userNoMfa' })
              } catch {
                /* non leggibile */
              }
              try {
                const ak = await iam.send(new ListAccessKeysCommand({ UserName: u.UserName }))
                for (const k of ak.AccessKeyMetadata ?? []) {
                  if (k.Status !== 'Active' || !k.CreateDate) continue
                  const days = Math.round((now - new Date(k.CreateDate).getTime()) / DAY)
                  if (days >= 90)
                    findings.push({ category: 'iam', severity: days >= 180 ? 'high' : 'medium', account: key, accountLabel: label, resource: u.UserName, detail: t('sec.keyOld', { n: days }), codice: 'keyOld', dati: { n: days } })
                }
              } catch {
                /* non leggibile */
              }
            }),
          )
          marker = o.IsTruncated ? o.Marker : undefined
        } while (marker)
      } catch {
        /* iam:ListUsers assente → niente controlli su utenti */
      }
    }),
  )
  return findings
}

// Secret stantii: Secrets Manager non ruotati da ≥90 giorni. Solo metadati (data), mai il valore.
export async function staleSecrets(accounts, t = makeT()) {
  const findings = []
  const now = Date.now()
  await Promise.all(
    Object.entries(accounts ?? {}).map(async ([key, acc]) => {
      try {
        const sm = new SecretsManagerClient(clientOpts(awsForAccount(acc)))
        let token
        do {
          const o = await sm.send(new ListSecretsCommand({ NextToken: token, MaxResults: 100 }))
          for (const s of o.SecretList ?? []) {
            const last = s.LastRotatedDate || s.LastChangedDate
            if (!last) continue
            const days = Math.round((now - new Date(last).getTime()) / DAY)
            if (days < 90) continue
            findings.push({
              category: 'secret',
              severity: days >= 180 ? 'medium' : 'low',
              account: key,
              accountLabel: acc.label ?? key,
              resource: s.Name,
              detail: s.RotationEnabled ? t('sec.secretStale', { n: days }) : t('sec.secretStaleNoRotation', { n: days }),
              codice: s.RotationEnabled ? 'secretStale' : 'secretStaleNoRotation',
              dati: { n: days },
              link: { view: 'resource', account: key, needle: s.Name },
            })
          }
          token = o.NextToken
        } while (token)
      } catch {
        /* secretsmanager:ListSecrets assente → niente questo controllo */
      }
    }),
  )
  return findings
}

const SEVERITY_RANK = { high: 0, medium: 1, low: 2, info: 3 }

// Aggrega tutti i collector di findings, ordinati per severità.
export async function collectFindings(accounts, services, lang) {
  // La lingua arriva dalla richiesta (`/api/security?lang=`): i `detail` sono frasi, non etichette,
  // e finché stavano scritte a mano qui la pagina restava italiana anche con la UI in inglese.
  const t = makeT(lang)
  const groups = await Promise.all([
    publicSurface(accounts, services, t).catch(() => []),
    expiring(accounts, t).catch(() => []),
    iamHygiene(accounts, t).catch(() => []),
    staleSecrets(accounts, t).catch(() => []),
  ])
  const findings = groups
    .flat()
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9))
  return { findings }
}
