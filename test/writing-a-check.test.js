import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Ajv from 'ajv'
import { CAUSE_PRIORITY, CHECKS } from '../server/status.js'
import { OWNER_CHECK } from '../server/meta/stato.js'
import { CONTROLLI } from '../web/servizi.js'
import { ACTIONS } from '../server/permissions.js'
import { STATUSES } from '../server/checks/contract.js'
import { awsFinto } from './awsFinto.js'
import { contesto } from './campioniCheck.js'

// Chi aggiunge un check lo deve scrivere in più posti, e senza questi test ne dimentica uno: la pagina mostra una
// chiave al posto del nome, o non mostra il check. La guida è docs/writing-a-check.md.
const leggi = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const chiavi = CHECKS.map((c) => c.key)

test('ogni check è in tutti gli elenchi', () => {
  const elenchi = { 'CAUSE_PRIORITY in server/status.js': CAUSE_PRIORITY, 'OWNER_CHECK in server/meta/stato.js': Object.keys(OWNER_CHECK), 'CONTROLLI in web/servizi.js': CONTROLLI }
  for (const [dove, elenco] of Object.entries(elenchi)) assert.deepEqual(chiavi.filter((k) => !elenco.includes(k)), [], `manca in ${dove}`)
  assert.deepEqual([...CONTROLLI, ...CAUSE_PRIORITY].filter((k) => !chiavi.includes(k)), [], 'un elenco nomina un check che non esiste')
})

test('ogni check ha i suoi testi in italiano e in inglese', () => {
  const testi = { 'server/i18n.js': ['notify.cause.'], 'web/i18n.jsx': ['cause.', 'svc.causa.', 'svc.ck.', 'svc.ckSpiega.'] }
  for (const [file, prefissi] of Object.entries(testi)) {
    const src = leggi(file)
    const mancano = prefissi.flatMap((p) => chiavi.map((k) => `${p}${k}`)).filter((k) => src.split(`'${k}':`).length - 1 !== 2)
    assert.deepEqual(mancano, [], `in ${file} questi testi non ci sono in tutte e due le lingue`)
  }
})

// L'esempio della guida, preso dalla guida.
const guida = leggi('docs/writing-a-check.md')
const blocco = (file) => {
  const m = guida.match(new RegExp(`\`\`\`js\\n// ${file.replaceAll('.', '\\.')}\\n([\\s\\S]*?)\`\`\``))
  assert.ok(m, `la guida non ha più il blocco ${file}`)
  return m[1]
}
const dir = mkdtempSync(join(tmpdir(), 'dadaguard-guida-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const modulo = async (nome, codice) => {
  const f = join(dir, nome)
  writeFileSync(f, codice)
  return import(pathToFileURL(f).href)
}

test('l’esempio della guida funziona, e rispetta il contratto che insegna', async () => {
  // Il file finto sta fuori dal repo: gli import diventano indirizzi completi.
  const codice = blocco('server/checks/retention.js')
    .replace(/from '(\.\.?\/[^']+)'/g, (_, p) => `from '${new URL(p, new URL('../server/checks/x.js', import.meta.url))}'`)
    .replace(/from '(@aws-sdk\/[^']+)'/g, (_, p) => `from '${import.meta.resolve(p)}'`)
  const check = await modulo('retention.mjs', codice)
  const contratto = (await modulo('contratto.mjs', `export default {${blocco('server/checks/contract.js')}}`)).default[check.key]
  const campioni = (await modulo('campioni.mjs', `export default {${blocco('test/campioniCheck.js')}}`)).default[check.key]
  const testi = (await modulo('testi.mjs', `export default {${blocco('server/i18n.js')}}`)).default
  const conforme = new Ajv({ allErrors: true, allowUnionTypes: true }).compile(JSON.parse(leggi('docs/schema/check-result.v1.json')))
  const ctx = { ...contesto({}, 'en') }
  const base = ctx.t
  ctx.t = (k, v = {}) => (k in testi ? testi[k].replace(/\{(\w+)\}/g, (_, x) => v[x]) : base(k, v))

  const visti = new Set()
  for (const c of campioni) {
    const finto = awsFinto(c.aws)
    const r = await check.run({ name: 'x', ...c.service }, ctx).finally(finto.ripristina)
    assert.deepEqual([...finto.azioni].filter((a) => !contratto.permissions.includes(a)), [])
    if (c.atteso.omesso) {
      assert.equal(r, null, c.nome)
      assert.ok(contratto.omission[c.atteso.omesso])
      continue
    }
    visti.add(r.status)
    assert.equal(r.status, c.atteso, c.nome)
    assert.ok(conforme(r), JSON.stringify(conforme.errors))
    assert.doesNotMatch(r.summary ?? r.reason, /^retention\.|undefined|AccessDenied/)
  }
  assert.deepEqual([...visti].sort(), [...contratto.statuses].sort())
  assert.ok(contratto.statuses.every((s) => STATUSES.includes(s)))
  assert.ok(contratto.permissions.every((a) => ACTIONS[a]))
})
