// Una lettura negata non è un problema trovato: né un bucket pubblico, né una pagina da nascondere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicSurface } from '../server/security.js'
import { probeSurfaces, simulationsFor } from '../server/access.js'
import { makeT } from '../server/i18n.js'
import { awsFinto, errore, negato } from './awsFinto.js'

const CHIUSO = { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }

async function bucket(risposte) {
  const aws = awsFinto({ DescribeSecurityGroupsCommand: {}, GetBucketPolicyStatusCommand: negato(), ...risposte })
  try {
    const service = { name: 'acme-files', account: { key: 'acme' }, aws: { type: 's3', bucket: 'acme-files' } }
    return await publicSurface({ acme: { region: 'eu-west-1' } }, [service], makeT('en'))
  } finally {
    aws.ripristina()
  }
}

test('bucket: lettura negata → informazione col motivo, non un allarme', async () => {
  const [f, ...altri] = await bucket({ GetPublicAccessBlockCommand: negato() })
  assert.equal(altri.length, 0)
  assert.equal(f.severity, 'info')
  assert.match(f.detail, /not read: ./)
})

test('bucket: AWS dice che il blocco non esiste → allarme', async () => {
  const f = await bucket({ GetPublicAccessBlockCommand: errore('NoSuchPublicAccessBlockConfiguration') })
  assert.deepEqual(f.map((x) => x.severity), ['high'])
})

test('bucket: blocco incompleto → allarme, blocco completo → niente', async () => {
  const con = (c) => bucket({ GetPublicAccessBlockCommand: { PublicAccessBlockConfiguration: c } })
  assert.deepEqual((await con({ ...CHIUSO, BlockPublicAcls: false })).map((x) => x.severity), ['high'])
  assert.deepEqual(await con(CHIUSO), [])
})

test('simulazione: i servizi globali in us-east-1, gli altri in ogni region dell’account', () => {
  const azioni = ['ce:GetCostAndUsage', 'ecs:ListClusters']
  assert.deepEqual(simulationsFor({ region: 'eu-west-1', regions: ['eu-west-1', 'eu-central-1'] }, azioni), [
    { region: 'us-east-1', actions: ['ce:GetCostAndUsage'] },
    { region: 'eu-west-1', actions: ['ecs:ListClusters'] },
    { region: 'eu-central-1', actions: ['ecs:ListClusters'] },
  ])
})

test('simulazione: un’organizzazione che vieta le altre region non fa sparire le pagine', async () => {
  const prima = process.env.AWS_REGION
  // Come risponde AWS: senza region, o con una vietata, nega tutto tranne i servizi globali.
  const aws = awsFinto({
    SimulatePrincipalPolicyCommand: ({ ActionNames, ContextEntries }) => {
      const region = ContextEntries?.find((c) => c.ContextKeyName === 'aws:RequestedRegion')?.ContextKeyValues[0]
      const ok = (a) => /^(ce|iam):/.test(a) || region === 'eu-west-1'
      return { EvaluationResults: ActionNames.map((a) => ({ EvalActionName: a, EvalDecision: ok(a) ? 'allowed' : 'explicitDeny' })) }
    },
  })
  try {
    const allowed = await probeSurfaces({ region: 'eu-west-1' }, 'arn:aws:iam::111122223333:role/acme-readonly')
    const tutte = ['ce:GetCostAndUsage', 'ec2:DescribeVolumes', 'ecs:ListClusters', 'iam:ListPolicies', 'servicequotas:ListServiceQuotas']
    assert.deepEqual([...allowed].sort(), tutte)

    process.env.AWS_REGION = 'eu-west-1'
    const senzaRegion = await probeSurfaces({}, 'arn:aws:iam::111122223333:role/acme-default')
    assert.deepEqual([...senzaRegion].sort(), tutte)
  } finally {
    if (prima === undefined) delete process.env.AWS_REGION
    else process.env.AWS_REGION = prima
    aws.ripristina()
  }
})
