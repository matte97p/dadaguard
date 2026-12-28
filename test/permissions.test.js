import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { ACTIONS, CAN_BE_LIMITED, FREE, PROFILES, WRITES, policy } from '../server/permissions.js'
import { outputs, usage } from '../scripts/docs-permissions.js'

// I PERMESSI AWS. Il registro, il codice, le policy da copiare e la documentazione devono dire la stessa cosa: chi
// chiama una nuova API di AWS la dichiara in server/permissions.js e lancia `npm run docs:permissions`.
const leggi = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const azioni = (p) => p.Statement.flatMap((s) => s.Action)
const ordinate = (l) => [...new Set(l)].sort()

test('il codice chiama solo quello che il registro dichiara, e il registro non dichiara niente di più', () => {
  assert.deepEqual([...usage().keys()].sort(), ordinate([...Object.keys(ACTIONS), ...Object.keys(WRITES), ...FREE]))
})

test('ogni azione ha un perché e un profilo che esiste, e ogni profilo ha almeno un’azione', () => {
  const usati = new Set()
  for (const [a, { profiles, why }] of Object.entries(ACTIONS)) {
    assert.ok(why, a)
    for (const p of profiles) {
      assert.ok(PROFILES[p], `${a}: profilo ${p}`)
      usati.add(p)
    }
  }
  assert.deepEqual([...usati].sort(), Object.keys(PROFILES).sort())
  assert.deepEqual([...CAN_BE_LIMITED].filter((a) => !ACTIONS[a]), [])
})

test('documentazione e policy generate sono aggiornate (npm run docs:permissions)', () => {
  const attesi = outputs()
  for (const [file, testo] of Object.entries(attesi)) assert.equal(leggi(file), testo, file)
  const suDisco = readdirSync(new URL('../deploy/policies/', import.meta.url)).map((f) => `deploy/policies/${f}`)
  assert.deepEqual(suDisco.filter((f) => !attesi[f]), [], 'una policy che nessuno genera più')
})

test('la policy completa è la somma dei profili, e ogni azione c’è una volta sola per ambito', () => {
  const completa = policy()
  assert.deepEqual(ordinate(azioni(completa)), Object.keys(ACTIONS).sort())
  assert.deepEqual(ordinate(Object.keys(PROFILES).flatMap((p) => azioni(policy(p)))), Object.keys(ACTIONS).sort())
  const suTutto = completa.Statement.filter((s) => s.Resource === '*').flatMap((s) => s.Action)
  assert.equal(suTutto.length, new Set(suTutto).size)
})

test('nessuna policy permette di scrivere, di decifrare o di fare tutto', () => {
  const lettura = /^(Get|List|Describe|BatchGet|Lookup|Filter|Simulate|View|StartQuery$|StopQuery$)/
  for (const p of [policy(), ...Object.keys(PROFILES).map((x) => policy(x))]) {
    for (const a of azioni(p)) {
      assert.ok(!WRITES[a] && !a.includes('*') && !a.startsWith('kms:'), a)
      assert.match(a.split(':')[1], lettura)
    }
  }
})

test('i permessi sugli oggetti S3 valgono solo sul bucket dichiarato', () => {
  for (const s of policy().Statement) if (s.Action.includes('s3:GetObject')) assert.notEqual(s.Resource, '*')
})

test('la policy completa sta in una policy gestita (6144 caratteri senza spazi)', () => {
  assert.ok(JSON.stringify(policy()).length < 6144)
})

test('l’esempio Terraform concede le stesse azioni', () => {
  const senzaCommenti = leggi('deploy/dadaguard-readonly-role.example.tf').replace(/#.*$/gm, '')
  const nel = [...senzaCommenti.matchAll(/"([a-z0-9-]+:[A-Z]\w+)"/g)].map((m) => m[1]).filter((a) => !a.startsWith('sts:'))
  assert.deepEqual(ordinate(nel), Object.keys(ACTIONS).sort())
})
