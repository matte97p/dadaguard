import { test } from 'node:test'
import assert from 'node:assert/strict'
import { corsieDelTempo, raggruppaSegni, tacche } from '../web/tempo.js'

test('il tempo: in cima chi ha l\'ultimo evento fallito, e chi si e\' ripreso non e\' piu\' rotto', () => {
  const now = Date.UTC(2030, 0, 2, 12)
  const ore = (n) => new Date(now + n * 3_600_000).toISOString()
  const corsa = (id, quando, outcome) => ({ id, startedAt: ore(quando), endedAt: ore(quando + 0.1), outcome })
  const crons = [
    { key: 'ripreso', name: 'ripreso', account: 'prod', runs: [corsa('a', -5, 'failed'), corsa('b', -1, 'ok')] },
    { key: 'rotto', name: 'rotto', account: 'prod', runs: [corsa('c', -3, 'failed')], nextRunAt: ore(2) },
    { key: 'vecchio', name: 'vecchio', account: 'prod', runs: [corsa('d', -40, 'failed')] },
  ]
  const { corsie } = corsieDelTempo({ crons, now })
  assert.deepEqual(corsie.map((c) => [c.cron, c.rotta, c.falliti]), [['rotto', true, 1], ['ripreso', false, 1]])
  assert.equal(corsie[0].eventi.at(-1).futuro, true, 'la prossima corsa e\' un evento previsto, non un esito')
})

test('i segni vicini si fondono, e il rosso vince', () => {
  const g = raggruppaSegni([{ t: 10, livello: 'ok' }, { t: 11, livello: 'crit' }, { t: 90, livello: 'ok' }, { t: 200, livello: 'crit' }], { da: 0, fino: 100, fasce: 10 })
  assert.deepEqual(g.map((x) => [x.livello, x.eventi.length]), [['crit', 2], ['ok', 1]])
})

test('le tacche cadono sulle ore intere dentro la finestra', () => {
  const da = new Date(2030, 0, 1, 10, 20).getTime()
  const out = tacche({ da, fino: da + 9 * 3_600_000, ogni: 3 }).map((x) => new Date(x).getHours())
  assert.deepEqual(out, [12, 15, 18])
})

test('un cron di cui si leggono solo le ultime corse dice da quando si sa, e sta in fondo', () => {
  const now = Date.UTC(2030, 0, 2, 12)
  const corse = (n, passo) => Array.from({ length: n }, (_, i) => ({ id: `${passo}-${i}`, startedAt: new Date(now - (i + 1) * passo).toISOString(), outcome: 'ok' }))
  const crons = [
    { key: 'minuto', name: 'minuto', account: 'prod', runs: corse(6, 60_000) },
    { key: 'raro', name: 'raro', account: 'prod', runs: corse(2, 6 * 3_600_000) },
  ]
  const { corsie } = corsieDelTempo({ crons, now, perCron: 6 })
  assert.deepEqual(corsie.map((c) => [c.cron, c.lettaDa]), [['raro', null], ['minuto', now - 6 * 60_000]])
})

test('un cron fallito che adesso gira di nuovo non si e\' ancora ripreso', () => {
  const now = Date.parse('2026-01-02T12:00:00Z')
  const crons = [{ key: 'a', name: 'a', account: 'x', runs: [
    { id: 1, startedAt: '2026-01-02T10:00:00Z', endedAt: '2026-01-02T10:01:00Z', outcome: 'failed' },
    { id: 2, startedAt: '2026-01-02T11:59:00Z', running: true, outcome: 'running' },
  ] }]
  const [c] = corsieDelTempo({ crons, now }).corsie
  assert.deepEqual([c.rotta, c.corso], [true, true])
})
