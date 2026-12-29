import assert from 'node:assert/strict'
import test from 'node:test'
import { chiHaPermesso, lettorePermessi } from '../server/permessiAws.js'
import { awsFinto, errore } from './awsFinto.js'

const accounts = { gestione: { label: 'Gestione', roleArn: 'arn:aws:iam::111122223333:role/x' } }
const UTENTI = {
  u1: { UserName: 'anna', Emails: [{ Value: 'Anna@Example.com', Primary: true }] },
  u2: { UserName: 'luca', Emails: [{ Value: 'luca@example.com' }] },
  u3: { UserName: 'ex', UserStatus: 'DISABLED', Emails: [{ Value: 'ex@example.com' }] },
  u4: { UserName: 'altri', Emails: [{ Value: 'altri@example.com' }] },
}
const risposte = (sopra = {}) => ({
  AssumeRoleCommand: { Credentials: { AccessKeyId: 'a', SecretAccessKey: 'b', SessionToken: 'c' } },
  ListInstancesCommand: { Instances: [{ InstanceArn: 'arn:ist', IdentityStoreId: 'd-1' }] },
  ListPermissionSetsCommand: ({ NextToken }) => (NextToken ? { PermissionSets: ['ps/costi'] } : { PermissionSets: ['ps/altro'], NextToken: 'p2' }),
  DescribePermissionSetCommand: ({ PermissionSetArn }) => ({ PermissionSet: { Name: PermissionSetArn === 'ps/costi' ? 'costs-readonly' : 'altro' } }),
  ListAccountsForProvisionedPermissionSetCommand: { AccountIds: ['111122223333', '444455556666'] },
  ListAccountAssignmentsCommand: ({ AccountId }) => ({ AccountAssignments: AccountId === '111122223333' ? [{ PrincipalType: 'GROUP', PrincipalId: 'g1' }] : [{ PrincipalType: 'USER', PrincipalId: 'u2' }] }),
  ListGroupMembershipsCommand: { GroupMemberships: [{ MemberId: { UserId: 'u1' } }, { MemberId: { UserId: 'u3' } }] },
  DescribeUserCommand: ({ UserId }) => UTENTI[UserId],
  ...sopra,
})

test('chi ha il permesso: dal gruppo e da solo, su qualunque account, senza chi e\' spento', async () => {
  const aws = awsFinto(risposte())
  try {
    const m = await chiHaPermesso(accounts, ['costs-readonly', 'mai-visto'])
    assert.deepEqual([...m.keys()], ['costs-readonly'], 'un nome che non esiste non apre niente')
    assert.deepEqual([...m.get('costs-readonly')].sort(), ['anna@example.com', 'luca@example.com'])
  } finally {
    aws.ripristina()
  }
})

test('una lettura a meta\' non e\' una risposta', async () => {
  for (const comando of ['ListGroupMembershipsCommand', 'DescribeUserCommand', 'ListAccountAssignmentsCommand', 'DescribePermissionSetCommand', 'ListInstancesCommand']) {
    const aws = awsFinto(risposte({ [comando]: errore('AccessDeniedException') }))
    try {
      await assert.rejects(chiHaPermesso(accounts, ['costs-readonly']), undefined, comando)
    } finally {
      aws.ripristina()
    }
  }
})

test('la lettura in memoria: veloce, rinfrescata, e chiusa se AWS non risponde per un\'ora', async () => {
  const MINUTO = 60_000
  let ora = 0
  let letture = 0
  let giu = false
  const di = lettorePermessi({
    adesso: () => ora,
    leggi: async () => {
      letture++
      if (giu) throw new Error('rete')
      return new Map([['p', new Set([`giro${letture}`])]])
    },
  })
  const chi = async () => [...(await di(['p'])).get('p')][0]
  assert.deepEqual(await Promise.all([chi(), chi()]), ['giro1', 'giro1'])
  ora = 6 * MINUTO
  assert.equal(await chi(), 'giro1', 'risponde subito')
  await new Promise(setImmediate)
  assert.equal(await chi(), 'giro2', 'e intanto ha riletto')
  ora = 30 * MINUTO
  assert.equal(await chi(), 'giro3', 'oltre un quarto d\'ora aspetta la lettura nuova')
  giu = true
  ora = 50 * MINUTO
  assert.equal(await chi(), 'giro3')
  assert.equal(await chi(), 'giro3')
  assert.equal(letture, 4, 'dopo un errore non riprova a ogni richiesta')
  ora = 91 * MINUTO
  await assert.rejects(di(['p']), /rete/)
  giu = false
  ora = 93 * MINUTO
  assert.equal(await chi(), 'giro6')
})

test('nomi nuovi nella config: la lettura di prima non vale', async () => {
  const di = lettorePermessi({ leggi: async (nomi) => new Map(nomi.map((n) => [n, new Set()])) })
  assert.deepEqual([...(await di(['a'])).keys()], ['a'])
  assert.deepEqual([...(await di(['a', 'b'])).keys()], ['a', 'b'])
})
