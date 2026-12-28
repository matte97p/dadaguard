import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv'
import { CHECKS, cfServiceResult, computeOverall } from '../server/status.js'
import { TIPI } from '../server/checks/runtime.js'
import { CONTRACT_VERSION, OMISSIONS, REGISTRY, STATUSES } from '../server/checks/contract.js'
import { arricchisciServizio } from '../server/meta/stato.js'
import { ACTIONS } from '../server/permissions.js'
import { renderMetrics } from '../server/metrics.js'
import { demoStatus } from '../server/demo.js'
import { aggiorna } from '../scripts/docs-checks.js'
import { CAMPIONI, contesto } from './campioniCheck.js'
import { awsFinto, negato } from './awsFinto.js'

// IL CONTRATTO DEI CHECK. Un check nuovo, un campo nuovo o uno stato nuovo fanno cadere questi test
// finché non sono dichiarati: cosa fare sta in fondo a docs/check-contract.md.
const leggi = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const schema = JSON.parse(leggi(`docs/schema/check-result.v${CONTRACT_VERSION}.json`))

// Ai consumatori lo schema dice di ignorare i campi che non conoscono; a NOI no: qui un campo non
// dichiarato, anche annidato, è un errore. Gli oggetti senza `properties` restano liberi.
const severo = (s) => {
  if (Array.isArray(s)) return s.map(severo)
  if (!s || typeof s !== 'object') return s
  const out = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'if' || k === 'then' ? v : severo(v)]))
  if ([].concat(s.type ?? []).includes('object') && s.properties) out.additionalProperties = false
  return out
}
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true })
const conforme = ajv.compile({ ...severo(schema), $id: 'severo' })
const pubblico = ajv.compile(schema)

// Come arriva a chi legge l'API: arricchito e passato da JSON (le date diventano stringhe).
const comeApi = (r, service = {}) =>
  JSON.parse(JSON.stringify(arricchisciServizio({ checks: { [r.key]: r }, overall: r.status, cause: r.key, type: service.aws?.type ?? null }, { aws: service.aws }).checks[r.key]))
const verifica = (r, dove) => assert.ok(conforme(r), `${dove}: ${ajv.errorsText(conforme.errors)}\n${JSON.stringify(r)}`)

// I permessi che il registro dichiara per un check: una lista, o una per tipo di risorsa.
const dichiarati = (key, tipo) => {
  const p = REGISTRY[key].permissions
  return Array.isArray(p) ? p : (p[tipo] ?? [])
}

async function esegui(check, c, lang = 'en') {
  const finto = awsFinto(c.aws)
  try {
    return await check.run({ name: 'x', ...c.service }, contesto(c.ctx, lang))
  } finally {
    finto.ripristina()
    const nonDette = [...finto.azioni].filter((a) => !dichiarati(check.key, c.service?.aws?.type).includes(a))
    assert.deepEqual(nonDette, [], `${check.key} / ${c.nome}: permessi usati e non dichiarati nel registro`)
  }
}

test('registro: gli stessi check di status.js, né uno di più né uno di meno', () => {
  assert.deepEqual(Object.keys(REGISTRY), CHECKS.map((c) => c.key))
})

test('registro: ogni voce è completa e usa solo stati e omissioni del contratto', () => {
  assert.deepEqual([...STATUSES].sort(), [...schema.properties.status.enum].sort())
  for (const [key, c] of Object.entries(REGISTRY)) {
    for (const campo of ['purpose', 'appliesTo']) assert.ok(c[campo], `${key}.${campo}`)
    for (const campo of ['statuses', 'sources', 'limits']) assert.ok(c[campo]?.length, `${key}.${campo}`)
    assert.ok(c.permissions != null, `${key}.permissions`)
    for (const s of c.statuses) assert.ok(STATUSES.includes(s), `${key}: stato ${s}`)
    assert.ok(c.statuses.includes('unknown'), `${key}: ogni check deve poter dire «non lo so»`)
    for (const o of Object.keys(c.omission)) assert.ok(OMISSIONS[o], `${key}: omissione ${o}`)
  }
})

for (const check of CHECKS) {
  const voce = REGISTRY[check.key]
  test(`${check.key}: ogni campione rispetta schema e registro`, async () => {
    for (const c of CAMPIONI[check.key] ?? []) {
      for (const lang of ['it', 'en']) {
        const r = await esegui(check, c, lang)
        const dove = `${check.key} / ${c.nome} / ${lang}`
        if (c.atteso.omesso) {
          assert.equal(r, null, dove)
          continue
        }
        assert.equal(r?.status, c.atteso, dove)
        assert.equal(r.key, check.key, dove)
        verifica(comeApi(r, c.service), dove)
      }
    }
  })

  test(`${check.key}: c'è un campione per ogni stato e ogni omissione dichiarati, e nessuno in più`, () => {
    const casi = CAMPIONI[check.key] ?? []
    const stati = new Set(casi.filter((c) => !c.atteso.omesso).map((c) => c.atteso))
    const omessi = new Set(casi.filter((c) => c.atteso.omesso).map((c) => c.atteso.omesso))
    assert.deepEqual([...stati].sort(), [...voce.statuses].sort())
    assert.deepEqual([...omessi].sort(), Object.keys(voce.omission).sort())
  })
}

test('runtime: ogni tipo di risorsa dichiara i suoi permessi, e tutti i permessi dichiarati esistono', () => {
  assert.deepEqual(Object.keys(REGISTRY.runtime.permissions).sort(), [...TIPI].sort())
  const tutti = Object.values(REGISTRY).flatMap((c) => Object.values(c.permissions).flat())
  assert.deepEqual(tutti.filter((a) => !ACTIONS[a]), [])
})

test('runtime: ogni tipo di risorsa ha un campione sano', () => {
  const sani = new Set(CAMPIONI.runtime.filter((c) => c.atteso === 'up').map((c) => c.service.aws.type))
  assert.deepEqual(TIPI.filter((tipo) => !sani.has(tipo)), [])
})

// Il cuore del contratto: con gli STESSI servizi dei campioni ma ogni permesso negato, nessuno risulta
// sano. `disabled` dalla config e i segnali che non passano da AWS non c'entrano: si guarda chi ha
// provato a chiamare.
test('AWS nega tutto: nessun check che ha chiamato AWS dice up, idle o disabled', async () => {
  let provati = 0
  for (const check of CHECKS) {
    for (const c of CAMPIONI[check.key]) {
      // Nome diverso a ogni caso: alcune letture restano in cache per qualche minuto.
      const service = structuredClone(c.service)
      for (const k of ['function', 'service', 'queue', 'instance']) if (service.aws?.[k]) service.aws[k] += '-negato'
      const finto = awsFinto({})
      try {
        const r = await check.run({ name: 'x', ...service }, contesto(c.ctx))
        if (!finto.chiamate.length) continue
        provati++
        assert.ok(r === null || r.status === 'unknown', `${check.key} / ${c.nome}: ${JSON.stringify(r)}`)
        if (r === null) assert.ok('no-data' in REGISTRY[check.key].omission, `${check.key} / ${c.nome}: lettura fallita e nessuna riga`)
      } finally {
        finto.ripristina()
      }
    }
  }
  assert.ok(provati > 30, `solo ${provati} casi hanno chiamato AWS`)
})

// Un permesso alla volta: è qui che nascono i falsi verdi, quando la prima lettura riesce e l'errore
// della seconda viene ingoiato. Le eccezioni sono scelte e stanno scritte nei `limits` del registro:
// aggiungerne una vuol dire scriverla anche lì.
const RESTA_SANO = new Set([
  'version LookupEventsCommand', // solo «chi l'ha modificato»
  'runtime:lambda GetFunctionConfigurationCommand', // solo il confronto col timeout
])
test('AWS nega un permesso alla volta: chi era sano non lo resta, salvo eccezioni dichiarate', async () => {
  const eccezioni = new Set()
  let n = 0
  for (const check of CHECKS) {
    for (const c of CAMPIONI[check.key]) {
      const ecsConTarget = c.nome === 'ecs: task su, un target fuori' // senza i target tornerebbe sano
      if (c.atteso !== 'up' && !ecsConTarget) continue
      for (const comando of Object.keys(c.aws ?? {})) {
        n++
        const service = structuredClone(c.service)
        const ctx = structuredClone(c.ctx ?? {})
        for (const k of ['function', 'service']) if (service.aws?.[k]) service.aws[k] += `-n${n}`
        if (ctx.tf) ctx.tf.attrs.lambda = { [service.aws.function]: Object.values(ctx.tf.attrs.lambda)[0] }
        const finto = awsFinto({ ...c.aws, [comando]: negato() })
        const r = await check.run({ name: `n${n}`, ...service }, contesto(ctx)).finally(finto.ripristina)
        if (!finto.chiamate.includes(comando) || !['up', 'idle', 'disabled'].includes(r?.status)) continue
        const chi = check.key === 'runtime' ? `runtime:${service.aws.type}` : check.key
        assert.ok(RESTA_SANO.has(`${chi} ${comando}`), `${chi} / ${c.nome}: senza ${comando} dice ancora «${r.status}»`)
        eccezioni.add(`${chi} ${comando}`)
      }
    }
  }
  assert.deepEqual([...eccezioni].sort(), [...RESTA_SANO].sort(), 'un’eccezione che non serve più va tolta')
})

test('Cloudflare: i Worker passano da un’altra strada ma rispettano lo stesso schema', () => {
  const w = { name: 'edge', latest: { id: 'abcdef123456', createdOn: new Date().toISOString() }, analytics: { requests: 1200, errorPct: 0.4, spark: [1, 2], cpuP99Ms: 4 } }
  const { checks } = cfServiceResult(w, contesto().t)
  assert.deepEqual(Object.keys(checks), ['version', 'runtime'])
  for (const r of Object.values(checks)) verifica(comeApi(r), `cloudflare ${r.key}`)
})

test('demo: quello che mostra l’immagine pubblica rispetta lo schema', () => {
  for (const lang of ['it', 'en'])
    for (const s of demoStatus(lang).services)
      for (const [k, c] of Object.entries(s.checks)) {
        assert.equal(c.key, k)
        verifica(JSON.parse(JSON.stringify(c)), `${s.name}.${k} (${lang})`)
      }
})

test('lo schema pubblico tollera i campi futuri, ma non uno stato inventato o un unknown senza motivo', () => {
  assert.ok(pubblico({ key: 'runtime', status: 'up', campoFuturo: 1 }))
  assert.ok(!conforme({ key: 'runtime', status: 'up', campoFuturo: 1 }))
  assert.ok(!pubblico({ key: 'runtime', status: 'healthy' }))
  assert.ok(!pubblico({ key: 'runtime' }))
  assert.ok(!pubblico({ key: 'runtime', status: 'unknown' }))
})

test('Prometheus: nomi e valori non cambiano, e ogni stato ha il suo', () => {
  const checks = Object.fromEntries(STATUSES.map((status) => [status, { key: status, status }]))
  const runtime = { key: 'runtime', status: 'up', runningCount: 1, desiredCount: 1 }
  const out = renderMetrics({ services: [{ name: 's', overall: 'up', checks: { ...checks, runtime, liveness: { key: 'liveness', status: 'up', latencyMs: 5 } } }] })
  const valore = Object.fromEntries(STATUSES.map((s) => [s, Number(out.match(new RegExp(`check="${s}",status="${s}"\\} (\\d)`))?.[1])]))
  assert.deepEqual(valore, { up: 0, idle: 1, disabled: 1, unknown: 1, degraded: 2, down: 3 })
  assert.deepEqual([...out.matchAll(/^# TYPE (\S+)/gm)].map((m) => m[1]), [
    'dadaguard_service_status',
    'dadaguard_check_status',
    'dadaguard_liveness_latency_ms',
    'dadaguard_runtime_running',
    'dadaguard_runtime_desired',
    'dadaguard_scrape_success',
  ])
})

test('il semaforo del servizio conosce tutti gli stati', () => {
  for (const status of STATUSES) assert.equal(computeOverall({ x: { key: 'x', status } }).overall, status)
})

test('docs/check-contract.md è allineato al registro (`npm run docs:checks`)', () => {
  const doc = leggi('docs/check-contract.md')
  assert.equal(doc, aggiorna(doc))
  for (const o of Object.keys(OMISSIONS)) assert.ok(doc.includes(`| \`${o}\` |`), o)
})
