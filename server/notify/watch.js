import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { publishStatus, statusFor } from '../statusCache.js'
import { makeT } from '../i18n.js'
import { log } from '../log.js'
import { diffStates, snapshot, conDettagliDa } from './diff.js'
import { slackMessage, postSlack, messaggioAccessi, rigaRientrata } from './slack.js'
import { loadConfig } from '../config.js'
import { statoAccessi, segnali, daAnnunciare, CALMA_MS, soglieDevEnv } from '../accessi.js'
import { splitByRoute } from './route.js'
import { chiamaSlack, quadroConfig, regoleSquadre } from './quadro.js'
import { linearConfig, giroTicket } from './linear.js'
import { regoleCanali, canaleDaRegole } from './allarmi.js'
import { configMessaggiPersonali, giroMessaggiPersonali } from './messaggiPersonali.js'

// Il watchdog vero e proprio: guarda la flotta a intervalli, e quando qualcosa ATTRAVERSA il confine
// problema/non-problema lo dice su Slack. Finché questo non esisteva, Dadaguard era una dashboard —
// una cosa che devi ricordarti di aprire: il cron di produzione fallito all'01:01 l'abbiamo scoperto
// alle 14:30 guardando una card.
//
// Gira nel SERVER, non nel browser: il polling della dashboard esiste solo mentre qualcuno la tiene
// aperta, e alle 4 del mattino non c'è nessuno.
//
// Configurazione (tutta opzionale: senza webhook né canale del bot il watcher non parte e non chiama AWS):
//   DADAGUARD_SLACK_WEBHOOK        destinazione di ciò che nessun altro dice (ECS, endpoint, secret,
//                                  drift, backup, certificati, sicurezza, Bedrock, Cloudflare)
//   DADAGUARD_SLACK_WEBHOOK_CRON   opzionale: destinazione del solo «cron mai partito» — il buco del
//                                  canale dei cron, dove la squadra guarda già. Assente → va nel
//                                  webhook principale
//   DADAGUARD_WATCH_CANALE         optional: channel id (`C0…`) that takes the place of DADAGUARD_SLACK_WEBHOOK,
//                                  written by the bot (DADAGUARD_SLACK_BOT_TOKEN, invited there). A message
//                                  sent with a webhook cannot be edited, one written by the bot can: only
//                                  then does the line of a recovered alarm turn ✅ in the message that
//                                  opened it. Wins over the webhook; without the token the webhook stays
//   DADAGUARD_WATCH_CANALE_CRON    optional: the same for DADAGUARD_SLACK_WEBHOOK_CRON («cron never started»)
//   DADAGUARD_ALLARMI_DATA_CANALE  opzionale: id del canale (`C0…`) degli allarmi della squadra data.
//                                  Ci scrive il bot del quadro (DADAGUARD_SLACK_BOT_TOKEN, invitato nel
//                                  canale), quindi niente webhook in più; quali risorse sono della
//                                  squadra lo dice DADAGUARD_QUADRO_SQUADRE. Assente → nel principale
//   DADAGUARD_ALLARMI_CANALI       opzionale: le stesse regole degli allarmi CloudWatch (allarmi.js).
//                                  Dividono il canale data: una risorsa della squadra il cui tag
//                                  `dadaguard:slack` o il cui nome risponde a una regola va nel canale
//                                  di quella regola, le altre nel canale data
//   DADAGUARD_STAGING_CANALE       optional: channel id (`C0…`) for everything of a staging account,
//                                  written by the bot (DADAGUARD_SLACK_BOT_TOKEN, invited there). Keeps
//                                  staging out of the production channels. Missing → staging goes where
//                                  production goes
//   DADAGUARD_NOTIFY_CRON_FAILED   1 per riattivare anche i cron CADUTI (di norma taciuti: li scrive
//                                  già il job stesso, con più dettaglio)
//   DADAGUARD_WATCH_INTERVAL  secondi tra i giri (default 300: per i cron 5 minuti sono abbondanti,
//                             e ogni giro costa chiamate AWS)
//   DADAGUARD_WATCH_CONFIRM   letture consecutive perché una transizione conti (default 2)
//   DADAGUARD_STATE_FILE      dove ricordare lo stato (default .dadaguard-state.json nel cwd)
//   DADAGUARD_PUBLIC_URL      link messo in fondo al messaggio
//   DADAGUARD_LINEAR_*        ticket Linear per i rossi confermati: vedi linear.js
const DEFAULT_INTERVAL_S = 300
const DEFAULT_CONFIRMATIONS = 2

// Le transizioni della squadra data divise per canale dedicato (DADAGUARD_ALLARMI_CANALI): `null` è il
// canale data di sempre. Solo col bot, come per gli allarmi. Pura.
export function perCanaleDedicato(lista = [], cfg = {}) {
  const gruppi = new Map()
  for (const tr of lista) {
    const canale = cfg.botToken ? canaleDaRegole(cfg.canali ?? [], { 'dadaguard:slack': tr.slack ?? '' }, tr.name) : null
    if (!gruppi.has(canale)) gruppi.set(canale, [])
    gruppi.get(canale).push(tr)
  }
  return [...gruppi]
}

export function watchConfig(env = process.env) {
  return {
    webhook: env.DADAGUARD_SLACK_WEBHOOK || null,
    webhookCron: env.DADAGUARD_SLACK_WEBHOOK_CRON || null,
    canale: env.DADAGUARD_WATCH_CANALE || null,
    canaleCron: env.DADAGUARD_WATCH_CANALE_CRON || null,
    canaleData: env.DADAGUARD_ALLARMI_DATA_CANALE || null,
    canaleStaging: env.DADAGUARD_STAGING_CANALE || null,
    canali: regoleCanali(env.DADAGUARD_ALLARMI_CANALI),
    botToken: env.DADAGUARD_SLACK_BOT_TOKEN || null,
    repoData: quadroConfig(env).squadre.data ?? [],
    regole: regoleSquadre(quadroConfig(env).squadre),
    notifyCronFailed: env.DADAGUARD_NOTIFY_CRON_FAILED === '1',
    intervalMs: Math.max(30, Number(env.DADAGUARD_WATCH_INTERVAL) || DEFAULT_INTERVAL_S) * 1000,
    confirmations: Math.max(1, Number(env.DADAGUARD_WATCH_CONFIRM) || DEFAULT_CONFIRMATIONS),
    stateFile: env.DADAGUARD_STATE_FILE || '.dadaguard-state.json',
    publicUrl: env.DADAGUARD_PUBLIC_URL || null,
    lang: env.DADAGUARD_LANG || 'en',
    linear: linearConfig(env),
  }
}

// Where everything with no channel of its own goes: the bot's channel (`{ canale }`, its messages can be
// edited) when there is one and the token, else the webhook. `null` if neither. Pure.
export function destinazionePrincipale(cfg = {}) {
  return cfg.canale && cfg.botToken ? { canale: cfg.canale } : cfg.webhook || null
}

// Lo stato precedente. Assente/illeggibile → `null`, che il differ tratta come PRIMO GIRO: prende
// nota e non annuncia niente. È deliberato: su ECS il filesystem del task è effimero, quindi a ogni
// deploy si ricomincia — meglio perdere una transizione che rovesciare in chat lo stato del mondo
// a ogni rilascio.
async function loadState(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

async function saveState(file, state) {
  try {
    await mkdir(dirname(file), { recursive: true }).catch(() => {})
    await writeFile(file, JSON.stringify(state), 'utf8')
  } catch (err) {
    // filesystem in sola lettura: il watcher continua a funzionare DENTRO la vita del processo
    // (stato in memoria), semplicemente non sopravvive al riavvio.
    log.error('watch: stato non salvato', { err: err.message })
  }
}

// L'invio col bot del quadro, per i canali che non hanno un webhook (data, flotta). Un errore si logga
// e diventa `false`, come per `postSlack`; riuscito, il `ts` del messaggio (vero anche lui), che serve
// a farne diventare verde la riga quando l'allarme rientra.
const postBot = (cfg) => (canale, payload) =>
  chiamaSlack('chat.postMessage', { channel: canale, ...payload, unfurl_links: false }, cfg.botToken).then(
    (r) => r?.ts || true,
    (err) => (log.error('slack: invio col bot fallito', { canale, err: err.message }), false),
  )

// Al rientro, la riga dell'allarme nel messaggio che l'ha aperto diventa ✅ (`chat.update`: il messaggio
// e' del bot, basta `chat:write`). Il testo si rilegge da Slack: lo stato su disco non lo tiene. Un
// messaggio mandato col webhook non si puo' modificare, e per quello non c'e' `msg`. Dice se l'ha cambiato.
const segnaBot = (cfg) => async (msg, tr) => {
  const api = (metodo, corpo) => chiamaSlack(metodo, corpo, cfg.botToken)
  const r = await api('conversations.history', { channel: msg.canale, latest: msg.ts, inclusive: 'true', limit: '1' })
  const nuovo = rigaRientrata((r.messages ?? []).find((m) => m.ts === msg.ts)?.text, tr.name, tr.account)
  if (!nuovo) return false
  await api('chat.update', { channel: msg.canale, ts: msg.ts, text: nuovo })
  return true
}

// Un giro: leggi lo stato del mondo, confronta col precedente, annuncia le transizioni, salva.
// Esportato perché è la cosa da testare (e da invocare a mano, in un futuro `/api/watch/run`).
// Lo stato per il giro passa dalla cache condivisa con la dashboard, e con `fresh` aspetta un giro
// nuovo: se ce n'e' gia' uno in corso (una pagina aperta che rinfresca) si accoda a quello invece di
// lanciarne un secondo. Il 12/10/2026 due giri completi insieme saturavano la CPU del task: il timer
// della sonda da 5 s scattava a 9 s e frontend di staging e' finito su Slack come «giu'» mentre
// rispondeva in 0,1 s. Il risultato finisce in cache da solo, quindi qui non c'e' niente da pubblicare.
const statoCondiviso = async (lang) => (await statusFor(lang, { fresh: true })).value

// La lingua del GIRO, che non è quella dei messaggi. Il giro si legge con la chiave della dashboard
// (`/api/status` senza `lang` chiede `it`): con `cfg.lang` il watchdog, che scrive su Slack in inglese
// dal 23/10/2026, avrebbe acceso una seconda chiave e un secondo giro completo ogni 300 secondi, cioè
// il doppio delle letture CloudWatch e la CPU del 12/10/2026. `cfg.lang` vale solo per i testi che il
// watchdog scrive lui (`makeT` qui sotto). Il dettaglio di un allarme (`detail`, il summary del check)
// arriva invece dal giro, quindi nella sua lingua: lo rimette nella lingua dei messaggi
// `nellaLinguaDeiMessaggi`, e solo nei giri che hanno qualcosa da dire.
export const LINGUA_GIRO = 'it'

// Il dettaglio di una transizione, nella lingua dei messaggi. Il `detail` lo scrivono i check con la `t`
// del giro, e i pezzi che lo compongono (soglie, conteggi, nomi) non si possono ritradurre dopo: l'unico
// modo onesto e' rileggerlo da un giro calcolato nell'altra lingua. Costa un giro completo, quindi si
// chiede SOLO quando c'e' una transizione con un dettaglio da scrivere: un giro su tanti, non ogni 300
// secondi (il costo che `LINGUA_GIRO` evita). Il giro in piu' parte dopo quello del watchdog, non insieme,
// e finisce nella cache: chi apre la dashboard in quella lingua lo trova pronto.
// Un dettaglio si sostituisce solo se l'altro giro vede la stessa risorsa con la stessa causa: se nel
// frattempo e' cambiata, il dettaglio giusto resta quello del giro che ha deciso la transizione. Se il
// giro in piu' fallisce, i messaggi partono lo stesso, col dettaglio della lingua del giro.
async function nellaLinguaDeiMessaggi(lang, transitions, ora, fetchStatus) {
  if (!lang || lang === LINGUA_GIRO || !transitions.some((tr) => tr.detail)) return { transitions, ora }
  try {
    const status = await fetchStatus(lang)
    return conDettagliDa(transitions, ora, snapshot(status.services ?? []))
  } catch (err) {
    log.error('watch: dettagli nella lingua dei messaggi non letti, restano nella lingua del giro', { lang, err: err.message })
    return { transitions, ora }
  }
}

export async function runOnce(cfg, deps = {}) {
  const fetchStatus = deps.getStatus ?? statoCondiviso
  // Il giro del watchdog costa quanto quello della dashboard, e finiva solo in un confronto con lo
  // stato precedente: regalarlo alla cache che serve le pagine vuol dire che ogni 300 secondi la UI ha
  // un dato fresco senza che nessuno abbia aspettato. Iniettabile perché `runOnce` è la cosa provata.
  const pubblica = deps.publishStatus ?? publishStatus
  const send = deps.postSlack ?? postSlack
  const sendBot = deps.postBot ?? postBot(cfg)
  const segnaRientrato = deps.segnaRientrato ?? (cfg.botToken ? segnaBot(cfg) : null)
  const readState = deps.loadState ?? loadState
  const writeState = deps.saveState ?? saveState
  const t = makeT(cfg.lang)

  const status = await fetchStatus(LINGUA_GIRO)
  if (fetchStatus !== statoCondiviso) pubblica(LINGUA_GIRO, status)
  const prev = await readState(cfg.stateFile)
  const letto = snapshot(status.services ?? [])
  const { transitions: decise, next } = diffStates(prev, letto, {
    confirmations: cfg.confirmations,
  })
  // Lo stato salvato (`next`) resta quello del giro; cambia solo il testo che esce, su Slack e nei ticket.
  const { transitions, ora } = await nellaLinguaDeiMessaggi(cfg.lang, decise, letto, fetchStatus)
  // Memoria della destinazione usata per ogni allarme aperto: il rientro torna dove è stato aperto.
  const routeMemory = Object.fromEntries(
    Object.entries(prev?.services ?? {})
      .filter(([, v]) => v?.route)
      .map(([k, v]) => [k, v.route]),
  )
  const staging = Boolean(cfg.canaleStaging && cfg.botToken)
  const principale = destinazionePrincipale(cfg)
  const gruppi = splitByRoute(transitions, { routeMemory, notifyCronFailed: cfg.notifyCronFailed, repoData: cfg.repoData, regole: cfg.regole, staging })
  const destinazioni = [
    ['main', gruppi.main, principale],
    // senza una destinazione dedicata ai cron, «mai partito» va nel principale: meglio nel posto
    // sbagliato che in nessun posto
    ['cron', gruppi.cron, cfg.canaleCron && cfg.botToken ? { canale: cfg.canaleCron } : cfg.webhookCron || principale],
    // Il canale data lo scrive il bot; senza canale o senza token, nel principale. Le regole dei
    // canali lo dividono: il rientro torna nello stesso canale perché tag e nome non cambiano.
    ...perCanaleDedicato(gruppi.data, cfg).map(([canale, lista]) => [
      'data',
      lista,
      canale ? { canale } : cfg.canaleData && cfg.botToken ? { canale: cfg.canaleData } : principale,
    ]),
    ['staging', gruppi.staging, staging ? { canale: cfg.canaleStaging } : principale],
  ]

  let ok = true
  for (const [nome, lista, hook] of destinazioni) {
    if (!lista.length) continue
    const payload = slackMessage(lista, { url: cfg.publicUrl, t })
    const inviato = !hook ? true : typeof hook === 'object' ? await sendBot(hook.canale, payload) : await send(hook, payload)
    ok = ok && inviato
    log.info('watch: transizioni', {
      dove: nome,
      n: lista.length,
      inviato: Boolean(hook) && Boolean(inviato),
      servizi: lista.map((x) => `${x.key}:${x.from}→${x.to}`),
    })
    // Ricorda DOVE è stato aperto ogni allarme (per mandarci il rientro) e CHE è stato aperto: senza il
    // secondo, il rientro di un allarme mai annunciato diventa un verde orfano (vedi `rientroOrfano`).
    // Si scrive qui e non nel differ perché è l'invio riuscito a rendere l'allarme "annunciato".
    // Solo il RIENTRO chiude l'allarme. Un alleggerimento (down → degraded) è ancora rosso: se
    // azzerasse il flag, il verde vero che arriva dopo verrebbe scartato come orfano e resteremmo
    // con un allarme aperto che nessuno chiude mai.
    // Il messaggio che apre l'allarme si ricorda (`msg`) quando l'ha scritto il bot: al rientro la sua
    // riga diventa ✅. Resta il PRIMO: un alleggerimento scrive un messaggio nuovo, ma il 🚨 da chiudere
    // e' quello di partenza.
    for (const tr of lista) {
      const voce = next.services[tr.key]
      if (!voce) continue
      if (tr.kind === 'recovery') {
        delete voce.route
        voce.alerted = false
        const msg = voce.msg
        delete voce.msg
        if (inviato && msg && segnaRientrato)
          await segnaRientrato(msg, tr).catch((err) => log.warn('watch: riga non segnata rientrata', { servizio: tr.key, err: err.message }))
      } else {
        voce.route = nome
        voce.alerted = true
        if (!voce.msg && typeof inviato === 'string' && typeof hook === 'object') voce.msg = { canale: hook.canale, ts: inviato }
      }
    }
  }
  if (gruppi.skipped.length) {
    log.info('watch: transizioni taciute (le scrive già il servizio stesso)', {
      servizi: gruppi.skipped.map((x) => `${x.key}:${x.outcome}`),
    })
  }
  // Se un invio FALLISCE non si salva lo stato nuovo: al giro dopo la transizione viene riprovata,
  // invece di essere persa per sempre perché Slack era irraggiungibile per dieci secondi.
  // Gli accessi girano SEMPRE, anche quando l'invio dei servizi e' fallito: sono un canale diverso e
  // una notizia diversa, e legarli vorrebbe dire perdere la seconda per colpa del primo.
  let accessi = { spento: true }
  try {
    accessi = await giroAccessi(cfg, deps, prev)
    if (accessi.stato) next.accessi = accessi.stato
    if (accessi.personali) next.personali = accessi.personali
  } catch (err) {
    log.error('watch: giro accessi fallito', { err: err.message })
  }
  // I ticket vengono DOPO Slack: si aprono solo per i rossi che il canale ha già detto (`alerted`,
  // scritto qui sopra a invio riuscito). Girano anche se un invio è fallito, per la stessa ragione
  // degli accessi, e senza la chiave Linear non fanno niente.
  let ticket = { spento: true }
  try {
    ticket = await (deps.giroTicket ?? giroTicket)(cfg.linear, next.services, ora, { t })
  } catch (err) {
    log.error('watch: giro ticket fallito', { err: err.message })
  }
  if (!ok) return { transitions, sent: false, groups: gruppi, accessi, ticket }
  await writeState(cfg.stateFile, next)
  return { transitions, sent: true, groups: gruppi, accessi, ticket }
}

// ── Il giro degli ACCESSI ──────────────────────────────────────────────────────────────────────────
//
// Tre regole che nessun altro puo' dire (vedi server/accessi.js), con una destinazione loro e uno stato
// suo dentro lo stesso file. Sta a parte dal giro dei servizi per una ragione precisa: quelle sono
// TRANSIZIONI di stato (su → giu → su), queste sono EVENTI (una scrittura e' avvenuta, e non «rientra»).
// Passarle dal differ dei servizi vorrebbe dire inventargli un rientro che non esiste.
//
// Le destinazioni sono due: `teleport.slackWebhook` per tutto e, se c'e', `teleport.canaleFlotta` per la
// salute dei Mac (vedi sotto).
//
// ⚠️ Senza `teleport.slackWebhook` in config non fa NIENTE, e soprattutto non chiama AWS: chi non ha
// configurato la destinazione non paga due letture di CloudWatch ogni cinque minuti.
export async function giroAccessi(cfg, deps = {}, prev = null) {
  const leggiConfig = deps.loadConfig ?? loadConfig
  const stato = deps.statoAccessi ?? statoAccessi
  const send = deps.postSlack ?? postSlack
  const cfgTeleport = leggiConfig().teleport ?? {}
  const hook = cfgTeleport.slackWebhook ?? null
  // I messaggi diretti alle persone (notify/messaggiPersonali.js): spenti senza `messaggiPersonali.acceso`
  // in config o senza il token del bot, che e' l'unico che sa scrivere a una persona.
  const dm = cfg.botToken ? configMessaggiPersonali(cfgTeleport) : null
  if (!hook && !dm) return { spento: true, nuovi: [], sent: null }

  // Quanto sta zitto un segnale che continua ad arrivare (vedi `CALMA_MS`). In config perche' il passo
  // giusto lo decide chi legge il canale, non chi scrive il codice: `teleport.calmaMinuti: 0` per
  // tornare al comportamento di prima, cioe' un messaggio a ogni giro.
  //
  // ⚠️ Il valore ASSENTE si riconosce prima di passare da `Number`, che di `null` e di `''` fa `0`:
  // una riga `calmaMinuti:` lasciata senza valore si legge come «tieni il default» e avrebbe spento la
  // calma del tutto, cioe' il contrario. Un valore che non e' un numero (`mezzora`) e' un errore di
  // chi scrive la config: si tiene il default e lo si dice, invece di decidere al posto suo.
  const grezzo = cfgTeleport.calmaMinuti
  const minuti = grezzo === null || grezzo === undefined || grezzo === '' ? null : Number(grezzo)
  if (minuti !== null && !(Number.isFinite(minuti) && minuti >= 0))
    log.warn('watch: teleport.calmaMinuti non e un numero di minuti, uso il default', { valore: grezzo, default: CALMA_MS / 60_000 })
  const calmaMs = minuti !== null && Number.isFinite(minuti) && minuti >= 0 ? minuti * 60_000 : CALMA_MS

  // ⚠️ TRE ore, non ventiquattro. La finestra non e' la memoria del watchdog: il delta si misura
  // contro l'ultimo messaggio MANDATO (vedi `daAnnunciare`), quindi qui basta coprire il giro piu' il
  // ritardo. Con ventiquattro ore la lettura pescava circa 44.000 eventi contro un tetto di 10.000,
  // cioe' ogni giro leggeva un campione da un quarto e ogni messaggio doveva dichiararsi parziale: i
  // numeri erano stime e i nomi potevano mancare, in un allarme rosso di produzione. Con tre ore si
  // sta sotto al tetto e i conti tornano esatti.
  // Il prezzo, e va saputo: se il watchdog resta giu' piu' di tre ore, le scritture di quel buco non
  // le annuncia nessuno. Con ventiquattro le avrebbe recuperate, ma pagando ogni giro con un numero
  // che nessuno poteva usare.
  const dati = await stato({ ore: 3, fresh: true })
  const sendBot = deps.postBot ?? postBot(cfg)
  // Prima del canale, e indipendenti da lui: un giro senza niente da dire in canale puo' avere un
  // messaggio per una persona, e un invio fallito in canale non deve togliere quello.
  let personali = null
  if (dm) {
    try {
      const fatto = await giroMessaggiPersonali(dati.salute?.macchine ?? [], prev?.personali ?? null, {
        cfg: dm,
        persone: leggiConfig().people ?? null,
        manda: sendBot,
      })
      personali = fatto.stato
    } catch (err) {
      log.error('watch: giro messaggi personali fallito', { err: err.message })
    }
  }
  if (!hook) return { spento: false, nuovi: [], sent: null, stato: null, personali }
  // Le soglie degli avvisi sul dev-env (`teleport.soglieDevEnv`): un valore che non e' un numero tiene
  // il default, come `calmaMinuti` qui sopra.
  const ora = (deps.segnali ?? segnali)(dati, { soglie: soglieDevEnv(cfgTeleport), persone: leggiConfig().people ?? null })
  const { nuovi, stato: statoNuovo } = daAnnunciare(ora, prev?.accessi ?? null, { calmaMs })
  if (!nuovi.length) return { spento: false, nuovi: [], sent: null, stato: statoNuovo, personali }

  // Due destinazioni dal 07/10/2026. Scritture e SSH sono sicurezza e restano dove sono; gli avvisi
  // sulla salute dei Mac (motore, immagine, VM, OOM, doctor…) vanno nel canale della flotta, che il
  // bot del quadro scrive con `chat.postMessage`, come il canale data: niente webhook in piu'. E' la
  // stessa riga che divide i link fra Accessi e Flotta (vedi `linkPagina`).
  // Senza canale o senza token del bot, tutto nel webhook di sempre.
  const canaleFlotta = cfgTeleport.canaleFlotta && cfg.botToken ? cfgTeleport.canaleFlotta : null
  const gruppi = [
    { dove: 'sicurezza', lista: canaleFlotta ? nuovi.filter(diSicurezza) : nuovi, manda: (p) => send(hook, p) },
    { dove: 'flotta', lista: canaleFlotta ? nuovi.filter((s) => !diSicurezza(s)) : [], manda: (p) => sendBot(canaleFlotta, p) },
  ]

  let inviato = true
  const statoDetto = { ...statoNuovo }
  for (const { dove, lista, manda } of gruppi) {
    if (!lista.length) continue
    const testo = lista.map((s) => messaggioAccessi(s, { publicUrl: cfg.publicUrl })).join('\n')
    const ok = await manda({ text: testo })
    log.info('watch: accessi', { dove, n: lista.length, inviato: ok, segnali: lista.map((s) => s.chiave) })
    if (ok) continue
    inviato = false
    // Se un invio fallisce, per i SUOI segnali lo stato non avanza: al giro dopo si riprovano quelli,
    // e non si ripete nell'altro canale quello che e' gia' arrivato.
    for (const s of lista) {
      if (prev?.accessi?.[s.chiave] === undefined) delete statoDetto[s.chiave]
      else statoDetto[s.chiave] = prev.accessi[s.chiave]
    }
  }
  // Con un solo canale l'invio fallito tiene lo stato di prima per intero, come per i servizi.
  return { spento: false, nuovi, sent: inviato, stato: inviato || canaleFlotta ? statoDetto : null, personali }
}

const diSicurezza = (s) => s.tipo === 'scrittura' || s.tipo === 'ssh'

export function startWatcher(env = process.env) {
  const cfg = watchConfig(env)
  if (!destinazionePrincipale(cfg)) {
    log.info('watch: nessun DADAGUARD_SLACK_WEBHOOK né DADAGUARD_WATCH_CANALE col token del bot, notifiche disattivate')
    return null
  }
  log.info('watch: attivo', { ogni: `${cfg.intervalMs / 1000}s`, conferme: cfg.confirmations, stato: cfg.stateFile })
  const tick = () =>
    runOnce(cfg).catch((err) => log.error('watch: giro fallito', { err: err.message }))
  tick() // primo giro subito: prende nota dello stato attuale senza annunciare
  const timer = setInterval(tick, cfg.intervalMs)
  timer.unref?.()
  return timer
}
