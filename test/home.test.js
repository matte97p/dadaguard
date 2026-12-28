import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { cambiatoPrima } from '../web/casi.js'
import { casiDellaHome } from '../web/home.js'
import { frasePorta, nomePorta } from '../web/porte.js'
import { serviziRotti } from '../web/rilasci.js'

// i18n.jsx non contiene JSX, ma node non carica l'estensione: si legge come modulo dal suo testo.
const { makeT } = await import(`data:text/javascript,${encodeURIComponent(readFileSync(new URL('../web/i18n.jsx', import.meta.url), 'utf8'))}`)

const conto = { key: 'prod', label: 'Production' }
const giu = (name, type = 'ecs') => ({ name, type, account: conto, overall: 'down', livello: 'crit', resourceId: name, cause: 'liveness', checks: { liveness: { livello: 'crit', summary: 'HTTP 503' } } })

test('le cose da sistemare: chi sviluppa ha le sue in fila e le altre contate a parte', () => {
  const dati = { services: [giu('shop-api'), giu('shop-db', 'rds')], t: makeT('it') }
  const dev = casiDellaHome({ ...dati, ruolo: 'dev' })
  const ops = casiDellaHome({ ...dati, ruolo: 'ops' })
  assert.equal(ops.gruppi.rotti.length, 2)
  assert.equal(ops.altrui.length, 0)
  assert.equal(dev.tutti.length, 2, 'nessuna cosa sparisce cambiando mestiere')
  assert.equal(dev.gruppi.rotti.length + dev.altrui.length, 2)
})

test('le cose da sistemare seguono il filtro degli ambienti e reggono le fonti che mancano', () => {
  const r = casiDellaHome({ services: [giu('shop-api')], accountFilter: ['altro'], t: makeT('it') })
  assert.deepEqual([r.tutti.length, r.gruppi.rotti.length], [0, 0])
})

test('i servizi rotti si contano sull\'ultimo deploy finito, non sulle build fallite', () => {
  const b = (service, status, startedAt, extra) => ({ accountKey: 'prod', service, status, startedAt, ...extra })
  const builds = [
    b('api', 'FAILED', '2026-01-01T10:00:00Z'),
    b('api', 'FAILED', '2026-01-01T11:00:00Z'),
    b('web', 'FAILED', '2026-01-01T10:00:00Z'),
    b('web', 'SUCCEEDED', '2026-01-01T12:00:00Z'),
    b('api', 'IN_PROGRESS', '2026-01-01T12:00:00Z', { inProgress: true }),
  ]
  assert.equal(serviziRotti(builds), 1)
  assert.equal(serviziRotti([]), 0)
})

test('il deploy fallito della scheda non compare fra le cose cambiate prima', () => {
  const caso = { nome: 'api', accountKey: 'prod', righe: [{ kind: 'deploy' }] }
  const ev = (etichetta, ts) => ({ key: `${etichetta}${ts}`, etichetta, ts, servizio: 'api', conti: ['prod'] })
  assert.deepEqual(cambiatoPrima({ caso, cambiamenti: [ev('fallito', 2), ev('rilascio', 1)] }).map((e) => e.etichetta), ['rilascio'])
})

test('una porta aperta si dice in parole, e un controllo senza frase resta com\'e\'', () => {
  const t = makeT('it')
  assert.equal(nomePorta('22', t), 'SSH, porta 22')
  assert.equal(nomePorta('all', t), 'da qualsiasi porta')
  assert.match(frasePorta({ codice: 'sgOpen', dati: { ports: '5432' }, detail: 'x' }, t), /Postgres, porta 5432/)
  assert.equal(frasePorta({ detail: 'testo del server' }, t), 'testo del server')
  assert.equal(frasePorta({ codice: 'nuovo', detail: 'testo del server' }, t), 'testo del server')
})

test('ogni controllo di sicurezza che il server manda ha la sua frase nelle due lingue', () => {
  const testo = readFileSync(new URL('../server/security.js', import.meta.url), 'utf8')
  const codici = new Set([...testo.matchAll(/codice: ([^,\n]+?)(?:,| \})/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1])))
  assert.ok(codici.size >= 10)
  for (const lang of ['it', 'en']) for (const c of codici) assert.notEqual(makeT(lang)(`porte.cosa.${c}`), `porte.cosa.${c}`, `${lang} ${c}`)
})
