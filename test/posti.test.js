import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { POSTI, VISTE, postiVisibili, vistaAttiva } from '../web/posti.js'
import { seTuttoLetto } from '../web/letto.js'

const app = readFileSync(new URL('../web/App.jsx', import.meta.url), 'utf8')

test('ogni vista ha la sua pagina, e nessuna pagina resta fuori dai posti', () => {
  const rotte = [...app.matchAll(/path="(\/[a-z]*)"/g)].map((m) => m[1])
  assert.deepEqual([...new Set(VISTE.map((v) => v.to))].sort(), [...new Set(rotte)].sort())
})

test('gli indirizzi di prima portano ancora da qualche parte', () => {
  // Sono nei messaggi Slack gia' mandati e nei segnalibri: un indirizzo che muore non si vede dai test
  // delle pagine, si scopre quando qualcuno ci clicca.
  for (const p of ['/', '/servizi', '/deploy', '/cron', '/topologia', '/spesa', '/efficienza', '/limiti', '/sicurezza', '/accessi', '/flotta', '/iam']) {
    assert.ok(VISTE.some((v) => v.to === p), p)
  }
  for (const p of ['/costi', '/sprechi', '/quote', '/freetier', '/esecuzioni', '/tempi']) assert.ok(app.includes(`'${p}'`), p)
})

test('la vista aperta viene dall\'indirizzo; la home ne ha due e la sceglie chi guarda', () => {
  assert.equal(vistaAttiva('/deploy').posto, 'tempo')
  assert.equal(vistaAttiva('/').key, 'muro')
  assert.equal(vistaAttiva('/', 'lista').key, 'lista')
  assert.equal(vistaAttiva('/non-esiste').key, 'muro')
})

test('chi sviluppa non vede i posti di DevOps, tranne quello in cui si trova', () => {
  assert.deepEqual(postiVisibili().map((p) => p.key), ['now', 'mappa', 'tempo'])
  assert.deepEqual(postiVisibili({ aperto: 'soldi' }).map((p) => p.key), ['now', 'mappa', 'tempo', 'soldi'])
  assert.equal(postiVisibili({ ruolo: 'ops' }).length, POSTI.length)
})

test('una superficie negata dal server toglie la vista, e un posto senza viste sparisce', () => {
  const concessa = (s) => !s.length || s.includes('dashboard')
  const p = postiVisibili({ ruolo: 'ops', concessa })
  assert.deepEqual(p.find((x) => x.key === 'mappa').viste.map((v) => v.key), ['services'])
  assert.equal(p.some((x) => x.key === 'soldi'), false)
})

test('non letto non e\' a posto: il verde diventa ambra, il guasto trovato resta guasto', () => {
  assert.equal(seTuttoLetto({ livello: 'ok', forte: 'x' }, true).livello, 'warn')
  assert.equal(seTuttoLetto({ livello: 'ok', forte: 'x' }, false).livello, 'ok')
  assert.equal(seTuttoLetto({ livello: 'crit', forte: 'x' }, true).livello, 'crit')
})
