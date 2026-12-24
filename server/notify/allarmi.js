import { SQSClient, ReceiveMessageCommand, DeleteMessageBatchCommand } from '@aws-sdk/client-sqs'
import { CloudWatchClient, DescribeAlarmHistoryCommand, DescribeAlarmsCommand, GetMetricDataCommand, ListTagsForResourceCommand } from '@aws-sdk/client-cloudwatch'
import { DescribeServicesCommand, ECSClient } from '@aws-sdk/client-ecs'
import {
  CloudWatchLogsClient,
  DescribeLogGroupsCommand,
  DescribeMetricFiltersCommand,
  FilterLogEventsCommand,
  GetQueryResultsCommand,
  StartQueryCommand,
  StopQueryCommand,
} from '@aws-sdk/client-cloudwatch-logs'
import { clientOpts } from '../runtime/awsClient.js'
import { resolveLogGroup } from '../logs.js'
import { alarmDelServizio, isAutoscalingAlarm } from '../checks/alarms.js'
import { resolveServices } from '../status.js'
import { makeT } from '../i18n.js'
import { log } from '../log.js'
import { stripOrgEnv } from '../util/envToken.js'
import { ripulisci } from '../util/ripulisci.js'
import { CHIAVI } from '../meta/tags.js'
import { envTag, postSlack } from './slack.js'
import { chiamaSlack, globNome, quadroConfig, regoleSquadre, squadraDiRegole } from './quadro.js'
import { regioneDaUrl } from './eventi.js'

// Gli ALLARMI CloudWatch detti da Dadaguard, nel momento in cui cambiano stato.
//
// Perché esiste: fino a qui ogni modulo d'allarme dell'infrastruttura aveva il SUO recapito (allarme →
// SNS → una Lambda che traduce e scrive su Slack), e ognuno diceva «guarda i log» senza guardarli. Il
// 21/10/2026 un allarme di memoria su un servizio ECS ha detto solo questo, e per sapere che cosa stava
// facendo il task (un job che aveva gonfiato un worker da 0,8 a 1,85 GB, poi ucciso e ripartito) è
// servito un quarto d'ora di query a mano. Qui la stessa ricerca la fa Dadaguard, e la mette nel thread
// del messaggio.
//
// Da dove arrivano: l'evento EventBridge `CloudWatch Alarm State Change`, che ogni account inoltra sul
// bus di Dadaguard, e una regola mette in una coda SQS SOLO sua (`DADAGUARD_ALLARMI_CODA`). Non la coda
// del quadro: quel lettore cancella tutto quello che legge, anche quello che non capisce, e se le due
// cose passassero dalla stessa coda un allarme potrebbe finire cancellato dal lettore sbagliato.
//
// Che cosa si dice, e che cosa no (le regole stanno in `decidi`, tutte su dati che l'evento porta):
//   ALARM                 🚨, o ⚠️ se il tag `severity` dice che è da guardare e non da svegliarsi
//   ALARM → OK            ✅ rientrato, nel thread del 🚨, che diventa ✅ anche lui
//   INSUFFICIENT_DATA     ⚠️ l'allarme non sa dire
//   INSUFFICIENT → OK     ✅ solo se prima del buco l'allarme suonava (lo dice la sua storia). L'OK di
//                         un allarme appena nato non è un rientro: nessun guasto è mai stato detto
//   INSUFFICIENT → ALARM  con la finestra INTERA vuota è un allarme che non ha ancora mai visto un dato
//                         (un heartbeat appena applicato): ℹ️, e il suo OK non si dice
// Gli allarmi di autoscaling non si dicono mai: scalano, non avvisano.
//
// Allarmi a catena: un guasto solo ne accende spesso tre o quattro, uno per ogni pezzo che guarda (il
// database, l'API davanti, il bilanciatore davanti all'API), e nel canale arrivano come incidenti
// diversi. Chi crea l'allarme a valle lo dice col tag `depends-on`, che nomina (separati da spazi) gli
// allarmi di cui è conseguenza. Se uno di quelli sta già suonando, questo non apre un messaggio nuovo:
// va nel thread di quello, con una riga che dice di chi è conseguenza, e il suo rientro lo segue lì.
// Se il messaggio a monte non si conosce (Dadaguard ripartito nel frattempo, o recapito col webhook),
// la riga c'è lo stesso, ma il messaggio è nuovo. Se il valle arriva prima del monte, esce da solo:
// si raggruppa solo quello che si sa già.
//
// Dove: un allarme di staging nel canale di staging (DADAGUARD_STAGING_CANALE), se c'è; poi le
// regole dei canali (DADAGUARD_ALLARMI_CANALI), che prendono un allarme dal valore del
// suo tag `dadaguard:slack` o dal suo nome breve; poi la squadra, dal tag `team` (o `dadaguard:team`)
// o, senza tag, dalla regola delle squadre del quadro (DADAGUARD_QUADRO_SQUADRE) sul nome, manda nel
// canale di quella squadra (DADAGUARD_ALLARMI_SQUADRE_CANALI); tutto il resto nel canale principale. Il rientro va dove è
// andato l'allarme, perché tag e nome sono gli stessi.
//
// La lingua: `DADAGUARD_ALLARMI_LANG`, inglese di default. Le DESCRIZIONI degli allarmi le scrive chi li
// crea (nell'IaC), e arrivano così come sono.
//
// Configurazione:
//   DADAGUARD_ALLARMI_CODA          l'indirizzo della coda. Senza, niente di questo file parte
//   DADAGUARD_ALLARMI_CANALE        id del canale (`C0…`) dove il bot scrive gli allarmi. Col bot il
//                                   messaggio ha un thread, e i log ci vanno dentro. Senza, si usa il
//                                   webhook principale e i log stanno in coda al messaggio, più corti
//   DADAGUARD_ALLARMI_SQUADRE_CANALI  il canale degli allarmi di ogni squadra, scritto dal bot:
//                                   `platform=C0AAA;product=C0BBB`. Una squadra che non c'è va nel
//                                   canale principale. Un allarme acceso che ci arriva senza tag
//                                   `team` lo dice in una riga, con l'etichetta da aggiungere
//   DADAGUARD_ALLARMI_DATA_CANALE   il canale della squadra data (lo stesso del watchdog). Vale come
//                                   `data=` della riga sopra, se lì `data` non c'è
//   DADAGUARD_ALLARMI_CANALI        canali dedicati a una parte degli allarmi, scritti dal bot:
//                                   `C0AAA=pipeline-a,ingest-*;C0BBB=pipeline-b,legacy-*`. Un elemento
//                                   SENZA `*` è il valore del tag `dadaguard:slack` dell'allarme; uno
//                                   CON `*` è un glob sul nome breve (senza `<org>-<env>-`); uno che
//                                   inizia con `!` è un glob di nomi che la regola NON prende. Vince la
//                                   prima regola che prende l'allarme, e vince sulla squadra: serve a
//                                   dividere il canale di una squadra in più canali. Un allarme che
//                                   nessuna regola prende va dove andava prima
//   DADAGUARD_STAGING_CANALE        lo stesso canale del watchdog: ogni allarme di un account di staging
//                                   va lì, scritto dal bot, e vince su regole e squadre. Così staging
//                                   non finisce mai nei canali di produzione. Senza, staging va dove va
//                                   la produzione
//   DADAGUARD_SLACK_BOT_TOKEN       il bot del quadro, che deve essere nei canali
//   DADAGUARD_ALLARMI_LANG          `en` (default) o `it`

const VISIBILITA_S = 120
// How long after an empty first read the logs are read again: Logs Insights can miss lines written less
// than a minute before the query, and an alarm on a single error fires inside that minute.
const RILETTURA_MS = 60_000

export function allarmiConfig(env = process.env) {
  return {
    coda: env.DADAGUARD_ALLARMI_CODA || null,
    canale: env.DADAGUARD_ALLARMI_CANALE || null,
    canaleData: env.DADAGUARD_ALLARMI_DATA_CANALE || null,
    canaliSquadre: canaliDelleSquadre(env.DADAGUARD_ALLARMI_SQUADRE_CANALI),
    canali: regoleCanali(env.DADAGUARD_ALLARMI_CANALI),
    canaleStaging: env.DADAGUARD_STAGING_CANALE || null,
    webhook: env.DADAGUARD_SLACK_WEBHOOK || null,
    botToken: env.DADAGUARD_SLACK_BOT_TOKEN || null,
    squadre: quadroConfig(env).squadre,
    publicUrl: env.DADAGUARD_PUBLIC_URL || null,
    lang: env.DADAGUARD_ALLARMI_LANG || 'en',
  }
}

// ── L'evento ───────────────────────────────────────────────────────────────────────────────────────

const STATI = new Set(['OK', 'ALARM', 'INSUFFICIENT_DATA'])
const quando = (x) => (x && Number.isFinite(Date.parse(x)) ? new Date(x).toISOString() : null)
const stringa = (x, max = 4000) => (typeof x === 'string' ? x.slice(0, max) : '')

// Il messaggio della coda → l'allarme che serve qui, o `null` se non è un cambio di stato di un allarme.
// La forma è quella di EventBridge: `detail.state`, `detail.previousState`, `detail.configuration`.
// Pura/testabile.
export function normalizzaAllarme(corpo) {
  let m = corpo
  if (typeof m === 'string') {
    try {
      m = JSON.parse(m)
    } catch {
      return null
    }
  }
  if (!m || typeof m !== 'object') return null
  if (m.source !== 'aws.cloudwatch' || m['detail-type'] !== 'CloudWatch Alarm State Change') return null
  const d = m.detail ?? {}
  const nome = stringa(d.alarmName, 255)
  const stato = d.state?.value
  if (!nome || !STATI.has(stato)) return null
  const metriche = (d.configuration?.metrics ?? [])
    .map((x) => x?.metricStat)
    .filter(Boolean)
    .map((s) => ({
      namespace: stringa(s.metric?.namespace, 255),
      nome: stringa(s.metric?.name, 255),
      dimensioni: Object.fromEntries(Object.entries(s.metric?.dimensions ?? {}).map(([k, v]) => [String(k), String(v)])),
      periodo: Number(s.period) || 60,
      stat: stringa(s.stat, 50),
    }))
  let dati = null
  try {
    dati = d.state?.reasonData ? JSON.parse(d.state.reasonData) : null
  } catch {
    dati = null
  }
  return {
    id: stringa(m.id, 100) || null,
    nome,
    arn: stringa(m.resources?.[0], 512) || null,
    conto: stringa(m.account, 20),
    regione: stringa(m.region, 30),
    stato,
    prima: STATI.has(d.previousState?.value) ? d.previousState.value : null,
    motivo: stringa(d.state?.reason, 1000),
    descrizione: stringa(d.configuration?.description, 1024).trim(),
    quando: quando(d.state?.timestamp) ?? quando(m.time),
    // I punti valutati, per la finestra dei log: `evaluatedDatapoints[].timestamp` dice da quando
    // l'allarme stava guardando.
    valutati: (dati?.evaluatedDatapoints ?? []).map((p) => Date.parse(p?.timestamp)).filter(Number.isFinite),
    metriche,
    composto: Boolean(d.configuration?.alarmRule),
  }
}

// «no datapoints were received for 3 periods and 3 missing datapoints»: la finestra INTERA è vuota.
// Con anche un solo punto non lo è, e l'ALARM resta un guasto. Pura.
const RE_FINESTRA_VUOTA = /no datapoints were received for (\d+) periods? and (\d+) missing datapoints/
export function finestraVuota(motivo = '') {
  const m = RE_FINESTRA_VUOTA.exec(motivo)
  return Boolean(m) && m[1] === m[2]
}

// L'ultimo episodio prima di questo OK, dalla storia dell'allarme (le voci `StateUpdate`, dalla più
// recente): che stato c'era prima del buco di dati, e se l'ultimo ALARM era nato senza dati. Pura.
export function letturaStoria(voci = []) {
  let primaDelBuco = null
  let allarmeNatoSenzaDati = null
  for (const v of voci) {
    let h
    try {
      h = JSON.parse(v?.HistoryData ?? '{}')
    } catch {
      continue
    }
    const nuovo = h?.newState?.stateValue
    const vecchio = h?.oldState?.stateValue
    if (primaDelBuco === null && nuovo === 'INSUFFICIENT_DATA' && vecchio) primaDelBuco = vecchio
    if (allarmeNatoSenzaDati === null && nuovo === 'ALARM') allarmeNatoSenzaDati = vecchio === 'INSUFFICIENT_DATA' && finestraVuota(h?.newState?.stateReason ?? '')
    if (primaDelBuco !== null && allarmeNatoSenzaDati !== null) break
  }
  return { primaDelBuco, allarmeNatoSenzaDati: Boolean(allarmeNatoSenzaDati) }
}

// Che cosa dire di questo cambio di stato: `{ tipo, emoji }` o `null` per tacere. `storia` è il
// risultato di `letturaStoria`, chiesto solo quando serve (un OK). Pura/testabile.
export function decidi(a, { storia = null, severita = null } = {}) {
  if (!a || a.composto) return null
  if (isAutoscalingAlarm({ AlarmName: a.nome })) return null
  if (a.stato === 'ALARM') {
    if (a.prima === 'INSUFFICIENT_DATA' && finestraVuota(a.motivo)) return { tipo: 'nuovo', emoji: 'ℹ️' }
    return { tipo: 'acceso', emoji: /^(low|warning|medium)$/i.test(severita ?? '') ? '⚠️' : '🚨' }
  }
  if (a.stato === 'INSUFFICIENT_DATA') return { tipo: 'senzaDati', emoji: '⚠️' }
  // OK
  if (a.prima === 'ALARM') return storia?.allarmeNatoSenzaDati ? null : { tipo: 'rientro', emoji: '✅' }
  if (a.prima === 'INSUFFICIENT_DATA') return storia?.primaDelBuco === 'ALARM' && !storia.allarmeNatoSenzaDati ? { tipo: 'rientro', emoji: '✅' } : null
  return null
}

// Un allarme zittito da chi l'ha creato: notifiche spente, o nessuna azione su nessuno stato e nessun
// tag `team`. Il tag e' il recapito per Dadaguard: un allarme che lo porta senza azioni SNS e' fatto
// apposta per parlare solo da qui, e tacerlo vorrebbe dire non dirlo a nessuno. Puro.
export function zittito(x, tag = {}) {
  if (x?.ActionsEnabled === false) return true
  if (notificaSpenta(tag)) return true
  // Un allarme che comanda lo scaling scala, non avvisa: il nome non basta a riconoscerlo (solo quelli
  // del target tracking hanno un prefisso fisso), lo dice l'azione `:scalingPolicy:`.
  if (isAutoscalingAlarm(x)) return true
  if (squadraDaTag(tag)) return false
  return ![...(x?.AlarmActions ?? []), ...(x?.OKActions ?? []), ...(x?.InsufficientDataActions ?? [])].length
}

// Il tag `notify=off` (o `dadaguard:notify=off`): l'allarme serve a chi guarda CloudWatch o a un
// riepilogo, e un altro messaggio dice gia' la stessa cosa su Slack. Vince anche sul tag `team`, che
// spesso arriva dai tag di default del provider e non e' una scelta di chi ha creato l'allarme. Pura.
export function notificaSpenta(tag = {}) {
  return String(tag.notify ?? tag['dadaguard:notify'] ?? '').trim().toLowerCase() === 'off'
}

// The tag `close=manual` (or `dadaguard:close=manual`): an alarm that counts events (failed runs, lost
// files) goes back to OK on its own once a window passes with no new event, but the lost work is still
// lost. Its OK is not a recovery: the thread says the alarm went quiet, and the ✅ comes only when a
// person marks it handled (`controllaChiusure`). Pure.
export function chiusuraAMano(tag = {}) {
  return String(tag.close ?? tag['dadaguard:close'] ?? '').trim().toLowerCase() === 'manual'
}

// Una chiamata interrotta dal nostro timeout (l'AbortController di `chiamaSlack`) non dice com'è
// finita: Slack può aver già pubblicato il messaggio. Pura.
export function interrotta(err) {
  return err?.name === 'AbortError' || /operation was aborted/i.test(err?.message ?? '')
}

// Il messaggio che il bot ha appena mandato in `canale`, se Slack l'ha pubblicato nonostante la
// chiamata interrotta: fra gli ultimi del canale da `da` (ms), scritto da un bot, con la stessa prima
// riga. Il `ts`, o `null`. Un messaggio dentro un thread non sta nella cronologia del canale: lì
// risponde `null`, e l'evento si riprova.
export async function messaggioGiaScritto(canale, testo, { api, da }) {
  const testa = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').split('\n')[0]
  const cercata = testa(testo)
  const r = await api('conversations.history', { channel: canale, oldest: String(Math.floor(da / 1000) - 5), limit: '50' })
  return (r.messages ?? []).find((m) => m.bot_id && testa(m.text) === cercata)?.ts ?? null
}

// La squadra dell'allarme dai suoi tag: `team`, oppure `dadaguard:team`, la chiave che i servizi
// portano già (server/meta/tags.js). Chi copia i tag del servizio sui suoi allarmi non deve
// tradurli. Pura.
export function squadraDaTag(tag = {}) {
  return String(tag.team ?? tag[CHIAVI.team] ?? '').trim().toLowerCase()
}

// DADAGUARD_ALLARMI_SQUADRE_CANALI: `squadra=canale;…` → `{ squadra: canale }`, squadre in minuscolo.
// Le coppie senza squadra o senza canale si scartano. Pura.
export function canaliDelleSquadre(riga = '') {
  const out = {}
  for (const coppia of String(riga ?? '').split(';')) {
    const [squadra, canale] = coppia.split('=').map((x) => x?.trim())
    if (squadra && canale) out[squadra.toLowerCase()] = canale
  }
  return out
}

// Il canale della squadra: quello della mappa, e per `data` anche DADAGUARD_ALLARMI_DATA_CANALE.
// `null` se la squadra non ne ha uno. Pura.
export function canaleDellaSquadra(cfg = {}, squadra = '') {
  if (!squadra) return null
  return cfg.canaliSquadre?.[squadra] ?? (squadra === 'data' ? cfg.canaleData ?? null : null)
}

// Le regole di DADAGUARD_ALLARMI_CANALI, nell'ordine scritto: `canale=elemento,elemento;…`. Gli
// elementi senza `*` sono valori del tag `dadaguard:slack`, quelli con `*` glob sul nome breve, quelli
// con `!` davanti glob di nomi esclusi (vincono su tag e glob della stessa regola). Una regola senza
// canale o senza elementi si scarta. Pura.
export function regoleCanali(riga = '') {
  return String(riga ?? '')
    .split(';')
    .map((x) => x.split('='))
    .filter(([canale, el]) => canale?.trim() && el?.trim())
    .map(([canale, el]) => {
      const tutti = el.split(',').map((x) => x.trim()).filter(Boolean)
      const elementi = tutti.filter((x) => !x.startsWith('!'))
      return {
        canale: canale.trim(),
        slack: elementi.filter((x) => !x.includes('*')).map((x) => x.toLowerCase()),
        glob: elementi.filter((x) => x.includes('*')).map(globNome),
        tranne: tutti.filter((x) => x.startsWith('!') && x.length > 1).map((x) => globNome(x.slice(1))),
      }
    })
    .filter((r) => r.slack.length || r.glob.length)
}

// Il canale dedicato di un allarme: la prima regola il cui valore di `dadaguard:slack` è quello del
// tag, o il cui glob prende il nome breve, e che non lo esclude per nome. `null` se nessuna. Pura.
export function canaleDaRegole(regole = [], tag = {}, nomeBreve = '') {
  const slack = String(tag[CHIAVI.slack] ?? '').trim().toLowerCase()
  const nome = String(nomeBreve ?? '')
  const escluso = (r) => nome && (r.tranne ?? []).some((g) => g.test(nome))
  return regole.find((r) => !escluso(r) && ((slack && r.slack.includes(slack)) || (nome && r.glob.some((g) => g.test(nome)))))?.canale ?? null
}

export { ripulisci }

// ── Allarmi a catena ───────────────────────────────────────────────────────────────────────────────

const TAG_CAUSE = 'depends-on'
const MAX_CAUSE = 5
// Oltre questo tempo un messaggio aperto non si usa più come thread: se l'allarme a monte è rimasto
// acceso per ore, un guasto nuovo a valle merita il suo messaggio.
const MAX_APERTO_MS = 6 * 3_600_000

// Gli allarmi detti col bot e non ancora rientrati: nome → `{ ts, canale, quando, figlio }`. `figlio`
// dice che il messaggio sta nel thread di un altro. In memoria: dopo un riavvio si riparte vuoti.
// `attesa: true` marks a `close=manual` alarm that went quiet and waits for a person to close it;
// `testa` is its name as the channel shows it (`\`name\` [PROD]`), for the closing line.
const APERTI = new Map()

// I nomi del tag `depends-on`, separati da spazi (le virgole AWS non le accetta nei valori). Pura.
export function causeDichiarate(tag = {}) {
  return String(tag[TAG_CAUSE] ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_CAUSE)
}

// La prima delle cause che ha un messaggio aperto in testa al canale (non in un thread), recente. Pura.
// `chiaveDi` maps a cause name to the key of a message rebuilt from Slack (`chiaveSlack`), when there is one.
export function padreAperto(cause = [], aperti = new Map(), ora = Date.now(), chiaveDi = null) {
  for (const nome of cause) {
    const x = aperti.get(nome) ?? (chiaveDi ? aperti.get(chiaveDi(nome)) : undefined)
    if (x && !x.figlio && ora - x.quando < MAX_APERTO_MS) return { nome, ...x }
  }
  return null
}

// ── After a restart ─────────────────────────────────────────────────────────────────────────────────

// APERTI lives in memory, so a restart empties it: the ✅ of an alarm that fired before the restart would
// leave its thread, a downstream alarm would not join its cause's thread, and an alarm with notify=off
// would never close. The channel still knows which 🚨 were posted and not closed, so the map is rebuilt
// from there. The line shows the short name and the environment only: rebuilt entries use this key. Pure.
export function chiaveSlack(nome, ambiente = null) {
  return `slack:${stripOrgEnv(nome) || nome}${envTag(ambiente)}`
}

const EMOJI_SLACK = { ':rotating_light:': '🚨', ':warning:': '⚠️', ':white_check_mark:': '✅', ':hourglass_flowing_sand:': '⏳' }

// The head of a bot line: `{ chiave, aperto: true }` for a firing alarm (🚨, or ⚠️ with no state word),
// `{ chiave, aperto: true, attesa: true }` for a `close=manual` alarm gone quiet (⏳),
// `{ chiave, aperto: false }` for a recovery (✅), `null` for anything else: log lines in a thread,
// "no data" lines, other text. Slack may return the emoji as a shortcode. Pure.
export function testaSlack(testo = '') {
  let s = String(testo ?? '')
  for (const [codice, emoji] of Object.entries(EMOJI_SLACK)) if (s.startsWith(codice)) s = emoji + s.slice(codice.length)
  const m = /^(🚨|⚠️|✅|⏳) `([^`\n]+)`((?: \[[^\]\n]+\])?)(.*)/.exec(s)
  if (!m) return null
  const chiave = `slack:${m[2]}${m[3]}`
  if (m[1] === '✅') return { chiave, aperto: false }
  if (m[1] === '⏳') return { chiave, aperto: true, attesa: true }
  return /^(:|\s·|$)/.test(m[4]) ? { chiave, aperto: true } : null
}

// The head of an open alarm's line with its 🚨 (or ⚠️, ⏳) turned into ✅ and the rest left as it was: once
// the alarm is over, the message in the channel says so at a glance, not only the reply in its thread.
// `null` when the line is not the head of an open alarm. Pure.
export function testaChiusa(testo = '') {
  let s = String(testo ?? '')
  for (const [codice, emoji] of Object.entries(EMOJI_SLACK)) if (s.startsWith(codice)) s = emoji + s.slice(codice.length)
  if (!testaSlack(s)?.aperto) return null
  return s.replace(/^(?:🚨|⚠️|⏳)/u, '✅')
}

// Turns the 🚨 at `ts` into a ✅ (`chat.update`, the bot's own message, so `chat:write` is enough). The
// text is read back from Slack when not given: after a restart only the channel knows it. Says whether it
// changed the message.
export async function segnaChiuso(api, canale, ts, testo = null) {
  let attuale = testo
  if (attuale == null) {
    const r = await api('conversations.replies', { channel: canale, ts, limit: '1' })
    attuale = (r.messages ?? []).find((m) => m.ts === ts)?.text
  }
  const nuovo = testaChiusa(attuale)
  if (!nuovo) return false
  await api('chat.update', { channel: canale, ts, text: nuovo })
  return true
}

// Every channel an alarm can be posted to with the bot. Pure.
export function canaliAllarmi(cfg = {}) {
  const tutti = [cfg.canale, cfg.canaleData, ...Object.values(cfg.canaliSquadre ?? {}), ...(cfg.canali ?? []).map((r) => r.canale)]
  return [...new Set(tutti.filter(Boolean))]
}

const perTs = (a, b) => Number(a.ts) - Number(b.ts)

// Rebuilds the open alarms from the channels: the bot's firing lines of the last MAX_APERTO_MS with no
// recovery after them, at the top of the channel and inside their threads. A channel that cannot be
// read is skipped: alarms keep working, only without the thread. Returns how many are open.
export async function riapriDaSlack(cfg, { api, aperti = APERTI, ora = Date.now() } = {}) {
  const io = await api('auth.test', {}).then((r) => r.bot_id ?? null, () => null)
  const nostro = (m) => m.bot_id && (!io || m.bot_id === io)
  for (const canale of canaliAllarmi(cfg)) {
    try {
      const r = await api('conversations.history', { channel: canale, oldest: String(Math.floor((ora - MAX_APERTO_MS) / 1000)), limit: '200' })
      const inTesta = (r.messages ?? []).filter((m) => nostro(m) && (!m.thread_ts || m.thread_ts === m.ts)).sort(perTs)
      for (const m of inTesta) {
        const testa = testaSlack(m.text)
        if (!testa) continue
        // A ✅ at the top is a recovery, or a 🚨 turned green when its alarm closed: in that thread a
        // downstream alarm may still be open, so the thread is read all the same.
        if (!testa.aperto) aperti.delete(testa.chiave)
        else aperti.set(testa.chiave, { ts: m.ts, canale, quando: Number(m.ts) * 1000, figlio: false, ...(testa.attesa ? { attesa: true } : {}) })
        if (!m.reply_count) continue
        const rr = await api('conversations.replies', { channel: canale, ts: m.ts, limit: '200' })
        for (const x of (rr.messages ?? []).filter((x) => nostro(x) && x.ts !== m.ts).sort(perTs)) {
          const figlio = testaSlack(x.text)
          // ⏳ in the thread of its own 🚨: the alarm is still open, now waiting for a person.
          if (figlio?.attesa && aperti.has(figlio.chiave)) aperti.get(figlio.chiave).attesa = true
          else if (figlio?.aperto) aperti.set(figlio.chiave, { ts: m.ts, canale, quando: Number(x.ts) * 1000, figlio: figlio.chiave !== testa.chiave })
          else if (figlio) aperti.delete(figlio.chiave)
        }
      }
    } catch (err) {
      log.warn('allarmi: canale non riletto', { canale, err: err.message })
    }
  }
  return aperti.size
}

// ── Old 🚨 turned green ─────────────────────────────────────────────────────────────────────────────

// How far back the startup sweep looks, and the pause between two of its Slack calls: it runs in the
// background and must stay well under Slack's per-minute limits, so the alarms never wait for it.
const BONIFICA_MS = 30 * 24 * 3_600_000
const BONIFICA_PAUSA_MS = 1_300
const BONIFICA_PAGINE = 50

const RE_RIGA = /^(?:<![^>\n]+>\s*)?(🚨|⚠️|⏳|✅|:rotating_light:|:warning:|:hourglass_flowing_sand:|:white_check_mark:) `([^`\n]+)`((?: \[[^\]\n]+\])?)/u
const ROSSE = new Set(['🚨', '⚠️', '⏳', ':rotating_light:', ':warning:', ':hourglass_flowing_sand:'])

// The bot lines of a message that name an alarm or a resource: `{ i, chiave, rossa }` per line, `i` its
// index. An alarm message has one (its head), a watchdog message one per resource. Pure.
export function righeAllarme(testo = '') {
  return String(testo ?? '')
    .split('\n')
    .map((riga, i) => {
      const m = RE_RIGA.exec(riga)
      return m ? { i, chiave: `slack:${m[2]}${m[3]}`, rossa: ROSSE.has(m[1]) } : null
    })
    .filter(Boolean)
}

// The text with the 🚨 (⚠️, ⏳) of the lines at `indici` turned into ✅, the rest as it was. Pure.
export function verdeRighe(testo = '', indici = []) {
  const quali = new Set(indici)
  return String(testo ?? '')
    .split('\n')
    .map((riga, i) => (quali.has(i) ? riga.replace(/^((?:<![^>\n]+>\s*)?)(?:🚨|⚠️|⏳|:rotating_light:|:warning:|:hourglass_flowing_sand:)/u, '$1✅') : riga))
    .join('\n')
}

// Which red lines of the channel's top-level bot messages (oldest first) are over: a line whose
// alarm got a ✅ after it, at the top of the channel (before the ✅ answered in the thread) or as the
// last word on that alarm in the message's own thread (`risposte`: ts → the thread's bot messages).
// Returns ts → line indexes to turn green. A line with no ✅ after it stays red: its alarm may still be
// firing. Pure.
export function righeChiuse(messaggi = [], risposte = new Map()) {
  const rosse = new Map() // chiave → [{ ts, i }]
  const chiuse = new Map()
  const chiudi = (ts, i) => chiuse.set(ts, [...(chiuse.get(ts) ?? []), i])
  for (const m of messaggi) {
    for (const r of righeAllarme(m.text)) {
      if (r.rossa) rosse.set(r.chiave, [...(rosse.get(r.chiave) ?? []), { ts: m.ts, i: r.i }])
      else {
        for (const x of rosse.get(r.chiave) ?? []) chiudi(x.ts, x.i)
        rosse.delete(r.chiave)
      }
    }
  }
  for (const lista of rosse.values()) {
    for (const x of lista) {
      const testa = righeAllarme(messaggi.find((m) => m.ts === x.ts)?.text).find((r) => r.i === x.i)
      const ultima = (risposte.get(x.ts) ?? [])
        .filter((y) => y.ts !== x.ts)
        .flatMap((y) => righeAllarme(y.text))
        .filter((r) => r.chiave === testa?.chiave)
        .pop()
      if (ultima && !ultima.rossa) chiudi(x.ts, x.i)
    }
  }
  return chiuse
}

// At startup, in the background: the bot's 🚨 of the last BONIFICA_MS whose alarm is already over turn
// ✅, as the recoveries from now on do on their own. Written for the 🚨 posted before that existed; it
// costs little once they are green, because only a red line's thread is read. A message that cannot be
// read or edited is skipped and tried again at the next start. Returns how many messages it changed.
export async function bonificaVerdi(cfg, { api, ora = Date.now(), dormi = (ms) => new Promise((r) => setTimeout(r, ms).unref?.()), pausaMs = BONIFICA_PAUSA_MS } = {}) {
  const io = await api('auth.test', {}).then((r) => r.bot_id ?? null, () => null)
  const nostro = (m) => m.bot_id && (!io || m.bot_id === io)
  let cambiati = 0
  for (const canale of canaliAllarmi(cfg)) {
    try {
      const tutti = []
      let cursor = ''
      for (let p = 0; p < BONIFICA_PAGINE; p++) {
        const r = await api('conversations.history', { channel: canale, oldest: String(Math.floor((ora - BONIFICA_MS) / 1000)), limit: '200', ...(cursor ? { cursor } : {}) })
        tutti.push(...(r.messages ?? []))
        cursor = r.response_metadata?.next_cursor ?? ''
        if (!cursor) break
        await dormi(pausaMs)
      }
      const inTesta = tutti.filter((m) => nostro(m) && (!m.thread_ts || m.thread_ts === m.ts)).sort(perTs)
      // The threads to read: only of the red lines no ✅ at the top closes, and only if they have replies.
      const senza = righeChiuse(inTesta)
      const risposte = new Map()
      for (const m of inTesta) {
        if (!m.reply_count) continue
        const rosse = righeAllarme(m.text).filter((r) => r.rossa && !(senza.get(m.ts) ?? []).includes(r.i))
        if (!rosse.length) continue
        await dormi(pausaMs)
        const rr = await api('conversations.replies', { channel: canale, ts: m.ts, limit: '200' }).catch(() => null)
        if (rr) risposte.set(m.ts, (rr.messages ?? []).filter(nostro).sort(perTs))
      }
      for (const [ts, indici] of righeChiuse(inTesta, risposte)) {
        const m = inTesta.find((x) => x.ts === ts)
        await dormi(pausaMs)
        try {
          await api('chat.update', { channel: canale, ts, text: verdeRighe(m.text, indici) })
          cambiati++
        } catch (err) {
          log.warn('allarmi: vecchio 🚨 non reso verde', { canale, messaggio: ts, err: err.message })
        }
      }
    } catch (err) {
      log.warn('allarmi: canale non bonificato', { canale, err: err.message })
    }
  }
  return cambiati
}

// ── Closed by hand ──────────────────────────────────────────────────────────────────────────────────

// How often the quiet `close=manual` alarms are checked for a person's ✅.
const CHIUSURE_MS = 2 * 60_000
const REAZIONI_CHIUSURA = new Set(['white_check_mark', 'heavy_check_mark', 'ballot_box_with_check'])
const RE_SPUNTA = /✅|✔️|☑️|:white_check_mark:|:heavy_check_mark:|:ballot_box_with_check:/

// Who closed an alarm by hand, from its thread (`conversations.replies`, the 🚨 first): the first person
// with a ✅ reaction on the 🚨, or the first person who wrote a ✅ in the thread. `null` if nobody. Pure.
export function chiHaChiuso(messaggi = [], ts) {
  const radice = messaggi.find((m) => m.ts === ts)
  const reazione = (radice?.reactions ?? []).find((r) => REAZIONI_CHIUSURA.has(r.name) && r.users?.length)
  if (reazione) return reazione.users[0]
  const risposta = messaggi.find((m) => m.ts !== ts && !m.bot_id && m.user && RE_SPUNTA.test(m.text ?? ''))
  return risposta?.user ?? null
}

// The name as the channel shows it, from a key rebuilt from Slack: `slack:api-5xx [PROD]` → `` `api-5xx` [PROD] ``. Pure.
export function testaDaChiave(chiave = '') {
  const m = /^slack:(.+?)((?: \[[^\]]+\])?)$/.exec(chiave)
  return m ? `\`${m[1]}\`${m[2]}` : `\`${chiave}\``
}

// Closes the quiet `close=manual` alarms that a person marked handled: the ✅ goes in the thread of the
// 🚨, and the alarm leaves the open ones. A thread that cannot be read is tried again next round.
// Returns how many were closed.
export async function controllaChiusure(cfg, { api, aperti = APERTI, t = makeT(cfg.lang) } = {}) {
  let chiusi = 0
  for (const [chiave, x] of [...aperti]) {
    if (!x.attesa) continue
    try {
      const r = await api('conversations.replies', { channel: x.canale, ts: x.ts, limit: '200' })
      const chi = chiHaChiuso(r.messages ?? [], x.ts)
      if (!chi) continue
      const testo = `✅ ${x.testa ?? testaDaChiave(chiave)} ${t('allarmi.chiuso')}: ${t('allarmi.chiusoDettaglio', { chi: `<@${chi}>` })}`
      await api('chat.postMessage', { channel: x.canale, thread_ts: x.ts, text: testo, unfurl_links: false })
      if (!x.figlio) {
        const radice = (r.messages ?? []).find((m) => m.ts === x.ts)
        await segnaChiuso(api, x.canale, x.ts, radice?.text ?? null).catch((err) => log.warn('allarmi: messaggio non segnato chiuso', { allarme: chiave, err: err.message }))
      }
      aperti.delete(chiave)
      chiusi++
      log.info('allarmi: chiuso a mano', { allarme: chiave })
    } catch (err) {
      log.warn('allarmi: chiusura a mano non letta', { allarme: chiave, err: err.message })
    }
  }
  return chiusi
}

// ── Il testo ───────────────────────────────────────────────────────────────────────────────────────

// La prima frase di una descrizione: su un rientro la descrizione intera parla del GUASTO, e incollata
// accanto a ✅ direbbe il contrario dello stato. La prima frase dice di che cosa si parla. Pura.
export function primaFrase(s = '') {
  const t = String(s).replace(/\s+/g, ' ').trim()
  const i = t.search(/[.!?](\s|$)/)
  return (i > 0 ? t.slice(0, i) : t).trim()
}

const MAX_DESCRIZIONE = 600

// Le etichette con cui una descrizione introduce cosa fare: `Fix: …`, `Action: …` (anche in italiano).
const RE_AZIONE = /(?:^|[\s.;:])(?:fix|action|azione|rimedio)\s*:\s*/gi

// Una descrizione in tre parti, per la riga del canale: il FATTO (la prima frase), la SPIEGAZIONE (il
// resto, che va nel thread) e l'AZIONE (quello che segue l'ultima etichetta `Fix:`/`Action:`). Chi
// legge il canale di notte deve trovare cosa e' successo e cosa fare, non come funziona l'allarme. Pura.
export function partiDescrizione(s = '') {
  const t = String(s).replace(/\s+/g, ' ').trim()
  let ultimo = null
  for (const m of t.matchAll(RE_AZIONE)) ultimo = m
  const prima = ultimo ? t.slice(0, ultimo.index).trim() : t
  const azione = ultimo ? t.slice(ultimo.index + ultimo[0].length).trim().replace(/[.\s]+$/, '') : ''
  const fatto = primaFrase(prima)
  const spiegazione = prima.slice(prima.indexOf(fatto) + fatto.length).replace(/^[.!?\s]+/, '').trim()
  return { fatto, spiegazione, azione }
}

export function linkAllarme(a) {
  if (!a?.regione || !a?.nome) return null
  return `https://${a.regione}.console.aws.amazon.com/cloudwatch/home?region=${a.regione}#alarmsV2:alarm/${encodeURIComponent(a.nome)}`
}

// La riga del canale: `🚨 \`<nome>\` [PROD]: <descrizione> · <link>`. Il nome senza organizzazione e
// ambiente, che l'etichetta dice già. Sull'allarme acceso niente «alarm firing»: lo dice l'emoji, e la
// riga arriva prima alla descrizione; il rientro e gli altri stati la parola la tengono. Pura/testabile.
export function testoAllarme(a, decisione, { ambiente = null, t = (k) => k, url = null } = {}) {
  const soggetto = stripOrgEnv(a.nome) || a.nome
  const stato = decisione.tipo === 'acceso' ? '' : ` ${t(`allarmi.${decisione.tipo}`)}`
  const testa = `${decisione.emoji} \`${soggetto}\`${envTag(ambiente)}${stato}`
  const descr = a.descrizione || a.motivo
  // Acceso: solo il fatto; la spiegazione va nel thread e l'azione in fondo (`rigaAzione`). Senza
  // descrizione resta il motivo di CloudWatch, che e' gia' una frase sola.
  const corpo =
    decisione.tipo === 'rientro'
      ? primaFrase(a.descrizione)
      : decisione.tipo === 'nuovo'
        ? t('allarmi.nuovoDettaglio')
        : decisione.tipo === 'quieto'
          ? t('allarmi.quietoDettaglio')
        : decisione.tipo === 'acceso' && a.descrizione
          ? partiDescrizione(a.descrizione).fatto.slice(0, MAX_DESCRIZIONE)
          : String(descr).replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIZIONE)
  const link = linkAllarme(a)
  const coda = [link ? `<${link}|${t('allarmi.apri')}>` : null, url ? `<${url}|${t('notify.open')}>` : null].filter(Boolean).join(' · ')
  return `${testa}${corpo ? `: ${corpo}` : ''}${coda ? ` · ${coda}` : ''}`
}

// La riga che dice quale etichetta manca: un allarme acceso senza tag `team` (né `dadaguard:team`) che
// finisce nel canale principale, cioè che nessuna regola ha mandato altrove. Chi lo legge sa cosa
// aggiungere all'allarme perché arrivi alla sua squadra. `null` negli altri casi. Pura.
export function rigaSenzaTeam(decisione, tag = {}, dove = {}, cfg = {}, t = (k) => k) {
  if (decisione?.tipo !== 'acceso' || squadraDaTag(tag)) return null
  if (!dove?.canale || dove.canale !== cfg.canale) return null
  return t('allarmi.senzaTeam')
}

// La riga `action:` di un allarme acceso, dalla descrizione. `null` se la descrizione non dice cosa fare.
export function rigaAzione(a, decisione) {
  if (decisione?.tipo !== 'acceso' || !a?.descrizione) return null
  const { azione } = partiDescrizione(a.descrizione)
  return azione ? `action: ${azione.slice(0, MAX_DESCRIZIONE)}` : null
}

// La spiegazione di un allarme acceso, in testa al thread: come funziona e perche' conta. `null` se la
// descrizione e' una frase sola.
export function spiegazioneThread(a, decisione) {
  if (decisione?.tipo !== 'acceso' || !a?.descrizione) return null
  return partiDescrizione(a.descrizione).spiegazione.slice(0, 2 * MAX_DESCRIZIONE) || null
}

// ── I log ──────────────────────────────────────────────────────────────────────────────────────────

// Le righe che dicono qualcosa su un guasto: errori, eccezioni, e i processi uccisi (un OOM dentro al
// container non scrive ERROR, scrive «Child process died» o «Killed»).
const RE_RIGHE = '(?i)(error|exception|traceback|fatal|critical|panic|died|killed|out of memory|oom|memoryerror|timed out|timeout)'
// Le richieste HTTP finite in 5xx, nella forma degli access log più comuni (`"GET /x HTTP/1.1" 502`).
const RE_5XX = /"(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) ([^\s?"]+)[^"]*" (5\d\d)\b/

// La FORMA di una riga, per contare insieme quelle che dicono la stessa cosa con numeri diversi: date,
// ore, id, numeri. Pura/testabile.
export function forma(riga = '') {
  return ripulisci(riga)
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[.,]?\d*Z?\b/g, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b[0-9a-f]{8,}\b/gi, '[id]')
    .replace(/\d+/g, '#')
    .trim()
}

// Le righe di contorno di un traceback Python: dicono DOVE, non COSA. Contate da sole riempivano il
// messaggio (`38× File "…", line 513`) e lasciavano fuori l'eccezione, che è l'unica riga che spiega.
// Anche le righe di codice che il traceback cita, rientrate di quattro spazi o più, e il rimando di
// SQLAlchemy alla sua documentazione.
const RE_CONTORNO = /^(\s{4}|\s*(Traceback \(most recent call last\)|File ".*", line \d+|The above exception was the direct cause|During handling of the above exception|\(Background on this error at|\^+\s*$|~+\s*$))/

// La riga finale di un'eccezione: `modulo.Classe: messaggio`. Con le eccezioni concatenate la stessa
// causa arriva tre o quattro volte, una per classe (asyncpg, sqlalchemy, la nostra): il messaggio dopo
// l'ultimo `: ` è lo stesso, e lì si raggruppano.
const RE_ECCEZIONE = /^[\w.]*(Error|Exception|Timeout|Interrupt|Exit)\b[^:]*: (.+)$/

// Una riga del logging Python a livello INFO o DEBUG non dice un guasto anche quando contiene «timeout»
// (`reason=idle_timeout`): entrava solo per la parola. Le righe `INFO:` di uvicorn restano.
const RE_INFO = / - (INFO|DEBUG) - /

// L'esempio senza la testa del logging Python (data, ora e il blocco di contesto fra quadre): resta
// `modulo - LIVELLO - messaggio`, che è la parte che si legge. Pura.
// Anche la forma `data ora LIVELLO modulo: messaggio` (il formato di `logging.basicConfig` con
// `%(asctime)s %(levelname)s %(name)s: %(message)s`): l'ora è già nella testata del thread.
const senzaTesta = (s) =>
  s
    .replace(/^\d{4}-\d{2}-\d{2} [\d:.,]+ - /, '')
    .replace(/^\d{4}-\d{2}-\d{2}[ T][\d:.,]+Z? (?=[A-Z]+ )/, '')
    .replace(/ - \[[^\]]*\] - /, ' - ')

// A log line written as one JSON object, or `null` for any other line. `stack` is the traceback the
// logger put in a field of its own. Pure.
function rigaJson(message) {
  const s = String(message ?? '').trim()
  if (!s.startsWith('{')) return null
  let o
  try {
    o = JSON.parse(s)
  } catch {
    return null
  }
  const primo = (...chiavi) => chiavi.map((k) => o[k]).find((v) => typeof v === 'string' && v.trim()) ?? null
  const livello = primo('level', 'severity', 'levelname')
  const testo = primo('message', 'msg', 'event')
  if (!livello || !testo) return null
  return { livello: livello.toUpperCase(), modulo: primo('logger', 'name'), testo, stack: primo('exception', 'exc_info', 'stack') }
}

// The line of a traceback that says WHAT failed: `Class: message`, without the module of the class. An
// API client that raises with the whole answer (`{'message': '…', 'code': '…'}`) keeps message and code:
// left as it is, `ripulisci` would shorten the message to `'…'`, which is the one thing to read. Pure.
function causaDelloStack(stack) {
  const righe = String(stack ?? '').split('\n').filter((r) => r.trim())
  const riga = righe.findLast((r) => /^[\w.]*(Error|Exception|Timeout|Interrupt|Exit)\b/.test(r)) ?? righe.at(-1)
  if (!riga) return null
  const m = /^(?:\w+\.)*(\w+)(?:: ([^]*))?$/.exec(riga.trim())
  if (!m) return riga.trim()
  const corpo = m[2] ?? ''
  const messaggio = /^\{.*?'message': (?:'([^']*)'|"([^"]*)")/.exec(corpo)
  const codice = /'code': '?(\w+)'?/.exec(corpo)?.[1]
  const detto = messaggio ? `${messaggio[1] ?? messaggio[2]}${codice && codice !== 'None' ? ` (${codice})` : ''}` : corpo
  return detto ? `${m[1]}: ${detto}` : m[1]
}

// Le righe lette diventano al massimo `max` gruppi, dal più numeroso: `{ n, esempio, stream, gruppo,
// quando }`, più i log group in cui le righe stanno (`gruppi`). Le
// richieste in 5xx si contano per rotta e stato, a parte. Pura/testabile.
export function riassumiRighe(righe = [], { max = 4 } = {}) {
  const gruppi = new Map()
  const rotte = new Map()
  const pulite = []
  let ultima = null
  // I log group in cui le righe contate stanno davvero, quando la query ne ha letti più d'uno.
  const gruppiVisti = new Set()
  const vista = (r) => {
    if (Number.isFinite(r?.quando) && (ultima === null || r.quando > ultima)) ultima = r.quando
    if (r?.gruppo) gruppiVisti.add(r.gruppo)
  }
  for (const r of righe) {
    // A JSON line is read as `LEVEL module: message: cause`, the form of the text logs: as raw JSON the
    // message and the exception are long quoted strings, and those are what `ripulisci` cuts.
    const j = rigaJson(r?.message)
    const causa = j && causaDelloStack(j.stack)
    const msg = j ? `${j.livello} ${j.modulo ? `${j.modulo}: ` : ''}${j.testo}${causa ? `: ${causa}` : ''}` : String(r?.message ?? '')
    if (!/[A-Za-z]/.test(msg) || RE_CONTORNO.test(msg)) continue
    const h = RE_5XX.exec(msg)
    if (h) {
      const k = `${h[1]} ${h[2]} ${h[3]}`
      rotte.set(k, (rotte.get(k) ?? 0) + 1)
      vista(r)
      continue
    }
    if (j ? /^(INFO|DEBUG|TRACE)$/.test(j.livello) : RE_INFO.test(msg)) continue
    vista(r)
    const e = RE_ECCEZIONE.exec(msg.trim())
    const k = e ? `eccezione:${forma(e[2].split(': ').pop())}` : forma(msg)
    const classe = e ? msg.trim().split(':')[0] : null
    const pulita = ripulisci(senzaTesta(msg))
    pulite.push(pulita)
    const g = gruppi.get(k) ?? { n: 0, esempio: pulita, stream: null, gruppo: null, quando: null, perClasse: new Map() }
    gruppi.set(k, g)
    // Stream, gruppo e istante della stessa riga: `puntoNelCodice` ci rilegge lo stack.
    if (r.stream) Object.assign(g, { stream: r.stream, gruppo: r.gruppo ?? null, quando: r.quando ?? null })
    if (!classe) {
      g.n += 1
      g.esempio = pulita
      continue
    }
    // Una catena conta una volta: il numero è quello della classe vista più spesso, non la somma.
    g.perClasse.set(classe, (g.perClasse.get(classe) ?? 0) + 1)
    g.n = Math.max(...g.perClasse.values())
    // L'esempio più corto: nella catena è quello che dice la causa senza il nome dell'altra classe.
    if (pulita.length < g.esempio.length) g.esempio = pulita
  }
  const ordina = (a, b) => b.n - a.n
  return {
    errori: [...gruppi.values()].map(({ perClasse, ...g }) => g).sort(ordina).slice(0, max),
    rotte: [...rotte.entries()].map(([rotta, n]) => ({ rotta, n })).sort(ordina).slice(0, 3),
    gruppi: [...gruppiVisti],
    ultima,
    cosa: cosaSiRompe(pulite),
  }
}

// Chi scrive la riga e il resto: `LIVELLO modulo: messaggio` o `modulo - LIVELLO - messaggio`.
const RE_CHI = /^(?:([\w.]+) - [A-Z]+ - |(?:[A-Z]+ )?([\w.]+): )(.+)$/
// Il messaggio fino alla prima classe di eccezione: quello che il servizio stava facendo.
const RE_PRIMA_ECCEZIONE = /^(.*?)[\s:]+([A-Z]\w*(?:Error|Exception))\b/
// I valori dentro il messaggio: stringhe fra apici e numeri.
const RE_VALORE = /'[^']*'|"[^"]*"|\b\d[\d.,:/]*\b/g
const MAX_COSA = 120

// COSA si rompe, per il titolo: il passo che il servizio stava facendo quando ha scritto le righe
// (`normalize source 'x', record '…' parked`), dal gruppo di righe più numeroso con la stessa forma. I
// valori uguali in tutte le righe restano (dicono dove: una fonte, un job), quelli che cambiano
// diventano `…` (un id per riga). Accanto, quante righe e le classi di eccezione. `null` se le righe
// non hanno la forma `modulo: messaggio`. Pura/testabile.
export function cosaSiRompe(righe = []) {
  const forme = new Map()
  for (const riga of righe) {
    const chi = RE_CHI.exec(riga)
    if (!chi) continue
    const modulo = chi[1] ?? chi[2]
    const e = RE_PRIMA_ECCEZIONE.exec(chi[3])
    const testa = (e ? e[1] : chi[3]).replace(/[\s:,]+$/, '')
    if (!/[A-Za-z]/.test(testa.replace(RE_VALORE, ''))) continue
    const chiave = `${modulo}|${testa.replace(RE_VALORE, '\0')}`
    const f = forme.get(chiave) ?? { n: 0, testa, valori: [], classi: new Map() }
    forme.set(chiave, f)
    f.n += 1
    ;(testa.match(RE_VALORE) ?? []).forEach((v, i) => (f.valori[i] ??= new Set()).add(v))
    if (e) f.classi.set(e[2], (f.classi.get(e[2]) ?? 0) + 1)
  }
  const f = [...forme.values()].sort((x, y) => y.n - x.n)[0]
  if (!f) return null
  let i = 0
  const testa = f.testa.replace(RE_VALORE, (v) => {
    const visti = f.valori[i++]
    if (visti.size === 1) return v
    return /^['"]/.test(v) ? `${v[0]}…${v[0]}` : '…'
  })
  return {
    testa: testa.length > MAX_COSA ? `${testa.slice(0, MAX_COSA - 1).trimEnd()}…` : testa,
    n: f.n,
    classi: [...f.classi.entries()].map(([classe, n]) => ({ classe, n })).sort((x, y) => y.n - x.n),
  }
}

// La finestra in cui guardare: da poco prima del primo punto che l'allarme ha valutato fino al momento
// del cambio di stato, più un minuto (l'ultima riga di un traceback arriva dopo). Senza punti, i
// quindici minuti prima. Pura.
export function finestraLog(a, { margineMs = 2 * 60_000, defaultMs = 15 * 60_000 } = {}) {
  const fine = Date.parse(a?.quando) || Date.now()
  const periodo = (a?.metriche?.[0]?.periodo ?? 60) * 1000
  const inizio = a?.valutati?.length ? Math.min(...a.valutati) - margineMs : fine - defaultMs
  return { da: Math.min(inizio, fine - periodo), a: fine + 60_000 }
}

// La risorsa a cui l'allarme appartiene, come configurazione `aws` di Dadaguard: il servizio che la card
// già gli attribuisce (per dimensione o per nome), sennò la Lambda o il servizio ECS nelle dimensioni.
// `null` se l'allarme non ne nomina una. Pura.
export function servizioDi(a, servizi = []) {
  const m = a.metriche?.[0]
  const finto = { AlarmName: a.nome, Dimensions: Object.entries(m?.dimensioni ?? {}).map(([Name, Value]) => ({ Name, Value })) }
  const nomi = (s) => [s?.aws?.function, s?.aws?.taskDefinition, s?.aws?.service, s?.name].filter(Boolean).map(String)
  const candidato =
    servizi.find((s) => s?.aws && alarmDelServizio(finto, s.aws)) ??
    servizi
      .filter((s) => nomi(s).some((n) => n.length > 3 && a.nome.startsWith(`${n}-`)))
      .sort((x, y) => Math.max(...nomi(y).map((n) => n.length)) - Math.max(...nomi(x).map((n) => n.length)))[0]
  const dim = m?.dimensioni ?? {}
  const cfg = candidato?.aws ?? (dim.FunctionName ? { type: 'lambda', function: dim.FunctionName } : dim.ClusterName && dim.ServiceName ? { type: 'ecs', cluster: dim.ClusterName, service: dim.ServiceName } : null)
  return cfg
}

// Il log group di un allarme, dedotto da quello che l'allarme già dice (nessun tag da scrivere a mano):
//   1. una metrica nata da un METRIC FILTER → il suo log group, e il pattern del filtro: le righe che
//      hanno acceso l'allarme sono esattamente quelle. Una metrica può nascere da più filtri su più log
//      group (lo stesso segnale da un'API e dal suo scheduler): si leggono TUTTI, sennò il messaggio
//      guarda nel gruppo sbagliato e dice «nessuna riga» mentre le righe stanno nell'altro
//   2. il servizio di Dadaguard a cui l'allarme appartiene (per dimensione, come fa la card) → il log
//      group che il pannello dei log già usa
//   3. una Lambda o un servizio ECS nominati nelle dimensioni, anche se Dadaguard non li conosce
//   4. il servizio di Dadaguard il cui nome di risorsa apre il nome dell'allarme (un cron, i cui allarmi
//      si chiamano `<funzione>-<verifica>`)
// `null` se nessuna di queste strade porta a un log group. Con più gruppi, `logGroups` li porta tutti e
// `pattern` diventa la lista dei pattern (o `null` se uno dei filtri prende tutto).
export async function logGroupDi(a, { aws, servizi = [], deps = {} } = {}) {
  const logs = deps.logs ?? new CloudWatchLogsClient(clientOpts(aws))
  const risolvi = deps.resolveLogGroup ?? resolveLogGroup
  const m = a.metriche?.[0]
  const dim = m?.dimensioni ?? {}
  if (m?.nome && m?.namespace && !m.namespace.startsWith('AWS/')) {
    try {
      const filtri = (await logs.send(new DescribeMetricFiltersCommand({ metricName: m.nome, metricNamespace: m.namespace }))).metricFilters ?? []
      const gruppi = [...new Set(filtri.map((f) => f.logGroupName).filter(Boolean))]
      const pattern = [...new Set(filtri.map((f) => f.filterPattern || null))]
      if (gruppi.length === 1 && pattern.length === 1) return { logGroup: gruppi[0], pattern: pattern[0] }
      if (gruppi.length) return { logGroup: gruppi[0], logGroups: gruppi, pattern: pattern.includes(null) ? null : pattern }
    } catch (err) {
      log.warn('allarmi: metric filter non letto', { allarme: a.nome, err: err.message })
    }
  }
  const cfg = servizioDi(a, servizi)
  if (cfg) {
    try {
      const r = await risolvi({ aws: cfg }, aws)
      if (r?.logGroup) return { logGroup: r.logGroup, pattern: null }
    } catch (err) {
      log.warn('allarmi: log group non risolto', { allarme: a.nome, err: err.message })
    }
  }
  // Le istanze RDS che esportano i log di Postgres.
  if (dim.DBInstanceIdentifier) {
    const nome = `/aws/rds/instance/${dim.DBInstanceIdentifier}/postgresql`
    try {
      const g = (await logs.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: nome, limit: 1 }))).logGroups?.[0]
      if (g?.logGroupName === nome) return { logGroup: nome, pattern: null }
    } catch {
      // nessun permesso o nessun gruppo: si va avanti senza log
    }
  }
  return null
}

// Il pattern di un metric filter → una condizione di Logs Insights. Solo le forme semplici (termini fra
// virgolette o parole, in AND); il resto (JSON, campi, `?` in OR) si lascia al filtro generico, che
// trova comunque gli errori. Pura/testabile.
export function filtroDaPattern(pattern) {
  const p = String(pattern ?? '').trim()
  if (!p || /[{}[\]?]/.test(p)) return null
  const termini = [...p.matchAll(/"([^"]+)"|(\S+)/g)].map((x) => x[1] ?? x[2]).filter((x) => x && !x.startsWith('-'))
  if (!termini.length) return null
  return termini.map((x) => `@message like ${JSON.stringify(x)}`).join(' and ')
}

const TETTO_QUERY_MS = 20_000

// Le righe della finestra, con UNA query Logs Insights (non FilterLogEvents: su un servizio che scrive
// migliaia di righe al minuto le pagine finiscono prima della finestra). Best-effort: una query che non
// finisce in tempo si ferma, e il messaggio parte senza log.
export async function leggiRighe({ logGroup, logGroups, pattern }, { da, a }, { aws, deps = {} } = {}) {
  const logs = deps.logs ?? new CloudWatchLogsClient(clientOpts(aws))
  const dormi = deps.dormi ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  // Più filtri (uno per log group) → le loro condizioni in OR; se uno non si traduce, il filtro generico.
  const filtri = [].concat(pattern ?? []).map(filtroDaPattern)
  const filtro =
    filtri.length && filtri.every(Boolean)
      ? filtri.length === 1
        ? filtri[0]
        : filtri.map((f) => `(${f})`).join(' or ')
      : `@message like /${RE_RIGHE}/ or @message like /" 5\\d\\d /`
  // Il contorno dei traceback fuori già dalla query: sennò occupa le 300 righe e le 5xx restano fuori.
  const contorno = String.raw`@message not like /^(\s{4}|\s*(Traceback \(most recent|File ".*", line \d|The above exception|During handling of the above|\(Background on this error at))/`
  const query = `fields @timestamp, @message, @logStream, @log | filter ${filtro} | filter ${contorno} | sort @timestamp desc | limit 300`
  const { queryId } = await logs.send(
    new StartQueryCommand({ logGroupNames: logGroups ?? [logGroup], startTime: Math.floor(da / 1000), endTime: Math.ceil(a / 1000), queryString: query }),
  )
  const scade = Date.now() + TETTO_QUERY_MS
  while (Date.now() < scade) {
    await dormi(1000)
    const r = await logs.send(new GetQueryResultsCommand({ queryId }))
    if (r.status === 'Complete') {
      const campo = (riga, nome) => riga.find((c) => c.field === nome)?.value ?? null
      // `@timestamp` arriva come `2026-03-10 09:05:09.787`, in UTC ma senza la zona.
      const quando = (v) => (v ? Date.parse(`${v.replace(' ', 'T')}Z`) : NaN)
      // `@log` arriva come `<account>:<log group>`.
      const gruppo = (v) => (v ? v.slice(v.indexOf(':') + 1) : null)
      return (r.results ?? []).map((riga) => ({
        message: campo(riga, '@message'),
        stream: campo(riga, '@logStream'),
        gruppo: gruppo(campo(riga, '@log')),
        quando: quando(campo(riga, '@timestamp')),
      }))
    }
    if (['Failed', 'Cancelled', 'Timeout'].includes(r.status)) throw new Error(`query ${r.status}`)
  }
  await logs.send(new StopQueryCommand({ queryId })).catch(() => {})
  throw new Error('query oltre il tempo')
}

// Una riga di uno stack Python: `File "<file>", line <n>, in <funzione>`.
const RE_FRAME = /^\s*File "([^"]+)", line (\d+), in (\S+)/
// I frame che non sono codice del servizio: librerie installate, la libreria standard, il codice che
// l'interprete compila al volo (`<string>`, `<frozen …>`).
const RE_NON_NOSTRO = /\/(site-packages|dist-packages)\/|\/lib\/python\d|^</

// Il frame più interno che appartiene al codice del servizio, fra le righe di uno stack in ordine.
// `{ file, riga, funzione }` o `null`. Pura/testabile.
export function ultimoFrame(righe = []) {
  let ultimo = null
  for (const r of righe) {
    const m = RE_FRAME.exec(String(r ?? ''))
    if (m && !RE_NON_NOSTRO.test(m[1])) ultimo = { file: m[1], riga: Number(m[2]), funzione: m[3] }
  }
  return ultimo
}

// DOVE nel codice è nata la prima riga del riassunto: lo stack che il processo ha scritto nello stesso
// istante (un traceback, o lo stack che un watchdog stampa quando un event loop è fermo). La query
// principale lascia fuori quelle righe apposta, quindi si rileggono qui, sul solo stream e su un secondo.
// Con FilterLogEvents e non Logs Insights: a parità di millisecondo Insights non tiene l'ordine delle
// righe, e senza ordine non si sa quale frame è il più interno. Best-effort: `null` se non si legge.
export async function puntoNelCodice(g, { aws, deps = {} } = {}) {
  if (!g?.gruppo || !g?.stream || !Number.isFinite(g?.quando)) return null
  const logs = deps.logs ?? new CloudWatchLogsClient(clientOpts(aws))
  const r = await logs.send(
    new FilterLogEventsCommand({ logGroupName: g.gruppo, logStreamNames: [g.stream], startTime: g.quando, endTime: g.quando + 1000, limit: 500 }),
  )
  // With JSON logs the whole stack is in one field of the line.
  return ultimoFrame((r.events ?? []).flatMap((e) => rigaJson(e.message)?.stack?.split('\n') ?? [e.message]))
}

const ora = (ms) => new Date(ms).toISOString().slice(11, 16)
// Lo stream di un task ECS finisce con l'id del task: le prime sei cifre bastano a distinguerne due.
const replica = (stream) => (stream ? String(stream).split('/').pop().slice(0, 6) : null)
// Un file del frame con le ultime tre parti del percorso: abbastanza per trovarlo, senza la radice
// del container.
const corto = (file) => String(file).split('/').slice(-3).join('/')

export function linkInsights(regione, logGroup, { da, a }) {
  const gruppi = [].concat(logGroup ?? []).filter(Boolean)
  if (!regione || !gruppi.length) return null
  const g = gruppi.map((x) => `~'${encodeURIComponent(x).replace(/%/g, '$25')}`).join('')
  return `https://${regione}.console.aws.amazon.com/cloudwatch/home?region=${regione}#logsV2:logs-insights$3FqueryDetail$3D~(end~'${new Date(a).toISOString()}~start~'${new Date(da).toISOString()}~timeType~'ABSOLUTE~source~(${g}))`
}

// Il testo del thread: da dove, che ore, e i gruppi di righe. `logGroup` può essere una lista: la
// testata nomina i gruppi in cui le righe ci sono (tutti, se non ce n'è nessuna), il link li apre tutti.
// `punto` è il frame di `puntoNelCodice`, sotto la prima riga. Pura/testabile.
export function testoLog({ logGroup, finestra, riassunto, regione, t = (k) => k, errore = null, punto = null, riprova = false }) {
  const letti = riassunto?.gruppi?.length ? riassunto.gruppi : [].concat(logGroup)
  const testa = t('allarmi.log.testa', { gruppo: letti.join('`, `'), da: ora(finestra.da), a: ora(finestra.a) })
  const link = linkInsights(regione, logGroup, finestra)
  const coda = link ? `\n<${link}|${t('allarmi.log.apri')}>` : ''
  if (errore) return `${testa}\n${t('allarmi.log.errore', { errore })}${coda}`
  // Prima le rotte in 5xx: per un allarme sulle risposte sono la risposta, e gli errori dicono perché.
  const errori = riassunto.errori.map((g) => `• ${g.n}× \`${g.esempio.replace(/`/g, "'")}\`${replica(g.stream) ? ` (${replica(g.stream)})` : ''}`)
  if (errori.length && punto) errori[0] += `\n   ↳ ${t('allarmi.log.punto')} \`${punto.funzione}\` (${corto(punto.file)}:${punto.riga})`
  const righe = [...riassunto.rotte.map((r) => `• ${r.n}× ${t('allarmi.log.rotta')} \`${r.rotta}\``), ...errori]
  if (!righe.length) return `${testa}\n${t(riprova ? 'allarmi.log.riprova' : 'allarmi.log.niente')}${coda}`
  return `${testa}\n${righe.join('\n')}${coda}`
}

// One read of the logs of a firing alarm: the text for the thread, and what the main message takes from
// it (`cosa`, `ultima`). `trovate` is false when there was nothing to show or the query failed: those are
// the two cases worth a second read. `riprova` says in the text that the second read is coming.
async function leggiLog(a, gruppo, finestra, { aws, deps = {}, t, riprova = false }) {
  const base = { logGroup: gruppo.logGroups ?? gruppo.logGroup, finestra, regione: a.regione, t }
  try {
    const riassunto = riassumiRighe(await (deps.leggiRighe ?? leggiRighe)(gruppo, finestra, { aws }))
    const punto = await (deps.puntoNelCodice ?? puntoNelCodice)(riassunto.errori[0], { aws }).catch(
      (err) => (log.warn('allarmi: stack non letto', { allarme: a.nome, err: err.message }), null),
    )
    const trovate = Boolean(riassunto.errori.length || riassunto.rotte.length)
    return { trovate, cosa: riassunto.cosa, ultima: riassunto.ultima, testo: testoLog({ ...base, riassunto, punto, riprova }) }
  } catch (err) {
    return { trovate: false, cosa: null, ultima: null, testo: testoLog({ ...base, riassunto: null, errore: err.message }) }
  }
}

// ── Il contesto ────────────────────────────────────────────────────────────────────────────────────

// Tre righe sotto il titolo, perché le prime tre domande davanti a un allarme sono sempre le stesse: è
// ancora in corso? è tanto rispetto al solito? è uscito un rilascio poco prima? Rispondere a mano
// vuol dire una query per domanda. Ognuna è best-effort: se non si legge, la riga non c'è e il
// messaggio parte lo stesso.

const DAY_MS = 86_400_000

const HOUR_MS = 3_600_000

// Il ritmo della metrica dell'allarme: il totale delle ultime 24 ore e la media delle sette finestre di
// 24 ore prima. Finestre della stessa lunghezza: un «oggi» da mezzanotte, la mattina, avrebbe contato
// poche ore contro giorni interi e fatto sembrare normale un picco. Solo per le metriche che si
// contano (`Sum`, `SampleCount`): una media di medie o di massimi non dice niente. `null` se non si
// conta o non si legge.
export async function ritmoMetrica(a, { cw, ora = Date.now() } = {}) {
  const m = a.metriche?.[0]
  if (!m?.namespace || !m?.nome || !['Sum', 'SampleCount'].includes(m.stat)) return null
  // Punti orari allineati all'ora: la fine è l'ora in corso compresa, così le finestre si tagliano
  // sui bordi dei punti.
  const fine = Math.floor(ora / HOUR_MS) * HOUR_MS + HOUR_MS
  const r = await cw.send(
    new GetMetricDataCommand({
      StartTime: new Date(fine - 8 * DAY_MS),
      EndTime: new Date(fine),
      MetricDataQueries: [
        {
          Id: 'm',
          MetricStat: {
            Metric: { Namespace: m.namespace, MetricName: m.nome, Dimensions: Object.entries(m.dimensioni ?? {}).map(([Name, Value]) => ({ Name, Value })) },
            Period: 3_600,
            Stat: m.stat,
          },
        },
      ],
    }),
  )
  return ritmoDaSerie(r.MetricDataResults?.[0], fine)
}

// La serie oraria → `{ ultime, media }`: la somma delle 24 ore prima di `fine` e la media delle sette
// finestre di 24 ore precedenti. Un'ora senza punti vale zero: per una metrica che conta errori,
// nessun punto vuol dire nessun errore. Pura/testabile.
export function ritmoDaSerie(serie, fine) {
  const finestre = new Array(8).fill(0)
  ;(serie?.Timestamps ?? []).forEach((ts, i) => {
    const k = Math.floor((fine - 1 - new Date(ts).getTime()) / DAY_MS)
    if (k >= 0 && k < 8) finestre[k] += serie.Values[i] ?? 0
  })
  const somma = finestre.slice(1).reduce((x, y) => x + y, 0)
  return { ultime: Math.round(finestre[0]), media: Math.round((somma / 7) * 10) / 10 }
}

// L'ultimo rilascio del servizio ECS a cui l'allarme appartiene: il deployment più recente. `null` se
// l'allarme non è di un servizio ECS.
export async function ultimoRilascio(a, { aws, servizi = [], deps = {} } = {}) {
  const cfg = servizioDi(a, servizi)
  if (cfg?.type !== 'ecs' || !cfg.cluster || !cfg.service) return null
  const ecs = deps.ecs ?? new ECSClient(clientOpts(aws))
  const svc = (await ecs.send(new DescribeServicesCommand({ cluster: cfg.cluster, services: [cfg.service] }))).services?.[0]
  const quando = Math.max(...(svc?.deployments ?? []).map((d) => new Date(d.createdAt).getTime()).filter(Number.isFinite))
  return Number.isFinite(quando) ? { servizio: cfg.service, quando } : null
}

// Una durata leggibile: `40 min`, `15h`, `3d`. Pura.
export function durata(ms) {
  const min = Math.max(0, Math.round(ms / 60_000))
  if (min < 120) return `${min} min`
  const ore = Math.round(min / 60)
  return ore < 48 ? `${ore}h` : `${Math.round(ore / 24)}d`
}

// Le righe del contesto, nell'ordine delle domande. Pura/testabile.
export function testoContesto({ cosa = null, ultima = null, ritmo = null, rilascio = null, quando, t = (k) => k }) {
  const allarme = Date.parse(quando) || Date.now()
  const prima = []
  if (cosa) {
    const testa = cosa.testa.replace(/`/g, "'")
    const classi = cosa.classi.map((c) => `${c.classe} ${c.n}`).join(', ')
    prima.push(classi ? t('allarmi.ctx.cosaClassi', { testa, n: cosa.n, classi }) : t('allarmi.ctx.cosa', { testa, n: cosa.n }))
  }
  // L'ultimo errore e il ritmo stanno su una riga sola: sono due numeri sulla stessa cosa.
  const errori = []
  if (Number.isFinite(ultima)) {
    const prima = allarme - ultima
    errori.push(prima <= 90_000 ? t('allarmi.ctx.ultimaOra', { ora: ora(ultima) }) : t('allarmi.ctx.ultima', { ora: ora(ultima), quanto: durata(prima) }))
  }
  if (ritmo) errori.push(t('allarmi.ctx.ritmo', { ultime: ritmo.ultime, media: ritmo.media }))
  const unita = errori.join(' · ')
  const righe = [...prima, ...(unita ? [unita[0].toUpperCase() + unita.slice(1)] : [])]
  if (rilascio) {
    const giorno = new Date(rilascio.quando).toISOString()
    righe.push(t('allarmi.ctx.rilascio', { servizio: rilascio.servizio, quanto: durata(allarme - rilascio.quando), quando: `${giorno.slice(8, 10)}/${giorno.slice(5, 7)} ${ora(rilascio.quando)}` }))
  }
  return righe
}

// ── Il giro di un messaggio ────────────────────────────────────────────────────────────────────────

// L'account di Dadaguard che corrisponde all'id dell'evento: chiave (per l'etichetta) e credenziali.
export function contoDaId(accounts = {}, id) {
  for (const [chiave, a] of Object.entries(accounts ?? {})) {
    if (String(a?.accountId ?? '') === String(id) || String(a?.roleArn ?? '').includes(`::${id}:`)) return { chiave, a }
  }
  return null
}

// Vero se l'ambiente dell'etichetta è uno staging (`staging`, `stg`, `stage`). Pura.
export function eStaging(ambiente) {
  return /^(stag|stg)/i.test(String(ambiente ?? '').trim())
}

// L'ambiente per l'etichetta `[PROD]`: dalla chiave dell'account (`acme-production` dalla scoperta org,
// o `production` scritto in config), sennò dal nome dell'allarme. Pura.
export function etichettaAmbiente(chiave, nome) {
  const m = /(production|prod|prd|staging|stg|stage)/i.exec(chiave ?? '') ?? /^(?:[a-z0-9]+-)?(production|prod|prd|staging|stg|stage)-/i.exec(nome ?? '')
  return m ? m[1] : chiave
}

// Un allarme dall'inizio alla fine: decide se dirlo, a chi, scrive la riga e, se è acceso, il thread
// coi log. Restituisce `true` se il messaggio è stato detto (o non andava detto) e la coda può
// cancellarlo, `false` per riprovare. `deps` per le prove.
export async function gestisci(a, cfg, deps = {}) {
  const t = makeT(cfg.lang)
  const servizi = deps.servizi ?? (await resolveServices().catch(() => ({ accounts: {}, services: [] })))
  const conto = contoDaId(servizi.accounts, a.conto)
  const aws = conto ? { profile: conto.a.profile, roleArn: conto.a.roleArn, externalId: conto.a.externalId, region: a.regione || conto.a.region } : { region: a.regione }
  const cw = deps.cw ?? new CloudWatchClient(clientOpts(aws))

  let tag = {}
  if (a.arn) {
    try {
      tag = Object.fromEntries(((await cw.send(new ListTagsForResourceCommand({ ResourceARN: a.arn }))).Tags ?? []).map((x) => [x.Key, x.Value]))
    } catch (err) {
      log.warn('allarmi: tag non letti', { allarme: a.nome, err: err.message })
    }
  }

  // EventBridge manda il cambio di stato anche degli allarmi ZITTITI: notifiche spente apposta
  // (`ActionsEnabled` falso, un job in prova) o nessuna azione e nessun tag `team`. Chi li ha zittiti ha
  // deciso che non parlano, e Dadaguard non li fa parlare. Se non si riesce a leggere l'allarme si dice
  // lo stesso: un allarme vero taciuto per un errore di lettura è peggio di uno di troppo.
  try {
    const conf = (await cw.send(new DescribeAlarmsCommand({ AlarmNames: [a.nome], AlarmTypes: ['MetricAlarm', 'CompositeAlarm'] })))
    const x = conf.MetricAlarms?.[0] ?? conf.CompositeAlarms?.[0]
    // Who opens, closes: an alarm silenced after its 🚨 was posted (a `notify=off` applied while it
    // fired) still gets its ✅, or the channel keeps an open alarm that nobody closes.
    const daChiudere = a.stato === 'OK' && ((deps.aperti ?? APERTI).has(a.nome) || (deps.aperti ?? APERTI).has(chiaveSlack(a.nome, etichettaAmbiente(conto?.chiave, a.nome))))
    if (x && zittito(x, tag) && !daChiudere) {
      log.info('allarmi: zittito da chi l ha creato, non si dice', { allarme: a.nome })
      return true
    }
  } catch (err) {
    log.warn('allarmi: configurazione non letta', { allarme: a.nome, err: err.message })
  }
  let storia = null
  if (a.stato === 'OK') {
    try {
      const voci = (await cw.send(new DescribeAlarmHistoryCommand({ AlarmName: a.nome, HistoryItemType: 'StateUpdate', ScanBy: 'TimestampDescending', MaxRecords: 20 })))
        .AlarmHistoryItems
      storia = letturaStoria(voci)
    } catch (err) {
      // Senza storia un rientro vero si dice lo stesso: tacerlo per un errore di lettura è peggio di
      // un ✅ di troppo.
      log.warn('allarmi: storia non letta', { allarme: a.nome, err: err.message })
      storia = { primaDelBuco: 'ALARM', allarmeNatoSenzaDati: false }
    }
  }
  let decisione = decidi(a, { storia, severita: tag.severity })
  if (decisione?.tipo === 'rientro' && chiusuraAMano(tag)) decisione = { tipo: 'quieto', emoji: '⏳' }
  if (!decisione) {
    log.info('allarmi: cambio di stato taciuto', { allarme: a.nome, da: a.prima, a: a.stato })
    return true
  }

  const ambiente = etichettaAmbiente(conto?.chiave, a.nome)
  const squadra = squadraDaTag(tag) || squadraDiRegole(regoleSquadre(cfg.squadre), [], [stripOrgEnv(a.nome)])
  const diStaging = cfg.botToken && cfg.canaleStaging && eStaging(ambiente) ? cfg.canaleStaging : null
  const dedicato = cfg.botToken ? canaleDaRegole(cfg.canali, tag, stripOrgEnv(a.nome)) : null
  const diSquadra = cfg.botToken ? canaleDellaSquadra(cfg, squadra) : null
  const dove = diStaging
    ? { canale: diStaging }
    : dedicato
    ? { canale: dedicato }
    : diSquadra
      ? { canale: diSquadra }
      : cfg.canale && cfg.botToken
        ? { canale: cfg.canale }
        : cfg.webhook
          ? { webhook: cfg.webhook }
          : null
  if (!dove) {
    log.warn('allarmi: nessuna destinazione configurata', { allarme: a.nome })
    return true
  }
  const testo = testoAllarme(a, decisione, { ambiente, t, url: cfg.publicUrl })

  // I log e il contesto solo su un allarme acceso: su un rientro o un buco di dati non c'è niente da cercare.
  let thread = null
  let letto = null
  // The second read, when the first one found nothing: `null` if there is no need for one.
  let rileggi = null
  if (decisione.tipo === 'acceso') {
    try {
      const gruppo = await (deps.logGroupDi ?? logGroupDi)(a, { aws, servizi: servizi.services ?? [] })
      if (gruppo) {
        const finestra = finestraLog(a)
        // Only a message of the bot can be changed afterwards: with the webhook the first read is the only one.
        letto = await leggiLog(a, gruppo, finestra, { aws, deps, t, riprova: Boolean(dove.canale) })
        if (!letto.trovate && dove.canale) rileggi = () => leggiLog(a, gruppo, finestra, { aws, deps, t })
      }
    } catch (err) {
      log.warn('allarmi: log non letti', { allarme: a.nome, err: err.message })
    }
  }
  // A catena: la causa dichiarata che sta già suonando. Prima il messaggio che conosciamo (per il
  // thread), poi, se non c'è, lo stato vero da CloudWatch (per la riga sola).
  const aperti = deps.aperti ?? APERTI
  let padre = null
  if (decisione.tipo === 'acceso') {
    const cause = causeDichiarate(tag)
    padre = padreAperto(cause, aperti, Date.now(), (n) => chiaveSlack(n, etichettaAmbiente(conto?.chiave, n)))
    if (!padre && cause.length) {
      try {
        const r = await cw.send(new DescribeAlarmsCommand({ AlarmNames: cause, AlarmTypes: ['MetricAlarm', 'CompositeAlarm'] }))
        const suona = [...(r.MetricAlarms ?? []), ...(r.CompositeAlarms ?? [])].find((x) => x?.StateValue === 'ALARM')
        if (suona) padre = { nome: suona.AlarmName }
      } catch (err) {
        log.warn('allarmi: cause non lette', { allarme: a.nome, err: err.message })
      }
    }
  }

  let testoIntero = testo
  // Main message and thread for a given read of the logs: the second read writes both again.
  let componi = null
  if (decisione.tipo === 'acceso') {
    const [ritmo, rilascio] = await Promise.all([
      (deps.ritmoMetrica ?? ritmoMetrica)(a, { cw }).catch((err) => (log.warn('allarmi: ritmo non letto', { allarme: a.nome, err: err.message }), null)),
      (deps.ultimoRilascio ?? ultimoRilascio)(a, { aws, servizi: servizi.services ?? [] }).catch((err) => (log.warn('allarmi: rilascio non letto', { allarme: a.nome, err: err.message }), null)),
    ])
    // L'etichetta che manca prima di `action:`, che resta l'ultima riga.
    const senzaTeam = rigaSenzaTeam(decisione, tag, dove, cfg, t)
    const azione = rigaAzione(a, decisione)
    // La spiegazione sopra i log, nello stesso thread: chi vuole capire la trova, chi legge il canale no.
    const spiegazione = spiegazioneThread(a, decisione)
    componi = (l) => {
      const contesto = testoContesto({ cosa: l?.cosa, ultima: l?.ultima, ritmo, rilascio, quando: a.quando, t })
      if (padre) contesto.unshift(t('allarmi.conseguenza', { causa: stripOrgEnv(padre.nome) || padre.nome }))
      if (senzaTeam) contesto.push(senzaTeam)
      if (azione) contesto.push(azione)
      return {
        principale: contesto.length ? `${testo}\n${contesto.join('\n')}` : testo,
        sotto: [spiegazione, l?.testo].filter(Boolean).join('\n') || null,
      }
    }
    ;({ principale: testoIntero, sotto: thread } = componi(letto))
  }

  const inviaBot = deps.chiamaSlack ?? chiamaSlack
  const inviaHook = deps.postSlack ?? postSlack
  if (dove.canale) {
    try {
      // Il thread a monte, per un allarme a catena o per il rientro di uno che ci era finito.
      const chiave = chiaveSlack(a.nome, etichettaAmbiente(conto?.chiave, a.nome))
      const mio = aperti.get(a.nome) ?? aperti.get(chiave)
      // The ✅ (and the ⏳ of a `close=manual` alarm) always answers in the thread of the 🚨 it closes;
      // a 🚨 that fires again while its alarm waits to be closed by hand joins the same thread.
      const nelMio = mio?.canale === dove.canale && (decisione.tipo === 'rientro' || decisione.tipo === 'quieto' || (decisione.tipo === 'acceso' && mio.attesa))
      const sotto = padre?.ts && padre.canale === dove.canale ? padre.ts : nelMio ? mio.ts : null
      const partito = Date.now()
      let r
      try {
        r = await inviaBot('chat.postMessage', { channel: dove.canale, text: testoIntero, unfurl_links: false, ...(sotto ? { thread_ts: sotto } : {}) }, cfg.botToken)
      } catch (err) {
        if (!interrotta(err)) throw err
        // Interrotta dal nostro timeout: Slack può averla eseguita lo stesso. Il webhook qui scriverebbe
        // un doppione nel canale principale, quindi si guarda se il messaggio c'è; se non c'è, o non si
        // riesce a guardare, si lascia l'evento nella coda e lo si riprova nello stesso canale.
        const api = (metodo, corpo) => inviaBot(metodo, corpo, cfg.botToken)
        const ts = await (deps.giaScritto ?? messaggioGiaScritto)(dove.canale, testoIntero, { api, da: partito }).catch(() => null)
        if (!ts) {
          log.warn('allarmi: invio col bot interrotto, messaggio non trovato: si riprova', { allarme: a.nome, canale: dove.canale })
          return false
        }
        log.warn('allarmi: invio col bot interrotto, ma il messaggio è arrivato', { allarme: a.nome, canale: dove.canale })
        r = { ts }
      }
      const radice = sotto ?? r.ts
      const risposta = !thread ? null : await inviaBot('chat.postMessage', { channel: dove.canale, thread_ts: radice, text: thread, unfurl_links: false }, cfg.botToken).catch((err) => (log.warn('allarmi: thread non scritto', { allarme: a.nome, err: err.message }), null))
      // The ✅ went in the thread of the alarm's own 🚨 (not a cause's): the 🚨 turns green too.
      if (decisione.tipo === 'rientro' && sotto && sotto === mio?.ts && !mio.figlio) {
        const api = (metodo, corpo) => inviaBot(metodo, corpo, cfg.botToken)
        await (deps.segnaChiuso ?? segnaChiuso)(api, dove.canale, sotto).catch((err) => log.warn('allarmi: messaggio non segnato chiuso', { allarme: a.nome, err: err.message }))
      }
      const testa = `\`${stripOrgEnv(a.nome) || a.nome}\`${envTag(ambiente)}`
      if (decisione.tipo === 'acceso' && radice) aperti.set(a.nome, { ts: radice, canale: dove.canale, quando: Date.now(), figlio: Boolean(padre?.ts && sotto === padre.ts), testa })
      if (decisione.tipo === 'quieto' && radice)
        aperti.set(a.nome, { ts: radice, canale: dove.canale, quando: mio?.quando ?? Date.now(), figlio: mio?.figlio ?? false, attesa: true, testa })
      if (decisione.tipo === 'acceso' || decisione.tipo === 'rientro' || decisione.tipo === 'quieto') aperti.delete(chiave)
      if (decisione.tipo === 'rientro') aperti.delete(a.nome)
      if (rileggi && risposta?.ts) {
        const api = (corpo) => inviaBot('chat.update', { channel: dove.canale, ...corpo }, cfg.botToken)
        // Not awaited: the alarms behind this one in the queue must not wait a minute for its logs.
        const dopo = deps.dopo ?? ((fn, ms) => setTimeout(fn, ms).unref?.())
        dopo(async () => {
          try {
            const riletto = await rileggi()
            const nuovo = componi(riletto)
            await api({ ts: risposta.ts, text: nuovo.sotto })
            // An alarm back to OK in the meantime has a ✅ in place of its 🚨: the old text would undo it.
            if (riletto.trovate && r.ts && aperti.get(a.nome)?.ts === radice) await api({ ts: r.ts, text: nuovo.principale })
            log.info('allarmi: log riletti', { allarme: a.nome, trovate: riletto.trovate })
          } catch (err) {
            log.warn('allarmi: log non riletti', { allarme: a.nome, err: err.message })
          }
        }, RILETTURA_MS)
      }
      log.info('allarmi: detto', { allarme: a.nome, stato: a.stato, canale: dove.canale, log: Boolean(thread), sotto: sotto ? (padre?.nome ?? 'a monte') : null })
      return true
    } catch (err) {
      log.error('allarmi: invio col bot fallito', { allarme: a.nome, err: err.message })
      if (!cfg.webhook) return false
    }
  }
  // Senza thread i log vanno in coda al messaggio, a capo.
  // This message cannot be changed later, so it must not promise a second read.
  if (rileggi) thread = thread?.replace(t('allarmi.log.riprova'), t('allarmi.log.niente'))
  const ok = await inviaHook(cfg.webhook, { text: thread ? `${testoIntero}\n${thread}` : testoIntero })
  log.info('allarmi: detto col webhook', { allarme: a.nome, stato: a.stato, inviato: ok })
  return ok
}

// Il lettore della coda, come quello degli eventi del quadro: attesa lunga, e cancellati solo i
// messaggi detti (o da non dire). Uno che non è partito torna dopo la visibilità e si riprova: un
// allarme perso è peggio di uno detto con un minuto di ritardo. I doppioni (SQS standard ne consegna,
// raramente) si riconoscono dall'id dell'evento.
export function ascoltaAllarmi(cfg, deps = {}) {
  const client = deps.client ?? new SQSClient(clientOpts({ region: regioneDaUrl(cfg.coda) }))
  const dormi = deps.dormi ?? ((ms) => new Promise((r) => setTimeout(r, ms).unref?.()))
  const visti = new Map() // id evento → quando
  let attivo = true
  let erroreDetto = null
  let timerChiusure = null
  ;(async () => {
    if (cfg.botToken) {
      const api = (metodo, corpo) => (deps.chiamaSlack ?? chiamaSlack)(metodo, corpo, cfg.botToken)
      await (deps.riapri ?? riapriDaSlack)(cfg, { api }).then(
        (n) => log.info('allarmi: aperti ripresi da Slack', { aperti: n }),
        (err) => log.warn('allarmi: aperti non ripresi da Slack', { err: err.message }),
      )
    }
    if (cfg.botToken && !deps.unGiro && attivo) {
      const api = (metodo, corpo) => (deps.chiamaSlack ?? chiamaSlack)(metodo, corpo, cfg.botToken)
      // Not awaited: the sweep is slow on purpose, and the queue must not wait for it.
      ;(deps.bonifica ?? bonificaVerdi)(cfg, { api }).then(
        (n) => log.info('allarmi: vecchi 🚨 resi verdi', { messaggi: n }),
        (err) => log.warn('allarmi: vecchi 🚨 non resi verdi', { err: err.message }),
      )
      timerChiusure = setInterval(() => {
        controllaChiusure(cfg, { api }).catch((err) => log.warn('allarmi: chiusure a mano non controllate', { err: err.message }))
      }, deps.chiusureMs ?? CHIUSURE_MS)
      timerChiusure.unref?.()
    }
    log.info('allarmi: ascolto attivo', { coda: cfg.coda.split('/').pop() })
    while (attivo) {
      try {
        const r = await client.send(new ReceiveMessageCommand({ QueueUrl: cfg.coda, MaxNumberOfMessages: 10, WaitTimeSeconds: 20, VisibilityTimeout: VISIBILITA_S }))
        const fatti = []
        for (const m of r.Messages ?? []) {
          const a = normalizzaAllarme(m.Body)
          let ok = true
          if (a && !(a.id && visti.has(a.id))) {
            ok = await (deps.gestisci ?? gestisci)(a, cfg).catch((err) => (log.error('allarmi: gestione fallita', { allarme: a.nome, err: err.message }), false))
            if (ok && a.id) visti.set(a.id, Date.now())
          }
          if (ok) fatti.push(m)
        }
        if (fatti.length) await client.send(new DeleteMessageBatchCommand({ QueueUrl: cfg.coda, Entries: fatti.map((m, i) => ({ Id: String(i), ReceiptHandle: m.ReceiptHandle })) }))
        for (const [id, quando] of visti) if (Date.now() - quando > 3_600_000) visti.delete(id)
        if (erroreDetto) log.info('allarmi: coda di nuovo leggibile')
        erroreDetto = null
        if (deps.unGiro) attivo = false
      } catch (err) {
        if (erroreDetto !== err.message) log.warn('allarmi: coda non letta', { err: err.message })
        erroreDetto = err.message
        if (deps.unGiro) attivo = false
        else await dormi(30_000)
      }
    }
  })()
  return {
    ferma() {
      attivo = false
      if (timerChiusure) clearInterval(timerChiusure)
    },
  }
}

export function startAllarmi(env = process.env) {
  const cfg = allarmiConfig(env)
  if (!cfg.coda) {
    log.info('allarmi: nessuna DADAGUARD_ALLARMI_CODA, allarmi CloudWatch non detti da qui')
    return null
  }
  if (!(cfg.canale && cfg.botToken) && !cfg.webhook) {
    log.warn('allarmi: coda configurata ma nessuna destinazione (DADAGUARD_ALLARMI_CANALE + bot, o DADAGUARD_SLACK_WEBHOOK)')
    return null
  }
  return ascoltaAllarmi(cfg)
}
