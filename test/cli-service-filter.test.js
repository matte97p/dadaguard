import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesServiceFilter } from '../server/cliPolicy.js'

const services = [{ name: 'payments-api' }, { name: 'worker' }]

test('service filter: exact name matches', () => {
  assert.equal(matchesServiceFilter(services, 'worker'), true)
})

test('service filter: substring matches', () => {
  assert.equal(matchesServiceFilter(services, 'payments'), true)
})

test('service filter: missing target is false', () => {
  assert.equal(matchesServiceFilter(services, 'paymnts'), false)
})

test('service filter: no query preserves all-services behavior', () => {
  assert.equal(matchesServiceFilter(services, null), true)
  assert.equal(matchesServiceFilter([], undefined), true)
})
