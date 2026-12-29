import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { POSTI, VISTE, indirizzoVista, postiVisibili, vistaAttiva } from '../web/posti.js'
import { AREE } from '../server/permessi.js'
import { seTuttoLetto } from '../web/letto.js'

const app = readFileSync(new URL('../web/App.jsx', import.meta.url), 'utf8')

test('ogni vista ha la sua pagina, e nessuna pagina resta fuori dai posti', () => {
  const rotte = [...app.matchAll(/path="(\/[a-z]*)"/g)].map((m) => m[1])
  assert.deepEqual([...new Set(VISTE.map((v) => v.to))].sort(), [...new Set(rotte)].sort())
})

test('gli indirizzi di prima portano ancora da qualche parte', () => {
  // Sono nei messaggi Slack gia' mandati e nei segnalibri: un indirizzo che muore non si vede dai test
  // delle pagine, si scopre quando qualcuno ci clicca.
  for (const p of ['/', '/servizi', '/deploy', '/cron', '/topologia', '/spesa', '/efficienza', '/limiti', '/accessi', '/flotta', '/iam']) {
    assert.ok(VISTE.some((v) => v.to === p), p)
  }
  for (const p of ['/costi', '/sprechi', '/quote', '/freetier', '/esecuzioni', '/tempi', '/sicurezza']) assert.ok(app.includes(`'${p}'`), p)
})

test('la vista aperta viene dall\'indirizzo, e un indirizzo sconosciuto porta alla home', () => {
  assert.equal(vistaAttiva('/deploy').posto, 'tempo')
  assert.equal(vistaAttiva('/').key, 'now')
  assert.equal(vistaAttiva('/non-esiste').key, 'now')
})

test('una pagina filtra per ambiente, oppure lo dice: mai filtrata senza la scelta in vista', () => {
  for (const v of VISTE) {
    const da = app.indexOf(`path="${v.to}"`)
    const rotta = app.slice(da, app.indexOf('<Route', da))
    assert.equal(/account(Filter|Labels)=/.test(rotta), !v.tuttiAmbienti, v.to)
  }
  // La testata riceve sempre la scelta: non c'e' piu' una vista che la fa sparire.
  assert.match(app, /onAmbiente=\{scegliInAlto\}/)
})

test('fra le viste di «Tempo» restano periodo, ordine e ricerca; altrove si riparte puliti', () => {
  // Dal menu arrivano le viste di POSTI, che non portano il nome del loro posto.
  const v = (to) => POSTI.flatMap((x) => x.viste).find((x) => x.to === to)
  assert.equal(indirizzoVista(v('/cron'), { posto: 'tempo', search: '?ore=168&q=api&apri=x&mostra=mano' }), '/cron?ore=168&q=api')
  assert.equal(indirizzoVista(v('/cron'), { posto: 'tempo', search: '' }), '/cron')
  assert.equal(indirizzoVista(v('/cron'), { posto: 'now', search: '?ore=168' }), '/cron')
  assert.equal(indirizzoVista(v('/accessi'), { posto: 'tempo', search: '?ore=168' }), '/accessi')
})

test('un\'area chiusa a questo login non sta nel menu; senza risposta del server ci sono tutte', () => {
  assert.equal(postiVisibili().length, POSTI.length)
  assert.deepEqual(postiVisibili({ aree: { soldi: false, accessi: true } }).map((p) => p.key), ['now', 'mappa', 'tempo', 'accessi'])
})

test('le aree del server sono posti dell\'interfaccia, con lo stesso nome', () => {
  for (const a of AREE) assert.ok(POSTI.some((p) => p.key === a), a)
})

test('una superficie negata dal server toglie la vista, e un posto senza viste sparisce', () => {
  const concessa = (s) => !s.length || s.includes('dashboard')
  const p = postiVisibili({ concessa })
  assert.deepEqual(p.find((x) => x.key === 'mappa').viste.map((v) => v.key), ['services'])
  assert.equal(p.some((x) => x.key === 'soldi'), false)
})

test('non letto non e\' a posto: il verde diventa ambra, il guasto trovato resta guasto', () => {
  assert.equal(seTuttoLetto({ livello: 'ok', forte: 'x' }, true).livello, 'warn')
  assert.equal(seTuttoLetto({ livello: 'ok', forte: 'x' }, false).livello, 'ok')
  assert.equal(seTuttoLetto({ livello: 'crit', forte: 'x' }, true).livello, 'crit')
})
