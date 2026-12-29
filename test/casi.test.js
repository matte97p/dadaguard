import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cambiatoPrima, casiDi, casoDelServizio, chiNeSoffre, dividiCasi, FRASI, fraseSegnale, restoDellaFlotta, righeCambiamenti, vociDi } from '../web/casi.js'

// La home e' un elenco di cose da fare. Quello che si prova qui e' la promessa della pagina: una cosa e' una
// riga sola, niente sparisce, e la frase non dice piu' di quello che il controllo ha visto.

const LIVELLO = { up: 'ok', degraded: 'warn', down: 'crit' }
const svc = (name, overall = 'up', conto = 'prod', type = 'ecs', extra = {}) => ({ livello: LIVELLO[overall], name, type, overall, resourceId: `${type}/${name}`, account: { key: conto, label: conto }, ...extra })
const segnale = (nome, livello, extra = {}) => ({ id: `${extra.kind ?? 'service'}:${nome}`, kind: 'service', title: nome, nome, livello, accountKey: 'prod', accountLabel: 'prod', ...extra })

test('due segnali sullo stesso servizio sono una riga sola, col livello del peggiore', () => {
  const s = svc('orders-api', 'degraded')
  const casi = casiDi({ services: [s], righe: [segnale('orders-api', 'warn', { servizio: s }), segnale('orders-api', 'crit', { kind: 'deploy' }), segnale('orders-api', 'warn', { accountKey: 'staging' })] })
  assert.deepEqual(casi.map((c) => [c.accountKey, c.livello, c.righe.length]), [['prod', 'crit', 2], ['staging', 'warn', 1]])
  assert.equal(casoDelServizio(casi, s), casi[0])
  assert.equal(casoDelServizio(casi, svc('orders-api', 'up', 'staging', 'lambda')), null, 'un omonimo non eredita il guaio')
})

test('un segnale senza servizio trova il suo per nome, ma fra due omonimi non sceglie', () => {
  const righe = [segnale('export', 'crit', { kind: 'deploy' })]
  assert.equal(casiDi({ services: [svc('export')], righe })[0].servizio.name, 'export')
  assert.equal(casiDi({ services: [svc('export'), svc('export', 'up', 'prod', 'lambda')], righe })[0].servizio, null)
})

test('i gruppi: la spesa sta a parte, e niente si perde', () => {
  const righe = [segnale('api', 'crit'), segnale('worker', 'warn'), segnale('mensile', 'warn', { kind: 'budget' }), segnale('digest', 'info', { kind: 'cron', level: 'fixed' })]
  const casi = casiDi({ righe })
  const g = dividiCasi(casi)
  assert.deepEqual(Object.entries(g).map(([k, v]) => [k, v.map((c) => c.nome)]), [['rotti', ['api']], ['guardare', ['worker']], ['spesa', ['mensile']], ['rilasciati', ['digest']]])
  // Un costo che sale su un servizio AWS che si chiama come uno nostro non e' un guaio di quello nostro.
  assert.equal(casiDi({ services: [svc('mensile')], righe })[2].servizio, null)
})

test('il resto della flotta: spento o non letto non si conta fra quelli a posto', () => {
  const ambienti = [{ key: 'prod', label: 'Production', accounts: ['prod'] }, { key: 'staging', label: 'Staging', accounts: ['staging'] }, { key: 'vuoto', label: 'Vuoto', accounts: ['x'] }]
  const services = [svc('a'), svc('b', 'down'), { ...svc('c'), livello: 'off' }, { ...svc('d'), livello: undefined }, svc('e', 'up', 'staging')]
  assert.deepEqual(restoDellaFlotta({ ambienti, services }).map((a) => [a.key, a.ok, a.spenti]), [['prod', 1, 2], ['staging', 1, 0]])
  assert.deepEqual(restoDellaFlotta({ ambienti, services, accountFilter: ['staging'] }).map((a) => a.key), ['staging'])
  // Uno che sta fra le cose da guardare non si conta anche fra quelli a posto.
  const sano = services.find((s) => s.livello === 'ok' && s.account.key === 'prod')
  assert.equal(restoDellaFlotta({ ambienti, services, casi: [{ livello: 'warn', servizio: sano, righe: [] }] })[0].ok, 0)
})

test('cosa succede: prima il controllo colpevole, e lo stesso deploy fallito due volte e\' una voce sola', () => {
  const s = svc('web', 'down', 'prod', 'ecs', { cause: 'version', checks: { liveness: { livello: 'ok', summary: 'HTTP 200' }, version: { livello: 'crit', summary: 'v1 invece di v2' }, drift: { livello: 'warn', summary: '1 differenza' } } })
  const [caso] = casiDi({ services: [s], righe: [segnale('web', 'crit', { servizio: s, detail: 'x' }), segnale('web', 'crit', { kind: 'deploy', detail: 'exit 1' }), segnale('web', 'crit', { kind: 'deploy', detail: 'exit 1' })] })
  assert.deepEqual(vociDi(caso).map((v) => [v.frase, v.volte]), [['deployFallito', 2], ['versione', 1], ['terraform', 1]])
})

test('un cron fallito che ha anche il controllo rosso non si conta due volte', () => {
  const s = svc('digest', 'down', 'prod', 'ecs-scheduled', { cause: 'runtime', checks: { runtime: { livello: 'crit', summary: 'exit 1' } } })
  const [caso] = casiDi({ services: [s], righe: [segnale('digest', 'crit', { kind: 'cron', detail: 'fallito 1 volta' })] })
  assert.deepEqual(vociDi(caso).map((v) => [v.frase, v.volte]), [['cronFallito', 1]])
})

test('un guasto gia\' corretto lo racconta il rilascio, non il controllo ancora rosso', () => {
  const s = svc('digest', 'down', 'prod', 'ecs-scheduled', { cause: 'runtime', checks: { runtime: { livello: 'crit', summary: 'exit 1' } } })
  const [caso] = casiDi({ services: [s], righe: [segnale('digest', 'info', { servizio: s, level: 'fixed', detail: 'rilasciato' })] })
  assert.deepEqual(vociDi(caso).map((v) => v.frase), ['rilasciato'])
})

test('un segnale mai visto ha comunque una frase, e ogni frase esiste in tutte e due le lingue', () => {
  assert.equal(fraseSegnale({ kind: 'nuovo', livello: 'crit' }), 'rotto')
  assert.equal(fraseSegnale({ kind: 'nuovo', livello: 'warn' }), 'daGuardare')
  const testi = readFileSync(new URL('../web/i18n.jsx', import.meta.url), 'utf8')
  for (const f of FRASI) assert.equal(testi.split(`'frase.${f}':`).length - 1, 2, f)
})

test('chi ne soffre: senza dipendenze lette la risposta e\' null, non un elenco vuoto', () => {
  const services = [svc('lb'), svc('api'), svc('db')]
  assert.equal(chiNeSoffre(services[2], services, null), null)
  assert.deepEqual(chiNeSoffre(services[0], services, []), [])
  const edges = [{ source: 'prod::lb', target: 'prod::api', vias: ['lb'] }, { source: 'prod::api', target: 'prod::db', vias: ['env'] }]
  assert.deepEqual(chiNeSoffre(services[2], services, edges).map((v) => [v.nome, v.diretto]), [['api', true], ['lb', false]])
})

test('cosa e\' cambiato prima: solo quello che lo riguarda, e mai dopo il guaio', () => {
  const services = [svc('api', 'down'), svc('db'), svc('altro')]
  const edges = [{ source: 'prod::api', target: 'prod::db', vias: ['env'] }]
  const caso = { nome: 'api', accountKey: 'prod', servizio: services[0], righe: [{ kind: 'service', when: 1000 }] }
  const e = (servizio, ts, etichetta = 'rilascio') => ({ key: `${servizio}${ts}`, servizio, ts, etichetta, conti: ['prod'] })
  const prima = cambiatoPrima({ caso, services, edges, cambiamenti: [e('api', 1500), e('api', 1000, 'guasto'), e('db', 900), e('api', 800), e('altro', 700)] })
  assert.deepEqual(prima.map((x) => [x.servizio, x.ts, x.suo]), [['db', 900, false], ['api', 800, true]])
})

test('i cambiamenti: con lo storico le build finite non si contano due volte', () => {
  const build = [
    { id: '1', at: 10, esito: 'ok', service: 'api', accountKey: 'prod' },
    { id: '2', at: 20, esito: 'info', service: 'api', accountKey: 'prod' },
  ]
  const storico = { ambienti: { prod: { conti: ['prod'] } }, cronologia: [{ tipo: 'deploy', esito: 'ok', ts: 10, servizio: 'api', ambiente: 'prod' }] }
  assert.deepEqual(righeCambiamenti({ build, storico }).map((r) => r.etichetta), ['inCorso', 'rilascio'])
  assert.equal(righeCambiamenti({ build }).length, 2)
})

test('un cron fallito dice da quando, anche se lo racconta solo il controllo del servizio', () => {
  const s = { name: 'pulizia', type: 'ecs-scheduled', overall: 'down', livello: 'crit', cause: 'runtime', account: { key: 'p' }, checks: { runtime: { status: 'down', livello: 'crit', outcome: 'failed', summary: 'fallita', fallitaAt: 1000 } } }
  const caso = { servizio: s, righe: [{ kind: 'service', livello: 'crit', schedulato: true, detail: 'fallita' }] }
  assert.deepEqual(vociDi(caso).map((v) => [v.frase, v.when]), [['cronFallito', 1000]])
})
