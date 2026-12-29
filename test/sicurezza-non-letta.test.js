// «Nessun problema» e «non ho potuto guardare» sono due risposte diverse. Nomi inventati.
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { awsFinto, errore, negato } from './awsFinto.js'
import { collectFindings } from '../server/security.js'
import { ssoAccess } from '../server/sso.js'
import { controlliNonLetti } from '../web/porte.js'

let aws
afterEach(() => aws?.ripristina())
const scaduta = () => errore('CredentialsProviderError', 'Token is expired. To refresh this SSO session run aws sso login')
const VUOTI = { DescribeSecurityGroupsCommand: {}, ListCertificatesCommand: {}, ListPoliciesCommand: {}, ListUsersCommand: {}, ListSecretsCommand: {} }
const accounts = { alpha: { label: 'Alpha', profile: 'alpha' }, nuvola: { label: 'Nuvola' } }

test('tutto letto e niente da dire: nessun problema e nessuna lettura mancata', async () => {
  aws = awsFinto(VUOTI)
  assert.deepEqual(await collectFindings(accounts, [], 'it'), { findings: [], unread: [] })
  // Un account senza credenziali sue non si interroga con quelle di un altro.
  assert.equal(aws.chiamate.filter((c) => c === 'ListUsersCommand').length, 1)
})

test('sessione scaduta: zero problemi trovati, ma ogni controllo risulta non letto', async () => {
  aws = awsFinto(Object.fromEntries(Object.keys(VUOTI).map((k) => [k, scaduta])))
  const { findings, unread } = await collectFindings(accounts, [], 'it')
  assert.deepEqual(findings, [])
  assert.deepEqual(unread.map((u) => u.what).sort(), ['IAM policies', 'IAM users', 'certificates', 'secrets', 'security groups'])
  assert.deepEqual(controlliNonLetti(unread), [{ account: 'Alpha', motivo: 'credenziali scadute, rifai login', controlli: unread.map((u) => u.what) }])
  assert.deepEqual(controlliNonLetti(unread, ['beta']), [])
})

test('un permesso negato segna quel controllo soltanto; un bucket senza policy e\' normale', async () => {
  const chiuso = { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }
  const s3 = [{ name: 'file', account: { key: 'alpha' }, aws: { type: 's3', bucket: 'file' } }]
  aws = awsFinto({ ...VUOTI, ListSecretsCommand: negato(), GetBucketPolicyStatusCommand: errore('NoSuchBucketPolicy'), GetPublicAccessBlockCommand: { PublicAccessBlockConfiguration: chiuso } })
  const { unread } = await collectFindings(accounts, s3, 'en')
  assert.deepEqual(unread.map((u) => [u.what, u.reason]), [['secrets', 'denied']])
})

test('senza configurazione valgono le credenziali dell\'ambiente', async () => {
  aws = awsFinto(VUOTI)
  await collectFindings({ default: { label: 'AWS' } }, [], 'it')
  assert.ok(aws.chiamate.includes('ListUsersCommand'))
})

test('portale AWS: la sessione scaduta e\' un errore, un account che non lo gestisce no', async () => {
  aws = awsFinto({ ListInstancesCommand: scaduta })
  await assert.rejects(ssoAccess(accounts), /expired/)
  aws.ripristina()
  aws = awsFinto({ ListInstancesCommand: negato() })
  assert.deepEqual(await ssoAccess(accounts), { available: false, permissionSets: [] })
})

test('secondo fattore: conta chi ha una password, non un utente con le sole chiavi', async () => {
  aws = awsFinto({
    ...VUOTI,
    ListUsersCommand: { Users: [{ UserName: 'persona' }, { UserName: 'macchina' }] },
    ListMFADevicesCommand: { MFADevices: [] },
    ListAccessKeysCommand: {},
    GetLoginProfileCommand: ({ UserName }) => {
      if (UserName === 'macchina') throw errore('NoSuchEntityException')
      return { LoginProfile: { UserName } }
    },
  })
  const { findings, unread } = await collectFindings({ alpha: accounts.alpha }, [], 'it')
  assert.deepEqual(findings.map((f) => [f.resource, f.codice]), [['persona', 'userNoMfa']])
  assert.deepEqual(unread, [])
})

test('secondo fattore: senza il permesso di sapere se c\'e\' una password, e\' non letto e non un problema', async () => {
  aws = awsFinto({ ...VUOTI, ListUsersCommand: { Users: [{ UserName: 'macchina' }] }, ListMFADevicesCommand: { MFADevices: [] }, ListAccessKeysCommand: {}, GetLoginProfileCommand: negato() })
  const { findings, unread } = await collectFindings({ alpha: accounts.alpha }, [], 'it')
  assert.deepEqual(findings, [])
  assert.deepEqual(unread.map((u) => [u.what, u.reason]), [['IAM users', 'denied']])
})
