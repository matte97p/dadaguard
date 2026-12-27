import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roleWildcards, run } from '../server/checks/security.js'
import { makeT } from '../server/i18n.js'

test('security: SG non leggibile + IAM pulito → unknown, ma entrambi i rami vengono eseguiti', async () => {
  let iamCalled = false
  const result = await run(
    { aws: { securityGroupIds: ['sg-1'], roleName: 'api-role' } },
    { t: makeT('en') },
    {
      openSgRules: async () => { throw new Error('AccessDenied') },
      roleWildcards: async () => { iamCalled = true; return { wide: [], incomplete: false } },
    },
  )
  assert.equal(iamCalled, true)
  assert.equal(result.status, 'unknown')
  assert.match(result.reason, /unable to verify security groups/)
})

test('security: finding noto + un ramo incompleto → degraded e coverage reason visibile', async () => {
  const result = await run(
    { aws: { securityGroupIds: ['sg-1'], roleName: 'api-role' } },
    { t: makeT('en') },
    {
      openSgRules: async () => ['port 22'],
      roleWildcards: async () => ({ wide: [], incomplete: true }),
    },
  )
  assert.equal(result.status, 'degraded')
  assert.match(result.summary, /port 22/)
  assert.match(result.reason, /incomplete IAM policy read/)
})

test('security: up solo quando tutte le fonti applicabili sono complete e pulite', async () => {
  const result = await run(
    { aws: { securityGroupIds: ['sg-1'], roleName: 'api-role' } },
    { t: makeT('en') },
    {
      openSgRules: async () => [],
      roleWildcards: async () => ({ wide: [], incomplete: false }),
    },
  )
  assert.equal(result.status, 'up')
})

test('roleWildcards: una managed policy non leggibile marca la copertura incompleta e non nasconde le altre', async () => {
  const iam = {
    async send(command) {
      switch (command.constructor.name) {
        case 'ListAttachedRolePoliciesCommand':
          return { AttachedPolicies: [
            { PolicyName: 'blocked', PolicyArn: 'arn:blocked' },
            { PolicyName: 'wide-policy', PolicyArn: 'arn:wide' },
          ] }
        case 'GetPolicyCommand':
          if (command.input.PolicyArn === 'arn:blocked') throw new Error('AccessDenied')
          return { Policy: { DefaultVersionId: 'v1' } }
        case 'GetPolicyVersionCommand':
          return { PolicyVersion: { Document: { Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] } } }
        case 'ListRolePoliciesCommand':
          return { PolicyNames: [] }
        default:
          throw new Error(`unexpected command: ${command.constructor.name}`)
      }
    },
  }
  const result = await roleWildcards('api-role', {}, iam)
  assert.deepEqual(result.wide, ['wide-policy'])
  assert.equal(result.incomplete, true)
})

test('roleWildcards: una inline policy non leggibile marca la copertura incompleta', async () => {
  const iam = {
    async send(command) {
      switch (command.constructor.name) {
        case 'ListAttachedRolePoliciesCommand':
          return { AttachedPolicies: [] }
        case 'ListRolePoliciesCommand':
          return { PolicyNames: ['private-inline'] }
        case 'GetRolePolicyCommand':
          throw new Error('AccessDenied')
        default:
          throw new Error(`unexpected command: ${command.constructor.name}`)
      }
    },
  }
  const result = await roleWildcards('api-role', {}, iam)
  assert.deepEqual(result.wide, [])
  assert.equal(result.incomplete, true)
})

test('security: il motivo della copertura mancante è localizzato in italiano e in inglese', async () => {
  const servizio = { aws: { securityGroupIds: ['sg-1'], roleName: 'api-role' } }
  const cieco = {
    openSgRules: async () => { throw new Error('AccessDenied') },
    roleWildcards: async () => { throw new Error('AccessDenied') },
  }
  const attesi = {
    it: 'impossibile verificare i Security Group · impossibile verificare le policy IAM',
    en: 'unable to verify security groups · unable to verify IAM policies',
  }
  for (const [lang, atteso] of Object.entries(attesi)) {
    const r = await run(servizio, { t: makeT(lang) }, cieco)
    assert.equal(r.status, 'unknown')
    assert.equal(r.reason, atteso)
  }
})
