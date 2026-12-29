import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chiBuild, contaMostra, cosaEvento, filtraVoci, gruppiTempo, inOrdine, mostraDaIndirizzo, prefectComeCron, segniRiga, tacche, verdettoTempo, voceDaIndirizzo, vociCron, vociRilasci } from '../web/elencoTempo.js'
import { isByHand, isManualRestart } from '../web/deployKinds.js'

// Le righe di Tempo, Rilasci e Cron: che stato hanno, cosa dicono, e come si trovano da un indirizzo.
const NOW = Date.UTC(2026, 0, 10, 12, 0)
const min = (n) => NOW - n * 60_000
const build = (service, status, minutiFa, extra = {}) => ({ id: `${service}-${minutiFa}`, service, status, startedAt: new Date(min(minutiFa)).toISOString(), endedAt: new Date(min(minutiFa - 2)).toISOString(), durationMs: 120_000, trigger: 'auto', ...extra })
const rilasci = (builds, o = {}) => vociRilasci({ prod: { label: 'Production', builds } }, { now: NOW, ore: 24, ...o })
const cron = (nome, runs, extra = {}) => ({ key: `prod/${nome}`, name: nome, account: 'prod', accountLabel: 'Production', enabled: true, type: 'lambda', scheduleMinutes: 60, runs, ...extra })
const corsa = (outcome, minutiFa, extra = {}) => ({ id: `r${minutiFa}`, outcome, startedAt: min(minutiFa), endedAt: min(minutiFa) + 30_000, ...extra })
const crons = (lista, o = {}) => vociCron(lista, { now: NOW, ore: 24, avanti: 3, ...o })

test('un rilascio: decide l\'ultimo finito, e un guasto resta rosso mentre se ne prova un altro', () => {
  const [ripreso] = rilasci([build('api', 'FAILED', 60), build('api', 'SUCCEEDED', 10)])
  assert.equal(ripreso.livello, 'ok')
  const [rotto] = rilasci([build('web', 'FAILED', 60, { failPhase: 'BUILD' }), build('web', 'IN_PROGRESS', 1, { inProgress: true, endedAt: null })])
  assert.deepEqual([rotto.livello, rotto.inCorso, rotto.cosa], ['crit', true, 'deploys.failedIn'])
  assert.match(rotto.hint, /tl\.ancheInCorso/)
  const [esce] = rilasci([build('web', 'SUCCEEDED', 60), build('web', 'IN_PROGRESS', 1, { inProgress: true, endedAt: null })])
  assert.equal(esce.livello, 'info')
})

test('una riga ambra dice perche\': hotfix, azione respinta, porta rimasta aperta', () => {
  assert.deepEqual(rilasci([build('api', 'SUCCEEDED', 10, { trigger: 'hotfix' })]).map((v) => [v.livello, v.cosa]), [['warn', 'tl.hotfix']])
  assert.deepEqual(rilasci([build('api', 'FAILED', 10, { kind: 'restart', forcedBy: 'sam', actorKind: 'human' })]).map((v) => [v.livello, v.cosa]), [['warn', 'tl.respinta.restart']])
  const porta = (extra = []) => rilasci([build('sg-1', 'SUCCEEDED', 60, { kind: 'sg-open', porte: [5432] }), ...extra])
  assert.deepEqual(porta().map((v) => [v.tipo, v.livello]), [['porta', 'warn']])
  assert.equal(porta([build('sg-1', 'SUCCEEDED', 30, { kind: 'sg-close', porte: [5432] })])[0].livello, 'ok')
})

test('stesso nome in due account: due righe, e il filtro degli ambienti ne tiene una', () => {
  const dati = { prod: { builds: [build('api', 'FAILED', 5)] }, stg: { builds: [build('api', 'SUCCEEDED', 5)] } }
  assert.deepEqual(vociRilasci(dati, { now: NOW, ore: 24 }).map((v) => v.key).sort(), ['deploy|prod|api', 'deploy|stg|api'])
  assert.deepEqual(vociRilasci(dati, { now: NOW, ore: 24, conti: ['stg'] }).map((v) => v.livello), ['ok'])
  assert.equal(rilasci([build('api', 'FAILED', 25 * 60)]).length, 0, 'fuori dal periodo non si conta')
})

test('chi ha avviato un rilascio: «forzato da» solo per una persona', () => {
  const t = (k, v) => `${k}:${v?.who ?? ''}`
  assert.equal(chiBuild({ forcedBy: 'sam', actorKind: 'human' }, t), 'deploys.forcedBy:sam')
  assert.match(chiBuild({ forcedBy: 'pipeline', actorKind: 'ci' }, t), /^deploys\.byActor/)
  assert.equal(chiBuild({ trigger: 'auto' }, t), 'rilasci.dep.dallaCi:')
  assert.equal(isManualRestart({ kind: 'exec' }), true)
  assert.equal(isManualRestart({ kind: 'pages' }), false)
  assert.equal(isByHand({ trigger: 'hotfix' }), true)
  assert.equal(isByHand({ trigger: 'auto' }), false)
})

test('un cron: fallito, in corso dopo un guasto, spento, mai partito, non ancora atteso', () => {
  const righe = crons([
    cron('a', [corsa('failed', 5, { exitCode: 2 })]),
    cron('b', [corsa('running', 3, { running: true, endedAt: null }), corsa('failed', 60)]),
    cron('c', [], { enabled: false }),
    cron('d', []),
    cron('e', [], { corsaAttesa: false }),
    cron('f', [corsa('ok', 5), corsa('failed', 60)]),
  ])
  assert.deepEqual(righe.map((v) => v.livello), ['crit', 'crit', 'off', 'warn', 'ok', 'ok'])
  assert.deepEqual(righe.map((v) => v.cosa), ['tl.corsa.ultimaFallita', 'rilasci.cron.inCorsoDopoFallita', 'rilasci.cron.spento', 'rilasci.cron.nonPartito', 'rilasci.cron.nonAttesa', 'tl.corsa.ok'])
})

test('un cron col percorso del codice: si legge il nome, sotto c e quello delle altre pagine, e si cerca con tutti', () => {
  const [v] = crons([cron('schedule-x', [corsa('ok', 5)], { etichetta: 'dati/import/listino.py' })])
  assert.equal(v.titolo, 'listino.py')
  assert.match(v.sotto, / · schedule-x$/, 'il nome che ha in «Adesso» e in «Servizi»')
  assert.match(crons([cron('listino.py', [corsa('ok', 5)], { etichetta: 'dati/import/listino.py' })])[0].sotto, /dati\/import$/, 'stesso nome: si dice dove sta')
  assert.equal(filtraVoci([v], { q: 'dati/import/lis' }).length, 1)
  assert.equal(filtraVoci([v], { q: 'SCHEDULE' }).length, 1)
  assert.equal(filtraVoci([v], { q: 'altro' }).length, 0)
})

test('un cron riuscito col reaper guasto racconta il reaper', () => {
  const [v] = crons([cron('a', [corsa('ok', 5)], { reaper: { name: 'a-reaper', enabled: true, runs: [corsa('failed', 4)] } })])
  assert.deepEqual([v.livello, v.cosa, v.hint], ['crit', 'rilasci.cron.reaperGuasto', 'tl.corsa.ok'])
})

test('di chi gira spesso si leggono le ultime corse: prima di li\' e\' «non letto», non «non ha girato»', () => {
  const runs = [corsa('ok', 1), corsa('ok', 2), corsa('ok', 3)]
  assert.equal(crons([cron('a', runs)], { perCron: 3 })[0].lettaDa, min(3))
  assert.equal(crons([cron('a', runs)], { perCron: 6 })[0].lettaDa, null)
})

test('le corse dell\'orchestratore diventano cron, dalla piu\' recente', () => {
  const [c] = prefectComeCron({ runs: [{ cron: 'flusso', startedAt: 1, id: 'v' }, { cron: 'flusso', startedAt: 9, id: 'n' }] })
  assert.deepEqual([c.key, c.runs.map((r) => r.id)], ['prefect/flusso', ['n', 'v']])
  assert.deepEqual(prefectComeCron(null), [])
})

test('i gruppi: prima i falliti, e chi sta bene non spinge via niente', () => {
  const bene = Array.from({ length: 20 }, (_, i) => cron(`ok${i}`, [corsa('ok', i + 1)]))
  const voci = crons([...bene, cron('rotto', [corsa('failed', 300)])])
  const g = gruppiTempo(voci)
  assert.deepEqual(g.map((x) => [x.k, x.n, x.righe.length, x.altre]), [['crit', 1, 1, 0], ['ok', 20, 15, 5]])
  assert.equal(gruppiTempo(voci, { aperti: ['ok'] })[1].righe.length, 20)
  assert.deepEqual(contaMostra(voci), { tutto: 21, problemi: 1, corso: 0, mano: 0 })
})

test('dal piu\' recente: un evento per riga, coi reaper, e il filtro vale sull\'evento', () => {
  const voci = crons([cron('a', [corsa('ok', 5), corsa('failed', 60)], { reaper: { name: 'r', enabled: true, runs: [corsa('ok', 1)] } })])
  assert.deepEqual(inOrdine(voci, { mostra: 'tutto', da: min(1440) }).map((x) => [x.e.t, x.e.reaper]), [[min(1), true], [min(5), false], [min(60), false]])
  const soloMale = inOrdine(voci, { mostra: 'problemi', da: min(1440) })
  assert.deepEqual(soloMale.map((x) => cosaEvento(x.e).cosa), ['tl.corsa.fallita'])
})

test('i segni vicini diventano uno, del colore peggiore, e i prossimi stanno a parte', () => {
  const [v] = crons([cron('a', [corsa('ok', 61), corsa('failed', 62), corsa('ok', 600)], { nextRunAt: NOW + 3_600_000 })])
  const s = segniRiga(v, { da: min(1440), fino: NOW + 3 * 3_600_000 })
  assert.deepEqual(s.map((x) => [x.livello, x.n, x.futuro]), [['ok', 1, false], ['crit', 2, false], ['off', 1, true]])
  assert.equal(segniRiga(v, { da: min(30), fino: NOW }).length, 0)
})

test('le tacche: ogni quattro ore sulla giornata, a mezzanotte sulla settimana, tutte nel periodo', () => {
  const giorno = tacche({ da: min(1440), fino: NOW, ore: 24 })
  assert.ok(giorno.every((x) => new Date(x).getHours() % 4 === 0 && x >= min(1440) && x <= NOW))
  const settimana = tacche({ da: min(7 * 1440), fino: NOW, ore: 168 })
  assert.equal(settimana.length, 7)
  assert.ok(settimana.every((x) => new Date(x).getHours() === 0))
})

test('il verdetto: il rosso vince, e «niente» non e\' «tutto bene»', () => {
  const voci = crons([cron('a', [corsa('failed', 5)]), cron('d', [])])
  assert.deepEqual(verdettoTempo(voci, 'cron'), { livello: 'crit', forte: ['tl.v.cron.rotti', { n: 1 }], resto: ['tl.v.eDaGuardare', { n: 1 }] })
  assert.equal(verdettoTempo(voci.slice(1), 'cron').livello, 'warn')
  assert.equal(verdettoTempo([], 'deploy').livello, null)
  assert.equal(verdettoTempo(rilasci([build('api', 'SUCCEEDED', 5)]), 'deploy').livello, 'ok')
})

test('gli indirizzi di prima aprono la stessa riga e lo stesso filtro', () => {
  const voci = [...rilasci([build('api', 'FAILED', 5)]), ...crons([cron('job', [corsa('ok', 5)])])]
  const p = (s) => new URLSearchParams(s)
  assert.equal(voceDaIndirizzo(p('cron=prod/job'), voci), 'cron|prod/job')
  assert.equal(voceDaIndirizzo(p('service=api'), voci), 'deploy|prod|api')
  assert.equal(voceDaIndirizzo(p('service=api,web'), voci), null)
  assert.equal(voceDaIndirizzo(p('service=api'), [...voci, { nome: 'api', key: 'deploy|stg|api' }]), null, 'due righe: si filtrano, non se ne sceglie una a caso')
  for (const s of ['problems=1', 'status=failed', 'mostra=falliti', 'mostra=problemi']) assert.equal(mostraDaIndirizzo(p(s)), 'problemi')
  assert.equal(mostraDaIndirizzo(p('mostra=boh')), 'tutto')
})
