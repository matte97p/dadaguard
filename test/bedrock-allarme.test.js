import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bedrockRuntime } from '../server/runtime/bedrock.js'
import { servizioBedrock, nomeProfilo, eProfiloApplicativo, ultimoPezzo } from '../server/discover.js'
import { slackMessage } from '../server/notify/slack.js'
import { makeT } from '../server/i18n.js'

// Il 16/12/2026 tre allarmi Bedrock sono arrivati in canale intestati all'id di un profilo applicativo
// (dodici caratteri opachi), con i numeri tagliati a metà («7.8k…») e senza una riga che dicesse cosa
// fare. Da qui: il nome del profilo al posto dell'id, e un messaggio su più righe nella forma dei cron.

const VUOTO = { inv: 0, cerr: 0, serr: 0, thr: 0, lat: 0, tin: 0, tout: 0 }
const metriche = (ora) => async () => ({ ...VUOTO, ...ora })
const en = makeT('en')

test('scoperta: un profilo applicativo prende il suo nome, senza il prefisso progetto-ambiente', () => {
  const profili = new Map([['ab12cd34ef56', { nome: 'acme-production-chat-opus', modello: 'vendor.model-v1:0' }]])
  const s = servizioBedrock('ab12cd34ef56', profili)
  assert.equal(s.name, 'chat-opus')
  // La chiave di lettura resta l'id: è la dimension che CloudWatch conosce.
  assert.equal(s.aws.model, 'ab12cd34ef56')
  assert.equal(s.aws.modello, 'vendor.model-v1:0')
})

test('scoperta: senza il nome (permesso mancante, profilo sparito) resta l id', () => {
  assert.equal(servizioBedrock('ab12cd34ef56').name, 'ab12cd34ef56')
  assert.equal(servizioBedrock('eu.vendor.model-v1:0').name, 'eu.vendor.model-v1:0')
})

test('scoperta: si riconosce un profilo applicativo, per id o per ARN', () => {
  assert.equal(eProfiloApplicativo('ab12cd34ef56'), true)
  assert.equal(eProfiloApplicativo('arn:aws:bedrock:eu-west-1:111122223333:application-inference-profile/ab12cd34ef56'), true)
  assert.equal(eProfiloApplicativo('eu.vendor.model-v1:0'), false)
  assert.equal(ultimoPezzo('arn:aws:bedrock:eu-west-1::foundation-model/vendor.model-v1:0'), 'vendor.model-v1:0')
})

test('scoperta: un nome senza prefisso d ambiente resta intero', () => {
  assert.equal(nomeProfilo('chat-opus'), 'chat-opus')
  assert.equal(nomeProfilo('acme-staging-report'), 'report')
  assert.equal(nomeProfilo('production-only'), 'production-only')
})

test('allarme 5xx: testa con la percentuale, riga del modello, regola e azione', async () => {
  const r = await bedrockRuntime(
    { model: 'ab12cd34ef56', modello: 'vendor.model-v1:0' },
    { region: 'eu-west-1' },
    { metricValues: metriche({ inv: 496, serr: 136, lat: 10000 }), t: en },
  )
  assert.equal(r.status, 'down')
  const righe = r.alert.split('\n')
  assert.equal(righe[0], 'Bedrock answers with errors: 136 of 496 calls (27.4%)')
  assert.match(righe[1], /^• model vendor\.model-v1:0 · latency ~10/)
  assert.match(righe[2], /^• fires at ≥25% over at least 20 calls/)
  assert.equal(righe[3], 'action: check AWS Health for Bedrock in eu-west-1; it is on our side only if the other models answer')
  // Il summary della card non cambia: è un'altra cosa.
  assert.doesNotMatch(r.summary, /action:/)
})

test('allarme: nessun allarme, nessun testo per la chat', async () => {
  const r = await bedrockRuntime({ model: 'm' }, {}, { metricValues: metriche({ inv: 1000 }), t: en })
  assert.equal(r.status, 'up')
  assert.equal(r.alert, undefined)
})

test('slack: la testa sta sulla riga dell allarme, il resto sotto, il link in fondo a capo', () => {
  const detail = [
    'Bedrock answers with errors: 136 of 496 calls (27.4%)',
    '• model vendor.model-v1:0 · latency ~10s',
    '• fires at ≥25% over at least 20 calls',
    'action: check AWS Health for Bedrock',
  ].join('\n')
  const { text } = slackMessage(
    [{ kind: 'alert', name: 'chat-opus', account: 'Production', to: 'down', cause: 'runtime', type: 'bedrock', detail }],
    { url: 'https://example.test/s', t: en },
  )
  assert.equal(
    text,
    [
      '🚨 `chat-opus` [PROD] DOWN · Bedrock answers with errors: 136 of 496 calls (27.4%)',
      '• model vendor.model-v1:0 · latency ~10s',
      '• fires at ≥25% over at least 20 calls',
      'action: check AWS Health for Bedrock',
      '<https://example.test/s|status on Dadaguard>',
    ].join('\n'),
  )
})

test('slack: un dettaglio su una riga resta come prima, con la causa e il link in coda', () => {
  const { text } = slackMessage(
    [{ kind: 'alert', name: 'q', account: 'Production', to: 'down', cause: 'runtime', type: 'sqs', detail: '120 messages' }],
    { url: 'https://example.test/s', t: en },
  )
  assert.equal(text.includes('\n'), false)
  assert.match(text, /: 120 messages · <https:\/\/example\.test\/s\|status on Dadaguard>$/)
})

test('slack: le righe sotto hanno un tetto, in numero e in lunghezza', () => {
  const detail = ['testa', ...Array.from({ length: 6 }, (_, i) => `• riga ${i} ${'x'.repeat(300)}`)].join('\n')
  const { text } = slackMessage([{ kind: 'alert', name: 'm', account: 'Production', to: 'down', detail }], { t: en })
  const righe = text.split('\n')
  assert.equal(righe.length, 4)
  assert.ok(righe.slice(1).every((r) => r.length <= 160))
})
