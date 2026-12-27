import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldFail } from '../server/cliPolicy.js'

const service = (overall, checks = {}) => ({ overall, checks })

test('fail-on unknown: a single unknown check fails even when overall ties with idle', () => {
  assert.equal(shouldFail([service('idle', { idle: { status: 'idle' }, alarms: { status: 'unknown' } })], 'unknown'), true)
})

test('fail-on unknown: idle and disabled alone do not fail', () => {
  assert.equal(shouldFail([service('idle', { runtime: { status: 'idle' } })], 'unknown'), false)
  assert.equal(shouldFail([service('disabled', { runtime: { status: 'disabled' } })], 'unknown'), false)
})

test('fail-on unknown: a known problem fails too, even when every check was verified', () => {
  assert.equal(shouldFail([service('down', { runtime: { status: 'down' } })], 'unknown'), true)
  assert.equal(shouldFail([service('degraded', { alarms: { status: 'degraded' } })], 'unknown'), true)
  assert.equal(shouldFail([service('up', { runtime: { status: 'up' } })], 'unknown'), false)
})

test('fail-on degraded: degraded and down fail; unknown does not', () => {
  assert.equal(shouldFail([service('degraded')], 'degraded'), true)
  assert.equal(shouldFail([service('down')], 'degraded'), true)
  assert.equal(shouldFail([service('unknown', { runtime: { status: 'unknown' } })], 'degraded'), false)
})

test('fail-on down: only down fails', () => {
  assert.equal(shouldFail([service('down')], 'down'), true)
  assert.equal(shouldFail([service('degraded')], 'down'), false)
  assert.equal(shouldFail([service('unknown', { runtime: { status: 'unknown' } })], 'down'), false)
})

test('fail-on none: never fails', () => {
  assert.equal(shouldFail([service('down')], 'none'), false)
  assert.equal(shouldFail([service('unknown', { runtime: { status: 'unknown' } })], 'none'), false)
})
