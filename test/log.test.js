import { test } from 'node:test'
import assert from 'node:assert/strict'
import { log } from '../server/log.js'

test('log: a context key named ts, level or msg does not overwrite the base fields of the line', (t) => {
  const righe = []
  t.mock.method(console, 'log', (riga) => righe.push(JSON.parse(riga)))
  log.warn('vero', { ts: '123.456', level: 'debug', msg: 'falso', canale: 'C' })
  assert.equal(righe.length, 1)
  assert.match(righe[0].ts, /^\d{4}-\d{2}-\d{2}T/)
  assert.deepEqual([righe[0].level, righe[0].msg, righe[0].canale], ['warn', 'vero', 'C'])
  assert.deepEqual(Object.keys(righe[0]).slice(0, 3), ['ts', 'level', 'msg'])
})
