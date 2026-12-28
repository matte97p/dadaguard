import { test } from 'node:test'
import assert from 'node:assert/strict'
import { vociRecupero } from '../web/recupero.js'

const sprechi = {
  prod: {
    label: 'Prod',
    eips: [{ id: 'eipalloc-01', ip: '198.51.100.7' }],
    idleInstances: [{ id: 'i-0aaa', type: 't3.small', cpuAvg: 0.5, cpuMax: 2, netMbDay: 10 }],
    standbyInstances: [{ id: 'i-0bbb', type: 't3.small', cpuAvg: 0.2, cpuMax: 1, netMbDay: 5, standby: 'failover' }],
    standbyDatabases: [{ id: 'db-riserva', cpuAvg: 1, cpuMax: 3, standby: '' }],
  },
}

test('sprechi: le riserve dichiarate non sono soldi da recuperare ne\' cose da verificare, ma restano in vista', () => {
  const r = vociRecupero({ sprechi })
  const nomi = (l) => l.flatMap((v) => v.risorse.map((x) => x.id))
  assert.deepEqual(nomi(r.riserve).sort(), ['db-riserva', 'i-0bbb'])
  assert.deepEqual([...nomi(r.voci), ...nomi(r.daVerificare)].sort(), ['198.51.100.7', 'i-0aaa'])
})

test('sprechi: con sole riserve il totale e\' zero', () => {
  const r = vociRecupero({ sprechi: { prod: { label: 'Prod', standbyInstances: sprechi.prod.standbyInstances } } })
  assert.equal(r.totale, 0)
  assert.equal(r.voci.length + r.daVerificare.length, 0)
})
