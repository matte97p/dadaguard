import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { casiDi, FRASI, fraseControllo, perLaHome, vociDi } from '../web/casi.js'
import { AZIONI, CON_PASSI, rimedioDi } from '../web/rimedi.js'
import { buildSignals } from '../web/nowSignals.js'

// Ogni riga della home dice gia' cosa fare. Qui si prova che il rimedio segua il problema: un secret che
// manca non si risolve leggendo i log, e un database non ha log da leggere.

const testi = readFileSync(new URL('../web/i18n.jsx', import.meta.url), 'utf8')
const nelleDue = (k) => testi.split(`'${k}':`).length - 1

test('ogni frase ha la sua azione, e ogni passo il suo testo, in tutte e due le lingue', () => {
  for (const f of AZIONI) assert.equal(nelleDue(`azione.${f}`), 2, `azione.${f}`)
  for (const f of CON_PASSI) assert.equal(nelleDue(`passi.${f}`), 2, `passi.${f}`)
  assert.deepEqual([...CON_PASSI].filter((f) => !FRASI.includes(f)), [])
})

test('la frase dice il problema vero, solo dove il controllo ne prova uno solo', () => {
  assert.equal(fraseControllo('runtime', 'warn', { tipo: 's3' }), 'bucketAperto')
  assert.equal(fraseControllo('runtime', 'warn', { tipo: 'acm' }), 'certScade')
  assert.equal(fraseControllo('runtime', 'crit', { tipo: 'acm' }), 'certScaduto')
  assert.equal(fraseControllo('runtime', 'warn', { tipo: 'rds' }), 'funzionaMale')
  assert.equal(fraseControllo('runtime', 'crit', { tipo: 'lambda' }), 'nonFunziona')
  assert.equal(fraseControllo('runtime', 'crit', { tipo: 'lambda', schedulato: true }), 'cronFallito')
  // Il tipo conta solo per il runtime: un bucket con un'altra cosa storta non e' «aperto a tutti».
  assert.equal(fraseControllo('drift', 'warn', { tipo: 's3' }), 'terraform')
})

test('il bottone porta dove si comincia: log, build, corsa, risorsa', () => {
  const log = rimedioDi({ frase: 'nonFunziona', kind: 'service' }, { haLog: true })
  assert.deepEqual([log.chiave, log.bottone.tipo], ['nonFunziona', 'log'])
  // Senza log non si dice «leggi i log»: si va sulla risorsa.
  const db = rimedioDi({ frase: 'nonFunziona', kind: 'service' }, { altrove: [{ href: 'https://example.com/db' }] })
  assert.deepEqual([db.chiave, db.passi, db.bottone.href], ['guardaAws', null, 'https://example.com/db'])
  assert.equal(rimedioDi({ frase: 'funzionaErrori', kind: 'service' }, { tipo: 'cloudflare-worker' }).chiave, 'guardaCloudflare')
  assert.equal(rimedioDi({ frase: 'segreto', kind: 'service' }, { haLog: true }).bottone, null)
  assert.equal(rimedioDi({ frase: 'deployFallito', kind: 'deploy', to: '/deploy', link: 'https://example.com/build' }).bottone.href, 'https://example.com/build')
  assert.equal(rimedioDi({ frase: 'deployFallito', kind: 'deploy', to: '/deploy?service=api' }).bottone.to, '/deploy?service=api')
  const cron = rimedioDi({ frase: 'cronFallito', kind: 'cron', to: '/cron?cron=x' })
  assert.deepEqual([cron.chiave, cron.bottone.to], ['cronFallito', '/cron?cron=x'])
  assert.equal(rimedioDi({ frase: 'versione', kind: 'service' }, { nome: 'web app' }).bottone.to, '/deploy?service=web%20app')
  assert.equal(rimedioDi(null), null)
})

test('la home tiene solo cose da sistemare', () => {
  assert.equal(perLaHome({ livello: 'crit', kind: 'deploy' }), true)
  assert.equal(perLaHome({ livello: 'warn', kind: 'deploy' }), false, 'un rilascio a mano riuscito')
  assert.equal(perLaHome({ livello: 'warn', kind: 'slow-build' }), false)
  assert.equal(perLaHome({ livello: 'warn', kind: 'service' }), true)
  assert.equal(perLaHome({ livello: 'info', kind: 'cron', level: 'fixed' }), true)
  assert.equal(perLaHome({ livello: 'info', kind: 'deploy' }), false)
})

test('deploy fallito e allarme portano il loro link fino alla voce', () => {
  const now = Date.parse('2026-01-10T12:00:00Z')
  const righe = buildSignals({
    now,
    deploys: { prod: { label: 'Prod', builds: [{ id: '1', service: 'api', status: 'FAILED', startedAt: new Date(now - 60_000).toISOString(), logsUrl: 'https://example.com/log' }] } },
    alarmi: [{ nome: 'coda piena', account: 'prod', region: 'eu-west-1' }, { nome: 'senza region', account: 'prod' }],
  }).map((r) => ({ ...r, livello: 'crit' }))
  const link = Object.fromEntries(casiDi({ righe }).map((c) => [c.nome, vociDi(c)[0].link]))
  assert.equal(link.api, 'https://example.com/log')
  assert.match(link['coda piena'], /region=eu-west-1#alarmsV2:alarm\/coda%20piena$/)
  assert.equal(link['senza region'], null)
})
