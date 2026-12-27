import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffStates, snapshot, stateClass, serviceKey, conDettagliDa } from '../server/notify/diff.js'
import { slackMessage, envTag, messaggioAccessi, rigaRientrata } from '../server/notify/slack.js'
import { runOnce, watchConfig, giroAccessi, destinazionePrincipale } from '../server/notify/watch.js'
import { makeT } from '../server/i18n.js'
import { readFileSync } from 'node:fs'

// Il notificatore vive o muore su una cosa: mandare i messaggi GIUSTI. Un watchdog che grida per
// ogni sfarfallio si silenzia dopo due giorni, e uno che tace su un guasto non serve a niente.

// `extra` finisce dentro al check colpevole: serve ai campi che il check dichiara oltre al testo
// (oggi `provisional`), senza toccare le chiamate che quel campo non lo usano.
const svc = (name, account, overall, cause = null, detail = null, extra = {}) => ({
  name,
  account: { key: account.toLowerCase(), label: account },
  overall,
  cause,
  checks: cause ? { [cause]: { summary: detail, ...extra } } : {},
})
const stato = (servizi) => ({ services: servizi })
const conferma = { confirmations: 2 }

// Come sopra, ma con l'identità di RISORSA che il payload dello stato porta (`resourceId`): due
// risorse omonime nello stesso account si distinguono solo per quella.
const risorsa = (name, account, overall, resourceId, cause = null) => ({
  ...svc(name, account, overall, cause, cause ? 'dettaglio' : null),
  resourceId,
})

// --- il confine che conta ---
test('stateClass: problema, non-problema, e "non lo so"', () => {
  assert.equal(stateClass('down'), 'problem')
  assert.equal(stateClass('degraded'), 'problem')
  assert.equal(stateClass('up'), 'quiet')
  assert.equal(stateClass('idle'), 'quiet')
  assert.equal(stateClass('disabled'), 'quiet')
  assert.equal(stateClass('unknown'), 'unknown')
  assert.equal(stateClass(undefined), 'unknown')
})

// --- primo giro: prende nota, non annuncia ---
test('primo giro (o dopo un riavvio): nessuna notifica, solo la fotografia', () => {
  const now = snapshot([svc('cron-a', 'Production', 'down', 'runtime', 'nessuna esecuzione'), svc('api', 'Staging', 'up')])
  const { transitions, next } = diffStates(null, now, conferma)
  assert.deepEqual(transitions, [], 'un riavvio non deve rovesciare in chat lo stato del mondo')
  assert.equal(next.services['production/cron-a'].confirmed, 'down')
  assert.equal(next.services['staging/api'].confirmed, 'up')
})

test('servizio NUOVO in una flotta già nota: si prende nota senza annunciare', () => {
  const prev = stato({ 'staging/api': { confirmed: 'up' } })
  const now = snapshot([svc('api', 'Staging', 'up'), svc('nuovo', 'Staging', 'down', 'runtime')])
  const { transitions, next } = diffStates(prev, now, conferma)
  assert.deepEqual(transitions, [])
  assert.equal(next.services['staging/nuovo'].confirmed, 'down')
})

// --- debounce: una transizione conta solo se regge ---
test('debounce: un solo giro rosso NON notifica (throttle CloudWatch di 30s)', () => {
  const prev = stato({ 'staging/api': { confirmed: 'up' } })
  const { transitions, next } = diffStates(prev, snapshot([svc('api', 'Staging', 'down', 'runtime')]), conferma)
  assert.deepEqual(transitions, [])
  assert.deepEqual(next.services['staging/api'], { confirmed: 'up', pending: { overall: 'down', count: 1 } })
})

test('debounce: due giri rossi di fila notificano', () => {
  const prev = stato({ 'staging/api': { confirmed: 'up', pending: { overall: 'down', count: 1 } } })
  const { transitions, next } = diffStates(prev, snapshot([svc('api', 'Staging', 'down', 'runtime', 'p95 oltre il timeout')]), conferma)
  assert.equal(transitions.length, 1)
  assert.equal(transitions[0].kind, 'alert')
  assert.equal(transitions[0].from, 'up')
  assert.equal(transitions[0].to, 'down')
  assert.equal(transitions[0].detail, 'p95 oltre il timeout')
  assert.equal(next.services['staging/api'].confirmed, 'down')
  assert.equal(next.services['staging/api'].pending, null)
})

test('debounce: lo sfarfallio (giù, su, giù) non annuncia niente', () => {
  let s = stato({ 'staging/api': { confirmed: 'up' } })
  for (const overall of ['down', 'up', 'down', 'up']) {
    const r = diffStates(s, snapshot([svc('api', 'Staging', overall, 'runtime')]), conferma)
    assert.deepEqual(r.transitions, [], `sfarfallio su ${overall}`)
    s = r.next
  }
  assert.equal(s.services['staging/api'].confirmed, 'up')
})

// --- anti-ripetizione ---
test('un rosso che RESTA rosso non si ripete a ogni giro', () => {
  let s = stato({ 'production/cron': { confirmed: 'up', pending: { overall: 'down', count: 1 } } })
  const primo = diffStates(s, snapshot([svc('cron', 'Production', 'down', 'runtime')]), conferma)
  assert.equal(primo.transitions.length, 1, 'la prima volta si annuncia')
  s = primo.next
  for (let i = 0; i < 5; i++) {
    const r = diffStates(s, snapshot([svc('cron', 'Production', 'down', 'runtime')]), conferma)
    assert.deepEqual(r.transitions, [], 'e poi mai più, finché non cambia')
    s = r.next
  }
})

// `alerted: true` = l'allarme è stato davvero mandato (lo scrive watch.js dopo l'invio). È la
// precondizione del rientro: senza, il verde sarebbe orfano — vedi il test più sotto.
test('il ritorno alla normalità si annuncia (recovery)', () => {
  const prev = stato({ 'production/cron': { confirmed: 'down', alerted: true, pending: { overall: 'up', count: 1 } } })
  const { transitions } = diffStates(prev, snapshot([svc('cron', 'Production', 'up')]), conferma)
  assert.equal(transitions.length, 1)
  assert.equal(transitions[0].kind, 'recovery')
  assert.equal(transitions[0].to, 'up')
})

// --- cosa NON è un evento ---
test('up → idle non è un guasto (un modello Bedrock che nessuno chiama)', () => {
  const prev = stato({ 'production/claude': { confirmed: 'up', pending: { overall: 'idle', count: 1 } } })
  const { transitions, next } = diffStates(prev, snapshot([svc('claude', 'Production', 'idle')]), conferma)
  assert.deepEqual(transitions, [], 'quiet → quiet: nessuna notizia')
  assert.equal(next.services['production/claude'].confirmed, 'idle', 'ma lo stato noto si aggiorna')
})

test('up → unknown non notifica: "non lo so" è un problema del controllo, non del servizio', () => {
  const prev = stato({ 'staging/api': { confirmed: 'up', pending: { overall: 'unknown', count: 1 } } })
  const { transitions } = diffStates(prev, snapshot([svc('api', 'Staging', 'unknown')]), conferma)
  assert.deepEqual(transitions, [])
})

test('unknown → down senza uno stato noto prima: non si annuncia', () => {
  const prev = stato({ 'staging/api': { confirmed: 'unknown', pending: { overall: 'down', count: 1 } } })
  const { transitions } = diffStates(prev, snapshot([svc('api', 'Staging', 'down', 'runtime')]), conferma)
  assert.deepEqual(transitions, [], 'da "non lo so" non si può dire cosa è cambiato')
})

// Gioca una sequenza di letture, segnando gli allarmi come annunciati (è quello che fa `runOnce`).
const gioca = (partenza, letture) => {
  let prev = partenza
  const detti = []
  for (const s of letture) {
    const { transitions, next } = diffStates(prev, snapshot([s]), conferma)
    for (const tr of transitions) {
      detti.push(`${tr.kind}:${tr.from}→${tr.to}`)
      next.services[tr.key].alerted = tr.kind !== 'recovery'
    }
    prev = next
  }
  return { detti, voce: prev.services['staging/api'] }
}
const due = (s) => [s, s]
const api = (overall, cause = null, checks = null) => ({ ...svc('api', 'Staging', overall, cause), ...(checks ? { checks } : {}) })

test('up → unknown → down: il «non lo so» in mezzo non fa tacere il guasto', () => {
  const { detti } = gioca(stato({ 'staging/api': { confirmed: 'up' } }), [...due(api('unknown')), ...due(api('down', 'runtime'))])
  assert.deepEqual(detti, ['alert:up→down'])
})

test('down → unknown → up: il rientro arriva', () => {
  const aperto = stato({ 'staging/api': { confirmed: 'down', cause: 'runtime', alerted: true } })
  const { detti, voce } = gioca(aperto, [...due(api('unknown')), ...due(api('up'))])
  assert.deepEqual(detti, ['recovery:down→up'])
  assert.equal(voce.noto, undefined, 'la memoria serve solo finché lo stato è unknown')
})

test('down → unknown → down: lo stesso guasto non si annuncia due volte', () => {
  const aperto = stato({ 'staging/api': { confirmed: 'down', cause: 'runtime', alerted: true } })
  const { detti } = gioca(aperto, [...due(api('unknown')), ...due(api('down', 'runtime'))])
  assert.deepEqual(detti, [])
})

test('degraded → unknown → down: è un peggioramento e si dice', () => {
  const aperto = stato({ 'staging/api': { confirmed: 'degraded', cause: 'runtime', alerted: true } })
  const { detti } = gioca(aperto, [...due(api('unknown')), ...due(api('down', 'runtime'))])
  assert.deepEqual(detti, ['alert:degraded→down'])
})

test('un servizio nato unknown per un solo check cieco, ma con il runtime sano: il guasto si annuncia', () => {
  const cieco = api('unknown', null, { runtime: { status: 'up' }, security: { status: 'unknown' } })
  const { detti } = gioca(stato({ 'staging/altro': { confirmed: 'up' } }), [cieco, ...due(api('down', 'runtime'))])
  assert.deepEqual(detti, ['alert:up→down'])
})

test('uno stato salvato prima di questa memoria la recupera dai check che leggono', () => {
  const cieco = api('unknown', null, { runtime: { status: 'up' }, security: { status: 'unknown' } })
  const { detti } = gioca(stato({ 'staging/api': { confirmed: 'unknown' } }), [cieco, ...due(api('down', 'runtime'))])
  assert.deepEqual(detti, ['alert:up→down'])
})

test('nato tutto unknown: da «non lo so» non si può dire cosa è cambiato', () => {
  const cieco = api('unknown', null, { runtime: { status: 'unknown' } })
  const { detti } = gioca(stato({ 'staging/altro': { confirmed: 'up' } }), [cieco, ...due(api('down', 'runtime'))])
  assert.deepEqual(detti, [])
})

test('cron spento di proposito: down → disabled è un rientro, non un allarme', () => {
  const prev = stato({ 'staging/cron': { confirmed: 'down', alerted: true, pending: { overall: 'disabled', count: 1 } } })
  const { transitions } = diffStates(prev, snapshot([svc('cron', 'Staging', 'disabled')]), conferma)
  assert.equal(transitions[0].kind, 'recovery')
})

// --- il verde orfano: un rientro senza il rosso che lo precede ---
// Visto in produzione su Bedrock: rosso su claude-haiku alle 10:19, verde su claude-opus-5 alle 11:01,
// e per opus-5 nessun rosso era mai stato mandato. I modelli Bedrock sono AUTOSCOPERTI: compaiono nella
// watchlist appena qualcuno li chiama, e se alla prima apparizione hanno già un errore vengono
// registrati come rotti in silenzio (per design). Senza il gate, il loro rientro parla di un allarme
// che nessuno ha visto.
test('chiave nuova nata già rotta: quando rientra NON manda un verde orfano', () => {
  // giro 1: il modello compare per la prima volta, già degraded → si prende nota, niente allarme
  const primo = diffStates(stato({ 'production/api': { confirmed: 'up' } }), snapshot([svc('api', 'Production', 'up'), svc('claude-opus-5', 'Production', 'degraded', 'runtime')]), conferma)
  assert.deepEqual(primo.transitions, [], 'la comparsa non si annuncia')
  assert.equal(primo.next.services['production/claude-opus-5'].alerted, false)

  // giro 2 e 3: l'errore esce dalla finestra, il modello torna up (2 letture = confermato)
  let s = primo.next
  for (const giro of [1, 2]) {
    const r = diffStates(s, snapshot([svc('api', 'Production', 'up'), svc('claude-opus-5', 'Production', 'up')]), conferma)
    assert.deepEqual(r.transitions, [], `giro ${giro}: nessun "tornato OK" per un allarme mai mandato`)
    s = r.next
  }
  assert.equal(s.services['production/claude-opus-5'].confirmed, 'up', 'ma lo stato noto si aggiorna')
})

test('allarme taciuto dal routing: nemmeno il suo rientro parla', () => {
  // `alerted` assente = nessun invio è mai avvenuto per questa chiave
  const prev = stato({ 'production/cron': { confirmed: 'down', pending: { overall: 'up', count: 1 } } })
  const { transitions } = diffStates(prev, snapshot([svc('cron', 'Production', 'up')]), conferma)
  assert.deepEqual(transitions, [], 'simmetria: se non ho detto che si è rotto, non dico che è a posto')
})

// --- gli allarmi CloudWatch che hanno gia' il loro notifier (allarme → SNS → Lambda → Slack) ---
// Visto l'08/10/2026: `acme-production-alb-5xx` detto dal suo notifier alle 14:52 e richiuso alle
// 15:01, e alle 15:01 un nostro «1 allarme attivo» su un fatto gia' detto e gia' finito. La card resta
// gialla (`overall`), Slack guarda `perNotifica`, che status.js calcola senza i check gia' detti.
const conAllarme = (name, account, perNotifica, checks = {}) => ({
  ...svc(name, account, 'degraded', 'alarms'),
  ...(perNotifica ? { perNotifica } : {}),
  checks: { alarms: { summary: '1 allarme attivo: acme-production-alb-5xx', notificatoAltrove: true }, ...checks },
})
const tuttoDetto = { overall: 'up', cause: null }

test('allarme col suo notifier: la card e\' gialla ma Dadaguard non lo annuncia', () => {
  let s = stato({ 'production/backend': { confirmed: 'up' } })
  for (const giro of [1, 2, 3]) {
    const r = diffStates(s, snapshot([conAllarme('backend', 'Production', tuttoDetto)]), conferma)
    assert.deepEqual(r.transitions, [], `giro ${giro}: il notifier l'ha gia' detto`)
    s = r.next
  }
  assert.equal(s.services['production/backend'].confirmed, 'up')
})

test('rilascio con un allarme aperto da noi e ancora attivo: niente «tornato OK» finto', () => {
  // Prima del rilascio lo avevamo annunciato noi (stato su disco: rosso per `alarms`, annunciato).
  let s = stato({ 'production/backend': { confirmed: 'degraded', cause: 'alarms', alerted: true, route: 'main' } })
  for (const giro of [1, 2, 3]) {
    const r = diffStates(s, snapshot([conAllarme('backend', 'Production', tuttoDetto)]), conferma)
    assert.deepEqual(r.transitions, [], `giro ${giro}: l'allarme suona ancora, non e' rientrato`)
    s = r.next
  }
  assert.equal(s.services['production/backend'].alerted, true, 'resta aperto, con la sua destinazione')
  assert.equal(s.services['production/backend'].route, 'main')

  // Quando smette di suonare davvero, il rientro chiude il messaggio che avevamo mandato noi.
  let rientri = []
  for (const _ of [1, 2]) {
    const r = diffStates(s, snapshot([svc('backend', 'Production', 'up')]), conferma)
    rientri = rientri.concat(r.transitions)
    s = r.next
  }
  assert.equal(rientri.length, 1)
  assert.equal(rientri[0].kind, 'recovery')
})

test('rosso aperto per altro: rientra anche se resta acceso un allarme che ha gia\' il suo notifier', () => {
  // Il guasto annunciato era il servizio che non rispondeva: e' quello che si chiude, e l'allarme
  // rimasto lo sta gia' dicendo chi deve.
  let s = stato({ 'production/backend': { confirmed: 'down', cause: 'liveness', alerted: true, route: 'main' } })
  let tr = []
  for (const _ of [1, 2]) {
    const r = diffStates(s, snapshot([conAllarme('backend', 'Production', tuttoDetto)]), conferma)
    tr = tr.concat(r.transitions)
    s = r.next
  }
  assert.equal(tr.length, 1)
  assert.equal(tr[0].kind, 'recovery')
})

test('rosso per allarmi mai annunciato: diventato «gia\' detto», nessun rientro orfano', () => {
  let s = stato({ 'production/backend': { confirmed: 'degraded', cause: 'alarms', alerted: false } })
  for (const _ of [1, 2]) {
    const r = diffStates(s, snapshot([conAllarme('backend', 'Production', tuttoDetto)]), conferma)
    assert.deepEqual(r.transitions, [])
    s = r.next
  }
})

test('snapshot: causa e frase vengono dal semaforo per Slack, non da quello della card', () => {
  const s = conAllarme('backend', 'Production', { overall: 'degraded', cause: 'drift' }, { drift: { summary: '2 risorse fuori da Terraform' } })
  const obs = snapshot([s])['production/backend']
  assert.equal(obs.overall, 'degraded')
  assert.equal(obs.cause, 'drift')
  assert.equal(obs.detail, '2 risorse fuori da Terraform')
  assert.equal(obs.overallReale, 'degraded')
  assert.equal(snapshot([svc('api', 'Production', 'up')])['production/api'].overallReale, null, 'senza perNotifica non serve')
})

// --- le due gravità dentro al rosso (regola 5) --------------------------------------------------
test('il flag alerted sopravvive a un alleggerimento (down → degraded → up)', () => {
  // Regressione: `down → degraded` NON chiude l'allarme, passa solo dal ramo che riscrive lo stato.
  // Se lì si perdesse `alerted`, il rientro VERO verrebbe soppresso e resteremmo con un rosso appeso.
  let s = stato({ 'production/api': { confirmed: 'down', alerted: true, route: 'main', pending: { overall: 'degraded', count: 1 } } })
  const dentro = diffStates(s, snapshot([svc('api', 'Production', 'degraded', 'runtime')]), conferma)
  assert.equal(dentro.transitions.length, 1, 'scendere di gravità è una notizia')
  assert.equal(dentro.transitions[0].kind, 'improvement', 'ma non è un rientro: siamo ancora nel rosso')
  assert.equal(dentro.next.services['production/api'].alerted, true, 'il flag resta')
  assert.equal(dentro.next.services['production/api'].route, 'main', 'e anche la destinazione')

  s = dentro.next
  s.services['production/api'].pending = { overall: 'up', count: 1 }
  const rientro = diffStates(s, snapshot([svc('api', 'Production', 'up')]), conferma)
  assert.equal(rientro.transitions.length, 1, 'il rientro vero si annuncia')
  assert.equal(rientro.transitions[0].kind, 'recovery')
})

test('peggiorare dentro al rosso (degraded → down) è un allarme, non un aggiornamento muto', () => {
  // Prima passava in silenzio: chi aveva letto l'avviso non sapeva che nel frattempo era diventato
  // un guasto conclamato, e la differenza fra "da guardare" e "sta succedendo adesso" si perdeva.
  const s = stato({ 'production/api': { confirmed: 'degraded', alerted: true, route: 'main', pending: { overall: 'down', count: 1 } } })
  const { transitions } = diffStates(s, snapshot([svc('api', 'Production', 'down', 'runtime')]), conferma)
  assert.equal(transitions.length, 1)
  assert.equal(transitions[0].kind, 'alert', 'stessa sirena di un rosso nuovo')
})

test('alleggerimento di un allarme mai annunciato: silenzio, come per il rientro orfano', () => {
  const s = stato({ 'production/api': { confirmed: 'down', pending: { overall: 'degraded', count: 1 } } })
  const { transitions } = diffStates(s, snapshot([svc('api', 'Production', 'degraded', 'runtime')]), conferma)
  assert.deepEqual(transitions, [], 'non si alleggerisce in chat un allarme che in chat non c-è mai stato')
})

test('messaggio: un alleggerimento si legge come tale, e non chiama il canale', () => {
  const msg = slackMessage([{ kind: 'improvement', name: 'claude-opus-5', account: 'Production', to: 'degraded', from: 'down', detail: 'probabile rientro' }], { t: makeT('it') })
  assert.ok(!msg.text.includes('<!channel>'), 'il canale non si tagga')
  assert.ok(msg.text.includes('IN RIENTRO'), 'e si distingue da un ATTENZIONE appena aperto')
})

test('servizio spartito: se non lo vedo più, non è un guasto', () => {
  const prev = stato({ 'staging/vecchio': { confirmed: 'up' }, 'staging/api': { confirmed: 'up' } })
  const { transitions, next } = diffStates(prev, snapshot([svc('api', 'Staging', 'up')]), conferma)
  assert.deepEqual(transitions, [])
  assert.ok(!('staging/vecchio' in next.services), 'ed esce dallo stato senza rumore')
})

test('serviceKey distingue lo stesso nome in due account (backend esiste in staging E prod)', () => {
  assert.notEqual(serviceKey(svc('backend', 'Staging', 'up')), serviceKey(svc('backend', 'Production', 'up')))
})

// --- il messaggio ---
// La forma è quella dello standard (`docs/runbooks/standard-messaggi-slack.md` in aws-management):
// emoji del canale, nome in backtick, ambiente in MAIUSCOLO tra quadre, esito a parole, dettaglio
// dopo "—", fatti separati da "·". Questi test la inchiodano: un terzo dialetto costringerebbe a
// imparare due grammatiche.
test('messaggio: la grammatica di casa (emoji del canale, backtick, [AMBIENTE], due punti e dettaglio)', () => {
  const t = (k) => ({ 'notify.status.down': 'GIÙ', 'notify.cause.runtime': 'esecuzione', 'notify.open': 'stato su Dadaguard' })[k] ?? k
  const { text } = slackMessage(
    [{ kind: 'alert', name: 'cron-refresh-bi-mvs', account: 'Production', to: 'down', cause: 'runtime', detail: 'mai partito' }],
    { url: 'https://dadaguard.example', t },
  )
  assert.match(text, /🚨/, "l'emoji dell'allarme acceso su #tech-devops-alert")
  assert.match(text, /`cron-refresh-bi-mvs`/, 'il soggetto in backtick')
  assert.match(text, /\[PROD\]/, "l'ambiente in maiuscolo tra quadre")
  assert.match(text, /GIÙ · esecuzione: mai partito/, 'esito · causa: dettaglio, sulla stessa riga')
  assert.match(text, / · <https:\/\/dadaguard\.example\|stato su Dadaguard>$/, 'il link chiude la riga come nei deploy')
  assert.ok(!text.includes('🔴'), 'il 🔴 è del canale dei rilasci, dove vuol dire deploy fallito')
  assert.ok(!text.includes('\n> '), 'niente citazione a capo')
  assert.doesNotMatch(text, /\u2014/, 'niente trattino lungo: il dettaglio lo aprono i due punti')
})

test('envTag: PROD e STAGING come li scrivono cron e deploy', () => {
  assert.equal(envTag('production'), ' [PROD]')
  assert.equal(envTag('Production'), ' [PROD]')
  assert.equal(envTag('staging'), ' [STAGING]')
  assert.equal(envTag('security'), ' [SECURITY]') // gli altri: la propria chiave, in maiuscolo
  assert.equal(envTag(''), '')
  assert.equal(envTag(undefined), '')
})

test('messaggio: cosa, dove, perché, e il link per continuare', () => {
  const t = (k) => ({ 'notify.status.down': 'GIÙ', 'notify.cause.runtime': 'esecuzione', 'notify.open': 'Apri Dadaguard' })[k] ?? k
  const { text } = slackMessage(
    [{ kind: 'alert', name: 'cron-refresh-bi-mvs', account: 'Production', from: 'up', to: 'down', cause: 'runtime', detail: '⚠ ultima esecuzione FALLITA' }],
    { url: 'https://dadaguard.example', t },
  )
  assert.match(text, /cron-refresh-bi-mvs/)
  assert.match(text, /\[PROD\]/) // l'ambiente si scrive come nei cron e nei deploy
  assert.match(text, /GIÙ/)
  assert.match(text, /esecuzione/)
  assert.match(text, /ultima esecuzione FALLITA/)
  assert.match(text, /dadaguard\.example/)
  assert.ok(!text.includes('<!channel>'), 'il canale non si tagga, nemmeno per un guasto in produzione')
})

// --- allarme PROVVISORIO: si annuncia, non chiama ----------------------------------------------
// Uno sforamento visto dalla sola finestra corta porta già scritto «non è ancora una finestra da 60m»:
// chiamare il canale contraddice la frase che il messaggio stesso trasporta. Il caso vero, dal vivo:
// tre 503 in un quarto d'ora scarico, che sull'ora non sono niente e si richiudono da soli.
test('il flag `provisional` del check colpevole arriva fino alla transizione', () => {
  const prev = stato({ 'production/claude-opus-5': { confirmed: 'up', pending: { overall: 'degraded', count: 1 } } })
  const now = snapshot([
    svc('claude-opus-5', 'Production', 'degraded', 'runtime', 'sopra soglia solo negli ultimi 15m', { provisional: true }),
  ])
  const { transitions } = diffStates(prev, now, conferma)
  assert.equal(transitions.length, 1)
  assert.equal(transitions[0].kind, 'alert', 'resta un allarme: cambia la sirena, non lo stato né l instradamento')
  assert.equal(transitions[0].provisional, true)
})

test('un allarme che il check non dichiara provvisorio non lo diventa per conto suo', () => {
  const prev = stato({ 'production/api': { confirmed: 'up', pending: { overall: 'down', count: 1 } } })
  const { transitions } = diffStates(prev, snapshot([svc('api', 'Production', 'down', 'runtime', 'giù')]), conferma)
  assert.equal(transitions[0].provisional, false, 'il default è la sirena: tacere si chiede, non si eredita')
})

test('messaggio: un allarme provvisorio in produzione arriva, ma non chiama il canale', () => {
  const { text } = slackMessage(
    [
      {
        kind: 'alert',
        name: 'claude-opus-5',
        account: 'Production',
        from: 'up',
        to: 'degraded',
        cause: 'runtime',
        detail: '3 err. server (5xx) · sopra soglia solo negli ultimi 15m: non è ancora una finestra da 60m',
        provisional: true,
      },
    ],
    { t: makeT('it') },
  )
  assert.ok(!text.includes('<!channel>'), 'non si strappa nessuno dal lavoro per uno sforamento non confermato')
  assert.match(text, /⚠️/, 'ma il messaggio arriva lo stesso, col suo pallino')
  assert.match(text, /claude-opus-5/)
  assert.match(text, /non è ancora una finestra da 60m/, 'e porta la frase che dice perché è provvisorio')
})

test('messaggio: la conferma dalla finestra lunga (degraded → down) si annuncia, e non tagga', () => {
  // La salita resta la notizia, e va detta: quello che non fa più è strappare tutti dal lavoro.
  const { text } = slackMessage(
    [{ kind: 'alert', name: 'claude-opus-5', account: 'Production', from: 'degraded', to: 'down', cause: 'runtime' }],
    { t: makeT('it') },
  )
  assert.match(text, /🚨/)
  assert.ok(!text.includes('<!channel>'))
})

test('messaggio: uno sforamento provvisorio lo DICE, in coda alla riga', () => {
  // Prima quel flag serviva solo a non mettere il `<!channel>`: tolto il tag, senza questa nota
  // sarebbe rimasto un dato calcolato, propagato e provato che nessuno legge.
  const { text } = slackMessage(
    [{ kind: 'alert', name: 'claude-opus-5', account: 'Production', to: 'degraded', cause: 'runtime', provisional: true }],
    { t: makeT('it') },
  )
  assert.match(text, /non ancora confermato dalla finestra lunga$/)
  const { text: certo } = slackMessage(
    [{ kind: 'alert', name: 'claude-opus-5', account: 'Production', to: 'degraded', cause: 'runtime' }],
    { t: makeT('it') },
  )
  assert.ok(!certo.includes('non ancora confermato'), 'un allarme confermato non porta la nota')
})

test('messaggio: nessuna riga tagga il canale, in nessun ambiente e per nessuna gravità', () => {
  // Il difetto che questo test impedisce è il ritorno del tag su un ramo solo: prima ce n'era uno
  // (produzione, allarme confermato), e da lì si era ricreato il canale che nessuno guarda più.
  const t = (k) => k
  const stg = slackMessage([{ kind: 'alert', name: 'api', account: 'Staging', to: 'down', cause: 'runtime' }], { t })
  const prd = slackMessage([{ kind: 'alert', name: 'api', account: 'Production', to: 'down', cause: 'runtime' }], { t })
  const ok = slackMessage([{ kind: 'recovery', name: 'cron', account: 'Production', to: 'up' }], { t })
  for (const [dove, msg] of [['staging', stg], ['produzione', prd], ['rientro', ok]]) {
    for (const marchio of ['<!channel>', '<!here>', '<@']) {
      assert.ok(!msg.text.includes(marchio), `${dove}: tagga il canale con ${marchio}`)
    }
  }
  assert.match(ok.text, /✅/)
})

// --- il giro completo, con le dipendenze finte ---
test('runOnce: se Slack fallisce lo stato NON si salva (la transizione si riprova)', async () => {
  const prev = stato({ 'production/cron': { confirmed: 'up', pending: { overall: 'down', count: 1 } } })
  let salvato = null
  const res = await runOnce(
    { ...watchConfig({}), webhook: 'https://hooks.example/x', confirmations: 2 },
    {
      getStatus: async () => ({ services: [svc('cron', 'Production', 'down', 'runtime', 'giù')] }),
      loadState: async () => prev,
      saveState: async (_f, s) => {
        salvato = s
      },
      postSlack: async () => false, // Slack irraggiungibile
    },
  )
  assert.equal(res.transitions.length, 1)
  assert.equal(res.sent, false)
  assert.equal(salvato, null, 'senza salvare, al giro dopo si riprova')
})

test('runOnce: senza webhook non manda niente ma tiene lo stato aggiornato', async () => {
  let salvato = null
  const res = await runOnce(
    { ...watchConfig({}), webhook: null, confirmations: 1 },
    {
      getStatus: async () => ({ services: [svc('api', 'Staging', 'down', 'runtime', 'giù')] }),
      loadState: async () => stato({ 'staging/api': { confirmed: 'up' } }),
      saveState: async (_f, s) => {
        salvato = s
      },
      postSlack: async () => {
        throw new Error('non deve essere chiamato')
      },
    },
  )
  assert.equal(res.transitions.length, 1)
  assert.equal(salvato.services['staging/api'].confirmed, 'down')
})

test('watchConfig: valori di default sensati e limiti minimi', () => {
  const d = watchConfig({})
  assert.equal(d.intervalMs, 300_000)
  assert.equal(d.confirmations, 2)
  assert.equal(d.webhook, null)
  // Slack in inglese di default (23/10/2026); `DADAGUARD_LANG=it` per tornare all'italiano.
  assert.equal(d.lang, 'en')
  assert.equal(watchConfig({ DADAGUARD_LANG: 'it' }).lang, 'it')
  // un intervallo assurdo non deve martellare AWS ogni secondo
  assert.equal(watchConfig({ DADAGUARD_WATCH_INTERVAL: '1' }).intervalMs, 30_000)
  assert.equal(watchConfig({ DADAGUARD_WATCH_CONFIRM: '0' }).confirmations, 2)
})

// --- INSTRADAMENTO: cosa si manda, dove, e cosa NON si manda -------------------------------------
// La regola parte da cosa parla già: un cron il pacchetto cron condiviso che crasha lo scrive da sé (con la query e il
// privilegio, meglio di quanto potrebbe dirlo Dadaguard). Ridirlo è duplicare, e due canali che
// dicono la stessa cosa insegnano a ignorarli entrambi. Resta il buco che nessuno può coprire
// dall'interno: il job che NON è mai partito.
import { routeOf, splitByRoute } from '../server/notify/route.js'

const tr = (over) => ({ kind: 'alert', key: 'prod/x', name: 'x', account: 'Production', from: 'up', to: 'down', ...over })

test('instradamento: un cron CADUTO non si manda (lo scrive già il job)', () => {
  assert.equal(routeOf(tr({ type: 'lambda', outcome: 'failed' })), null)
  assert.equal(routeOf(tr({ type: 'ecs-scheduled', outcome: 'failed' })), null)
})

test('instradamento: un cron MAI PARTITO va nel canale dei cron (nessuno può dirlo dall’interno)', () => {
  assert.equal(routeOf(tr({ type: 'lambda', outcome: 'missed' })), 'cron')
  assert.equal(routeOf(tr({ type: 'ecs-scheduled', outcome: 'missed' })), 'cron')
})

test('instradamento: tutto ciò che non è un cron va nella destinazione principale', () => {
  assert.equal(routeOf(tr({ type: 'ecs' })), 'main') // task a 0/N, secret mancante, drift…
  assert.equal(routeOf(tr({ type: 'rds' })), 'main') // backup vecchio
  assert.equal(routeOf(tr({ type: 'bedrock' })), 'main') // 5xx / throttle
  assert.equal(routeOf(tr({ type: 'cloudflare-worker' })), 'main') // errori a runtime
  assert.equal(routeOf(tr({ type: 'acm' })), 'main') // certificato in scadenza
})

test('instradamento: una lambda ON-DEMAND non è un cron (nessun outcome) → principale', () => {
  assert.equal(routeOf(tr({ type: 'lambda', outcome: null })), 'main')
})

test('instradamento: si può riaccendere il cron caduto se lo si vuole comunque', () => {
  assert.equal(routeOf(tr({ type: 'lambda', outcome: 'failed' }), { notifyCronFailed: true }), 'main')
})

test('instradamento: il RIENTRO torna dove l’allarme è stato aperto', () => {
  const rientro = { kind: 'recovery', key: 'prod/cron', name: 'cron', to: 'up', type: 'lambda', outcome: 'ok' }
  const g = splitByRoute([rientro], { routeMemory: { 'prod/cron': 'cron' } })
  assert.deepEqual(g.cron, [rientro], 'chiude il ciclo nel canale dove era stato aperto')
  assert.deepEqual(g.main, [])
})

test('instradamento: senza memoria il rientro segue la regola normale', () => {
  const rientro = { kind: 'recovery', key: 'stg/api', name: 'api', to: 'up', type: 'ecs' }
  const g = splitByRoute([rientro], { routeMemory: {} })
  assert.deepEqual(g.main, [rientro])
})

test('instradamento: divide un giro misto e dice cosa ha taciuto', () => {
  const g = splitByRoute([
    tr({ key: 'p/cron-caduto', type: 'lambda', outcome: 'failed' }),
    tr({ key: 'p/cron-fermo', type: 'ecs-scheduled', outcome: 'missed' }),
    tr({ key: 's/chat', type: 'ecs' }),
  ])
  assert.deepEqual(g.cron.map((x) => x.key), ['p/cron-fermo'])
  assert.deepEqual(g.main.map((x) => x.key), ['s/chat'])
  assert.deepEqual(g.skipped.map((x) => x.key), ['p/cron-caduto'])
})

test('runOnce: il cron mai partito va al webhook dei cron, il resto al principale', async () => {
  const inviati = []
  const svcCron = { name: 'cron', account: { key: 'prod', label: 'Production' }, overall: 'down', cause: 'runtime', type: 'lambda', checks: { runtime: { summary: 'mai partita', outcome: 'missed' } } }
  const svcEcs = { name: 'chat', account: { key: 'stg', label: 'Staging' }, overall: 'down', cause: 'secrets', type: 'ecs', checks: { secrets: { summary: '1 secret mancante' } } }
  await runOnce(
    { ...watchConfig({}), webhook: 'https://hook/main', webhookCron: 'https://hook/cron', confirmations: 1 },
    {
      getStatus: async () => ({ services: [svcCron, svcEcs] }),
      loadState: async () => ({ services: { 'prod/cron': { confirmed: 'up' }, 'stg/chat': { confirmed: 'up' } } }),
      saveState: async () => {},
      postSlack: async (hook, payload) => {
        inviati.push({ hook, testo: payload.text })
        return true
      },
    },
  )
  assert.equal(inviati.length, 2, 'due destinazioni, due messaggi')
  const cron = inviati.find((x) => x.hook.endsWith('/cron'))
  const main = inviati.find((x) => x.hook.endsWith('/main'))
  assert.match(cron.testo, /cron/)
  assert.match(main.testo, /chat/)
  assert.ok(!main.testo.includes('mai partita'), 'niente mescolanza fra le due destinazioni')
})

test('runOnce: senza webhook dedicato, il cron mai partito finisce nel principale', async () => {
  const inviati = []
  const svc = { name: 'cron', account: { key: 'prod', label: 'Production' }, overall: 'down', cause: 'runtime', type: 'ecs-scheduled', checks: { runtime: { summary: 'mai partita', outcome: 'missed' } } }
  await runOnce(
    { ...watchConfig({}), webhook: 'https://hook/main', webhookCron: null, confirmations: 1 },
    {
      getStatus: async () => ({ services: [svc] }),
      loadState: async () => ({ services: { 'prod/cron': { confirmed: 'up' } } }),
      saveState: async () => {},
      postSlack: async (hook, payload) => inviati.push({ hook, testo: payload.text }) && true,
    },
  )
  assert.equal(inviati.length, 1)
  assert.match(inviati[0].hook, /\/main$/, 'meglio nel posto sbagliato che in nessun posto')
})


// --- identità: omonimi nello stesso account ---
// Il difetto era nello snapshot, non nel confronto: `out[chiave] = …` per due risorse omonime dello
// stesso account teneva solo l'ultima letta, e il guasto dell'altra non veniva confrontato con
// niente. In un watchdog è il modo peggiore di sbagliare: non un messaggio brutto, nessun messaggio.
test('snapshot: due risorse omonime nello stesso account restano DUE voci', () => {
  const now = snapshot([
    risorsa('gateway', 'Security', 'down', 'security|ecs|||gateway', 'runtime'),
    risorsa('gateway', 'Security', 'up', 'security|alb|||||arn:aws:elb:gateway'),
  ])
  assert.equal(Object.keys(now).length, 2, 'la ECS e il suo ALB non sono la stessa riga')
  assert.equal(now['security/security|ecs|||gateway'].overall, 'down')
  assert.equal(now['security/security|alb|||||arn:aws:elb:gateway'].overall, 'up')
})

test('il guasto di una risorsa omonima si annuncia (prima lo copriva quella sana)', () => {
  const su = risorsa('gateway', 'Security', 'up', 'security|alb|||||arn:aws:elb:gateway')
  const ecsSu = risorsa('gateway', 'Security', 'up', 'security|ecs|||gateway')
  let s = diffStates(null, snapshot([ecsSu, su]), conferma).next
  // la ECS va giù e ci resta: due letture di fila, come vuole il debounce
  for (let i = 0; i < 2; i++) {
    const r = diffStates(s, snapshot([risorsa('gateway', 'Security', 'down', 'security|ecs|||gateway', 'runtime'), su]), conferma)
    s = r.next
    if (i === 1) {
      assert.equal(r.transitions.length, 1)
      assert.equal(r.transitions[0].kind, 'alert')
      assert.equal(r.transitions[0].to, 'down')
    }
  }
})

// --- migrazione della chiave: gli allarmi già aperti non diventano muti ---
test('la memoria di un allarme aperto sopravvive al cambio di forma della chiave', () => {
  // Stato scritto dai giri PRECEDENTI, con la chiave vecchia account/nome e un allarme annunciato.
  const prev = stato({ 'production/api': { confirmed: 'down', cause: 'runtime', alerted: true, route: 'main' } })
  const ora = risorsa('api', 'Production', 'up', 'production|ecs|||api')
  let s = prev
  let ultimo
  for (let i = 0; i < 2; i++) {
    ultimo = diffStates(s, snapshot([ora]), conferma)
    s = ultimo.next
  }
  assert.equal(ultimo.transitions.length, 1, 'il rientro va annunciato, non scartato come orfano')
  assert.equal(ultimo.transitions[0].kind, 'recovery')
  assert.equal(ultimo.transitions[0].key, 'production/production|ecs|||api')
})

test('la memoria vecchia se la prende UNA sola delle omonime, non tutte', () => {
  const prev = stato({ 'security/gateway': { confirmed: 'down', cause: 'runtime', alerted: true } })
  const now = snapshot([
    risorsa('gateway', 'Security', 'up', 'security|ecs|||gateway'),
    risorsa('gateway', 'Security', 'up', 'security|alb|||||arn:aws:elb:gateway'),
  ])
  const { next } = diffStates(prev, now, conferma)
  const conMemoria = Object.values(next.services).filter((v) => v.alerted === true)
  assert.equal(conMemoria.length, 1, 'un allarme aperto era uno: non si duplica in due rientri')
})

test('serviceKey: senza resourceId resta la chiave vecchia (servizi dichiarati a mano)', () => {
  assert.equal(serviceKey(svc('api', 'Staging', 'up')), 'staging/api')
  assert.equal(serviceKey(risorsa('api', 'Staging', 'up', 'staging|ecs|||api')), 'staging/staging|ecs|||api')
})

// ⚠️ Il giro del watchdog costa quanto quello della dashboard (fra 7,6 e 28,2 secondi, misurati sul
// servizio vero) e finiva solo in un confronto con lo stato precedente: se non lo regala alla cache
// che serve le pagine, quel lavoro non lo vede nessuno e chi apre paga un giro suo.
// La lingua dei messaggi non sposta la chiave: il giro resta quello della dashboard (`it`), altrimenti
// il watchdog in inglese accenderebbe un secondo giro completo ogni 300 secondi (23/10/2026).
test('runOnce: lo stato appena calcolato finisce nella cache che serve le pagine, con la chiave della dashboard', async () => {
  const pubblicati = []
  const chiesti = []
  const stat = { services: [svc('cron', 'Production', 'up')] }
  await runOnce(
    { ...watchConfig({}), webhook: 'https://hooks.example/x', lang: 'en' },
    {
      getStatus: async (lang) => (chiesti.push(lang), stat),
      loadState: async () => null,
      saveState: async () => {},
      postSlack: async () => true,
      publishStatus: (lang, payload) => pubblicati.push([lang, payload]),
    },
  )
  assert.deepEqual(chiesti, ['it'], 'il giro si legge con la chiave della dashboard')
  assert.deepEqual(pubblicati, [['it', stat]])
})

// Il dettaglio lo scrivono i check nella lingua del giro: con i messaggi in un'altra lingua si rilegge
// da un giro in quella lingua, ma solo quando c'e' una transizione da scrivere.
test('runOnce: il dettaglio esce nella lingua dei messaggi, riletto solo quando c\'e\' una transizione', async () => {
  const chiesti = []
  const inviati = []
  const ticket = []
  const giri = {
    it: { services: [svc('cron', 'Production', 'down', 'runtime', 'giù da 3 letture')] },
    en: { services: [svc('cron', 'Production', 'down', 'runtime', 'down for 3 reads')] },
  }
  let salvato = null
  const res = await runOnce(
    { ...watchConfig({}), webhook: 'https://hooks.example/x', confirmations: 2, lang: 'en' },
    {
      getStatus: async (lang) => (chiesti.push(lang), giri[lang]),
      publishStatus: () => {},
      loadState: async () => stato({ 'production/cron': { confirmed: 'up', pending: { overall: 'down', count: 1 } } }),
      saveState: async (_f, s) => {
        salvato = s
      },
      postSlack: async (_hook, payload) => (inviati.push(payload.text), true),
      giroTicket: async (_cfg, _stato, ora) => (ticket.push(ora['production/cron'].detail), { spento: true }),
    },
  )
  assert.deepEqual(chiesti, ['it', 'en'], 'il giro in inglese parte dopo, e solo perche\' c\'e\' una transizione')
  assert.equal(res.transitions[0].detail, 'down for 3 reads')
  assert.match(inviati[0], /down for 3 reads/)
  assert.ok(!inviati[0].includes('giù da 3 letture'))
  assert.deepEqual(ticket, ['down for 3 reads'], 'il ticket legge lo stesso dettaglio di Slack')
  assert.equal(salvato.services['production/cron'].confirmed, 'down', 'lo stato salvato non cambia')
})

test('runOnce: se il giro nella lingua dei messaggi fallisce, il messaggio parte col dettaglio del giro', async () => {
  const inviati = []
  await runOnce(
    { ...watchConfig({}), webhook: 'https://hooks.example/x', confirmations: 2, lang: 'en' },
    {
      getStatus: async (lang) => {
        if (lang === 'en') throw new Error('throttled')
        return { services: [svc('cron', 'Production', 'down', 'runtime', 'giù')] }
      },
      publishStatus: () => {},
      loadState: async () => stato({ 'production/cron': { confirmed: 'up', pending: { overall: 'down', count: 1 } } }),
      saveState: async () => {},
      postSlack: async (_hook, payload) => (inviati.push(payload.text), true),
    },
  )
  assert.equal(inviati.length, 1)
  assert.match(inviati[0], /giù/)
})

test('conDettagliDa: prende il dettaglio solo dove risorsa e causa coincidono', () => {
  const transitions = [
    { key: 'p/a', cause: 'runtime', detail: 'uno' },
    { key: 'p/b', cause: 'runtime', detail: 'due' },
    { key: 'p/c', cause: 'liveness', detail: 'tre' },
  ]
  const ora = { 'p/a': { cause: 'runtime', detail: 'uno' }, 'p/c': { cause: 'liveness', detail: 'tre' } }
  const altro = { 'p/a': { cause: 'runtime', detail: 'one' }, 'p/b': { cause: 'drift', detail: 'two' }, 'p/c': { cause: 'liveness', detail: null } }
  const out = conDettagliDa(transitions, ora, altro)
  assert.deepEqual(
    out.transitions.map((x) => x.detail),
    ['one', 'due', 'tre'],
  )
  assert.equal(out.ora['p/a'].detail, 'one')
  assert.equal(out.ora['p/c'].detail, 'tre')
})

// ── Il giro degli accessi ──────────────────────────────────────────────────────────────────────────
const CFG_ACCESSI = { ...watchConfig({}), publicUrl: 'https://esempio.test' }
const DATI = {
  configurato: true,
  audit: {
    database: [
      {
        servizio: 'orders-prod-db-ro',
        nome: 'orders',
        ambiente: 'prod',
        scritture: 4,
        scrittureDati: 4,
        scrittureStruttura: 0,
        azioni: [{ etichetta: 'UPDATE', quante: 4, tipo: 'dati' }],
        bersagli: ['ordini'],
        utentiDb: [{ utente: 'scrivente', endpoint: 'writer' }],
        scriventi: ['tizio'],
        ultimaScrittura: 9000,
      },
    ],
  },
  heartbeat: {},
}

// ⚠️ La cosa che conta piu' delle altre: senza destinazione in config non deve chiamare AWS. Due
// letture di CloudWatch ogni cinque minuti per un canale che non esiste sono un conto che nessuno ha
// chiesto, e si paga in silenzio.
test('giroAccessi: senza webhook in config non fa niente, e NON legge AWS', async () => {
  let letture = 0
  const out = await giroAccessi(CFG_ACCESSI, {
    loadConfig: () => ({ teleport: { audit: { logGroup: '/x' } } }),
    statoAccessi: async () => {
      letture += 1
      return DATI
    },
    postSlack: async () => true,
  })
  assert.equal(out.spento, true)
  assert.equal(letture, 0)
})

test('giroAccessi: al primo giro prende nota e non annuncia', async () => {
  let mandati = 0
  const out = await giroAccessi(CFG_ACCESSI, {
    loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
    statoAccessi: async () => DATI,
    postSlack: async () => {
      mandati += 1
      return true
    },
  })
  assert.equal(mandati, 0)
  assert.deepEqual(out.nuovi, [])
  assert.deepEqual(out.stato, {
    'scrittura-dati:orders-prod-db-ro/orders': {
      quando: 9000,
      quante: 4,
      // ⚠️ `detto: 0`: al primo giro non si e' detto niente, e datare il silenzio come un messaggio
      // terrebbe zitta la calma per mezz'ora dopo ogni rilascio.
      detto: 0,
      azioni: { UPDATE: 4 },
      tabelle: ['ordini'],
      chi: ['tizio'],
      // `{ persona: quante }` quando l'audit lo porta: serve a nominare nel messaggio dopo i soli
      // nomi di chi ha scritto da adesso. `null` finche' il payload non ce l'ha.
      chiQuante: null,
      livello: 'allarme',
      // Dice se i totali qui sopra venivano da una lettura troncata: serve al delta del giro dopo.
      parziale: false,
    },
  })
})

test('giroAccessi: annuncia il segnale nuovo, col messaggio nella grammatica del canale', async () => {
  let testo = null
  const out = await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
      statoAccessi: async () => DATI,
      postSlack: async (_hook, payload) => {
        testo = payload.text
        return true
      },
    },
    { accessi: { 'scrittura-dati:orders-prod-db-ro/orders': { quando: 8000, quante: 1 } } },
  )
  assert.equal(out.nuovi.length, 1)
  // COSA (`UPDATE`), su cosa (la tabella), chi, e con che utente da quale endpoint: senza queste
  // quattro cose il messaggio obbliga ad aprire i log per sapere se e' successo qualcosa o niente.
  // `+3` e non `4`: tre sono arrivate dall'ultimo messaggio, una era gia' stata detta.
  assert.match(testo, /^🚨 `orders-prod-db-ro\/orders` \[PROD\] WRITES: \+3 UPDATE on ordini by tizio \(scrivente on writer\)/)
  assert.match(testo, /esempio\.test\/accessi#scritture\|Access>/)
})

// ⚠️ La riga ℹ️ (08/10/2026: dati scritti solo con login personali) cambia faccia, non strada: va nel
// webhook di sempre anche quando c'e' il canale della flotta, perche' il routing guarda il TIPO e non
// il livello. Una scrittura in produzione che finisse fra la salute dei Mac non la leggerebbe nessuno.
test('giroAccessi: dati scritti col login personale escono ℹ️ e nello stesso canale delle altre scritture', async () => {
  const webhook = []
  const personale = structuredClone(DATI)
  personale.audit.database[0].utentiDb = [{ utente: 'dev_tizio', endpoint: 'writer' }]
  const out = await giroAccessi(
    { ...CFG_ACCESSI, botToken: 'xoxb-test' },
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x', canaleFlotta: 'C0FLOTTA' } }),
      statoAccessi: async () => personale,
      postSlack: async (_hook, p) => (webhook.push(p.text), true),
      postBot: async () => assert.fail('una scrittura non va nel canale della flotta'),
    },
    { accessi: { 'scrittura-dati:orders-prod-db-ro/orders': { quando: 8000, quante: 1 } } },
  )
  assert.equal(out.sent, true)
  assert.equal(webhook.length, 1)
  assert.match(webhook[0], /^ℹ️ `orders-prod-db-ro\/orders` \[PROD\] WRITES: \+3 UPDATE on ordini by tizio \(on writer\)/)
  assert.equal(out.stato['scrittura-dati:orders-prod-db-ro/orders'].livello, 'info')
})

// La riga dell'altro caso vero: tanti DDL su una matview di reportistica. Colore diverso, parola
// diversa, e le due azioni che contano invece di «15 statement».
test('giroAccessi: le scritture sulla STRUTTURA hanno la loro riga, gialla e con le azioni', async () => {
  let testo = null
  const dati = {
    configurato: true,
    heartbeat: {},
    audit: {
      database: [
        {
          servizio: 'orders-prod-db',
          nome: 'orders',
          ambiente: 'prod',
          scritture: 15,
          scrittureDati: 0,
          scrittureStruttura: 15,
          azioni: [
            { etichetta: 'ALTER INDEX', quante: 7, tipo: 'struttura' },
            { etichetta: 'CREATE INDEX', quante: 5, tipo: 'struttura' },
            { etichetta: 'DROP MATERIALIZED VIEW', quante: 1, tipo: 'struttura' },
            { etichetta: 'ALTER MATERIALIZED VIEW', quante: 1, tipo: 'struttura' },
            { etichetta: 'GRANT', quante: 1, tipo: 'struttura' },
          ],
          bersagli: [],
          utentiDb: [{ utente: 'scrivente', endpoint: 'writer' }],
          scriventi: ['tizio'],
          ultimaScrittura: 9000,
        },
      ],
    },
  }
  await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
      statoAccessi: async () => dati,
      postSlack: async (_hook, payload) => {
        testo = payload.text
        return true
      },
    },
    { accessi: { 'scrittura-struttura:orders-prod-db/orders': { quando: 8000, quante: 0 } } },
  )
  assert.match(testo, /^⚠️ `orders-prod-db\/orders` \[PROD\] SCHEMA CHANGES: \+15 DDL \(7 ALTER INDEX, 5 CREATE INDEX, \+3\) by tizio \(scrivente on writer\)/)
})

// Se Slack non risponde lo stato non avanza: al giro dopo si riprova, invece di perdere la notizia
// perche' un webhook era irraggiungibile per dieci secondi. E' la stessa regola dei servizi.
test('giroAccessi: invio fallito, stato NON avanzato', async () => {
  const out = await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
      statoAccessi: async () => DATI,
      postSlack: async () => false,
    },
    { accessi: { 'scrittura-dati:orders-prod-db-ro/orders': 8000 } },
  )
  assert.equal(out.sent, false)
  assert.equal(out.stato, null)
})

// ── Due canali: sicurezza nel webhook, salute dei Mac nel canale della flotta ─────────────────────
const SCRITTURA = { chiave: 'scrittura-dati:db/x', tipo: 'scrittura', livello: 'allarme', bersaglio: 'x', servizio: 'db', ambiente: 'prod', quante: 1, quando: 9000, chi: ['tizio'] }
const MOTORE = { chiave: 'motore-non-supportato:mac-di-tizio', tipo: 'motore-non-supportato', livello: 'info', bersaglio: 'mac-di-tizio', chi: ['tizio'], motore: 'colima', ammessi: ['docker-desktop'], quando: 9000 }
const giroDueCanali = (deps, prev = { accessi: {} }) =>
  giroAccessi(
    { ...CFG_ACCESSI, botToken: 'xoxb-test' },
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x', canaleFlotta: 'C0FLOTTA' } }),
      statoAccessi: async () => ({ configurato: true, audit: {}, heartbeat: {} }),
      segnali: () => [SCRITTURA, MOTORE],
      ...deps,
    },
    prev,
  )

test('giroAccessi: con canaleFlotta le scritture restano nel webhook e il motore va nel canale della flotta', async () => {
  const webhook = []
  const bot = []
  const out = await giroDueCanali({
    postSlack: async (_hook, p) => (webhook.push(p.text), true),
    postBot: async (canale, p) => (bot.push([canale, p.text]), true),
  })
  assert.equal(out.sent, true)
  assert.equal(webhook.length, 1)
  assert.match(webhook[0], /WRITES/)
  assert.doesNotMatch(webhook[0], /DOCKER ENGINE/)
  assert.equal(bot.length, 1)
  assert.equal(bot[0][0], 'C0FLOTTA')
  assert.match(bot[0][1], /UNSUPPORTED DOCKER ENGINE/)
})

test('giroAccessi: senza token del bot il canale della flotta non si usa, e tutto va nel webhook', async () => {
  const webhook = []
  await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x', canaleFlotta: 'C0FLOTTA' } }),
      statoAccessi: async () => ({ configurato: true, audit: {}, heartbeat: {} }),
      segnali: () => [SCRITTURA, MOTORE],
      postSlack: async (_hook, p) => (webhook.push(p.text), true),
      postBot: async () => assert.fail('il bot senza token non si chiama'),
    },
    { accessi: {} },
  )
  assert.equal(webhook.length, 1)
  assert.match(webhook[0], /WRITES[\s\S]*DOCKER ENGINE/)
})

// Un canale che non risponde non deve far ripetere l'altro: al giro dopo si riprovano solo i suoi.
test('giroAccessi: se fallisce il canale della flotta, avanza solo lo stato delle scritture', async () => {
  const out = await giroDueCanali({
    postSlack: async () => true,
    postBot: async () => false,
  })
  assert.equal(out.sent, false)
  assert.ok(out.stato[SCRITTURA.chiave])
  assert.equal(out.stato[MOTORE.chiave], undefined)
})

test('giroAccessi: niente da dire, niente messaggio', async () => {
  let mandati = 0
  const out = await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
      statoAccessi: async () => ({ configurato: true, audit: {}, heartbeat: {} }),
      postSlack: async () => {
        mandati += 1
        return true
      },
    },
    { accessi: {} },
  )
  assert.equal(mandati, 0)
  assert.deepEqual(out.nuovi, [])
})

// ── La riga che il canale ha davvero letto il 09/09/2026 ────────────────────────────────────────────
//
// Sette messaggi in cinque ore sullo stesso database, e quello che dicevano:
//   «+1 scritture (9 CREATE FUNCTION, 7 GRANT, +9) su utenti da tizio, caio, sempronio (dev_caio su
//    endpoint ignoto, dev_tizio su endpoint ignoto, dev_readonly su endpoint ignoto)»
// Quattro difetti in una riga sola: il `+1` e' il delta e la parentesi il totale delle 24h; sotto un
// titolo rosso si leggono due DDL, mentre il rosso lo accende un UPDATE che non compare; gli stessi
// nomi ci sono due volte; e «endpoint ignoto» occupa tre volte lo spazio dell'unica cosa che valeva,
// cioe' che qualcuno ha scritto passando da `dev_readonly`.
test('giroAccessi: sotto al rosso si leggono le scritture sui DATI, e i login non ripetono le persone', async () => {
  let testo = null
  const dati = {
    configurato: true,
    heartbeat: {},
    audit: {
      database: [
        {
          servizio: 'main-prod-db',
          nome: 'postgres',
          ambiente: 'prod',
          scritture: 21,
          scrittureDati: 2,
          scrittureStruttura: 19,
          azioni: [
            { etichetta: 'CREATE FUNCTION', quante: 10, tipo: 'struttura' },
            { etichetta: 'GRANT', quante: 9, tipo: 'struttura' },
            { etichetta: 'UPDATE', quante: 2, tipo: 'dati' },
          ],
          bersagli: ['utenti'],
          utentiDb: [
            { utente: 'dev_caio', endpoint: null },
            { utente: 'dev_readonly', endpoint: null },
            { utente: 'dev_tizio', endpoint: null },
          ],
          scriventi: ['tizio', 'caio'],
          ultimaScrittura: 9000,
        },
      ],
    },
  }
  await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
      statoAccessi: async () => dati,
      postSlack: async (_hook, payload) => {
        testo = payload.text
        return true
      },
    },
    {
      accessi: {
        'scrittura-dati:main-prod-db/postgres': { quando: 8000, quante: 0, azioni: {}, chi: ['tizio', 'caio'], livello: 'allarme' },
        'scrittura-struttura:main-prod-db/postgres': { quando: 8000, quante: 19, azioni: { 'CREATE FUNCTION': 10, GRANT: 9 }, chi: ['tizio', 'caio'], livello: 'attenzione' },
      },
    },
  )
  // Due righe, e il rosso e il motivo del rosso sono la stessa cosa: sotto `SCRITTURE` si legge
  // l'UPDATE, non le DDL, che hanno la loro riga gialla e non entrano piu' in quella rossa.
  const [rossa, gialla] = testo.split('\n')
  assert.match(rossa, /^🚨 `main-prod-db\/postgres` \[PROD\] WRITES: \+2 UPDATE on utenti by tizio, caio \(dev_readonly\)/)
  assert.doesNotMatch(rossa, /CREATE FUNCTION|GRANT/)
  assert.match(gialla, /^⚠️ `main-prod-db\/postgres` \[PROD\] SCHEMA CHANGES: /)
  assert.doesNotMatch(gialla, /UPDATE|su utenti/)
  // I login che ripetono il nome di chi ha scritto non si ridicono, e «endpoint ignoto» non esiste.
  assert.doesNotMatch(testo, /dev_tizio|dev_caio|ignoto/)
})

// L'endpoint si dice UNA volta anche se le persone sono sei: e' una proprieta' della porta, non della
// persona, ed e' la prima domanda vera di chi legge (reader o writer?).
test('giroAccessi: l endpoint si dice una volta sola, non per persona', async () => {
  let testo = null
  const dati = {
    configurato: true,
    heartbeat: {},
    audit: {
      database: [
        {
          servizio: 'orders-prod-db',
          nome: 'orders',
          ambiente: 'prod',
          scritture: 3,
          scrittureDati: 0,
          scrittureStruttura: 3,
          azioni: [{ etichetta: 'CREATE INDEX', quante: 3, tipo: 'struttura' }],
          // ⚠️ Nella finestra c'e' una tabella (una scrittura sui dati piu' vecchia, gia' annunciata),
          // ma questo messaggio parla di indici: accanto a un elenco di DDL «su ordini» si leggerebbe
          // come la tabella che le DDL hanno toccato, che non e' quello che dice.
          bersagli: ['ordini'],
          utentiDb: [
            { utente: 'dev_readwrite', endpoint: 'writer' },
            { utente: 'dev_tizio', endpoint: 'writer' },
          ],
          scriventi: ['tizio'],
          ultimaScrittura: 9000,
        },
      ],
    },
  }
  await giroAccessi(
    CFG_ACCESSI,
    {
      loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
      statoAccessi: async () => dati,
      postSlack: async (_hook, payload) => {
        testo = payload.text
        return true
      },
    },
    { accessi: { 'scrittura-struttura:orders-prod-db/orders': { quando: 8000, quante: 0, azioni: {}, chi: ['tizio'], livello: 'attenzione' } } },
  )
  assert.match(testo, /^⚠️ `orders-prod-db\/orders` \[PROD\] SCHEMA CHANGES: \+3 CREATE INDEX by tizio \(dev_readwrite on writer\)/)
  assert.doesNotMatch(testo, /su ordini/)
})

// La calma, dal capo opposto: due giri di fila con roba nuova, un messaggio solo. E' la regola che
// trasforma sette messaggi in due, e non perde niente (il delta si misura dall'ultimo MANDATO).
test('giroAccessi: un secondo giro dentro alla calma non manda un secondo messaggio', async () => {
  let mandati = 0
  const dati = (quando, quante) => ({
    configurato: true,
    heartbeat: {},
    audit: {
      database: [
        {
          servizio: 'orders-prod-db',
          nome: 'orders',
          ambiente: 'prod',
          scritture: quante,
          scrittureDati: 0,
          scrittureStruttura: quante,
          azioni: [{ etichetta: 'CREATE INDEX', quante, tipo: 'struttura' }],
          bersagli: [],
          utentiDb: [{ utente: 'dev_readwrite', endpoint: 'writer' }],
          scriventi: ['tizio'],
          ultimaScrittura: quando,
        },
      ],
    },
  })
  const deps = (quando, quante) => ({
    loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
    statoAccessi: async () => dati(quando, quante),
    postSlack: async () => {
      mandati += 1
      return true
    },
  })
  const primo = await giroAccessi(CFG_ACCESSI, deps(9000, 3), { accessi: { 'scrittura-struttura:orders-prod-db/orders': { quando: 8000, quante: 0, azioni: {}, chi: ['tizio'], livello: 'attenzione' } } })
  const secondo = await giroAccessi(CFG_ACCESSI, deps(9500, 7), { accessi: primo.stato })
  assert.equal(mandati, 1)
  assert.deepEqual(secondo.nuovi, [])
  // Lo stato non avanza: le quattro del silenzio finiscono nel messaggio dopo, non nel nulla.
  assert.deepEqual(secondo.stato, primo.stato)
})

// Le scritture rifiutate stanno in coda a una riga che esiste gia', e mai da sole: spiegano il login
// che non torna («perche' `dev_readonly` compare fra chi scrive in produzione?»), ma una scrittura che
// non e' avvenuta non merita un messaggio suo.
test('giroAccessi: le scritture rifiutate si dicono in coda, e da sole non fanno nessuna riga', async () => {
  let testo = null
  const dati = (dentro) => ({
    configurato: true,
    heartbeat: {},
    audit: {
      database: [
        {
          servizio: 'orders-prod-db', nome: 'orders', ambiente: 'prod',
          bersagli: [], utentiDb: [{ utente: 'dev_tizio', endpoint: 'writer' }], scriventi: ['tizio'],
          ultimaScritturaStruttura: 9000, ultimaScrittura: 9000, ...dentro,
        },
      ],
    },
  })
  const manda = async (d, prec) => {
    testo = null
    await giroAccessi(
      CFG_ACCESSI,
      {
        loadConfig: () => ({ teleport: { slackWebhook: 'https://hooks.example/x' } }),
        statoAccessi: async () => d,
        postSlack: async (_hook, payload) => {
          testo = payload.text
          return true
        },
      },
      { accessi: prec },
    )
  }
  // Solo tentativi: nessuna scrittura, quindi nessuna riga.
  await manda(dati({ scritture: 0, scrittureDati: 0, scrittureStruttura: 0, azioni: [], tentate: 4, motiviTentate: ['on the reader, which is read-only'] }), {})
  assert.equal(testo, null)
  // Con una scrittura vera, i tentativi si leggono in coda alla sua riga.
  await manda(
    dati({
      scritture: 3, scrittureDati: 0, scrittureStruttura: 3,
      azioni: [{ etichetta: 'CREATE INDEX', quante: 3, tipo: 'struttura' }],
      tentate: 4, motiviTentate: ['dev_readonly cannot write'],
    }),
    { 'scrittura-struttura:orders-prod-db/orders': { quando: 8000, quante: 0, azioni: {}, chi: ['tizio'], livello: 'attenzione' } },
  )
  assert.match(testo, /\+3 CREATE INDEX by tizio \(on writer\) · 4 rejected \(dev_readonly cannot write\)/)
})

// Due cose che il messaggio non diceva e che sono la prima domanda di chi lo legge: QUALE cluster
// (`postgres` e' il nome del database logico e ce l'hanno quasi tutti) e QUALE oggetto e' nato.
test('messaggioAccessi: la riga porta il cluster e i nomi degli oggetti delle DDL', () => {
  const testo = messaggioAccessi({
    tipo: 'scrittura',
    natura: 'struttura',
    livello: 'attenzione',
    ambiente: 'prod',
    servizio: 'orders-prod-db',
    bersaglio: 'postgres',
    nuove: 2,
    azioni: [{ etichetta: 'CREATE FUNCTION', quante: 2, tipo: 'struttura' }],
    oggetti: ['public.una', 'public.due'],
    chi: ['tizio'],
    utentiDb: [{ utente: 'dev_tizio', endpoint: 'writer' }],
  })
  assert.match(testo, /^⚠️ `orders-prod-db\/postgres` \[PROD\] SCHEMA CHANGES: \+2 CREATE FUNCTION on public\.una, public\.due by tizio \(on writer\)$/)
})

// ⚠️ I login per persona sono TRE prefissi, non uno solo: `dev_` (scrittura), `adm_`
// (amministrazione, dal 16/09/2026) e `data_` (team data). Un prefisso che manca non
// sbaglia un conto, fa rumore: quel login finisce fra gli «estranei» e la riga ripete fra parentesi
// il nome che ha gia' detto per intero, cioe' proprio cio' che `sommarioLogin` esiste per togliere.
test('messaggioAccessi: un login per persona non si ripete fra parentesi, con ogni prefisso', () => {
  const riga = (utente) => messaggioAccessi({
    tipo: 'scrittura',
    natura: 'struttura',
    livello: 'attenzione',
    ambiente: 'prod',
    servizio: 'orders-prod-db',
    bersaglio: 'postgres',
    nuove: 2,
    azioni: [{ etichetta: 'CREATE INDEX', quante: 2, tipo: 'struttura' }],
    chi: ['Tizio'],
    utentiDb: [{ utente, endpoint: 'writer' }],
  })
  for (const utente of ['dev_tizio', 'adm_tizio', 'data_tizio']) {
    assert.match(riga(utente), /by Tizio \(on writer\)$/, utente)
  }
  // E il condiviso invece si dice: e' l'informazione che il nome della persona non porta.
  assert.match(riga('dev_readwrite'), /by Tizio \(dev_readwrite on writer\)$/)
})

// Il cluster non si ripete quando e' gia' la parola che c'e': `dev-env/dev-env` sarebbe rumore, e la
// stessa riga la scrivono anche i segnali che un servizio non ce l'hanno.
test('messaggioAccessi: niente prefisso quando il servizio e il database sono la stessa parola', () => {
  const testo = messaggioAccessi({
    tipo: 'scrittura',
    natura: 'dati',
    livello: 'allarme',
    ambiente: 'prod',
    servizio: 'ordini',
    bersaglio: 'ordini',
    nuove: 1,
    azioni: [{ etichetta: 'UPDATE', quante: 1, tipo: 'dati' }],
    tabelle: ['clienti'],
    chi: ['tizio'],
    utentiDb: [],
  })
  assert.match(testo, /^🚨 `ordini` \[PROD\]/)
})

// --- le emoji sono quelle del canale, e il lint dello standard le guarda ------------------------
// Standard §2, `#tech-devops-alert`: 🚨 acceso, ⚠️ da guardare, ✅ rientrato, ℹ️ né l'uno né l'altro.
// Fino al 18/09/2026 Dadaguard usava 🔴 e 🟡, che su #aws-deploy vogliono dire «deploy fallito» e
// niente: la stessa faccia con due significati sullo stesso schermo.
test('nessuna riga porta un emoji fuori dal set del canale', () => {
  const righe = [
    slackMessage([{ kind: 'alert', name: 'a', account: 'Production', to: 'down', detail: 'x' }], { t: makeT('it') }).text,
    slackMessage([{ kind: 'alert', name: 'a', account: 'Production', to: 'degraded', detail: 'x' }], { t: makeT('it') }).text,
    slackMessage([{ kind: 'recovery', name: 'a', account: 'Production', to: 'up', detail: 'x' }], { t: makeT('it') }).text,
    slackMessage([{ kind: 'improvement', name: 'a', account: 'Production', to: 'degraded', from: 'down' }], { t: makeT('it') }).text,
  ]
  for (const riga of righe) {
    assert.match(riga, /^(🚨|⚠️|✅|ℹ️) /, `riga fuori dal set del canale: ${riga}`)
    for (const vietata of ['🔴', '🟡', '🚀', '⏳', '➖', '⏹️', '🔄']) {
      assert.ok(!riga.includes(vietata), `${vietata} appartiene al canale dei rilasci: ${riga}`)
    }
  }
})

// --- la stessa regola, guardata sul SORGENTE ----------------------------------------------------
// Il lint condiviso dello standard sa leggere anche i produttori JavaScript, ma vive in un repo
// PRIVATO dell'organizzazione e Dadaguard è pubblico: in CI quell'action non si scarica
// senza un token, e una PR da un fork non lo avrebbe comunque. Finché quel nodo non è sciolto, la
// regola la difende questa prova, che guarda le stesse stringhe: le emoji dichiarate nel sorgente.
// I commenti restano fuori perché si guardano solo i letterali fra apici, ed è lì che stanno.
test('il sorgente non dichiara emoji fuori dal set di #tech-devops-alert', () => {
  // Le emoji ammesse si leggono dall'elenco dei produttori, che è la stessa fonte che userebbe il
  // lint condiviso: riscriverle qui vorrebbe dire due elenchi che un giorno divergono in silenzio.
  const produttori = JSON.parse(readFileSync(new URL('../scripts/messaggi-slack-produttori.json', import.meta.url), 'utf8'))
  const canale = produttori['#tech-devops-alert']
  const sorgente = readFileSync(new URL(`../${canale.js[0]}`, import.meta.url), 'utf8')
  const ammesse = canale.emoji
  const altrui = ['🔴', '🟡', '🚀', '⏳', '➖', '⏹️', '🔄', '🧹', '🛑', '📊', '⏭️']
  for (const [, letterale] of sorgente.matchAll(/'([^'\n]*)'/g)) {
    for (const vietata of altrui) {
      assert.ok(!letterale.includes(vietata), `'${letterale}' porta ${vietata}, che questo canale non ha`)
    }
  }
  const dichiarate = [...sorgente.matchAll(/'([^'\n]*)'/g)].map(([, s]) => s).filter((s) => /\p{Extended_Pictographic}/u.test(s))
  assert.ok(dichiarate.length > 0, 'se non trova più nessuna emoji, questa prova ha smesso di guardare')
  for (const s of dichiarate) {
    assert.ok(ammesse.some((e) => s.includes(e)), `${s} non è una delle emoji del canale`)
  }
})

test('le risorse della squadra data vanno nel canale data, il resto dove andava', () => {
  const repoData = ['nesso-scraper', 'scraping-dashboard-backend']
  const tr = (extra) => ({ kind: 'alert', key: 'k', type: 'ecs', outcome: null, ...extra })
  assert.equal(routeOf(tr({ repo: 'nesso-scraper' }), { repoData }), 'data')
  assert.equal(routeOf(tr({ repo: 'Scraping-Dashboard-Backend' }), { repoData }), 'data', 'senza badare alle maiuscole')
  assert.equal(routeOf(tr({ type: 'ecs-scheduled', outcome: 'missed', repo: 'nesso-scraper' }), { repoData }), 'data', 'anche un cron della squadra mai partito')
  assert.equal(routeOf(tr({ type: 'ecs-scheduled', outcome: 'failed', repo: 'nesso-scraper' }), { repoData }), null, 'un cron caduto lo dice già il cron')
  assert.equal(routeOf(tr({ repo: 'backend' }), { repoData }), 'main')
  assert.equal(routeOf(tr({ repo: 'nesso-scraper' })), 'main', 'senza squadra configurata, come prima')
  const g = splitByRoute([tr({ key: 'a', repo: 'nesso-scraper' }), tr({ key: 'b', repo: 'backend' })], { repoData })
  assert.deepEqual([g.data.map((x) => x.key), g.main.map((x) => x.key)], [['a'], ['b']])
})

test('con le regole del quadro, il watchdog prende la squadra anche dai glob sul nome, come il quadro dei deploy', async () => {
  const { regoleSquadre } = await import('../server/notify/quadro.js')
  const regole = regoleSquadre({ data: ['acme-ingest', 'pipeline-*'], infra: ['ops-tools', 'db-*'] })
  const tr = (extra) => ({ kind: 'alert', key: 'k', type: 'ecs', outcome: null, ...extra })
  // più servizi sulla stessa immagine, che non è nell'elenco: decide il nome
  assert.equal(routeOf(tr({ name: 'pipeline-fetch-eu', repo: 'pipeline' }), { regole }), 'data')
  assert.equal(routeOf(tr({ name: 'acme-production-pipeline-fetch-eu', repo: 'pipeline' }), { regole }), 'data', 'anche col prefisso di org e ambiente')
  assert.equal(routeOf(tr({ type: 'ecs-scheduled', outcome: 'missed', name: 'acme-production-cron-pipeline-nightly' }), { regole }), 'data', 'e senza il prefisso cron-')
  assert.equal(routeOf(tr({ name: 'qualcosa', repo: 'Acme-Ingest' }), { regole }), 'data', 'il repository resta il primo criterio')
  assert.equal(routeOf(tr({ name: 'pipeline-x', repo: 'ops-tools' }), { regole }), 'main', 'il repository di un\'altra squadra vince sul glob del nome')
  assert.equal(routeOf(tr({ name: 'db-writer' }), { regole }), 'main', 'le altre squadre non hanno un canale del watchdog')
  assert.equal(routeOf(tr({ name: 'web-frontend', repo: 'web' }), { regole }), 'main')
  assert.equal(routeOf(tr({ type: 'ecs-scheduled', outcome: 'failed', name: 'pipeline-nightly' }), { regole }), null, 'un cron caduto lo dice già il cron')
  const g = splitByRoute([tr({ key: 'a', name: 'pipeline-fetch-eu', repo: 'pipeline' }), tr({ key: 'b', name: 'web-frontend' })], { regole })
  assert.deepEqual([g.data.map((x) => x.key), g.main.map((x) => x.key)], [['a'], ['b']])
})

test('watchdog: le regole dei canali dividono il canale data, per tag o per nome, e il rientro ci torna', async () => {
  const { regoleCanali } = await import('../server/notify/allarmi.js')
  const servizio = (name, overall, extra = {}) => ({ name, type: 'ecs', overall, cause: overall === 'down' ? 'runtime' : null, account: { key: 'production', label: 'Production' }, checks: { version: { build: { repo: 'acme-ingest' } }, runtime: { status: overall, summary: '0/1' } }, ...extra })
  let giro = 0
  let stato = null
  const bot = []
  const deps = {
    // giro 0: tutti su; giro 1: tutti giù; giro 2: tutti di nuovo su
    getStatus: async () => {
      const o = giro === 1 ? 'down' : 'up'
      return { services: [servizio('ingest-api', o, { slack: 'pipeline-a' }), servizio('legacy-worker', o), servizio('altro-worker', o)] }
    },
    publishStatus: () => {},
    loadState: async () => stato,
    saveState: async (_f, s) => (stato = s),
    postSlack: async () => true,
    postBot: async (c, p) => (bot.push({ c, testo: JSON.stringify(p), giro }), true),
    loadConfig: () => ({}),
  }
  const cfg = { webhook: 'https://hooks/principale', webhookCron: null, confirmations: 1, stateFile: 'x', publicUrl: null, lang: 'it', repoData: ['acme-ingest'], canaleData: 'CDATA', botToken: 'xoxb', canali: regoleCanali('CPIPE=pipeline-a;CLEGACY=legacy-*') }
  for (giro = 0; giro < 3; giro++) await runOnce(cfg, deps)
  const dove = (g, nome) => bot.filter((x) => x.giro === g && x.testo.includes(nome)).map((x) => x.c)
  assert.deepEqual(dove(1, 'ingest-api'), ['CPIPE'])
  assert.deepEqual(dove(1, 'legacy-worker'), ['CLEGACY'])
  assert.deepEqual(dove(1, 'altro-worker'), ['CDATA'])
  assert.deepEqual(dove(2, 'ingest-api'), ['CPIPE'], 'il rientro torna nel canale dell allarme')
  assert.deepEqual(dove(2, 'legacy-worker'), ['CLEGACY'])
})

test('il canale data lo scrive il bot, e senza bot gli allarmi data restano nel principale', async () => {
  const { runOnce } = await import('../server/notify/watch.js')
  const servizio = (overall) => ({ name: 'tenders', type: 'ecs', overall, cause: overall === 'down' ? 'runtime' : null, account: { key: 'production', label: 'Production' }, checks: { version: { build: { repo: 'nesso-scraper' } }, runtime: { status: overall, summary: '0/1' } } })
  const prova = async (cfgExtra) => {
    let stato = null
    const bot = []
    const hook = []
    const deps = {
      getStatus: async () => ({ services: [servizio(stato ? 'down' : 'up')] }),
      publishStatus: () => {},
      loadState: async () => stato,
      saveState: async (_f, s) => (stato = s),
      postSlack: async (h) => (hook.push(h), true),
      postBot: async (c) => (bot.push(c), true),
      loadConfig: () => ({}),
    }
    const cfg = { webhook: 'https://hooks/principale', webhookCron: null, confirmations: 1, stateFile: 'x', publicUrl: null, lang: 'it', repoData: ['nesso-scraper'], ...cfgExtra }
    await runOnce(cfg, deps) // primo giro: prende nota
    await runOnce(cfg, deps) // giù
    return { bot, hook }
  }
  const conBot = await prova({ canaleData: 'CDATA', botToken: 'xoxb' })
  assert.deepEqual(conBot.bot, ['CDATA'])
  assert.deepEqual(conBot.hook, [])
  const senzaBot = await prova({ canaleData: 'CDATA', botToken: null })
  assert.deepEqual(senzaBot.bot, [])
  assert.deepEqual(senzaBot.hook, ['https://hooks/principale'])
})

test('instradamento: con un canale di staging, staging non arriva mai nei canali di produzione', () => {
  const st = (over) => tr({ account: 'Staging', key: 'stg/x', ...over })
  assert.equal(routeOf(st({ type: 'bedrock' }), { staging: true }), 'staging')
  assert.equal(routeOf(st({ type: 'lambda', outcome: 'missed' }), { staging: true }), 'staging')
  assert.equal(routeOf(st({ type: 'lambda', outcome: 'failed' }), { staging: true }), null)
  assert.equal(routeOf(st({ type: 'bedrock' })), 'main')
  assert.equal(routeOf(tr({ type: 'bedrock' }), { staging: true }), 'main')
  const g = splitByRoute([st({ type: 'ecs' }), tr({ type: 'ecs' })], { staging: true })
  assert.deepEqual([g.staging.length, g.main.length], [1, 1])
  // the recovery goes back where the alert went, even if the channel is configured later
  const r = splitByRoute([st({ kind: 'recovery', type: 'ecs' })], { staging: true, routeMemory: { 'stg/x': 'main' } })
  assert.equal(r.main.length, 1)
})

test('rigaRientrata: solo la riga di quella risorsa diventa ✅, anche con lo shortcode; una riga gia verde o assente no', () => {
  const testo = '🚨 `ingest-api` [PROD] DOWN: 0/1\n⚠️ `ingest-worker` [PROD] DEGRADED · <https://dg.example|apri>'
  assert.equal(rigaRientrata(testo, 'ingest-worker', 'production'), '🚨 `ingest-api` [PROD] DOWN: 0/1\n✅ `ingest-worker` [PROD] DEGRADED · <https://dg.example|apri>')
  assert.equal(rigaRientrata(':rotating_light: `ingest-api` [PROD] DOWN', 'ingest-api', 'production'), '✅ `ingest-api` [PROD] DOWN')
  assert.equal(rigaRientrata('🚨 `ingest-api-v2` [PROD] DOWN', 'ingest-api', 'production'), null)
  assert.equal(rigaRientrata('✅ `ingest-api` [PROD] UP', 'ingest-api', 'production'), null)
  assert.equal(rigaRientrata(undefined, 'ingest-api', 'production'), null)
})

test('watchdog: al rientro la riga del messaggio scritto dal bot diventa ✅; quello del webhook non si tocca', async () => {
  const servizio = (name, overall, repo) => ({ name, type: 'ecs', overall, cause: overall === 'down' ? 'runtime' : null, account: { key: 'production', label: 'Production' }, checks: { version: { build: { repo } }, runtime: { status: overall, summary: '0/1' } } })
  let giro = 0
  let stato = null
  const segnati = []
  const deps = {
    // giro 0: su; giro 1: giu; giro 2: giu, confermato; giro 3: di nuovo su
    getStatus: async () => {
      const o = giro === 1 || giro === 2 ? 'down' : 'up'
      return { services: [servizio('ingest-api', o, 'acme-ingest'), servizio('web-frontend', o, 'acme-web')] }
    },
    publishStatus: () => {},
    loadState: async () => stato,
    saveState: async (_f, s) => (stato = s),
    postSlack: async () => true,
    postBot: async () => '42.1',
    segnaRientrato: async (msg, tr) => (segnati.push([msg, tr.name]), true),
    loadConfig: () => ({}),
  }
  const cfg = { webhook: 'https://hooks/principale', webhookCron: null, confirmations: 1, stateFile: 'x', publicUrl: null, lang: 'it', repoData: ['acme-ingest'], canaleData: 'CDATA', botToken: 'xoxb' }
  for (giro = 0; giro < 4; giro++) await runOnce(cfg, deps)
  assert.deepEqual(segnati, [[{ canale: 'CDATA', ts: '42.1' }, 'ingest-api']])
  assert.equal(Object.values(stato.services).some((v) => v.msg), false)
})

test('destinazionePrincipale: il canale del bot vince sul webhook, ma solo col token', () => {
  assert.deepEqual(destinazionePrincipale({ webhook: 'https://hooks/x', canale: 'CWATCH', botToken: 'xoxb' }), { canale: 'CWATCH' })
  assert.equal(destinazionePrincipale({ webhook: 'https://hooks/x', canale: 'CWATCH', botToken: null }), 'https://hooks/x')
  assert.deepEqual(destinazionePrincipale({ canale: 'CWATCH', botToken: 'xoxb' }), { canale: 'CWATCH' })
  assert.equal(destinazionePrincipale({}), null)
  const cfg = watchConfig({ DADAGUARD_WATCH_CANALE: 'CWATCH', DADAGUARD_WATCH_CANALE_CRON: 'CCRON' })
  assert.deepEqual([cfg.canale, cfg.canaleCron], ['CWATCH', 'CCRON'])
})

test('watchdog: con DADAGUARD_WATCH_CANALE il principale e i cron li scrive il bot, e il rientro fa ✅ la riga', async () => {
  const servizio = (overall) => ({ name: 'web-frontend', type: 'ecs', overall, cause: overall === 'down' ? 'runtime' : null, account: { key: 'production', label: 'Production' }, checks: { version: { build: { repo: 'acme-web' } }, runtime: { status: overall, summary: '0/1' } } })
  let giro = 0
  let stato = null
  const bot = []
  const segnati = []
  const deps = {
    getStatus: async () => ({ services: [servizio(giro === 1 ? 'down' : 'up')] }),
    publishStatus: () => {},
    loadState: async () => stato,
    saveState: async (_f, s) => (stato = s),
    postSlack: async () => assert.fail('con il canale del bot il webhook non si usa'),
    postBot: async (c) => (bot.push(c), '7.7'),
    segnaRientrato: async (msg) => (segnati.push(msg), true),
    loadConfig: () => ({}),
  }
  const cfg = { webhook: 'https://hooks/principale', webhookCron: 'https://hooks/cron', canale: 'CWATCH', canaleCron: 'CCRON', botToken: 'xoxb', confirmations: 1, stateFile: 'x', publicUrl: null, lang: 'en', repoData: [] }
  for (giro = 0; giro < 3; giro++) await runOnce(cfg, deps)
  assert.deepEqual(bot, ['CWATCH', 'CWATCH'])
  assert.deepEqual(segnati, [{ canale: 'CWATCH', ts: '7.7' }])
})
