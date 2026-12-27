import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deduceTopology } from '../server/topology/deduce.js'
import { awsFinto } from './awsFinto.js'

// QUANTE CHIAMATE costa la topologia. Su una flotta grande il tempo è quasi tutto attesa di AWS, quindi
// una lettura ripetuta per servizio si paga in minuti. Gli archi devono restare gli stessi.
const RUOLO = 'arn:aws:iam::111122223333:role/condiviso'
const services = [
  ...['uno', 'due', 'tre'].map((n) => ({ name: `lambda-${n}`, account: 'p', aws: { type: 'lambda', function: `lambda-${n}` } })),
  ...['api', 'web'].map((n) => ({ name: `acme-${n}`, account: 'p', aws: { type: 'ecs', cluster: 'acme', service: `acme-${n}` } })),
  { name: 'acme-db', account: 'p', aws: { type: 'rds', instance: 'acme-db' } },
]
const risposte = {
  GetFunctionConfigurationCommand: { Role: RUOLO, Environment: { Variables: { DB: 'acme-db' } }, VpcConfig: { SecurityGroupIds: ['sg-lambda'] } },
  ListEventSourceMappingsCommand: { EventSourceMappings: [] },
  DescribeServicesCommand: { services: [{ taskDefinition: 'td:1', loadBalancers: [], networkConfiguration: { awsvpcConfiguration: { securityGroups: ['sg-ecs'] } } }] },
  DescribeTaskDefinitionCommand: { taskDefinition: { taskRoleArn: RUOLO, containerDefinitions: [] } },
  DescribeDBInstancesCommand: { DBInstances: [{ VpcSecurityGroups: [{ VpcSecurityGroupId: 'sg-db' }] }] },
  DescribeSecurityGroupsCommand: { SecurityGroups: [{ GroupId: 'sg-db', IpPermissions: [{ UserIdGroupPairs: [{ GroupId: 'sg-lambda' }, { GroupId: 'sg-ecs' }] }] }] },
  ListRolePoliciesCommand: { PolicyNames: ['app'] },
  GetRolePolicyCommand: { PolicyDocument: encodeURIComponent(JSON.stringify({ Statement: [{ Effect: 'Allow', Resource: 'arn:aws:rds:eu-west-1:111122223333:db:acme-db' }] })) },
  ListAttachedRolePoliciesCommand: { AttachedPolicies: [] },
}
const giro = async (opzioni, extra = {}) => {
  const finto = awsFinto({ ...risposte, ...extra })
  try {
    const { edges } = await deduceTopology(services, { p: { region: 'eu-west-1' } }, opzioni)
    const quante = (nome) => finto.chiamate.filter((c) => c === nome).length
    return { quante, edges, archi: Object.fromEntries(edges.map((e) => [`${e.source}>${e.target}`, [...e.vias].sort().join('+')])) }
  } finally {
    finto.ripristina()
  }
}

test('ogni configurazione si legge una volta sola, e gli archi ci sono tutti', async () => {
  const { quante, archi } = await giro()
  assert.equal(quante('GetFunctionConfigurationCommand'), 3)
  assert.equal(quante('DescribeServicesCommand'), 2)
  assert.deepEqual(archi, {
    'p::lambda-uno>p::acme-db': 'env+iam+net',
    'p::lambda-due>p::acme-db': 'env+iam+net',
    'p::lambda-tre>p::acme-db': 'env+iam+net',
    'p::acme-api>p::acme-db': 'iam+net',
    'p::acme-web>p::acme-db': 'iam+net',
  })
})

test('un ruolo condiviso si legge una volta, anche se i servizi arrivano insieme', async () => {
  const lento = async () => { await new Promise((r) => setTimeout(r, 20)); return { PolicyNames: ['app'] } }
  const { quante } = await giro({}, { ListRolePoliciesCommand: lento })
  assert.equal(quante('ListRolePoliciesCommand'), 1)
  assert.equal(quante('GetRolePolicyCommand'), 1)
})

test('iam: false non chiama IAM e toglie solo gli archi dei permessi', async () => {
  const { quante, archi } = await giro({ iam: false })
  for (const c of ['ListRolePoliciesCommand', 'GetRolePolicyCommand', 'ListAttachedRolePoliciesCommand']) assert.equal(quante(c), 0, c)
  assert.equal(archi['p::lambda-uno>p::acme-db'], 'env+net')
  assert.equal(archi['p::acme-api>p::acme-db'], 'net')
})

test('deboli: false resta il giro veloce: né IAM né security group', async () => {
  const { quante, archi } = await giro({ deboli: false })
  assert.equal(quante('ListRolePoliciesCommand') + quante('DescribeSecurityGroupsCommand'), 0)
  assert.equal(archi['p::lambda-uno>p::acme-db'], 'env')
})
