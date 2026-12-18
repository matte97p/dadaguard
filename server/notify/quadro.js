import { log } from '../log.js'
import { ambienteDi } from '../rilasci.js'
import { canonicalActor } from '../util/principal.js'
import { stripOrgEnv } from '../util/envToken.js'
import { loadConfig } from '../config.js'
import { postSlack } from './slack.js'
import { applicaOggetti, applicaTest, chiaveRepo, githubConfig, nuovoGithub, repoDaUrl, repoDelQuadro } from './github.js'
import { githubStatusConfig, nuovoGithubStatus } from './githubStatus.js'
import { applicaEventi, applicaRepo, ascoltaCoda, nuoviEventi, unisciTest } from './eventi.js'

// Il QUADRO dei deploy: il CANVAS di un canale Slack, uno per ambiente, riscritto a ogni giro. Sta al
// posto del registro in cui ogni build lascia due messaggi (`⏳` all'avvio, `🚀`/`🔴` alla fine), ogni
// giro dei cron Lambda due per cron e ogni revisione registrata da un automatismo uno. In un giorno
// normale il canale dei rilasci ne riceve un centinaio, e la domanda vera («cosa gira adesso, e c'è
// qualcosa di rotto?») si risponde leggendo all'indietro.
//
// Perché il canvas e non un messaggio fissato: il canvas del canale è una scheda in cima, sempre a un
// clic, mentre un messaggio fissato resta dov'era nella storia e i messaggi nuovi lo spingono via. E il
// canvas ha le tabelle, che un messaggio non ha. Un canale per ambiente, perché un canale ha un canvas
// solo: l'ambiente lo dice il canale.
//
// ⚠️ La tabella ha TUTTE le risorse che si rilasciano, in ordine alfabetico, sempre le stesse righe
// nello stesso ordine: è la forma che permette di aggiornare il canvas cella per cella. Fino al
// 05/10/2026 il quadro mostrava solo le novità (prima i problemi, poi i rilasci delle ultime 24 ore,
// il resto contato) e si riscriveva intero a ogni cambio; l'app di Slack, ricevendo un `replace` del
// documento intero a canvas APERTO, lo mostrava DOPPIO, il vecchio sopra e il nuovo sotto, finché non
// lo si riapriva (provato quel giorno in un canale di prova). Riscrivendo una cella per volta, per id,
// il canvas aperto resta pulito. Ma una cella si riscrive solo se la riga è ancora quella: con righe
// che entrano ed escono a ogni rilascio gli id non servirebbero a niente. Quindi:
//   la riga di una risorsa non si sposta mai, e cambiano solo le sue celle
//   la prima colonna (il nome) non si riscrive MAI: un `replace` su quella cella attacca il testo in
//   fondo al canvas invece di sostituirlo (provato il 05/10/2026, «frontend» finito sotto la tabella)
//   il canvas intero si riscrive solo quando cambiano le righe (una risorsa nuova o sparita) o quando
//   quello che si legge non torna con quello che ci si aspetta: è raro, e lì lo sdoppio si accetta
//   le righe le decidono le RISORSE che esistono, mai il loro stato: niente righe che si uniscono o si
//   separano con un riavvio, un rilascio o una lettura andata male (vedi `quadroAmbiente`)
// Accanto ai canvas ci sono le Slack LIST, una per AREA (PRODOTTO, CRON e una per squadra, le stesse
// schede dei canvas) con dentro tutti e due gli ambienti (vedi `sincronizzaLista`): si filtrano per
// ambiente, tipo e stato, e chi le preferisce le usa. Le due viste dicono la stessa cosa, con gli
// stessi stati (`STATI`).
//
// La verità su COSA GIRA la dice ECS, non CodeBuild: è l'unica fonte che vede tutte le strade per cui
// un servizio cambia (la build della CI, una revisione promossa a mano, un riavvio, le variabili
// aggiornate, la revisione registrata da un automatismo, un apply Terraform sulla task definition).
// CodeBuild aggiunge quello che ECS non sa: il commit, chi l'ha scritto, la build in corso o fallita.
//
// Cosa il quadro copre del canale dei rilasci, e cosa no:
//   ⏳ 🚀 🔴 deploy da CodeBuild                  righe delle applicazioni
//   ⏳ revisione promossa a mano, riavvii, SSM    revisione o rollout nuovo, visto da ECS
//   🔄 revisione nuova da un automatismo          la riga di ogni risorsa; l'immagine condivisa nei Dettagli
//   ⏳ 🚀 deploy dei cron Lambda                  una riga per Lambda; la sintesi conta i giri, dedotti
//                                                 da ora e autore
//   ⏳ 🚀 ➖ apply dell'infrastruttura             riga IaC
//   🧪 test avviati, 🔴 check rossi               🧪 test avviati, ❌ test falliti: i run di GitHub
//                                                 Actions, letti con una GitHub App (server/notify/github.js)
//
// ⚠️ Riscrivere un canvas non manda notifiche: è il suo pregio (niente rumore) e il suo limite. Per
// questo quando qualcosa si ROMPE (build o apply fallito, check rossi della CI) il bot scrive anche un
// messaggio nel canale, e lo chiude con ✅ quando torna a posto (vedi `pianoAllarmi`): se va tutto bene
// il canale resta muto, se qualcosa si rompe chi segue il canale lo sa.
//
// Zero storage, come il resto: il canvas da riscrivere non si ricorda, si cerca fra le schede del
// canale (vedi `canvasDelCanale`), e le sue celle si leggono dal canvas stesso (vedi `pianoCelle`). La
// List si ritrova dal titolo fra i file del bot (vedi `ritrovaLista`). Se non c'è, si crea.
//
// Configurazione (tutta opzionale: senza token o canali il quadro non parte e non chiama niente):
//   DADAGUARD_SLACK_BOT_TOKEN   token `xoxb-` di un'app Slack con i permessi elencati in
//                               deploy/slack-app-manifest.yml (uno per chiamata), invitata nei
//                               canali. Un webhook NON basta: non scrive canvas e non modifica i
//                               messaggi che ha mandato
//   DADAGUARD_QUADRO_LISTE      `0` per non tenere le Slack List accanto ai canvas (default: accese)
//   DADAGUARD_QUADRO_CANVAS     `0` per tenere le sole List, senza canvas (default: accesi). Gli
//                               allarmi del canale restano: dipendono dai dati, non dal canvas. I
//                               canvas già nel canale non si toccano, si tolgono a mano
//   DADAGUARD_GITHUB_*          la GitHub App da cui viene lo stato dei test (vedi server/notify/github.js).
//                               Senza, le righe non hanno mai uno stato di test
//   DADAGUARD_QUADRO_CANALI     un canale per ambiente, nell'ordine dei giri:
//                               `produzione=C0123,staging=C0456`. Gli id, non i nomi
//   DADAGUARD_QUADRO_INTERVAL   secondi fra i giri (default 15, minimo 10). Slack regge ~50 modifiche
//                               di canvas al minuto: il giro scrive solo le celle che cambiano, e al
//                               massimo `MAX_MODIFICHE_GIRO` per giro
//   DADAGUARD_QUADRO_ORE        per quante ore un rilascio resta 🚀 prima di diventare ➖ (default 24)
//   DADAGUARD_QUADRO_SQUADRE    le squadre con una scheda loro, e cosa possiedono:
//                               `data=Scraper,scraper-image,worker-*,sync-*;altra=repo`. Chi possiede
//                               cosa AWS non lo sa, quindi questa è la sola riga scritta a mano. Un
//                               elemento SENZA `*` è un REPOSITORY (il sorgente della build o il repo
//                               dell'immagine): una risorsa nuova di quel repo entra da sé. Un elemento
//                               CON `*` è un glob sul NOME breve della risorsa (quello della prima
//                               colonna, senza `<org>-<env>-` né `cron-`), per quello che un repo nostro
//                               non ce l'ha: i componenti esterni (immagine di altri, versione fissata
//                               dall'IaC) e le Lambda fatte dall'IaC. Vale per servizi e cron ECS,
//                               componenti esterni e Lambda, cron comprese. Il repository vince sul
//                               glob, e fra due squadre dello stesso tipo vince la prima scritta
//   DADAGUARD_QUADRO_CODA       la coda SQS degli eventi di rilascio (vedi server/notify/eventi.js):
//                               con lei un 🧪 o un ⏳ arriva in secondi invece che al giro dopo
//   DADAGUARD_GITHUB_CODA_MIN   dopo quanti minuti un run della CI che nessun runner prende è un
//                               allarme (default 15, vedi `allarmeCoda`). Gli incidenti di GitHub li
//                               legge server/notify/githubStatus.js, con la sua configurazione
//   DADAGUARD_SLACK_WEBHOOK     dove dire che il quadro è FERMO (vedi `guardiaQuadro`): lo stesso
//                               canale degli allarmi del watchdog. Senza, lo si dice solo nel log

// 15 secondi: un deploy si vede partire quasi subito. Si può perché ogni lettura del giro è gratuita
// (server/quadroStato.js) e il canvas si riscrive solo quando cambia.
const DEFAULT_INTERVAL_S = 15
const DEFAULT_ORE = 24
// Un run in coda da più di così non lo prende nessuno: i runner partono in un paio di minuti, anche
// quelli che si accendono a richiesta.
const DEFAULT_CODA_MIN = 15
// Le celle riscritte in un giro, in tutti i canvas insieme: `canvases.edit` accetta una modifica per
// chiamata, e un giro di venti Lambda rilasciate insieme sono quaranta celle. Con 10 ogni 15 secondi
// si sta sotto le ~50 modifiche al minuto che Slack regge; quello che avanza va al giro dopo.
export const MAX_MODIFICHE_GIRO = 10
// Le righe nuove della List create in un giro: `slackLists.items.create` ne crea una per chiamata, e
// la prima volta sono tutte nuove.
export const MAX_RIGHE_NUOVE_GIRO = 20
// Le Lambda aggiornate dalla stessa persona a meno di questo l'una dall'altra sono un giro solo: un
// workflow dei cron ne rilascia una ventina in un paio di minuti.
const FINESTRA_LOTTO_MS = 15 * 60_000
// Una revisione ECS registrata oltre questo dopo la fine della build che ha prodotto l'immagine non
// è quella build: è una revisione nuova (variabili, promozione a mano, Terraform) sulla stessa immagine.
const SCARTO_REVISIONE_MS = 15 * 60_000
const FALLITI = new Set(['FAILED', 'FAULT', 'TIMED_OUT', 'STOPPED'])

// Il titolo del canvas porta l'ambiente: il canale lo dice già, ma un canvas aperto da un link o dalla
// ricerca si legge da solo. Senza emoji, nei titoli come nelle sezioni: i quadrati colorati davanti
// (🟥 🟨, e ⏰ 📊 per le schede trasversali) a chi guarda il canale non piacevano (05/10/2026), e le
// emoji restano dove dicono qualcosa, cioè sullo STATO di una riga. I canvas e le List nati coi titoli
// vecchi si riconoscono lo stesso (`stessoTitolo`) e si rinominano sul posto al primo giro.
export const AMBIENTI = {
  produzione: { titolo: 'Deploy board PRODUCTION', tag: 'PROD', sezione: 'Production' },
  staging: { titolo: 'Deploy board STAGING', tag: 'STAGING', sezione: 'Staging' },
}
// Le schede che attraversano gli ambienti, una sezione per ambiente dentro.
export const TITOLO_CRON = 'Deploy board CRON'
export const titoloSquadra = (s) => `Deploy board ${String(s).toUpperCase()}`

export function quadroConfig(env = process.env) {
  // `produzione=C0123,staging=C0456`. L'ordine è quello dei giri; un ambiente che non conosciamo si
  // scarta, perché un canvas su un ambiente che il quadro non sa calcolare sarebbe vuoto per sempre.
  const canali = Object.fromEntries(
    String(env.DADAGUARD_QUADRO_CANALI ?? '')
      .split(',')
      .map((x) => x.split('=').map((y) => y.trim()))
      .filter(([amb, id]) => AMBIENTI[amb] && id),
  )
  const ore = Number(env.DADAGUARD_QUADRO_ORE)
  // `data=Scraper,scraper-image,worker-*;altra=repo`, in minuscolo: i nomi dei repository e delle
  // risorse non distinguono le maiuscole quando li si confronta, e un `Scraper` contro `scraper`
  // mancato sarebbe un buco muto. Repository e glob restano nello stesso elenco: li separa `dividi`.
  const squadre = Object.fromEntries(
    String(env.DADAGUARD_QUADRO_SQUADRE ?? '')
      .split(';')
      .map((x) => x.split('='))
      .filter(([nome, repo]) => nome?.trim() && repo?.trim())
      .map(([nome, repo]) => [nome.trim().toLowerCase(), repo.split(',').map((r) => r.trim().toLowerCase()).filter(Boolean)]),
  )
  return {
    token: env.DADAGUARD_SLACK_BOT_TOKEN || null,
    canali,
    squadre,
    // Senza canali si calcolano comunque tutti e due: servono all'anteprima di `/api/quadro`.
    ambienti: Object.keys(canali).length ? Object.keys(canali) : Object.keys(AMBIENTI),
    intervalMs: Math.max(10, Number(env.DADAGUARD_QUADRO_INTERVAL) || DEFAULT_INTERVAL_S) * 1000,
    ore: Number.isFinite(ore) && ore > 0 ? ore : DEFAULT_ORE,
    publicUrl: env.DADAGUARD_PUBLIC_URL || null,
    liste: !/^(0|no|false|off)$/i.test(String(env.DADAGUARD_QUADRO_LISTE ?? '').trim()),
    canvas: !/^(0|no|false|off)$/i.test(String(env.DADAGUARD_QUADRO_CANVAS ?? '').trim()),
    // Dopo quanti minuti un run della CI che nessun runner prende diventa un allarme (vedi `allarmiTest`).
    codaMs: (Number(env.DADAGUARD_GITHUB_CODA_MIN) > 0 ? Number(env.DADAGUARD_GITHUB_CODA_MIN) : DEFAULT_CODA_MIN) * 60_000,
  }
}

const tempo = (x) => new Date(x ?? 0).getTime()
const piuRecente = (a, b) => tempo(b) - tempo(a)
const corto = (sha) => (sha && /^[0-9a-f]{7,}$/i.test(sha) ? sha.slice(0, 7) : (sha ?? null))
// Due riferimenti allo stesso commit, anche se uno è accorciato a 7 cifre e l'altro a 8.
const stessoCommit = (a, b) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a))
// Il nome come lo dice chi ci lavora: senza `<org>-<env>-` (l'ambiente lo dice già il colore) e senza
// `cron-`. È anche la chiave con cui ECS e CodeBuild si incontrano: il servizio ECS si chiama
// `<org>-<env>-dashboard`, il progetto di deploy dà `dashboard`.
export const nomeBreve = (n = '') => stripOrgEnv(String(n)).replace(/^cron-/, '') || n
// Un tag che è un commit è un'immagine NOSTRA, costruita dalla CI; uno che è una versione
// (`v2.195.0`, `18.9.1`, `3.6-python3.12`) è un componente esterno, fissato dall'IaC. Dedotto dal tag,
// senza elenchi di nomi.
export const tagDiCommit = (t) => /^[0-9a-f]{7,40}$/i.test(String(t ?? ''))
// Una versione, cioè numeri con almeno un punto (`v2.195.0`, `2026.8.1`, `3.6.26-python3.12`). Non
// basta «non è un commit»: `latest` non è un commit e nemmeno un componente esterno, e da quando ogni
// cron ECS ha la sua riga quello sul tag `latest` del Backend si sarebbe detto esterno.
export const tagDiVersione = (t) => /^v?\d+(\.\d+)+(?:[-+_.][\w.+-]*)?$/i.test(String(t ?? ''))
// Le letture della discovery che fanno sparire risorse quando non riescono (vedi `quadroAmbiente`).
const LETTURE_RISORSE = new Set(['lambda', 'ecs', 'schedules'])

// Chi ha fatto il cambio, detto per esteso quando il nome grezzo non si capisce: la sessione con cui
// l'apply dell'infrastruttura registra le risorse si chiama `codebuild-iac-<build>`.
export function chiLeggibile(chi) {
  if (!chi) return null
  const s = stripOrgEnv(String(chi))
  const iac = /^codebuild-iac(?:-(\d+))?$/i.exec(s)
  if (iac) return iac[1] ? `IaC (build #${iac[1]})` : 'IaC'
  return s
}

const daIac = (chi) => /^IaC\b/.test(chi ?? '')
// «da matte97p», ma «dall'IaC»: la preposizione si lega alla vocale.
export const daChi = (chi) => (chi ? `by ${chi}` : null)

// ── I dati ───────────────────────────────────────────────────────────────────────────────────────

// Lo stato delle BUILD di un servizio in un ambiente. Tre stati, e la differenza fra il secondo e il
// terzo è quella che il canale di oggi non dice:
//   in_corso  l'ultimo tentativo sta girando
//   fallito   l'ultimo tentativo è fallito DOPO l'ultimo riuscito: gira ancora il commit di prima
//   ok        l'ultimo riuscito è anche l'ultimo tentativo
// Un riavvio a mano non cambia il commit: conta come evento più recente, non come rilascio.
// `durataTipica` è la mediana delle build riuscite: serve a dire se una build in corso è lenta.
// Puro/testabile.
export function statoBuild(builds = []) {
  const ordinate = [...builds].sort((a, b) => piuRecente(a.startedAt, b.startedAt))
  const ultima = ordinate[0] ?? null
  if (!ultima) return null
  const vere = ordinate.filter((b) => b.kind !== 'restart')
  const riuscita = vere.find((b) => b.status === 'SUCCEEDED') ?? null
  const durate = vere
    .filter((b) => b.status === 'SUCCEEDED' && b.durationMs > 0)
    .map((b) => b.durationMs)
    .sort((a, b) => a - b)
  const durataTipica = durate.length ? durate[Math.floor(durate.length / 2)] : null
  let stato = 'ok'
  if (ultima.inProgress || ultima.status === 'IN_PROGRESS') stato = 'in_corso'
  else if (FALLITI.has(ultima.status) && tempo(ultima.startedAt) >= tempo(riuscita?.startedAt)) stato = 'fallito'
  return { stato, riuscita, ultima, durataTipica }
}

// Cosa ECS dice di un servizio, dalla stessa lettura che fa la dashboard (nessuna chiamata in più).
// Puro.
export function datiEcs(servizio = {}) {
  const runtime = servizio.checks?.runtime ?? null
  const build = servizio.checks?.version?.build ?? null
  const th = runtime?.targetHealth
  return {
    nome: nomeBreve(servizio.name),
    tipo: servizio.type,
    // Solo un SERVIZIO è giù: un cron in rosso ha fallito una corsa, e lo racconta il canale dei cron.
    giu: servizio.type === 'ecs' && servizio.overall === 'down',
    inRollout: Boolean(runtime?.deploying),
    task: runtime?.desiredCount != null ? `${runtime.runningCount ?? 0}/${runtime.desiredCount}` : null,
    target: th?.total > 0 ? `${th.healthy ?? 0}/${th.total}` : null,
    tag: build?.tag ?? null,
    repo: build?.repo ?? null,
    revisione: build?.revision ?? null,
    da: build?.deployedAt ?? null,
    chi: build?.by ?? null,
  }
}

// Le Lambda aggiornate INSIEME, cioè dalla stessa persona a pochi minuti l'una dall'altra, sono un
// giro solo: nel canale sono due messaggi per Lambda, qui una riga. Dedotto da ora e autore, che
// sono gli unici due fatti che una Lambda dice di sé. Puro/testabile.
export function lottiLambda(lambda = []) {
  const ordinate = lambda.filter((l) => l.da).sort((a, b) => tempo(a.da) - tempo(b.da))
  const lotti = []
  for (const l of ordinate) {
    const ultimo = lotti.at(-1)
    if (ultimo && ultimo.chi === l.chi && tempo(l.da) - tempo(ultimo.quando) <= FINESTRA_LOTTO_MS) {
      ultimo.nomi.push(l.nome)
      ultimo.quando = l.da
    } else lotti.push({ chi: l.chi, da: l.da, quando: l.da, nomi: [l.nome] })
  }
  return lotti.map((x) => ({ ...x, n: x.nomi.length })).sort((a, b) => piuRecente(a.quando, b.quando))
}

// Come è arrivato in produzione quello che gira. Puro.
// ⚠️ Con le build NON lette non si dice niente: «nessuna build» sarebbe un fatto inventato, ed è quello
// che il quadro diceva su ogni riga il 03/10/2026, quando CodeBuild non rispondeva per un buco di rete.
function comeArrivato(b, sorgente, ecs, buildIgnote = false) {
  if (buildIgnote) return null
  const ultima = b?.ultima
  if (ultima?.kind === 'restart' && ultima.status === 'SUCCEEDED' && tempo(ultima.startedAt) >= tempo(sorgente?.startedAt))
    return { tipo: 'riavvio', chi: ultima.forcedBy ?? null, quando: ultima.startedAt }
  // Una revisione registrata molto dopo la build che ha prodotto l'immagine non è quella build:
  // sono variabili nuove, una promozione a mano o un apply. Gira la stessa immagine, cambiato altro.
  const fine = tempo(sorgente?.endedAt ?? sorgente?.startedAt)
  if (sorgente && ecs?.da && tempo(ecs.da) - fine > SCARTO_REVISIONE_MS)
    return { tipo: 'revisione', chi: ecs.chi ?? null, build: sorgente.number ?? null }
  if (sorgente) {
    const tipo = sorgente.trigger === 'hotfix' ? 'hotfix' : sorgente.trigger === 'manuale' ? 'manuale' : 'ci'
    return { tipo, build: sorgente.number ?? null, durataMs: sorgente.durationMs ?? null, chi: sorgente.forcedBy ?? null }
  }
  if (ecs) return { tipo: 'revisione', chi: ecs.chi ?? null, build: null }
  return null
}

// Una riga per applicazione, unendo ECS e CodeBuild per nome. Puro.
function rigaApp(nome, ecs, builds, { persone, chiave, buildIgnote = false }) {
  const b = statoBuild(builds)
  const riuscita = b?.riuscita ?? null
  // Cosa gira: l'immagine in ECS, che per le build della CI è taggata col commit. Senza ECS (un sito
  // statico), l'ultima build riuscita.
  const commit = corto(ecs?.tag) ?? riuscita?.commit ?? null
  // La build che ha prodotto ciò che gira, se si trova: da lì vengono autore, numero e durata.
  const sorgente = builds.find((x) => x.status === 'SUCCEEDED' && x.kind !== 'restart' && stessoCommit(x.commit, commit)) ?? (ecs ? null : riuscita)
  let stato = 'ok'
  if (ecs?.giu) stato = 'giu'
  else if (b?.stato === 'in_corso' || ecs?.inRollout) stato = 'in_corso'
  else if (b?.stato === 'fallito') stato = 'fallito'
  const u = b?.ultima ?? null
  const tentativo =
    (stato === 'in_corso' && b?.stato === 'in_corso') || stato === 'fallito'
      ? {
          numero: u.number ?? null,
          commit: u.commit ?? null,
          fase: stato === 'fallito' ? (u.failPhase ?? null) : (u.phase ?? null),
          da: u.startedAt ?? null,
          motivo: u.failReason ?? null,
          log: u.logsUrl ?? null,
          riavvio: u.kind === 'restart',
          causaDalLog: !!u.failReasonFromLog,
          pubblicato: !!u.published,
          // Chi ha premuto conta solo se e' una persona: «by GitHub Actions» non dice a chi chiedere.
          // Altrimenti l'autore del commit; nessuno dei due, nessun «by».
          chi: canonicalActor((u.actorKind === 'human' ? u.forcedBy : null) ?? u.author ?? null, persone),
        }
      : null
  const come = comeArrivato(b, sorgente, ecs, buildIgnote)
  return {
    tipo: 'app',
    servizio: nome,
    chiave,
    stato,
    commit,
    repo: sorgente?.repo ?? riuscita?.repo ?? null,
    revisione: ecs?.revisione ?? null,
    task: ecs?.task ?? null,
    target: ecs?.target ?? null,
    quando: come?.quando ?? ecs?.da ?? riuscita?.startedAt ?? null,
    autore: canonicalActor(sorgente?.author ?? null, persone),
    come: come && { ...come, chi: chiLeggibile(canonicalActor(come.chi, persone)) },
    tentativo,
    durataTipica: b?.durataTipica ?? null,
    // Un riavvio non è una build nostra: con `builds.length` un orchestratore riavviato a mano smetteva
    // di essere un componente esterno per sette giorni.
    esterno: !builds.some((x) => x.kind !== 'restart') && tagDiVersione(ecs?.tag),
    // Ogni build l'ha lanciata una persona: il servizio si rilascia a mano, e un push sul suo repo non lo
    // rilascia nemmeno coi test verdi (22/10/2026, PLA-924). Senza build non si sa: false.
    aMano: builds.some((x) => x.kind !== 'restart') && builds.every((x) => x.kind === 'restart' || x.trigger === 'manuale'),
    immagine: ecs?.repo ?? null,
    // Senza ECS dietro è una risorsa che si conosce solo dalle build: un sito statico.
    ecs: Boolean(ecs),
  }
}

// Il quadro di UN ambiente. Entrano il payload per-account di `/api/deploys` e i servizi di
// `/api/status`: è lo stesso dato delle due pagine, quindi zero chiamate AWS in più. Puro/testabile.
export function quadroAmbiente(ambiente, { deploys = {}, servizi = [], persone = null } = {}) {
  const chiavi = Object.keys(deploys).filter((k) => ambienteDi(k) === ambiente && !deploys[k]?.error)
  const chiave =
    chiavi[0] ??
    Object.keys(deploys).find((k) => ambienteDi(k) === ambiente) ??
    servizi.find((s) => ambienteDi(s.account?.key ?? '') === ambiente)?.account?.key ??
    null

  // Le build di questo ambiente si sono lette? Un account in errore (o nessun account) vuol dire che
  // non lo sappiamo, e da lì in giù il quadro non può dedurre niente che dipenda dalle build.
  const erroreBuild = Object.keys(deploys).filter((k) => ambienteDi(k) === ambiente && deploys[k]?.error).map((k) => deploys[k].error)[0] ?? null
  const buildIgnote = chiavi.length === 0
  const perServizio = new Map()
  const iac = []
  for (const k of chiavi) {
    for (const b of deploys[k]?.builds ?? []) {
      // Solo build e riavvii: le altre azioni a mano (shell nei container, porte dei security group)
      // non cambiano cosa gira, e qui diventerebbero «servizi» chiamati come un container o un `sg-…`.
      if (!b.service || b.provider === 'cloudflare' || (b.kind && b.kind !== 'restart')) continue
      if (b.iac) iac.push(b)
      else perServizio.set(nomeBreve(b.service), [...(perServizio.get(nomeBreve(b.service)) ?? []), b])
    }
  }

  const delQui = servizi.filter((s) => ambienteDi(s.account?.key ?? '') === ambiente)
  const ecs = delQui.filter((s) => s.type === 'ecs' || s.type === 'ecs-scheduled').map(datiEcs)
  // Una Lambda è un cron se il suo nome lo dice (`<org>-<env>-cron-…`): si decide qui, prima che
  // `nomeBreve` tolga quel `cron-` per la lettura. Conta il nome della FUNZIONE, se c'è: una voce
  // scritta a mano nella configurazione può chiamarla `<env>-<job>`, e allora il `cron-` sparirebbe
  // e il cron finirebbe nella scheda principale.
  const tutteLambda = delQui
    .filter((s) => s.type === 'lambda')
    .map((s) => ({
      nome: nomeBreve(s.name),
      cron: [s.funzione, s.name].some((n) => n && /^cron-/.test(stripOrgEnv(String(n)))),
      da: s.checks?.version?.build?.deployedAt ?? null,
      chi: s.checks?.version?.build?.by ?? null,
    }))
  const lambda = tutteLambda.filter((l) => !l.cron)
  const lambdaCron = tutteLambda.filter((l) => l.cron)
  // Una per una, per la tabella: lì ogni Lambda ha la SUA riga, perché un giro (`lottiLambda`) dipende
  // da chi ha rilasciato quando, e una riga che nasce e muore con i giri non avrebbe una cella fissa.
  const una = (l) => ({ tipo: 'lambda', chiave, nomi: [l.nome], n: 1, da: l.da, quando: l.da, chi: chiLeggibile(l.chi) })

  // ⚠️ UNA RISORSA, UNA RIGA, sempre: ogni servizio ECS, ogni cron ECS, ogni Lambda e ogni componente
  // esterno ha la sua riga, che ci sia o no un rilascio, una build o un riavvio. Fino al 05/10/2026 le
  // risorse con la stessa immagine e senza build proprie diventavano UNA riga col nome del repo, e il
  // primo riavvio a mano di una di loro (un riavvio è una «build» per sette giorni, quanto lo ricorda
  // CloudTrail) le separava di nuovo: sei righe al posto di una, cioè una forma diversa e il canvas
  // riscritto intero, quello che il client aperto mostra doppio (visto quel giorno su un orchestratore
  // con sei servizi, alle 21:30). Il raggruppamento resta, ma come fatto di ogni riga: «stessa immagine
  // di 6» nei Dettagli, e chi è rimasto indietro rispetto agli altri lo dice il suo stato.
  //
  // Le build si attaccano alla risorsa col loro nome; a parità di nome fra un servizio e un cron, al
  // servizio, che è quello che una build di deploy rilascia.
  const vere = (n) => (perServizio.get(n) ?? []).filter((x) => x.kind !== 'restart')
  const perRepo = new Map()
  for (const e of ecs) if (e.repo) perRepo.set(e.repo, [...(perRepo.get(e.repo) ?? []), e])
  const condivise = new Map()
  for (const lista of perRepo.values()) {
    if (lista.length < 2) continue
    // Il tag più recente è «quello che gira»; chi ne ha un altro è rimasto indietro. Si dice solo se
    // NESSUNO ha build proprie (e le build si sono lette): il Backend col cron ancora sul tag `latest`
    // non è rimasto indietro, ha un'altra strada di rilascio.
    const recente = lista.reduce((a, e) => (tempo(e.da) > tempo(a.da) ? e : a), lista[0])
    const confronta = !buildIgnote && !lista.some((e) => vere(e.nome).length)
    for (const e of lista) condivise.set(e, { n: lista.length, tag: corto(recente.tag), indietro: confronta && e.tag !== recente.tag })
  }
  const prese = new Set()
  const tutte = []
  for (const e of [...ecs.filter((x) => x.tipo === 'ecs'), ...ecs.filter((x) => x.tipo !== 'ecs')]) {
    const builds = prese.has(e.nome) ? [] : (perServizio.get(e.nome) ?? [])
    prese.add(e.nome)
    tutte.push({ ...rigaApp(e.nome, e, builds, { persone, chiave, buildIgnote }), cron: e.tipo === 'ecs-scheduled', condivisa: condivise.get(e) ?? null })
  }
  // Le risorse che si conoscono solo dalle build (un sito statico). Un riavvio da solo, senza un
  // servizio ECS dietro, non è una risorsa: sarebbe una riga che vive sette giorni e poi sparisce.
  // Nemmeno la build che rilascia una Lambda lo è: la Lambda ha già la sua riga (in CRON, se è un
  // cron), e una seconda riga omonima la spostava nella scheda principale come se fosse un sito.
  const nomiLambda = new Set(tutteLambda.map((l) => l.nome))
  for (const [n, builds] of perServizio)
    if (!prese.has(n) && !nomiLambda.has(n) && vere(n).length) tutte.push({ ...rigaApp(n, null, builds, { persone, chiave, buildIgnote }), cron: false, condivisa: null })

  // I componenti esterni (proxy, agenti, orchestratori: versioni fissate dall'IaC) hanno la stessa riga
  // di prima, detta come componente esterno: non sono rilasci di nessuno.
  const esterni = tutte
    .filter((r) => r.esterno)
    .map((r) => ({
      tipo: 'esterno',
      nome: r.servizio,
      chiave,
      tag: r.commit,
      nomi: [r.servizio],
      quando: r.quando,
      chi: r.come?.chi ?? null,
      giu: r.stato === 'giu',
      inRollout: r.stato === 'in_corso',
      immagine: r.immagine,
      cron: r.cron,
      condivisa: r.condivisa,
    }))
  // Le build e le risorse dell'ambiente si sono lette tutte? Se no, una riga che manca vuol dire «non
  // letta», non «sparita», e il canvas e la List la lasciano dov'è (vedi `pianoCelle`).
  const problemi = (servizi.problemi ?? []).filter((p) => ambienteDi(p.account ?? '') === ambiente && (p.problems ?? []).some((x) => LETTURE_RISORSE.has(x.what)))

  const i = statoBuild(iac)
  const ultimaIac = i?.ultima ?? null
  const infra = i && {
    tipo: 'iac',
    chiave,
    stato: i.stato,
    commit: (i.stato === 'ok' ? i.riuscita : ultimaIac)?.commit ?? null,
    repo: ultimaIac?.repo ?? null,
    numero: ultimaIac?.number ?? null,
    quando: ultimaIac?.startedAt ?? null,
    durataMs: ultimaIac?.durationMs ?? null,
    durataTipica: i.durataTipica,
    chi: canonicalActor(ultimaIac?.author ?? null, persone),
    fase: i.stato === 'fallito' ? (ultimaIac?.failPhase ?? null) : (ultimaIac?.phase ?? null),
    motivo: i.stato === 'fallito' ? (ultimaIac?.failReason ?? null) : null,
    causaDalLog: !!ultimaIac?.failReasonFromLog,
    log: i.stato === 'fallito' ? (ultimaIac?.logsUrl ?? null) : null,
  }

  return {
    ambiente,
    chiave,
    app: tutte.filter((r) => !r.esterno),
    esterni,
    lambda: lottiLambda(lambda).map((l) => ({ ...l, tipo: 'lambda', chiave, chi: chiLeggibile(l.chi) })),
    lambdaSenzaData: lambda.filter((l) => !l.da).length,
    lambdaCron: lottiLambda(lambdaCron).map((l) => ({ ...l, tipo: 'lambda', chiave, chi: chiLeggibile(l.chi) })),
    lambdaCronSenzaData: lambdaCron.filter((l) => !l.da).length,
    lambdaTutte: lambda.map(una),
    lambdaCronTutte: lambdaCron.map(una),
    infra,
    buildIgnote,
    erroreBuild,
    incompleto: buildIgnote || problemi.length > 0,
  }
}

// Tutti gli ambienti chiesti, più il confronto con staging sulle righe di produzione. `attesa` sono le
// righe di server/attesa.js (il compare dei rami su GitHub): con quelle, la riga di produzione di un
// servizio dice anche QUANTO lavoro aspetta e da quanto, non solo che il commit è diverso. Senza
// (GitHub App assente, compare non letto) le righe restano come prima. Puro/testabile.
export function quadro({ deploys = {}, servizi = [], persone = null, attesa = null } = {}, ambienti = ['produzione', 'staging']) {
  const out = Object.fromEntries(ambienti.map((a) => [a, quadroAmbiente(a, { deploys, servizi, persone })]))
  if (out.produzione) {
    const staging = out.staging ?? quadroAmbiente('staging', { deploys, servizi, persone })
    const inStaging = new Map(staging.app.map((r) => [r.servizio, r.commit]))
    for (const r of out.produzione.app) {
      const s = inStaging.get(r.servizio)
      // «Su un altro commit», non «da rilasciare»: senza la storia git non si sa chi dei due è avanti,
      // e dirlo sarebbe inventare. Nel caso normale è staging, e chi legge lo sa.
      if (s && r.commit && !stessoCommit(s, r.commit)) r.staging = s
    }
    applicaAttesa(out.produzione, attesa)
  }
  return out
}

// Le righe dell'attesa sulle righe di produzione, per repository: un repository con più servizi (l'API
// e il suo scheduler) ha un ramo solo, quindi lo stesso conto va su tutti i suoi servizi. Un repository
// non letto da GitHub non dice niente qui: l'errore lo dice il messaggio del mattino, e sul quadro una
// riga senza conto è meglio di un conto inventato. Puro.
// La riga si riconosce dal repository quando lo sa (lo dà la build che ha prodotto ciò che gira), se no
// dal nome del servizio, che l'attesa ha preso dalle build di staging: una riga di produzione senza la
// sua build (immagine promossa a mano, build fuori dalla finestra letta) ha comunque il suo conto.
export function applicaAttesa(qa, attesa) {
  if (!qa || !Array.isArray(attesa) || !attesa.length) return qa
  const valide = attesa.filter((x) => !x.errore && x.inAttesa > 0)
  if (!valide.length) return qa
  const perRepo = new Map(valide.map((x) => [chiaveRepo(x), x]))
  const perServizio = new Map(valide.flatMap((x) => (x.servizi ?? []).map((s) => [s, x])))
  for (const r of qa.app ?? []) {
    const x = repoDaUrl(r.repo)
    // Con il repository noto vale solo quello: un servizio omonimo di un altro repository non è lui.
    const a = x ? perRepo.get(chiaveRepo(x)) : perServizio.get(r.servizio)
    if (a) r.attesa = { commit: a.inAttesa, giorni: a.giorni, vecchio: Boolean(a.vecchio) }
  }
  return qa
}

// «12 commits waiting 9d 🔴»: quanti commit di staging la produzione non ha, e da quanto aspetta il più
// vecchio. Il 🔴 oltre la settimana, come nel messaggio del mattino. Puro.
export function testoAttesaRiga(a) {
  if (!a?.commit) return null
  const da = a.giorni == null ? '' : a.giorni < 1 ? ' since today' : ` ${a.giorni}d`
  return `${plurale(a.commit, 'commit', 'commits')} waiting${da}${a.vecchio ? ' 🔴' : ''}`
}

// Il nome del repository da un indirizzo (`https://github.com/org/Scraper.git` → `Scraper`). Puro.
const repoNome = (url) => (url ? String(url).replace(/\.git$/, '').split('/').pop() : null)

// Un elemento di `DADAGUARD_QUADRO_SQUADRE` con `*` è un glob sul nome breve: `*` vale qualsiasi
// sequenza (anche vuota), tutto il resto vale se stesso, punti compresi. Puro.
export const globNome = (g) => new RegExp(`^${String(g).split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i')

// Le regole di ogni squadra, dall'elenco della configurazione: i repository da una parte, i glob sui
// nomi dall'altra. Puro/testabile.
export function regoleSquadre(squadre = {}) {
  return Object.entries(squadre).map(([nome, elementi]) => ({
    nome,
    repo: elementi.filter((x) => !x.includes('*')).map((x) => x.toLowerCase()),
    glob: elementi.filter((x) => x.includes('*')).map(globNome),
  }))
}

// La squadra di una risorsa, dalle regole di `regoleSquadre`: il primo repository che una squadra
// possiede, poi il primo nome che un suo glob prende. È la stessa decisione per il quadro dei deploy
// (`dividi`) e per il canvas delle corse (server/notify/corse.js): una riga sola di configurazione
// decide tutte e due. `undefined` se non è di nessuno. Puro/testabile.
export function squadraDiRegole(regole, repo = [], nomi = []) {
  const r = repo.filter(Boolean).map((x) => String(x).toLowerCase())
  const n = nomi.filter(Boolean).map(String)
  return (regole.find((s) => r.some((x) => s.repo.includes(x))) ?? regole.find((s) => n.some((x) => s.glob.some((g) => g.test(x)))))?.nome
}

// Un ambiente diviso nelle schede: la PRINCIPALE, CRON e una per ogni squadra. Puro/testabile.
//   squadra    una risorsa il cui repository (sorgente della build o repo dell'immagine) è di quella
//              squadra, o il cui NOME risponde a un suo glob: vince su tutto, perché è la domanda
//              «di chi è». Prima il repository, che è il fatto più preciso, poi il nome
//   cron       le Lambda col nome da cron e i cron ECS
//   principale tutto il resto, con l'IaC (se nessuna squadra la prende) e le Lambda dell'infrastruttura
// Dove va una riga lo decide la risorsa (il suo tipo, il suo repository, il suo nome), non il suo
// stato: una riga che cambia scheda sparisce da un canvas e nasce in un altro, cioè due canvas
// riscritti interi. Ogni parte ha la stessa forma dell'ambiente intero, quindi si rende con le stesse
// funzioni, e ogni risorsa sta in UNA parte sola.
export function dividi(qa, { squadre = {} } = {}) {
  if (!qa) return null
  const vuoto = () => ({ ...qa, app: [], esterni: [], lambda: [], lambdaSenzaData: 0, lambdaTutte: [], infra: null })
  const regole = regoleSquadre(squadre)
  const squadraDi = (repo, nomi) => squadraDiRegole(regole, repo, nomi)
  // Le Lambda si dividono una per una (`lambdaTutte`, le righe della tabella), e i giri della sintesi
  // (`lambda`, vedi `lottiLambda`) si rifanno su quelle rimaste: un giro di venti Lambda di cui tre
  // sono di una squadra diventa due giri, uno per scheda. Se nessuna se ne va, i giri restano quelli
  // calcolati sull'ambiente intero.
  const lambdaDi = (tutte = []) => {
    const mie = Object.fromEntries(regole.map((s) => [s.nome, []]))
    const resto = []
    for (const l of tutte) {
      const sq = squadraDi([], l.nomi)
      if (sq) mie[sq].push(l)
      else resto.push(l)
    }
    return { mie, resto }
  }
  const giri = (tutte) => lottiLambda(tutte.map((l) => ({ nome: l.nomi[0], da: l.da, chi: l.chi }))).map((l) => ({ ...l, tipo: 'lambda', chiave: qa.chiave }))
  const conLambda = (base, tutte, giriInteri, senzaDataInteri, resto) => ({
    ...base,
    lambda: resto.length === tutte.length ? giriInteri : giri(resto),
    lambdaSenzaData: resto.length === tutte.length ? senzaDataInteri : resto.filter((l) => !l.da).length,
    lambdaTutte: resto,
  })
  const lp = lambdaDi(qa.lambdaTutte ?? [])
  const lc = lambdaDi(qa.lambdaCronTutte ?? [])
  // La riga IaC si chiama `IaC` per tutti: va a una squadra se il suo repository è di quella squadra
  // o se un suo glob prende quel nome (`iac*`), altrimenti resta nella principale come prima.
  const sqIac = qa.infra ? squadraDi([repoNome(qa.infra.repo)], ['IaC']) : null
  const principale = conLambda({ ...vuoto(), infra: sqIac ? null : (qa.infra ?? null) }, qa.lambdaTutte ?? [], qa.lambda ?? [], qa.lambdaSenzaData ?? 0, lp.resto)
  const cron = conLambda(vuoto(), qa.lambdaCronTutte ?? [], qa.lambdaCron ?? [], qa.lambdaCronSenzaData ?? 0, lc.resto)
  // Nella scheda della squadra le Lambda sue, cron comprese: la squadra vince su CRON come per le app.
  const perSquadra = Object.fromEntries(
    regole.map(({ nome }) => {
      const mie = [...lp.mie[nome], ...lc.mie[nome]]
      return [nome, { ...vuoto(), lambda: giri(mie), lambdaSenzaData: mie.filter((l) => !l.da).length, lambdaTutte: mie, infra: sqIac === nome ? qa.infra : null }]
    }),
  )
  const parte = (sq, diCron) => (sq ? perSquadra[sq] : diCron ? cron : principale)
  for (const r of qa.app ?? []) parte(squadraDi([repoNome(r.repo), r.immagine], [r.servizio]), r.cron).app.push(r)
  // Un componente esterno risponde col nome della riga e, se ne raccoglie più d'uno, con ciascuno.
  for (const e of qa.esterni ?? []) parte(squadraDi([e.immagine], [e.nome, ...(e.nomi ?? [])]), e.cron).esterni.push(e)
  return { principale, cron, squadre: perSquadra }
}

// ── La resa ──────────────────────────────────────────────────────────────────────────────────────
//
// Markdown dei canvas: link `[testo](url)`, grassetto `**x**`, tabelle. Una cella non può contenere
// `|` né andare a capo, o la tabella si rompe da quella riga in poi: per questo ogni cella passa da
// `cella`, anche quelle che oggi non ne avrebbero bisogno (un motivo di fallimento sì, e arriva da fuori).

// «4 min», «3 h», «2 g»: abbastanza per capire se un rilascio è appeso o vecchio. Puro.
export function eta(iso, ora = Date.now()) {
  if (!iso) return '?'
  const min = Math.max(0, Math.round((ora - tempo(iso)) / 60_000))
  if (min < 60) return `${min} min`
  const ore = Math.round(min / 60)
  if (ore < 24) return `${ore} h`
  return `${Math.round(ore / 24)} d`
}

// Quando, con l'orario e non «X min fa» (Europe/Rome): «alle 08:10», «ieri alle 18:30», «il 03/10 alle
// 18:30». Un tempo relativo cambia ogni minuto, quindi ogni minuto il canvas andava riscritto, e
// l'app di Slack, ricevendo una modifica a canvas aperto, mostrava la versione vecchia e la nuova una
// sotto l'altra finché non lo si riapriva (visto il 05/10/2026). Un orario resta uguale: il canvas si
// riscrive solo quando cambia qualcosa di vero. Puro.
export function alle(iso, ora = Date.now()) {
  if (!iso) return '?'
  const fmt = (d, o) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', ...o }).format(d)
  const giorno = (d) => fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const d = new Date(iso)
  const ore = fmt(d, { hour: '2-digit', minute: '2-digit' })
  if (giorno(d) === giorno(new Date(ora))) return `at ${ore}`
  if (giorno(d) === giorno(new Date(ora - 86_400_000))) return `yesterday at ${ore}`
  return `on ${fmt(d, { day: '2-digit', month: '2-digit' })} at ${ore}`
}

// «dalle 08:41», «da ieri alle 22:07»: l'inizio di qualcosa in corso, fisso come `alle`. Puro.
export const dalle = (iso, ora = Date.now()) => alle(iso, ora).replace(/^(at|on) /, 'since ').replace(/^yesterday /, 'since yesterday ')

// La durata di una build: «45 s», «6 min». Puro.
export function durata(ms) {
  if (!(ms > 0)) return null
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`
}

const SEP = ' · '
// Il commit apre la sua pagina su GitHub quando il repository è noto.
// Un tag che non è un commit (`latest`) resta testo: un link a `/commit/latest` porta a un 404.
const sha = (c, repo) => (c ? (repo && tagDiCommit(c) ? `[${c}](${repo}/commit/${c})` : `\`${c}\``) : '`?`')
const linkCommit = (c, repo) => (c && repo && tagDiCommit(c) ? { url: `${repo}/commit/${c}`, nome: c } : null)
const tronca = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s))
// Un elenco di nomi lungo si accorcia: i primi, poi quanti altri.
const elenco = (nomi, n = 6) => (nomi.length > n ? `${nomi.slice(0, n).join(', ')} and ${nomi.length - n} more` : nomi.join(', '))
const plurale = (n, uno, tanti) => `${n} ${n === 1 ? uno : tanti}`
export const cella = (t) => String(t ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')

// I link a Dadaguard già filtrati sulla risorsa della riga. Le applicazioni e l'IaC hanno una storia
// di build, quindi vanno alla pagina Deploy; Lambda e componenti esterni non ne hanno, quindi vanno
// alla pagina Servizi filtrata sui loro nomi.
export function linkRisorsa(v, url) {
  if (!url || !v.chiave) return null
  const account = encodeURIComponent(v.chiave)
  if (v.tipo === 'app') return `${url}/deploy?service=${encodeURIComponent(v.servizio)}&account=${account}`
  if (v.tipo === 'iac') return `${url}/deploy?service=IaC&account=${account}`
  const conNomi = `${url}/servizi?account=${account}&q=${encodeURIComponent(v.nomi.join(','))}`
  // Un indirizzo lunghissimo (un giro di cento Lambda) si accorcia alla pagina dell'ambiente: meglio
  // tutto che un filtro tagliato a metà, che mostrerebbe solo una parte senza dirlo.
  return conNomi.length <= 2900 ? conNomi : `${url}/servizi?account=${account}`
}

// Come è arrivato quello che gira, in parole. Puro.
function comeTesto(c) {
  if (!c) return null
  const chi = c.chi ? ` ${daChi(c.chi)}` : ''
  if (c.tipo === 'ci') return `CI build #${c.build ?? '?'}${durata(c.durataMs) ? ` in ${durata(c.durataMs)}` : ''}`
  if (c.tipo === 'hotfix') return `forced hotfix${chi}, build #${c.build ?? '?'}`
  if (c.tipo === 'manuale') return `build #${c.build ?? '?'} started manually${chi}`
  if (c.tipo === 'riavvio') return `restarted manually${chi}`
  return `revision registered${chi}${c.build ? `, image from build #${c.build}` : ', no build'}`
}

// Una «voce» del quadro: dove va (`adesso` o `recente`), quanto pesa, e cosa dire (emoji e nome,
// stato, dettagli). È la forma degli allarmi nel canale; la tabella ha la sua, `rigaRisorsa`.
// Puro/testabile.
export function voce(v, { ora = Date.now(), ambiente = null } = {}) {
  if (v.tipo === 'app') return voceApp(v, ora, ambiente)
  if (v.tipo === 'lambda')
    // Una Lambda sola si chiama per nome; un giro intero si conta, e i nomi vanno nei dettagli.
    return {
      livello: 'recente',
      gravita: 4,
      quando: v.quando,
      emoji: '⚙️',
      nome: v.n === 1 ? v.nomi[0] : `${v.n} Lambda`,
      stato: `${v.n === 1 ? 'Lambda updated' : 'updated together'}${SEP}${alle(v.quando, ora)}`,
      dettagli: [daChi(v.chi), v.n > 1 && elenco(v.nomi)],
    }
  if (v.tipo === 'esterno') {
    const tag = `\`${v.tag}\`${v.nomi.length > 1 ? ` on ${v.nomi.length}` : ''}`
    const base = { quando: v.quando, emoji: '📦', nome: v.nome }
    if (v.giu) return { ...base, livello: 'adesso', gravita: 0, emoji: '🚨', stato: 'down', dettagli: [tag, 'external component'] }
    if (v.inRollout)
      return { ...base, livello: 'adesso', gravita: 3, emoji: '⏳', stato: 'rollout in progress', dettagli: [tag, 'external component, version pinned by IaC'] }
    // Chi l'ha cambiato si dice solo se non è l'IaC stessa: «fissata dall'IaC, dall'IaC» non informa.
    return { ...base, livello: 'recente', gravita: 4, stato: `${tag}${SEP}${alle(v.quando, ora)}`, dettagli: ['external component, version pinned by IaC', !daIac(v.chi) && daChi(v.chi)] }
  }
  if (v.tipo === 'iac') return voceIac(v, ora)
  return null
}

// La conseguenza di una build fallita, primo campo della riga rossa nel canale come nella CI: chi
// legge un rosso chiede prima quanto è grave, poi perché. Un servizio ECS (ha revision o task) tiene
// la versione di prima; un sito statico pure, salvo quando il log dice che la versione nuova era già
// in servizio. Puro.
function conseguenzaBuild(r, t, ambiente) {
  if (t.pubblicato) return 'the new version is already live, the deploy died after that'
  if (!r.revisione && !r.task) return 'nothing was published, the site still serves the previous version'
  return `nothing reached ${ambiente === 'staging' ? 'staging' : 'production'}, the service still runs the previous version`
}

function voceApp(r, ora, ambiente) {
  const c = sha(r.commit, r.repo)
  const rev = r.revisione ? `rev ${r.revisione}` : null
  const salute = [r.task && `${r.task} tasks`, r.target && `${r.target} healthy targets`].filter(Boolean).join(', ') || null
  const t = r.tentativo
  const base = { nome: r.servizio }
  if (r.stato === 'giu')
    return {
      ...base,
      livello: 'adesso',
      gravita: 0,
      quando: r.quando,
      emoji: '🚨',
      stato: `down: ${r.task ?? '?'} tasks running`,
      dettagli: [`running ${c}${rev ? ` (${rev})` : ''}`, r.target && `${r.target} healthy targets`, r.quando && `last change ${alle(r.quando, ora)}`],
    }
  if (r.stato === 'fallito') {
    // Il motivo subito dopo «failed», cosi' la prima meta' si legge come una frase: cosa e' fallito e
    // perche'. Che la produzione sia rimasta com'era non si scrive: una build fallita non pubblica, e
    // il caso contrario ha la sua riga (`pubblicato`). La fase solo se la causa non viene dal log, perche'
    // in quel caso e' l'unico indizio su dove guardare.
    const motivo = t.motivo ? `: ${tronca(t.motivo, 140)}` : ''
    const fase = t.fase && !t.causaDalLog ? ` in ${t.fase}` : ''
    const errore = t.motivo ? tronca(t.motivo, 140) : null
    const autore = t.chi && `by \`${t.chi}\``
    if (t.riavvio)
      return {
        ...base,
        livello: 'adesso',
        gravita: 1,
        quando: t.da,
        emoji: '❌',
        stato: `manual restart failed ${alle(t.da, ora)}${motivo}`,
        dettagli: [daChi(t.chi)],
        allarme: { emoji: '🔴', stato: 'restart FAILED', dettagli: [errore, 'same revision as before, no new code', autore] },
      }
    return {
      ...base,
      livello: 'adesso',
      gravita: 1,
      quando: t.da,
      emoji: '❌',
      // Il guasto è LA build: l'evento e il giro la vedono con orari diversi di qualche secondo.
      guasto: t.numero ? `build#${t.numero}` : null,
      stato: `build${t.numero ? ` #${t.numero}` : ''} failed${fase} ${alle(t.da, ora)}${motivo}`,
      dettagli: [t.chi && `by ${t.chi}`, t.pubblicato && '⚠️ new version already live', t.log && `[build log](${t.log})`],
      allarme: {
        emoji: '🔴',
        stato: `deploy FAILED${fase}`,
        dettagli: [conseguenzaBuild(r, t, ambiente), t.oggetto, errore, t.commit && sha(corto(t.commit), r.repo), t.numero && `build #${t.numero}`, autore],
        dopo: [t.log && `[CloudWatch logs](${t.log})`],
      },
    }
  }
  if (r.stato === 'in_corso') {
    if (t) {
      const tipico = durata(r.durataTipica) ? `, usually ${durata(r.durataTipica)}` : ''
      const verso = t.commit && !stessoCommit(t.commit, r.commit) ? `from ${c} to ${sha(t.commit, r.repo)}` : `commit ${sha(t.commit ?? r.commit, r.repo)}`
      return {
        ...base,
        livello: 'adesso',
        gravita: 3,
        quando: t.da,
        emoji: '⏳',
        stato: `build${t.numero ? ` #${t.numero}` : ''} running ${dalle(t.da, ora)}${tipico}`,
        dettagli: [t.fase && `phase ${t.fase}`, verso, t.chi && `by ${t.chi}`, salute],
      }
    }
    return { ...base, livello: 'adesso', gravita: 3, quando: r.quando, emoji: '⏳', stato: 'rollout in progress', dettagli: [`${c}${rev ? ` (${rev})` : ''}`, salute, comeTesto(r.come)] }
  }
  // Un'immagine condivisa su cui questa risorsa è rimasta indietro rispetto alle altre.
  const cond = r.condivisa
  if (cond?.indietro)
    return {
      ...base,
      livello: 'adesso',
      gravita: 2,
      quando: r.quando,
      emoji: '⚠️',
      stato: 'on an older image',
      dettagli: [`running ${c}`, `the newest is ${sha(cond.tag, r.repo)}`, `image shared by ${cond.n}`],
    }
  return {
    ...base,
    livello: 'recente',
    gravita: 4,
    quando: r.quando,
    emoji: '🚀',
    stato: `${c}${SEP}${alle(r.quando, ora)}`,
    dettagli: [rev, salute, comeTesto(r.come), r.autore && `commit by ${r.autore}`, r.staging && `staging on \`${r.staging}\``],
  }
}

// Le fasi di CodeBuild prima di quella che applica: un apply morto qui non ha toccato niente.
const FASI_SENZA_APPLY = new Set(['SUBMITTED', 'QUEUED', 'PROVISIONING', 'DOWNLOAD_SOURCE', 'INSTALL'])

function voceIac(i, ora) {
  const c = `commit ${sha(i.commit, i.repo)}`
  const build = i.numero ? `build #${i.numero}` : null
  const base = { nome: 'IaC', quando: i.quando }
  if (i.stato === 'in_corso') {
    const tipico = durata(i.durataTipica) ? `, usually ${durata(i.durataTipica)}` : ''
    return { ...base, livello: 'adesso', gravita: 3, emoji: '⏳', stato: `apply running ${dalle(i.quando, ora)}${tipico}`, dettagli: [c, build, i.fase && `phase ${i.fase}`, i.chi && `by ${i.chi}`] }
  }
  if (i.stato === 'fallito')
    return {
      ...base,
      livello: 'adesso',
      gravita: 1,
      emoji: '❌',
      guasto: i.numero ? `apply#${i.numero}` : null,
      // Stessa forma del rosso di un'app: il motivo dopo «failed», la fase solo senza causa dal log.
      stato: `apply failed${i.fase && !i.causaDalLog ? ` in ${i.fase}` : ''} ${alle(i.quando, ora)}${i.motivo ? `: ${tronca(i.motivo, 140)}` : ''}`,
      dettagli: [i.chi && `by ${i.chi}`, i.log && `[build log](${i.log})`],
      // La riga del canale come quella della CI: prima della fase che applica nessun layer è stato
      // toccato, dopo alcuni possono esserlo, e dirlo «non toccato» sarebbe falso.
      allarme: {
        emoji: '🔴',
        stato: `apply FAILED${i.fase && !i.causaDalLog ? ` in ${i.fase}` : ''}`,
        dettagli: [
          FASI_SENZA_APPLY.has(i.fase) ? 'no layer was touched' : 'some layers may already be applied, the log says which',
          i.oggetto,
          i.motivo && tronca(i.motivo, 140),
          i.commit && sha(corto(i.commit), i.repo),
          build,
          i.chi && `by \`${i.chi}\``,
          i.log && `[CloudWatch logs](${i.log})`,
        ],
      },
    }
  return { ...base, livello: 'recente', gravita: 4, emoji: '🏗️', stato: `apply OK${SEP}${alle(i.quando, ora)}`, dettagli: [c, build && `${build}${durata(i.durataMs) ? ` in ${durata(i.durataMs)}` : ''}`, i.chi && `by ${i.chi}`] }
}

// Ogni risorsa diventa una voce, e la voce finisce in uno dei tre piani: «adesso», recente, o il
// conteggio del resto. La tabella non li usa più (ha tutte le righe, vedi `righeTabella`): servono
// alla sintesi, la riga che si legge per prima, e agli allarmi nel canale. Puro/testabile.
export function smista(q, { ora = Date.now(), url = null, ore = DEFAULT_ORE } = {}) {
  const { app = [], esterni = [], lambda = [], lambdaSenzaData = 0, infra = null, buildIgnote = false } = q
  const soglia = ora - ore * 3_600_000
  const adesso = []
  const recenti = []
  const resto = { app: 0, lambda: lambdaSenzaData, esterni: 0, iac: null }
  const metti = (v, chiaveResto, peso = 1) => {
    const x = voce(v, { ora, ambiente: q.ambiente })
    if (!x) return
    const conLink = { ...x, link: linkRisorsa(v, url) }
    if (x.livello === 'adesso') adesso.push(conLink)
    else if (x.quando && tempo(x.quando) >= soglia) recenti.push(conLink)
    else if (chiaveResto === 'iac') resto.iac = v.quando
    else resto[chiaveResto] += peso
  }
  app.forEach((r) => metti(r, 'app'))
  esterni.forEach((e) => metti(e, 'esterni'))
  lambda.forEach((l) => metti(l, 'lambda', l.n))
  if (infra) metti(infra, 'iac')
  adesso.sort((a, b) => a.gravita - b.gravita || piuRecente(a.quando, b.quando))
  recenti.sort((a, b) => piuRecente(a.quando, b.quando))

  // Tre conti, ognuno col suo segno: rotto (giù o fallito), da guardare (rimasto indietro), in corso.
  // Un solo «🔴 da guardare» metteva il rosso anche su un cron con l'immagine vecchia.
  // ❌ e non 🔴 per il rotto: accanto al quadrato rosso che il titolo aveva un cerchio rosso si confondeva.
  const rotti = adesso.filter((x) => x.gravita <= 1).length
  const avvisi = adesso.filter((x) => x.gravita === 2).length
  const inCorso = adesso.length - rotti - avvisi
  const diversi = app.filter((r) => r.staging)
  const pezzi = [
    rotti && `❌ ${rotti} broken`,
    avvisi && `⚠️ ${avvisi} to check`,
    inCorso && `⏳ ${inCorso} in progress`,
    `🚀 ${plurale(recenti.length, 'release', 'releases')} in the last ${ore} h`,
    diversi.length && `${diversi.length} on a different commit than staging`,
    buildIgnote && '⚠️ builds not read',
  ].filter(Boolean)
  // «Niente di rotto» si dice solo se lo sappiamo: con le build non lette un fallimento non si vede.
  const sintesi = adesso.length || buildIgnote ? pezzi : ['✅ nothing broken, nothing in progress', ...pezzi]
  return { adesso, recenti, resto, sintesi, diversi }
}

// ── La tabella stabile ───────────────────────────────────────────────────────────────────────────
//
// Gli stati di una riga, gli stessi nel canvas e nella List (dove sono le scelte della colonna Stato,
// con questi `value`: cambiarne uno vuol dire una List nuova, perché le scelte si fissano alla
// creazione). I primi sei sono quelli del canale dei rilasci; `giu` e `indietro` sono i due «da
// guardare» che il quadro diceva già prima, e toglierli avrebbe nascosto un servizio giù dietro un 🚀.
export const STATI = {
  test_avviati: { emoji: '🧪', etichetta: 'tests', colore: 'blue' },
  test_falliti: { emoji: '❌', etichetta: 'tests failed', colore: 'red' },
  deploy_avviato: { emoji: '⏳', etichetta: 'running', colore: 'yellow' },
  deploy_ok: { emoji: '🚀', etichetta: 'OK', colore: 'green' },
  deploy_fallito: { emoji: '❌', etichetta: 'failed', colore: 'red' },
  giu: { emoji: '🚨', etichetta: 'down', colore: 'red' },
  indietro: { emoji: '⚠️', etichetta: 'behind', colore: 'yellow' },
  invariato: { emoji: '➖', etichetta: 'unchanged', colore: 'gray' },
}
// Il TIPO di una riga, cioè che risorsa è: la colonna Tipo della List, per filtrare. Lo decide la
// risorsa e non il suo stato, come la scheda (vedi `dividi`), e i `value` si fissano alla creazione
// della List come quelli di `STATI`:
//   servizio   un servizio ECS
//   cron_ecs   un cron ECS (task schedulato)
//   lambda     una Lambda, cron o no (la scheda CRON le separa già)
//   esterno    un componente esterno: versione fissata dall'IaC, immagine di altri
//   statico    una risorsa che si conosce solo dalle build, senza ECS dietro: un sito statico
//   iac        l'apply dell'infrastruttura
export const TIPI = {
  servizio: { etichetta: 'service', colore: 'blue' },
  cron_ecs: { etichetta: 'ECS cron', colore: 'purple' },
  lambda: { etichetta: 'Lambda', colore: 'orange' },
  esterno: { etichetta: 'external component', colore: 'gray' },
  statico: { etichetta: 'site/static', colore: 'green' },
  iac: { etichetta: 'IaC', colore: 'pink' },
}
// Il tipo di una voce del quadro (`quadroAmbiente`). Puro/testabile.
export function tipoRisorsa(v) {
  if (v.tipo === 'app') return v.cron ? 'cron_ecs' : v.ecs === false ? 'statico' : 'servizio'
  return TIPI[v.tipo] ? v.tipo : null
}
// Le etichette sono CORTE apposta: nella List la colonna Stato è stretta e Slack non la allarga, e
// «⏳ deploy avviato» usciva come «⏳ deploy a…» (05/10/2026). Cosa è partito o fallito (build,
// apply, riavvio) lo dicono i Dettagli; l'etichetta dice solo a che punto è.
// Tre colonne e non quattro: la Versione sta in testa ai Dettagli. Con quattro la tabella era più
// larga del canvas e Slack, che non manda a capo abbastanza, tagliava i Dettagli a destra
// (05/10/2026).
export const INTESTAZIONE = ['Resource', 'Status', 'Details']
// Una cella vuota non si scrive: la List rifiuta un testo di zero caratteri, e un `replace` vuoto nel
// canvas lascerebbe una cella che non si distingue da una non letta. Dove non c'è niente da dire, questo.
const VUOTO = 'n/a'
// Il motivo di un fallimento: tagliato corto, il resto è nel log della build.
const MOTIVO_BREVE = 40

// Quando, corto e fisso: «oggi 10:40», «ieri 22:05», «03/10 19:05». Come `alle`, cambia solo a
// mezzanotte e non ogni minuto, quindi non riscrive celle per niente; più corto, perché sta nella
// cella dello Stato accanto all'etichetta. Puro.
export function quandoBreve(iso, ora = Date.now()) {
  if (!iso) return null
  const fmt = (d, o) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', ...o }).format(d)
  const giorno = (d) => fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const d = new Date(iso)
  const ore = fmt(d, { hour: '2-digit', minute: '2-digit' })
  if (giorno(d) === giorno(new Date(ora))) return `today ${ore}`
  if (giorno(d) === giorno(new Date(ora - 86_400_000))) return `yesterday ${ore}`
  return `${fmt(d, { day: '2-digit', month: '2-digit' })} ${ore}`
}

// Il motivo dell'allarme quando i job rossi hanno perso il runner (vedi `runnerPerso` in
// server/notify/github.js), per caso.
const RUNNER_PERSO = {
  rilancia: 'runner lost, CI is re-running',
  a_mano: 'runner lost, not a test failure: re-run the failed jobs',
  di_nuovo: 'runner lost again, re-run the failed jobs by hand',
  nessun_rilancio: 'runner lost, no re-run started: re-run the failed jobs by hand',
}
// Quanto si aspetta in silenzio il rilancio automatico di un run che ha perso il runner, dalla fine del
// run: il rilancio parte in un paio di minuti; dopo, il silenzio nasconderebbe un rosso vero.
export const ATTESA_RILANCIO_MS = 15 * 60_000

// I test di GitHub Actions su una riga: `test: { stato: 'in_corso' | 'fallito', da, url }`, dai run
// del repository della riga (vedi `applicaTest` in server/notify/github.js).
// I test contano solo se sono PIÙ RECENTI dell'ultimo cambio e la riga è ferma (🚀 o ➖): un deploy in
// corso o fallito dice di più, e un test di ieri non racconta il rilascio di oggi. Puro/testabile.
export function conTest(riga, test, { ora = Date.now() } = {}) {
  if (!test?.da || !['deploy_ok', 'invariato'].includes(riga.stato) || tempo(test.da) <= tempo(riga.quando)) return riga
  const stato = test.stato === 'fallito' ? 'test_falliti' : 'test_avviati'
  // Una migration fallita (PLA-733) resta nello stato ❌ dei test, che e' una scelta fissa della List,
  // ma il dettaglio dice cosa e' successo davvero: il job delle migration e il file, al posto della run.
  if (test.causa === 'migration') {
    const job = test.url ? `[migration](${test.url})` : 'migration'
    return { ...riga, stato, quando: test.da, quandoTesto: quandoBreve(test.da, ora), suffisso: null, dettagli: [job, test.file ? `\`${test.file}\`` : riga.dettagli.find(Boolean)] }
  }
  const run = test.url ? `[run](${test.url})` : null
  return { ...riga, stato, quando: test.da, quandoTesto: quandoBreve(test.da, ora), suffisso: null, dettagli: [run ?? 'run', riga.dettagli.find(Boolean)] }
}

// Una risorsa diventa una RIGA della tabella: stato (una chiave di `STATI`), versione, dettagli, e
// le quattro celle già pronte per il canvas. La List usa gli stessi campi. Puro/testabile.
export function rigaRisorsa(v, { ora = Date.now(), url = null, ore = DEFAULT_ORE } = {}) {
  // Un rilascio resta 🚀 per `ore` ore, poi la riga diventa ➖: è l'unico cambio che l'orologio fa.
  const fermo = (quando) => (quando && tempo(quando) >= ora - ore * 3_600_000 ? 'deploy_ok' : 'invariato')
  let r
  if (v.tipo === 'app') r = rigaDiApp(v, fermo)
  else if (v.tipo === 'esterno')
    // La versione la fissa l'IaC: chi l'ha cambiata non serve, e «componente esterno» dice già perché.
    r = {
      nome: v.nome,
      stato: v.giu ? 'giu' : v.inRollout ? 'deploy_avviato' : fermo(v.quando),
      quando: v.quando,
      versione: `\`${v.tag ?? '?'}\``,
      dettagli: ['external', v.condivisa && `image shared by ${v.condivisa.n}`],
    }
  else if (v.tipo === 'lambda')
    // Una Lambda dice di sé solo quando è stata aggiornata e da chi: niente versione, niente «in corso».
    r = { nome: v.nomi[0], stato: fermo(v.quando), quando: v.quando, versione: VUOTO, dettagli: [v.quando ? daChi(v.chi) : 'date not read'] }
  else if (v.tipo === 'iac') {
    const stato = v.stato === 'in_corso' ? 'deploy_avviato' : v.stato === 'fallito' ? 'deploy_fallito' : fermo(v.quando)
    r = {
      nome: 'IaC',
      stato,
      quando: v.quando,
      versione: v.commit ? sha(v.commit, v.repo) : VUOTO,
      versioneLink: linkCommit(v.commit, v.repo),
      dettagli: [
        v.numero && (v.log ? `[build #${v.numero}](${v.log})` : `build #${v.numero}`),
        v.stato === 'fallito' ? v.motivo && tronca(v.motivo, MOTIVO_BREVE) : v.stato === 'in_corso' ? v.fase : durata(v.durataMs),
      ],
    }
  } else return null
  r = conTest({ suffisso: null, versioneLink: null, ...r, tipo: tipoRisorsa(v), quandoTesto: quandoBreve(r.quando, ora) }, v.test, { ora })
  const s = STATI[r.stato]
  const link = linkRisorsa(v, url)
  const dettagli = r.dettagli.filter(Boolean).join(SEP) || VUOTO
  // Nel canvas la versione apre i Dettagli: una colonna in meno, e la tabella sta nella larghezza del
  // canvas (vedi `INTESTAZIONE`). Nella List resta una colonna sua.
  const dettagliCanvas = [r.versione !== VUOTO && r.versione, dettagli !== VUOTO && dettagli].filter(Boolean).join(SEP) || VUOTO
  return {
    ...r,
    link,
    dettagli,
    celle: [
      cella(link ? `[**${r.nome}**](${link})` : `**${r.nome}**`),
      cella([`${s.emoji} ${s.etichetta}`, r.quandoTesto, r.suffisso].filter(Boolean).join(SEP)),
      cella(dettagliCanvas),
    ],
  }
}

// La riga di un'applicazione. La Versione è sempre quello che GIRA; i Dettagli sono al massimo DUE
// voci corte, scelte per stato, perché la tabella deve stare nella larghezza del canvas: con tutto
// (revisione, task, target sani, come è arrivato, autore, commit di staging) una cella arrivava a
// quasi 200 caratteri e usciva a destra (05/10/2026). Il resto è a un clic, su Dadaguard. Puro.
function rigaDiApp(a, fermo) {
  const c = sha(a.commit, a.repo)
  const rev = a.revisione ? `rev ${a.revisione}` : null
  const task = a.task ? `${a.task} tasks` : null
  const t = a.tentativo
  const build = (n, log) => (n ? (log ? `[build #${n}](${log})` : `build #${n}`) : 'build')
  const base = { nome: a.servizio, versione: a.commit ? c : VUOTO, versioneLink: linkCommit(a.commit, a.repo) }
  if (a.stato === 'giu') return { ...base, stato: 'giu', quando: null, suffisso: `${a.task ?? '?'} tasks running`, dettagli: [rev, a.target && `${a.target} targets`] }
  if (a.stato === 'fallito') {
    const motivo = t.motivo && tronca(t.motivo, MOTIVO_BREVE)
    if (t.riavvio) return { ...base, stato: 'deploy_fallito', quando: t.da, dettagli: ['restart', motivo ?? (t.chi && daChi(t.chi))] }
    return { ...base, stato: 'deploy_fallito', quando: t.da, dettagli: [build(t.numero, t.log), motivo ?? (t.fase && `in ${t.fase}`)] }
  }
  if (a.stato === 'in_corso') {
    if (t)
      return {
        ...base,
        stato: 'deploy_avviato',
        quando: t.da,
        dettagli: [build(t.numero), t.commit && !stessoCommit(t.commit, a.commit) ? `to ${sha(t.commit, a.repo)}` : t.fase],
      }
    return { ...base, stato: 'deploy_avviato', quando: a.quando, dettagli: ['rollout', task] }
  }
  // Ferma: con un servizio ECS la revisione e i task; senza (un sito statico) la build e quanto è durata.
  // Un'immagine condivisa con altre risorse lo dice in fondo: è il raggruppamento che una volta faceva
  // una riga sola, e qui non cambia la forma della tabella.
  const come = a.come
  const stessa = a.condivisa && `image shared by ${a.condivisa.n}`
  if (a.condivisa?.indietro)
    return { ...base, stato: 'indietro', quando: a.quando, dettagli: [`the newest is ${sha(a.condivisa.tag, a.repo)}`, stessa] }
  const dettagli =
    come?.tipo === 'riavvio' ? ['restart', task] : rev || task ? [rev, task] : come?.build ? [`build #${come.build}`, durata(come.durataMs)] : [comeBreve(come)]
  // Il lavoro che aspetta la produzione apre i Dettagli: è la notizia della riga ferma. Al suo posto
  // esce la seconda voce, perché i Dettagli restano due voci (la larghezza del canvas).
  const attesa = testoAttesaRiga(a.attesa)
  if (attesa) return { ...base, stato: fermo(a.quando), quando: a.quando, dettagli: [attesa, dettagli.find(Boolean), stessa] }
  return { ...base, stato: fermo(a.quando), quando: a.quando, dettagli: [...dettagli, stessa] }
}

// Come è arrivato, in due parole: «build #661», «riavvio», «hotfix #12». Puro.
function comeBreve(c) {
  if (!c) return null
  if (c.tipo === 'riavvio') return 'restart'
  if (c.tipo === 'revisione') return c.build ? `revision, build #${c.build}` : 'manual revision'
  return `${c.tipo === 'hotfix' ? 'hotfix' : 'build'} #${c.build ?? '?'}`
}

// L'ordine delle righe: alfabetico, senza badare alle maiuscole (`IaC` fra `frontend` e `tenders`), e
// a parità il confronto esatto, perché due giri devono dare lo stesso ordine sempre.
const perNome = (a, b) => a.nome.localeCompare(b.nome, 'it', { sensitivity: 'base', numeric: true }) || (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0)

// Tutte le righe di una parte del quadro, in ordine alfabetico per nome: l'ordine non dipende da cosa
// succede, quindi una riga resta dov'era e cambiano solo le sue celle. Puro/testabile.
export function righeTabella(q, opts = {}) {
  const voci = [...(q.app ?? []), ...(q.esterni ?? []), ...(q.lambdaTutte ?? []), ...(q.infra ? [q.infra] : [])]
  return voci
    .map((v) => rigaRisorsa(v, opts))
    .filter(Boolean)
    .sort(perNome)
}

// Le sezioni di un ambiente: sintesi, tabella e una riga in fondo. Puro.
//
// La forma è FISSA, perché è quella che `pianoCelle` si aspetta di rileggere nel canvas: un titolo, un
// paragrafo di sintesi, la tabella con tutte le righe, il fondo. Quello che va e viene (le build non
// lette, i servizi diversi da staging) cambia il TESTO di un paragrafo che c'è sempre, non aggiunge
// paragrafi: un paragrafo in più è una struttura diversa, e una struttura diversa vuol dire riscrivere
// il canvas intero, cioè lo sdoppio.
function sezioniAmbiente(q, { ora = Date.now(), url = null, ore = DEFAULT_ORE, lista = null } = {}) {
  const meta = AMBIENTI[q.ambiente] ?? { titolo: `Deploy board ${String(q.ambiente).toUpperCase()}`, tag: String(q.ambiente).toUpperCase(), sezione: String(q.ambiente) }
  const { sintesi, diversi } = smista(q, { ora, url, ore })
  const tuttiDeploy = url && q.chiave ? `${url}/deploy?account=${encodeURIComponent(q.chiave)}` : null
  const tuttiServizi = url && q.chiave ? `${url}/servizi?account=${encodeURIComponent(q.chiave)}` : null

  // I filtri: link alla pagina di Dadaguard già filtrata. Quello sui servizi diversi da staging apre i
  // deploy di quei servizi nei due ambienti insieme, cioè il confronto che serve.
  const link = [
    tuttiDeploy && `[Deploy ${meta.tag}](${tuttiDeploy})`,
    tuttiServizi && `[Services ${meta.tag}](${tuttiServizi})`,
    url && diversi.length && `[${diversi.length} different from staging](${url}/deploy?service=${encodeURIComponent(diversi.map((r) => r.servizio).join(','))})`,
  ].filter(Boolean)
  const ignote =
    q.buildIgnote &&
    `⚠️ **Builds not read**${q.erroreBuild ? `: ${cella(tronca(q.erroreBuild, 200))}` : ''}. ECS still says what is running, but commits, authors and running or failed builds are missing until they can be read again.`
  // La List dell'area della scheda, per prima: una scheda per una List l'API non la crea (vedi
  // `creaLista`), quindi da qui la si apre a un clic finché qualcuno non l'aggiunge a mano al canale.
  const linkLista = lista?.url && `[List ${lista.nome}](${lista.url})`
  const fondo = [ignote, linkLista, link.length && `Dadaguard: ${link.join(SEP)}`].filter(Boolean).join('  |  ') || null
  return { meta, sintesi, righe: righeTabella(q, { ora, url, ore }), fondo }
}

// Ogni scheda ha la STESSA forma, che contenga un ambiente (PROD, STAGING) o tutti e due (CRON,
// una squadra): per ogni ambiente il suo titolo, la sintesi, la tabella e una riga in fondo. Due forme
// diverse per le schede a uno e a due ambienti obbligavano a reimparare il canvas a ogni scheda.
// Niente «aggiornato alle»: cambierebbe ogni minuto e riscriverebbe una cella per niente (vedi
// `alle`); che il quadro sia vivo lo garantisce la guardia dei 10 minuti.
// Oltre al markdown (per crearlo o riscriverlo intero) restituisce il MODELLO, lo stesso contenuto
// blocco per blocco, che `pianoCelle` confronta con quello che legge nel canvas. Puro/testabile.
export function canvasSezioni(titolo, perAmbiente = [], { ora = Date.now(), url = null, ore = DEFAULT_ORE, lista = null } = {}) {
  const parti = []
  const sintesi = []
  const sezioni = []
  for (const q of perAmbiente) {
    const s = sezioniAmbiente(q, { ora, url, ore, lista })
    // `tollera`: le righe di questo ambiente non si sono lette tutte (vedi `pianoCelle`).
    const sezione = { titolo: s.meta.sezione, sintesi: `**${s.sintesi.join(SEP)}**`, righe: s.righe.map((r) => r.celle), fondo: s.fondo, tollera: Boolean(q.incompleto) }
    sezioni.push(sezione)
    parti.push(`## ${sezione.titolo}`, sezione.sintesi)
    // Senza righe niente tabella: un'intestazione senza righe non dice niente.
    if (sezione.righe.length) parti.push([`| ${INTESTAZIONE.join(' | ')} |`, `|${INTESTAZIONE.map(() => '---').join('|')}|`, ...sezione.righe.map((c) => `| ${c.join(' | ')} |`)].join('\n'))
    if (sezione.fondo) parti.push(sezione.fondo)
    sintesi.push(perAmbiente.length > 1 ? `${s.meta.tag}: ${s.sintesi.join(SEP)}` : s.sintesi.join(SEP))
  }
  return { titolo, markdown: parti.join('\n\n'), sintesi: sintesi.join(' | '), modello: { sezioni } }
}

// La scheda di un ambiente. Puro/testabile.
export function canvasQuadro(q, opts = {}) {
  const meta = AMBIENTI[q.ambiente] ?? { titolo: `Deploy board ${String(q.ambiente).toUpperCase()}` }
  return canvasSezioni(meta.titolo, [q], opts)
}

// La scheda che attraversa gli ambienti (CRON, una squadra). Puro/testabile.
export const canvasTrasversale = (titolo, perAmbiente = [], opts = {}) => canvasSezioni(titolo, perAmbiente, opts)

// Le schede trasversali e le List vanno nel canale del PRIMO ambiente che ne ha uno: sono una sola per
// tutti e due, e quando i due ambienti hanno lo stesso canale stanno accanto alle loro.
const canalePrimo = (cfg) => cfg.canali?.[cfg.ambienti.find((a) => cfg.canali?.[a])] ?? null

// Tutti i canvas di un giro, ognuno col suo canale: uno per ambiente, poi CRON e uno per squadra.
// Puro/testabile.
// `liste`: area (vedi `AREA_PRINCIPALE`) → indirizzo della sua List, per il link in fondo.
export function canvasDaScrivere(q, cfg, { ora = Date.now(), liste = {} } = {}) {
  const opts = (area) => ({ ora, url: cfg.publicUrl ?? null, ore: cfg.ore ?? DEFAULT_ORE, lista: liste[area] ? { url: liste[area], nome: etichettaArea(area) } : null })
  const parti = Object.fromEntries(cfg.ambienti.map((a) => [a, dividi(q[a], { squadre: cfg.squadre ?? {} })]))
  const presenti = cfg.ambienti.filter((a) => parti[a])
  const out = presenti.map((a) => ({ chiave: a, canale: cfg.canali?.[a] ?? null, ...canvasQuadro(parti[a].principale, opts(AREA_PRINCIPALE)) }))
  const trasversale = (chiave, titolo, scegli) => ({ chiave, canale: canalePrimo(cfg), ...canvasTrasversale(titolo, presenti.map((a) => scegli(parti[a])), opts(chiave)) })
  out.push(trasversale('cron', TITOLO_CRON, (p) => p.cron))
  for (const sq of Object.keys(cfg.squadre ?? {})) out.push(trasversale(sq, titoloSquadra(sq), (p) => p.squadre[sq]))
  return out
}

// Le List sono una per AREA, cioè per scheda: la parte principale (PRODOTTO, che nei canvas è divisa
// in PRODUZIONE e STAGING), CRON e una per squadra. Fino al 06/10/2026 erano una per AMBIENTE con
// dentro tutte le schede, e chi cercava i cron o le risorse della sua squadra doveva filtrarle a mano
// in mezzo alle altre: adesso l'area è la List, e ambiente e tipo sono colonne da filtrare.
export const AREA_PRINCIPALE = 'prodotto'
// L'area nel titolo, in inglese come il resto del canale: la chiave resta `prodotto` (è l'id dell'area).
const etichettaArea = (area) => (area === AREA_PRINCIPALE ? 'PRODUCT' : String(area).toUpperCase())
export const titoloLista = (area) => `Deploy list ${etichettaArea(area)}`

// La chiave di una riga della List: la stessa risorsa c'è una volta per ambiente.
const chiaveRiga = (ambiente, nome) => `${ambiente}|${nome}`

// Le List di un giro, una per area, ognuna con le righe di TUTTI gli ambienti (le stesse dei canvas,
// con l'ambiente accanto). Ogni risorsa sta in una List sola, come sta in una scheda sola (`dividi`).
// Vanno nel canale del primo ambiente, come le schede trasversali. Puro/testabile.
export function listeDaScrivere(q, cfg, { ora = Date.now() } = {}) {
  const opts = { ora, url: cfg.publicUrl ?? null, ore: cfg.ore ?? DEFAULT_ORE }
  const ambienti = cfg.ambienti.filter((a) => q[a] && AMBIENTI[a])
  const parti = Object.fromEntries(ambienti.map((a) => [a, dividi(q[a], { squadre: cfg.squadre ?? {} })]))
  const aree = [[AREA_PRINCIPALE, (p) => p.principale], ['cron', (p) => p.cron], ...Object.keys(cfg.squadre ?? {}).map((sq) => [sq, (p) => p.squadre[sq]])]
  const ordine = (a, b) => perNome(a, b) || ambienti.indexOf(a.ambiente) - ambienti.indexOf(b.ambiente)
  const perArea = aree.map(([area, scegli]) => ({
    area,
    righe: ambienti.flatMap((a) => righeTabella(scegli(parti[a]), opts).map((r) => ({ ...r, ambiente: a }))).sort(ordine),
  }))
  // `tieni`: gli ambienti le cui righe non si sono lette tutte, e lì una riga che manca non si toglie
  // (vedi `pianoCelle`). Un ambiente senza nessuna riga in nessuna area è quasi sempre una lettura
  // andata male: allinearsi vorrebbe dire cancellare tutte le sue righe per ricrearle al giro dopo.
  const tieni = new Set(ambienti.filter((a) => q[a].incompleto || !perArea.some((x) => x.righe.some((r) => r.ambiente === a))))
  const canale = canalePrimo(cfg)
  // Condivise con tutti i canali degli ambienti, non solo con quello in cui stanno: le righe sono di tutti e due.
  const canali = [...new Set(Object.values(cfg.canali ?? {}).filter(Boolean))]
  return perArea.map(({ area, righe }) => ({ chiave: area, canale, canali, titolo: titoloLista(area), righe, tieni }))
}

// ── La parte che parla con Slack ──────────────────────────────────────────────────────────────────

// I metodi di sola lettura vogliono i parametri nell'indirizzo, gli altri accettano JSON.
// ⚠️ `files.info` in POST JSON risponde `invalid_arguments`: vuole la query string.
const GET = new Set(['auth.test', 'conversations.info', 'conversations.history', 'conversations.replies', 'files.info', 'files.list'])

// Una chiamata alla Web API, senza SDK (come `postSlack`). Slack risponde 200 anche sugli errori, col
// motivo in `error`: si controlla `ok`, non lo status HTTP.
export async function chiamaSlack(metodo, corpo, token, { timeoutMs = 5000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const get = GET.has(metodo)
    const qs = get ? `?${new URLSearchParams(corpo ?? {})}` : ''
    const res = await fetch(`https://slack.com/api/${metodo}${qs}`, {
      method: get ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(get ? {} : { 'Content-Type': 'application/json; charset=utf-8' }) },
      body: get ? undefined : JSON.stringify(corpo),
      signal: ctrl.signal,
    })
    const json = await res.json()
    if (!json.ok) throw new Error(`slack ${metodo}: ${json.error ?? res.status}`)
    return json
  } finally {
    clearTimeout(timer)
  }
}

// Il contenuto di un file di Slack (il canvas, in HTML), con lo stesso token: `url_private_download`
// non è pubblico.
export async function scaricaSlack(url, token, { timeoutMs = 10_000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal })
    if (!res.ok) throw new Error(`slack file: HTTP ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

// Lo stesso titolo, con o senza un'emoji davanti, da una parte o dall'altra: Slack la ricopia come
// codice nell'etichetta di una scheda e nel titolo di un file (`:large_red_square: Quadro deploy
// PRODUZIONE`), e i titoli fino al 05/10/2026 l'avevano (🟥, 🟨, ⏰, 📊). È così che i canvas e le
// List di prima si ritrovano invece di crearne di nuovi. Puro/testabile.
const senzaEmoji = (t) =>
  String(t ?? '')
    .trim()
    .replace(/^(?::[a-z0-9_+-]+:|\p{Extended_Pictographic}\uFE0F?)\s*/u, '')
    .trim()
// I titoli in italiano di prima del 23/10/2026, dal titolo inglese di adesso. L'etichetta della SCHEDA del
// canale non segue il rename (vedi `allineaCanvas`), quindi un canvas nato col titolo italiano si
// riconosce solo così; ritrovato, il canvas e la List si rinominano sul posto come per l'emoji. Puro.
const TITOLI_DI_PRIMA = [
  [/^Deploy board PRODUCTION$/, 'Quadro deploy PRODUZIONE'],
  [/^Deploy board (.+)$/, 'Quadro deploy $1'],
  [/^Deploy list PRODUCT$/, 'Lista deploy PRODOTTO'],
  [/^Deploy list (.+)$/, 'Lista deploy $1'],
  [/^Cron runs list ALL$/, 'Lista corse cron TUTTI'],
  [/^Cron runs list (.+)$/, 'Lista corse cron $1'],
  [/^Cron runs ALL$/, 'Corse cron TUTTI'],
  [/^Cron runs (.+)$/, 'Corse cron $1'],
]
export function titoloDiPrima(titolo) {
  const t = senzaEmoji(titolo)
  const r = TITOLI_DI_PRIMA.find(([re]) => re.test(t))
  return r ? t.replace(r[0], r[1]) : null
}
export const stessoTitolo = (etichetta, titolo) => {
  const e = senzaEmoji(etichetta)
  const t = senzaEmoji(titolo)
  return Boolean(t) && (e === t || (Boolean(e) && e === titoloDiPrima(t)))
}

// Il NOSTRO canvas fra quelli del canale. Puro/testabile.
//
// ⚠️ Non sta in `properties.canvas`, che resta vuoto: i canvas di un canale sono SCHEDE
// (`properties.tabs`, tipo `canvas`), un canale ne può avere più d'una, e crearne un'altra non dà errore.
// Cercandolo in `properties.canvas`, il 04/10/2026 il primo giro di prova ne ha creato uno e il secondo
// un altro, accanto: senza fermarlo sarebbe stato un canvas nuovo al minuto.
// Il nostro si riconosce dal titolo (`stessoTitolo`). Se ce n'è più d'uno vince il più recente, e gli
// altri si dicono, non si cancellano.
export function canvasDelCanale(info, titolo) {
  const nostri = (info?.channel?.properties?.tabs ?? [])
    .filter((t) => t?.type === 'canvas' && t.data?.file_id && stessoTitolo(t.label, titolo))
    .sort((a, b) => Number(b.data.shared_ts ?? 0) - Number(a.data.shared_ts ?? 0))
  return { id: nostri[0]?.data.file_id ?? null, doppioni: nostri.slice(1).map((t) => t.data.file_id) }
}

// ── Le celle del canvas ──────────────────────────────────────────────────────────────────────────
//
// Il canvas si legge com'è ADESSO, dall'HTML che Slack restituisce per il file (`files.info`, poi
// `url_private_download`), e non da una copia in memoria: è l'unico modo di avere gli id dei blocchi,
// che Slack assegna lui e cambia a ogni riscrittura completa, e di sapere cosa c'è scritto davvero
// dopo un riavvio di Dadaguard. La forma, vista il 05/10/2026:
//   <div class="quip-canvas-content"><h1 id="temp:C:…">titolo</h1><h2 id=…>Produzione</h2>
//   <p id=… class="line"><b>sintesi</b></p><table><tr><td><p id=… class="line">cella</p></td>…</tr>…
//   </table><p id=… class="line">fondo</p>…</div>
// Ogni cella ha il suo paragrafo con un id, e quello si riscrive con `canvases.edit` + `section_id`.
// La `<table>` invece NON ha id: non si può né cancellare né rifare a pezzi, per questo la sua forma
// (righe e colonne) non cambia mai se non riscrivendo tutto.

const ENTITA = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decodifica = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITA[e.toLowerCase()] ?? m),
  )
// Il testo di un pezzo di HTML del canvas, senza tag. Puro.
export const testoHtml = (html) => decodifica(String(html ?? '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
// Il testo che il markdown di una cella mostra: i link diventano il loro testo, via grassetto, codice e
// l'escape di `|`. È anche il testo delle celle della List. Puro.
export const testoPiatto = (md) =>
  String(md ?? '')
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\\\|/g, '|')
    .replace(/\s+/g, ' ')
    .trim()
// Per il confronto si tolgono anche `_` e `*`: un `_x_` arrivato da fuori (il motivo di un fallimento)
// diventa corsivo nel canvas e sparisce dal testo, e senza questo la cella sembrerebbe cambiata a
// ogni giro.
const confrontabile = (t) => String(t).replace(/[_*`]/g, '').replace(/\s+/g, ' ').trim()

// I blocchi del canvas, nell'ordine: titoli, paragrafi e tabelle (con le celle). Puro/testabile.
export function leggiCanvasHtml(html) {
  const blocchi = []
  const re = /<(h[1-6]|p)\b([^>]*)>([\s\S]*?)<\/\1>|<table\b[^>]*>([\s\S]*?)<\/table>/g
  const idDi = (attr) => /\bid="([^"]*)"/.exec(attr ?? '')?.[1] ?? null
  for (const m of String(html ?? '').matchAll(re)) {
    if (m[1]) {
      blocchi.push({ tipo: m[1], id: idDi(m[2]), testo: testoHtml(m[3]) })
      continue
    }
    const righe = [...m[4].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((tr) =>
      [...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((td) => ({ id: idDi(/<p\b([^>]*)>/.exec(td[1])?.[1]), testo: testoHtml(td[1]) })),
    )
    blocchi.push({ tipo: 'table', righe })
  }
  return blocchi
}

// Cosa riscrivere di un canvas, confrontando il MODELLO (`canvasSezioni`) con i blocchi letti. Esce
// l'elenco delle celle e dei paragrafi da riscrivere, uno per id; o `null` quando la forma non torna
// (sezioni, righe, colonne o nomi diversi, cioè una risorsa nuova o sparita), e lì l'unica strada è
// riscrivere tutto. I nomi della prima colonna si confrontano e non si riscrivono mai (vedi in testa).
// Il titolo del canvas (`h1`) e i paragrafi vuoti non contano. Puro/testabile.
export function pianoCelle(modello, blocchi) {
  const b = blocchi.filter((x) => x.tipo !== 'h1' && !(x.tipo === 'p' && !x.testo))
  const uguale = (md, testo) => confrontabile(testoPiatto(md)) === confrontabile(testo)
  const modifiche = []
  const cambia = (blocco, markdown) => {
    if (!blocco.id) return false
    if (!uguale(markdown, blocco.testo)) modifiche.push({ id: blocco.id, markdown })
    return true
  }
  let i = 0
  for (const s of modello?.sezioni ?? []) {
    const h = b[i++]
    if (h?.tipo !== 'h2' || !uguale(s.titolo, h.testo)) return null
    const p = b[i++]
    if (p?.tipo !== 'p' || !cambia(p, s.sintesi)) return null
    if (s.righe.length || (s.tollera && b[i]?.tipo === 'table')) {
      const t = b[i++]
      if (t?.tipo !== 'table' || t.righe.length < 1) return null
      // L'intestazione è quella del quadro, o quella che la sezione porta con sé (il canvas delle
      // corse ha colonne sue, vedi server/notify/corse.js).
      const intestazione = s.intestazione ?? INTESTAZIONE
      if (t.righe[0].length !== intestazione.length || t.righe[0].some((c, k) => !uguale(intestazione[k], c.testo))) return null
      // Le righe si appaiano per nome, nello stesso ordine. Una riga del canvas che il modello non ha
      // vuol dire una risorsa sparita, cioè un'altra forma; ma con le build o la discovery non lette
      // (`tollera`) vuol dire solo «non letta»: un sito statico o l'IaC, che si conoscono dalle build,
      // sparirebbero per riapparire al ritorno di CodeBuild, due riscritture intere per un buco di rete.
      // Lì la riga resta com'è, con l'ultimo stato letto. Una riga del modello che il canvas non ha è
      // invece una risorsa nuova, e vuole sempre la riscrittura.
      let j = 0
      for (const viste of t.righe.slice(1)) {
        const celle = s.righe[j]
        if (celle && viste.length === celle.length && uguale(celle[0], viste[0].testo)) {
          for (let k = 1; k < celle.length; k++) if (!cambia(viste[k], celle[k])) return null
          j++
        } else if (!s.tollera) return null
      }
      if (j !== s.righe.length) return null
    }
    if (s.fondo) {
      const f = b[i++]
      if (f?.tipo !== 'p' || !cambia(f, s.fondo)) return null
    }
  }
  return i === b.length ? modifiche : null
}

// Un giro: per ogni canvas col suo canale, lo aggiorna (cella per cella, o intero se la forma è
// cambiata) o lo crea se non c'è; prima, la List di ogni area.
// `deps` per le prove: `leggiDati` ({ deploys, servizi }), `api` (la Web API), `scarica` (il contenuto
// di un file), `ultimi` e `liste` (la memoria fra un giro e l'altro), `maxModifiche`, `maxRigheNuove`.
// Un canvas che fallisce non ferma gli altri: sono canali diversi, e il guasto di uno non è una ragione
// per lasciare vecchio il quadro dell'altro.
export async function aggiornaQuadri(cfg, deps = {}) {
  const api = deps.api ?? ((m, c) => chiamaSlack(m, c, cfg.token))
  const scarica = deps.scarica ?? ((url) => scaricaSlack(url, cfg.token))
  const dati = await deps.leggiDati()
  const ora = deps.ora ?? Date.now()
  const q = quadro({ ...dati, persone: deps.persone ?? null }, cfg.ambienti)
  // Gli eventi arrivati dalla coda (vedi server/notify/eventi.js) anticipano quello che il giro saprà
  // dopo: i test della CI si uniscono a quelli di GitHub, i deploy cambiano i dati delle righe. Prima di
  // tutto il repository che la CI ha nominato, alle righe senza build: è la chiave dei test.
  const ev = deps.eventi?.attivi(ora) ?? null
  if (ev) applicaRepo(q, ev.repo)
  // Lo stato dei test non ferma mai il giro (`leggi` non lancia): senza GitHub il quadro dice tutto
  // il resto, come prima che ci fosse.
  const daGithub = deps.github ? await deps.github.leggi(repoDelQuadro(q, { org: deps.github.org ?? null }), { ora }) : null
  applicaTest(q, ev ? unisciTest(daGithub, ev.test, { lettoAlle: deps.github?.lettoAlle?.() ?? null, attendiGithub: Boolean(deps.github?.rilancio), ora }) : daGithub)
  if (ev) applicaEventi(q, ev.deploy)
  // Dopo gli eventi, che possono cambiare il tentativo: l'oggetto va sul commit che è fallito davvero.
  applicaOggetti(q, deps.github?.oggetti?.())
  const { info, leggiHtml } = lettoreCanali(api, scarica)
  // Prima le List e poi i canvas: ogni canvas porta in fondo il link alla List della sua area, e
  // l'indirizzo si sa solo dopo averla ritrovata o creata.
  const esitiListe = []
  const linkListe = {}
  if (cfg.liste) {
    const memoria = deps.liste ?? nuovaMemoriaListe()
    // Le righe nuove sono un tetto per GIRO, in tutte le List insieme, come le celle dei canvas: al
    // primo giro dopo il deploy sono tutte nuove, e quattro List da venti righe l'una sarebbero ottanta
    // chiamate in un colpo. Quello che avanza va al giro dopo.
    let budgetRighe = deps.maxRigheNuove ?? MAX_RIGHE_NUOVE_GIRO
    for (const l of listeDaScrivere(q, cfg, { ora })) {
      if (!l.canale) continue
      try {
        memoria.bot ??= (await api('auth.test', {})).user_id
        const e = await sincronizzaLista(api, l, memoria.aree, { bot: memoria.bot, maxNuove: Math.max(0, budgetRighe) })
        budgetRighe -= e.nuove ?? 0
        if (e.permalink) linkListe[l.chiave] = e.permalink
        esitiListe.push({ ambiente: `lista-${l.chiave}`, ...e })
      } catch (err) {
        // Al giro dopo si riparte dal ritrovarla: una List cancellata a mano, o righe tolte da qualcuno,
        // non si aggiustano insistendo con gli id che si avevano.
        memoria.aree.delete(l.chiave)
        esitiListe.push({ ambiente: `lista-${l.chiave}`, azione: 'errore', errore: err.message })
      }
    }
  }
  // L'ultimo markdown con cui il canvas è stato allineato: uguale vuol dire niente da fare, senza
  // nemmeno rileggerlo. Con un giro ogni 15 secondi rileggere sempre sarebbero due chiamate a canvas
  // per niente.
  const ultimi = deps.ultimi ?? new Map()
  // I canvas di cui si è già controllato il titolo, in questo processo: uno nato col titolo di prima si
  // rinomina una volta, al primo giro in cui lo si incontra.
  const titoli = deps.titoli ?? new Set()
  let budget = deps.maxModifiche ?? MAX_MODIFICHE_GIRO
  const esiti = []
  for (const c of canvasDaScrivere(q, cfg, { ora, liste: linkListe })) {
    if (!c.canale) continue
    // Gli allarmi dipendono dai DATI di un ambiente, non dal canvas: si calcolano prima, così un
    // canvas che non si riesce a scrivere non tace anche un servizio giù.
    // L'allarme dell'incidente di GitHub sta in un ambiente solo, il primo: in tutti sarebbe lo stesso
    // messaggio ripetuto, spesso nello stesso canale.
    const opzioni = { ora, url: cfg.publicUrl, ore: cfg.ore, codaMs: cfg.codaMs, incidenti: deps.incidenti ?? [], allarmeIncidenti: c.chiave === cfg.ambienti?.[0] }
    const allarmi = AMBIENTI[c.chiave] ? { allarmi: datiAllarmi(q[c.chiave], opzioni) } : {}
    // Senza canvas restano gli esiti degli ambienti, perché portano gli allarmi; le schede trasversali
    // non ne hanno, quindi spariscono.
    if (cfg.canvas === false) {
      if (AMBIENTI[c.chiave]) esiti.push({ ambiente: c.chiave, azione: 'spento', ...allarmi })
      continue
    }
    try {
      const e = await allineaCanvas(api, c, { info, leggiHtml, ultimi, titoli, budget })
      budget -= e.celle ?? 0
      esiti.push({ ambiente: c.chiave, ...e, ...allarmi })
    } catch (err) {
      esiti.push({ ambiente: c.chiave, azione: 'errore', errore: err.message, ...allarmi })
    }
  }
  return [...esiti, ...esitiListe]
}

// Le due letture di un giro: le schede di un canale (chieste una volta per giro, perché i canvas sono
// più d'uno nello stesso canale) e l'HTML di un canvas. Nuove a ogni giro: le schede cambiano.
export function lettoreCanali(api, scarica) {
  const infoDi = new Map()
  const info = async (canale) => {
    if (!infoDi.has(canale)) infoDi.set(canale, await api('conversations.info', { channel: canale }))
    return infoDi.get(canale)
  }
  const leggiHtml = async (id) => {
    const f = await api('files.info', { file: id })
    const url = f?.file?.url_private_download ?? f?.file?.url_private
    if (!url) throw new Error('files.info senza indirizzo del contenuto')
    return scarica(url)
  }
  return { info, leggiHtml }
}

// Allinea UN canvas al suo markdown: lo ritrova fra le schede del canale (o lo crea), lo rinomina se
// ha il titolo di prima, poi riscrive le sole celle cambiate (al massimo `budget`) o, se la forma è
// cambiata, il canvas intero. `c` è `{ chiave, canale, titolo, markdown, modello }`; `info` e
// `leggiHtml` leggono il canale e il canvas, `ultimi` e `titoli` sono la memoria fra un giro e
// l'altro. Esce l'esito, con `celle` = le modifiche spese. Lo usa anche il canvas delle corse
// (server/notify/corse.js): un canvas cancellato a mano, un titolo vecchio, una forma cambiata si
// trattano allo stesso modo nei due.
export async function allineaCanvas(api, c, { info, leggiHtml, ultimi = new Map(), titoli = new Set(), budget = MAX_MODIFICHE_GIRO, nome = 'quadro' }) {
  const document_content = { type: 'markdown', markdown: c.markdown }
  const { id, doppioni } = canvasDelCanale(await info(c.canale), c.titolo)
  if (doppioni.length) log.warn(`${nome}: il canale ha più canvas con lo stesso titolo, aggiorno il più recente`, { canvas: c.chiave, doppioni })
  // `ultimi` dice già che quel canvas è stato allineato in questo processo, quindi controllato.
  if (id && !titoli.has(id) && !ultimi.has(id)) {
    // Rinominato sul posto, non ricreato: chi l'ha nei preferiti o ne ha il link lo ritrova. ⚠️
    // L'etichetta della SCHEDA del canale non segue il rename (provato il 05/10/2026: resta quella
    // di quando il canvas è stato condiviso), e un'API per cambiarla non c'è.
    const attuale = (await api('files.info', { file: id }))?.file?.title
    if (attuale !== c.titolo) await api('canvases.edit', { canvas_id: id, changes: [{ operation: 'rename', title_content: { type: 'markdown', markdown: c.titolo } }] })
    titoli.add(id)
  }
  if (id && ultimi.get(id) === c.markdown) return { azione: 'invariato', canvas: id }
  if (!id) {
    const r = await api('conversations.canvases.create', { channel_id: c.canale, title: c.titolo, document_content })
    // In sola lettura per il canale: una modifica a mano sparirebbe al giro dopo, senza dirlo a chi
    // l'ha fatta. Se non riesce il quadro funziona lo stesso, quindi lo si dice e si va avanti.
    await api('canvases.access.set', { canvas_id: r.canvas_id, access_level: 'read', channel_ids: [c.canale] }).catch((err) =>
      log.warn(`${nome}: canvas non messo in sola lettura`, { canvas: c.chiave, err: err.message }),
    )
    ultimi.set(r.canvas_id, c.markdown)
    return { azione: 'creato', canvas: r.canvas_id }
  }
  // Un canvas che non si riesce a leggere si riscrive intero, come prima di questa lettura: meglio
  // lo sdoppio nel client aperto che un quadro fermo.
  const piano = await leggiHtml(id)
    .then((html) => pianoCelle(c.modello, leggiCanvasHtml(html)))
    .catch((err) => {
      log.warn(`${nome}: canvas non letto, lo riscrivo intero`, { canvas: c.chiave, err: err.message })
      return null
    })
  if (!piano) {
    // `replace` senza sezione riscrive il canvas intero: la forma è cambiata, e la tabella non ha
    // un id con cui rifarla da sola.
    await api('canvases.edit', { canvas_id: id, changes: [{ operation: 'replace', document_content }] })
    ultimi.set(id, c.markdown)
    return { azione: 'riscritto', canvas: id }
  }
  const adesso = piano.slice(0, Math.max(0, budget))
  for (const m of adesso) {
    // Una modifica per chiamata: `canvases.edit` ne accetta una sola.
    await api('canvases.edit', { canvas_id: id, changes: [{ operation: 'replace', section_id: m.id, document_content: { type: 'markdown', markdown: m.markdown } }] })
  }
  const restano = piano.length - adesso.length
  // Allineato solo se è stato scritto tutto: quello che avanza, il giro dopo lo ritrova rileggendo.
  if (!restano) ultimi.set(id, c.markdown)
  return { azione: piano.length ? 'celle' : 'invariato', canvas: id, celle: adesso.length, restano }
}

// ── La Slack List ────────────────────────────────────────────────────────────────────────────────
//
// Le stesse righe dei canvas, una List per AREA (vedi `listeDaScrivere`) con dentro tutti e due gli
// ambienti, in sola lettura per il canale. A differenza del canvas una List si aggiorna per CELLA con
// una chiamata sola (`slackLists.items.update`, fino a 100 celle), si filtra e si ordina: c'è chi la
// preferisce, e i dev scelgono. Provato in un canale di prova il 05/10/2026: creazione, righe, celle,
// accesso. Una riga è una risorsa in un ambiente: la stessa risorsa in produzione e in staging sono
// due righe, una accanto all'altra, distinte dalla colonna Ambiente.
//
// Dopo un riavvio di Dadaguard la List NON si ricrea: sarebbe lo stesso guaio già pagato coi canvas
// (`canvasDelCanale`), una List nuova a ogni rilascio di Dadaguard. Si ritrova fra i file del bot
// (`files.list` con `types=lists`, scope `files:read`) dal titolo e dal canale; colonne e righe si
// rileggono da lì (`files.info` per lo schema, `slackLists.items.list` per le righe, per ambiente e
// nome). `bookmarks.list` sarebbe la strada diretta, ma vuole `bookmarks:read`, che l'app non ha.

// L'ordine delle colonne è quello della creazione e l'API non lo cambia (né lo cambia la larghezza:
// le viste di una List non hanno un metodo per scriverle, provato il 05/10/2026, e chi guarda una List in
// sola lettura non può allargarle né stringerle a mano). Quindi le colonne da filtrare (Ambiente, Tipo,
// Stato) vengono subito dopo il nome, e le colonne sono il meno possibile, perché la List stia nella
// larghezza dello schermo senza scorrere di lato: il link a Dadaguard è sul nome (come nella List delle
// corse) e la versione apre i Dettagli, col link al commit dentro il testo. Niente colonne di tipo link:
// una cella link vuota mostrava comunque l'icona del link, vuota.
// ⚠️ Una cella di TESTO vuota Slack la disegna con un'icona segnaposto (06/10/2026): dove non c'è niente
// da dire si scrive `n/d`, come nel canvas (`VUOTO`).
export const scelte = (voci) => ({ format: 'single_select', choices: Object.entries(voci).map(([value, s]) => ({ value, label: s.emoji ? `${s.emoji} ${s.etichetta}` : s.etichetta, color: s.colore })) })
// L'ambiente col suo colore di sempre: rosso la produzione, giallo staging, come i quadrati che i
// titoli avevano fino al 05/10/2026.
const AMBIENTI_LISTA = { produzione: { etichetta: 'production', colore: 'red' }, staging: { etichetta: 'staging', colore: 'yellow' } }
export const SCHEMA_LISTA = [
  { key: 'risorsa', name: 'Resource', type: 'text', is_primary_column: true },
  { key: 'ambiente', name: 'Environment', type: 'select', options: scelte(AMBIENTI_LISTA) },
  { key: 'tipo', name: 'Type', type: 'select', options: scelte(TIPI) },
  { key: 'stato', name: 'Status', type: 'select', options: scelte(STATI) },
  { key: 'quando', name: 'When', type: 'text' },
  { key: 'dettagli', name: 'Details', type: 'text' },
]
const TIPO_COLONNA = Object.fromEntries(SCHEMA_LISTA.map((c) => [c.key, c.type]))
// Le colonne che le List avevano e non hanno più (30/10/2026: il link a Dadaguard è sul nome, la versione
// apre i Dettagli). Una List che le ha ancora si sostituisce, vedi `ritrovaLista`.
export const COLONNE_RITIRATE = ['versione', 'dadaguard']

// La FORMA di una List: le sue colonne, le celle di una riga e la chiave che la riconosce, sia da
// quello che si vuole scrivere (`chiaveDi`) sia da quello che si rilegge dopo un riavvio
// (`chiaveFirme`, `null` se la riga non ha il nome). Il resto (ritrovarla, crearla, allinearne le
// righe) è lo stesso per ogni List: questa è quella del quadro, e le corse dei cron hanno la loro
// (server/notify/corse.js). Una List senza `forma` è del quadro, come prima che ce ne fossero due.
export const FORMA_DEPLOY = {
  schema: SCHEMA_LISTA,
  celle: (r) => celleLista(r),
  chiaveDi: (r) => chiaveRiga(r.ambiente, r.nome),
  chiaveFirme: (f) => (f.risorsa ? chiaveRiga(f.ambiente, f.risorsa) : null),
  nome: 'quadro',
}
const formaDi = (l) => l?.forma ?? FORMA_DEPLOY

export const nuovaMemoriaListe = () => ({ bot: null, aree: new Map() })

// ⚠️ Un testo vuoto la List lo rifiuta (`must be more than 0 characters`): per svuotare una cella si
// manda l'elenco vuoto (provato il 05/10/2026). Le celle di testo non sono mai vuote (`n/d`); il link sì.
export const testoLista = (t) => ({ rich_text: t ? [{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: t }] }] }] : [] })
// Un testo che è un link (`text` torna il testo del link, provato il 05/10/2026).
export const testoConLink = (url, t) => ({ rich_text: [{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: [{ type: 'link', url, text: t }] }] }] })
// Un testo fatto di pezzi, ognuno col suo link o no: la List lo rilegge come i testi dei pezzi in fila.
const testoAPezzi = (pezzi) => ({ rich_text: [{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: pezzi.map((p) => (p.url ? { type: 'link', url: p.url, text: p.t } : { type: 'text', text: p.t })) }] }] })
export const selectLista = (v) => ({ firma: v ?? '', valore: { select: v ? [v] : [] } })

// Le celle di una riga per la List: per ogni colonna la FIRMA (una stringa da confrontare con quella
// riletta, vedi `firmeDaItem`) e il valore da mandare. Il nome porta il link a Dadaguard, e la List lo
// rilegge col solo testo: la firma è il nome. I Dettagli si aprono con la versione, col link al commit
// quando c'è (un tag che non è un commit, la versione di un componente esterno, resta testo), come nel
// canvas; senza versione né dettagli, `n/d`. Puro/testabile.
export function celleLista(r) {
  const quando = r.quandoTesto || VUOTO
  const v = r.versioneLink
  const versione = [v?.nome, testoPiatto(r.versione)].find((t) => t && t !== VUOTO)
  const resto = testoPiatto(r.dettagli)
  const pezzi = [...(versione ? [{ t: versione, url: v?.url }] : []), ...(resto ? [{ t: versione ? ` · ${resto}` : resto }] : [])]
  const dettagli = pezzi.length ? pezzi : [{ t: VUOTO }]
  return {
    risorsa: { firma: r.nome, valore: r.link ? testoConLink(r.link, r.nome) : testoLista(r.nome) },
    ambiente: selectLista(r.ambiente),
    tipo: selectLista(r.tipo),
    stato: selectLista(r.stato),
    quando: { firma: quando, valore: testoLista(quando) },
    dettagli: { firma: dettagli.map((p) => p.t).join(''), valore: testoAPezzi(dettagli) },
  }
}

// Le firme di una riga com'è nella List (`slackLists.items.list`), nella stessa forma di `celleLista`.
// Il link torna in camelCase (`originalUrl`, `displayName`) anche se si scrive in snake_case. Puro.
export function firmeDaItem(item, colonne, tipi = TIPO_COLONNA) {
  const perColonna = new Map((item?.fields ?? []).map((f) => [f.column_id, f]))
  return Object.fromEntries(
    Object.entries(colonne).map(([key, col]) => {
      const f = perColonna.get(col)
      if (!f) return [key, '']
      if (tipi[key] === 'select') return [key, f.select?.[0] ?? '']
      if (tipi[key] === 'link') {
        const l = f.link?.[0]
        return [key, l ? `${l.originalUrl ?? l.original_url ?? ''}|${l.displayName ?? l.display_name ?? ''}` : '']
      }
      return [key, f.text ?? '']
    }),
  )
}

const colonneDa = (schema) => Object.fromEntries((schema ?? []).filter((c) => c?.key && c?.id).map((c) => [c.key, c.id]))
const tipiDa = (schema) => Object.fromEntries((schema ?? []).filter((c) => c?.key).map((c) => [c.key, c.type]))

// Una List nata con uno schema di prima: scelte con altre etichette, colonne in un altro ordine. ⚠️ Lo
// schema di una List esistente l'API NON lo cambia: `slackLists.update` con `schema` risponde ok e
// lascia tutto com'era (provato il 05/10/2026), e per colonne e viste non c'è un metodo. Quindi una
// List così si continua a usare (le scelte hanno gli stessi valori) e lo si dice nel log: per averla
// nuova la si cancella a mano in Slack, e al giro dopo il quadro ne crea una. Il quadro non la ricrea
// da sé: due List con lo stesso titolo nel canale sarebbero peggio di una con le etichette vecchie.
// Puro.
export function listaVecchia(schema, atteso = SCHEMA_LISTA) {
  const etichette = (c) => (c?.options?.choices ?? []).map((x) => `${x.value}=${x.label}`).join()
  const perChiave = new Map((schema ?? []).map((c) => [c.key, c]))
  return (
    atteso.map((c) => c.key).join() !== (schema ?? []).map((c) => c.key).join() ||
    atteso.some((c) => c.type !== perChiave.get(c.key)?.type || (c.type === 'select' && etichette(c) !== etichette(perChiave.get(c.key))))
  )
}

// La List di un'area com'è nella memoria: id, colonne (chiave → id), indirizzo e righe (ambiente e
// nome → id e firme). `null` se il bot non ne ha una con quel titolo in quel canale. Una List col
// titolo giusto ma mai condivisa con nessun canale vale come ripiego: è quella di un giro morto prima
// di condividerla. Un titolo di prima (con l'emoji davanti) si riconosce e si corregge sul posto.
export async function ritrovaLista(api, l, { bot }) {
  const forma = formaDi(l)
  const r = await api('files.list', { user: bot, types: 'lists', count: 100 })
  const conTitolo = (r.files ?? []).filter((f) => stessoTitolo(f.title ?? f.name, l.titolo)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
  const nelCanale = (f) => [...(f.channels ?? []), ...(f.groups ?? [])].includes(l.canale)
  const f = conTitolo.find(nelCanale) ?? conTitolo.find((x) => !x.channels?.length && !x.groups?.length)
  if (!f) return null
  const info = (await api('files.info', { file: f.id })).file
  const schema = info?.list_metadata?.schema
  const colonne = colonneDa(schema)
  // Una List col titolo giusto ma senza le nostre colonne non è nostra (o è di prima delle colonne
  // Ambiente e Tipo): scriverci darebbe `invalid_arguments` a ogni giro.
  const mancano = forma.schema.filter((c) => !colonne[c.key] || tipiDa(schema)[c.key] !== c.type).map((c) => c.key)
  if (mancano.length) {
    log.warn(`${forma.nome}: la List trovata non ha le colonne attese, ne creo una nuova`, { lista: f.id, mancano })
    return null
  }
  // Una List con una colonna tolta dallo schema (`COLONNE_RITIRATE`) non si adotta: le colonne di una List
  // esistente l'API non le toglie, il bot non può cancellarla (`files:write` non c'è) e una persona nemmeno,
  // perché per il canale è in sola lettura. Quindi si mette da parte: titolo con ` (old)`, così non si
  // ritrova più, e niente accesso dai canali; poi se ne crea una nuova. La scheda nel canale la sposta una
  // persona. Solo per colonne ritirate col loro nome: una colonna in più che non conosciamo (Slack ne
  // aggiungesse una sua) farebbe una List nuova a ogni riavvio, il guaio già pagato coi canvas.
  const ritirate = (schema ?? []).filter((c) => COLONNE_RITIRATE.includes(c?.key)).map((c) => c.key)
  if (ritirate.length) {
    log.warn(`${forma.nome}: la List ha colonne ritirate, la metto da parte e ne creo una nuova`, { lista: f.id, ritirate })
    await api('slackLists.update', { id: f.id, name: `${l.titolo} (old)` }).catch((err) => log.warn(`${forma.nome}: List vecchia non rinominata`, { lista: f.id, err: err.message }))
    await api('slackLists.access.delete', { list_id: f.id, channel_ids: l.canali?.length ? l.canali : [l.canale] }).catch((err) =>
      log.warn(`${forma.nome}: List vecchia ancora nel canale`, { lista: f.id, err: err.message }),
    )
    return null
  }
  if (listaVecchia(schema, forma.schema))
    log.warn(`${forma.nome}: la List ha uno schema di prima (etichette o ordine delle colonne); per averla nuova cancellala a mano, al giro dopo se ne crea una`, { lista: f.id, titolo: l.titolo })
  if ((f.title ?? f.name) !== l.titolo)
    await api('slackLists.update', { id: f.id, name: l.titolo }).catch((err) => log.warn(`${forma.nome}: List non rinominata`, { lista: f.id, err: err.message }))
  const tipi = tipiDa(forma.schema)
  const righe = new Map()
  const doppie = []
  let cursor = null
  for (let pagina = 0; pagina < 50; pagina++) {
    const it = await api('slackLists.items.list', { list_id: f.id, limit: 100, ...(cursor ? { cursor } : {}) })
    for (const item of it.items ?? []) {
      const firme = firmeDaItem(item, colonne, tipi)
      const chiave = forma.chiaveFirme(firme)
      // Due righe con lo stesso nome nello stesso ambiente (un giro morto fra la creazione e la
      // memoria): una si tiene, l'altra si toglie, o la List mostrerebbe la stessa risorsa due volte
      // con due stati.
      if (!chiave || righe.has(chiave)) doppie.push(item.id)
      else righe.set(chiave, { id: item.id, firme })
    }
    cursor = it.response_metadata?.next_cursor || null
    if (!cursor) break
  }
  return { id: f.id, colonne, permalink: info?.permalink ?? null, righe, doppie }
}

// Una List nuova: creata e messa in sola lettura per i canali del quadro (come il canvas: una modifica
// a mano sparirebbe al giro dopo). L'accesso, se non riesce, si dice e basta: la List funziona lo
// stesso.
// ⚠️ Niente segnalibro: Slack lo mette nella cartella dei segnalibri, dove nessuno lo trova
// (05/10/2026), e un'API per aggiungere una List come scheda del canale, come si fa coi canvas, non
// c'è. Il link alla List sta in fondo ai canvas della sua area, e la scheda la aggiunge una persona.
export async function creaLista(api, l) {
  const forma = formaDi(l)
  const r = await api('slackLists.create', { name: l.titolo, schema: forma.schema })
  await api('slackLists.access.set', { list_id: r.list_id, access_level: 'read', channel_ids: l.canali?.length ? l.canali : [l.canale] }).catch((err) =>
    log.warn(`${forma.nome}: List non messa in sola lettura`, { lista: l.chiave, err: err.message }),
  )
  const info = await api('files.info', { file: r.list_id }).catch(() => null)
  let schema = r.list_metadata?.schema
  if (forma.schema.some((c) => !colonneDa(schema)[c.key])) schema = info?.file?.list_metadata?.schema
  return { id: r.list_id, colonne: colonneDa(schema), permalink: info?.file?.permalink ?? null, righe: new Map(), doppie: [] }
}

// Allinea la List di un'area alle sue righe: la ritrova o la crea, poi toglie le righe sparite (e le
// doppie), crea le nuove (al massimo `maxNuove`) e riscrive le sole celle cambiate, cento per
// chiamata. Il confronto è con le firme in memoria, rilette dalla List dopo un riavvio: un giro in cui
// non cambia niente non chiama niente.
export async function sincronizzaLista(api, l, memoria, { bot, maxNuove = MAX_RIGHE_NUOVE_GIRO } = {}) {
  // Un'area senza righe non crea e non cerca una List: è una squadra che non ha ancora risorse, e una
  // List vuota non serve. Se la List c'è già (in memoria) si allinea, cioè si tolgono le righe delle
  // risorse sparite: l'ultimo cron che se ne va non resta nella List per sempre. Le letture andate
  // male le protegge `tieni`, ambiente per ambiente.
  if (!l.righe.length && !memoria.has(l.chiave)) return { azione: 'invariato', nuove: 0 }
  let st = memoria.get(l.chiave)
  let creata = false
  if (!st) {
    st = await ritrovaLista(api, l, { bot })
    if (!st) {
      st = await creaLista(api, l)
      creata = true
    }
    memoria.set(l.chiave, st)
  }
  const forma = formaDi(l)
  const voluti = new Map()
  for (const r of l.righe) {
    const k = forma.chiaveDi(r)
    if (!voluti.has(k)) voluti.set(k, forma.celle(r))
  }
  let tolte = 0
  for (const id of st.doppie ?? []) {
    await api('slackLists.items.delete', { list_id: st.id, id })
    tolte++
  }
  st.doppie = []
  for (const [k, riga] of st.righe) {
    // Con build o risorse dell'ambiente non lette, una riga che manca non è sparita: si toglie al giro
    // in cui si sa.
    if (voluti.has(k) || l.tieni?.has(riga.firme.ambiente)) continue
    await api('slackLists.items.delete', { list_id: st.id, id: riga.id })
    st.righe.delete(k)
    tolte++
  }
  let nuove = 0
  let restano = 0
  for (const [k, celle] of voluti) {
    if (st.righe.has(k)) continue
    if (nuove >= maxNuove) {
      restano++
      continue
    }
    const initial_fields = Object.entries(celle)
      .filter(([, c]) => c.firma)
      .map(([key, c]) => ({ column_id: st.colonne[key], ...c.valore }))
    const r = await api('slackLists.items.create', { list_id: st.id, initial_fields })
    st.righe.set(k, { id: r.item.id, firme: Object.fromEntries(Object.entries(celle).map(([key, c]) => [key, c.firma])) })
    nuove++
  }
  const cambiate = []
  for (const [k, celle] of voluti) {
    const riga = st.righe.get(k)
    if (riga) for (const [key, c] of Object.entries(celle)) if (riga.firme[key] !== c.firma) cambiate.push({ riga, key, c })
  }
  for (let i = 0; i < cambiate.length; i += 100) {
    const blocco = cambiate.slice(i, i + 100)
    await api('slackLists.items.update', { list_id: st.id, cells: blocco.map(({ riga, key, c }) => ({ row_id: riga.id, column_id: st.colonne[key], ...c.valore })) })
    for (const { riga, key, c } of blocco) riga.firme[key] = c.firma
  }
  const azione = creata ? 'creata' : nuove || tolte || cambiate.length ? 'aggiornata' : 'invariato'
  return { azione, lista: st.id, permalink: st.permalink ?? null, nuove, celle: cambiate.length, tolte, restano }
}

// ── Gli allarmi nel canale ───────────────────────────────────────────────────────────────────────
//
// Il canvas è muto; un fallimento no. Quando una risorsa si ROMPE (gravità 0 o 1: giù, build o apply
// fallito, riavvio fallito) il bot scrive un messaggio nel canale dell'ambiente; se si rompe di nuovo
// mentre è ancora aperto, lo dice nella discussione di quel messaggio; quando torna a posto risponde
// ✅ nella discussione e cambia il messaggio in ✅, così il canale mostra a colpo d'occhio cosa è
// ancora aperto. Un allarme per RISORSA, non per evento: tre build fallite di fila sono una storia
// sola, non tre messaggi.
//
// ⚠️ Gli allarmi aperti stanno in memoria, come lo stato del watchdog. A un riavvio di Dadaguard si
// rileggono dal canale (vedi `ritrovaAllarmi`): senza, un rosso aperto mentre Dadaguard si rilasciava
// restava rosso per sempre, e Dadaguard si rilascia anche più volte al giorno (21/10/2026). Se il
// canale non si rilegge (manca `channels:history`), il primo giro prende nota di cosa è rotto senza
// scriverlo: meglio perdere un messaggio che ripetere tutti i rossi a ogni rilascio di Dadaguard.

// Il messaggio mrkdwn di Slack, dalle celle markdown del canvas. Puro.
const aMrkdwn = (t) => String(t ?? '').replace(/\*\*([^*]+)\*\*/g, '*$1*').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<$2|$1>')

// La riga dell'allarme, con la grammatica del canale dei rilasci: emoji, nome fra backtick, ambiente
// fra quadre, cosa è successo, poi il trattino lungo e i dettagli separati da `·`. Il trattino è quello
// dello standard dei messaggi, fra il fatto e i campi: col `·` anche lì, lo stesso rosso si leggeva diverso
// in #aws-deploy e in #aws-deploy-status (21/10/2026). Puro/testabile.
const TRATTINO = ' \u2014 '
export function testoAllarme(x, ambiente) {
  const tag = AMBIENTI[ambiente]?.tag ?? String(ambiente).toUpperCase()
  // `dopo` sono i campi che la CI scrive dopo il link a Dadaguard (il log della build).
  const campi = [...x.dettagli, x.link && `<${x.link}|status on Dadaguard>`, ...(x.dopo ?? [])].filter(Boolean).map(aMrkdwn).join(SEP)
  return `${x.emoji} \`${x.nome}\` [${tag}] ${aMrkdwn(x.stato)}${campi ? `${TRATTINO}${campi}` : ''}`
}

// Cosa serve agli allarmi di un ambiente: le risorse rotte (con la loro firma), quelle in corso, e se
// le build si sono lette. La FIRMA cambia solo con un guasto nuovo (un'altra build fallita, un altro
// rilascio giù): non con l'orologio, o ogni giro sembrerebbe un guasto nuovo. Dove c'è il numero della
// build è lui la firma, non l'ora: l'evento di CodeBuild porta l'ora dell'evento, il giro quella della
// build, e per qualche secondo di differenza lo stesso guasto veniva detto due volte (21/10/2026). Puro.
//   incidenti         gli incidenti aperti di GitHub (server/notify/githubStatus.js): la causa
//                     sull'allarme della coda
//   allarmeIncidenti  se questo ambiente porta anche l'allarme dell'incidente: uno solo, nel primo
//                     ambiente, perché l'incidente è di GitHub e non di un ambiente
export function datiAllarmi(qa, { ora = Date.now(), url = null, ore = DEFAULT_ORE, codaMs = DEFAULT_CODA_MIN * 60_000, incidenti = [], allarmeIncidenti = false } = {}) {
  if (!qa) return null
  const { adesso } = smista(qa, { ora, url, ore })
  const test = allarmiTest(qa, { ora, url, ore, codaMs, incidenti })
  return {
    // Solo i RILASCI rotti (gravità 1: build, apply o riavvio falliti). Un servizio giù (gravità 0)
    // è un allarme del watchdog, che lo scrive già nel canale degli allarmi: ripeterlo qui era un
    // doppione (05/10/2026). Nel canvas resta, in cima.
    rotti: [
      // Il testo è `allarme`, la riga nella forma della CI (🔴, fatto del vocabolario, conseguenza per
      // prima); la firma resta sulla voce, così un allarme aperto prima di questa forma non si riapre.
      ...adesso.filter((x) => x.gravita === 1).map((x) => ({ nome: x.nome, firma: `${x.emoji}|${x.guasto ?? x.quando ?? ''}`, testo: testoAllarme({ ...x, ...x.allarme }, qa.ambiente) })),
      ...test.rotti,
      ...(allarmeIncidenti ? allarmiIncidenti(incidenti, qa.ambiente, { ora }) : []),
    ],
    inCorso: [...adesso.filter((x) => x.gravita === 3).map((x) => x.nome), ...test.inCorso],
    buildIgnote: Boolean(qa.buildIgnote),
    ultimo: test.ultimo,
  }
}

// I check rossi della CI, cioè un rilascio fermato prima che la build nasca (❌ test KO nella tabella).
// La riga 🔴 la scriveva solo la CI, con un webhook, che
// non risponde nella discussione e non cambia il messaggio: il rosso restava rosso per sempre anche
// dopo il push che lo sistemava (21/10/2026). Adesso è un allarme del quadro come gli altri, e lo stato
// è quello della tabella (`conTest`), così canale e canvas non si contraddicono: un push dopo coi test
// che girano è «in corso», e il ✅ arriva col rilascio che segue.
//   ultimo   per risorsa, la cosa più recente che il quadro sa (rilascio, build, test): un allarme dei
//            test si chiude solo se dopo di lui è successo qualcosa. Senza, un run uscito dalla
//            finestra di GitHub (24 ore) sembrerebbe un rosso sistemato
// Puro.
// Il thread di un allarme della CI: dove si è fermato il job e le righe del suo log. `chiaveLog` è il
// job, così lo stesso log non si ripete a ogni giro e uno nuovo (un altro commit, un altro errore)
// arriva nel thread. Puro.
export function logDelJob(e) {
  if (!e?.righe?.length) return {}
  const dove = [e.job && `\`${e.job}\``, e.passo && `step \`${String(e.passo).replace(/`/g, "'")}\``].filter(Boolean).join(', ')
  const corpo = e.righe.join('\n').replace(/```/g, "'''")
  return { log: `why it is red${dove ? ` (${dove})` : ''}:\n\`\`\`\n${corpo}\n\`\`\``, chiaveLog: String(e.id ?? corpo) }
}

// L'incidente di GitHub come link: `[nome](url)`, o il solo nome. Puro.
const linkIncidente = (i) => {
  const nome = String(i.nome).replace(/[[\]()]/g, '')
  return i.url ? `[${nome}](${i.url})` : nome
}

// Gli incidenti aperti di GitHub sui componenti che toccano un rilascio, come allarmi del canale: uno
// per tutti, con nome `GitHub`. La firma sono gli incidenti: uno nuovo mentre l'allarme è aperto va
// nella discussione; lo stato che cambia (investigating, monitoring) corregge il messaggio. Si chiude
// col ✅ quando GitHub li dà risolti. Puro.
export function allarmiIncidenti(incidenti = [], ambiente, { ora = Date.now() } = {}) {
  if (!incidenti.length) return []
  const componenti = [...new Set(incidenti.flatMap((i) => i.componenti ?? []))].join(', ')
  const primo = incidenti.map((i) => i.da).filter(Boolean).sort()[0]
  const x = {
    emoji: '🟠',
    nome: 'GitHub',
    stato: `incident on ${componenti || 'GitHub'}`,
    dettagli: [...incidenti.map((i) => [linkIncidente(i), i.stato].filter(Boolean).join(', ')), primo && dalle(primo, ora), 'CI runs may stay queued or not start'],
  }
  return [{ nome: 'GitHub', firma: `incidente|${incidenti.map((i) => i.id).sort().join(',')}`, testo: testoAllarme(x, ambiente) }]
}

function allarmiTest(qa, { ora, url, ore, codaMs = DEFAULT_CODA_MIN * 60_000, incidenti = [] }) {
  const rotti = []
  const inCorso = []
  const ultimo = {}
  const tag = AMBIENTI[qa.ambiente]?.tag ?? String(qa.ambiente).toUpperCase()
  const dove = tag === 'PROD' ? 'nothing reached production' : `nothing reached ${String(qa.ambiente).toLowerCase()}`
  for (const v of [...(qa.app ?? []), ...(qa.infra ? [qa.infra] : [])]) {
    const r = rigaRisorsa(v, { ora, url, ore })
    if (!r) continue
    ultimo[r.nome] = new Date(Math.max(tempo(v.quando), tempo(v.tentativo?.da), tempo(v.test?.da))).toISOString()
    // Un servizio rilasciato a mano non aspetta la CI: «deploy NON avviato» sarebbe falso anche col verde.
    if (v.aMano) continue
    if (r.stato === 'test_avviati') {
      inCorso.push(r.nome)
      const c = allarmeCoda(r, v.test, qa.ambiente, { ora, codaMs, incidenti })
      if (c) rotti.push(c)
    }
    if (r.stato !== 'test_falliti') continue
    const t = v.test
    const sha7 = t.sha ? String(t.sha).slice(0, 7) : null
    // I job rossi per nome, quando si sanno (dall'evento della CI o dai job del run): il generico «i
    // check di CI sono rossi» mandava ad aprire la run per sapere cosa guardare (21/10/2026).
    const checks = (t.checks ?? []).map((c) => `\`${c}\``).join(', ')
    // Runner perso (la macchina della CI sparita a metà, non un test rotto): «re-running» solo dove la CI
    // rilancia da sola al primo tentativo (`DADAGUARD_GITHUB_RILANCIO_RUNNER_PERSI`); altrove, o dal
    // secondo tentativo, il rilancio va fatto a mano.
    // Il rilancio automatico è in arrivo: niente allarme finché non si sa com'è andato (passa: niente;
    // fallisce: `di_nuovo`). Se nessun rilancio parte entro `ATTESA_RILANCIO_MS`, si dice. Un allarme già
    // aperto (dall'evento della CI, prima che GitHub avesse le annotazioni) si corregge col testo vero.
    const attesa = t.runnerPerso === 'rilancia' && ora - tempo(t.finitoAlle ?? t.da) < ATTESA_RILANCIO_MS
    // Il rosso lo dice solo l'evento della CI, e GitHub non l'ha ancora confermato (`unisciTest`): se è
    // un runner perso lo si saprà da lì. Intanto niente allarme nuovo.
    const daConfermare = Boolean(t.daConfermare)
    const caso = t.runnerPerso === 'rilancia' && !attesa ? 'nessun_rilancio' : t.runnerPerso
    const perso = t.causa !== 'migration' ? RUNNER_PERSO[caso] : null
    const fallito = checks ? `${t.checks.length === 1 ? 'CI check' : 'CI checks'} failed: ${checks}` : 'CI checks failed'
    const motivo = t.causa === 'migration' ? `migration failed${t.file ? `: ${t.file}` : ''}` : (perso ?? fallito)
    const commit = sha7 && (t.url ? `[${sha7}](${t.url})` : `\`${sha7}\``)
    // I campi e l'ordine della riga che la CI scrive in #aws-deploy (`notifica-check-rossi`): lo stesso
    // rosso in #aws-deploy-status diceva meno, senza oggetto del commit, errore e autore (22/10/2026).
    const x = {
      emoji: '🔴',
      nome: r.nome,
      stato: 'deploy NOT started',
      dettagli: [`${motivo}, ${dove}`, t.oggetto, t.dettaglio, commit, t.autore && `by \`${t.autore}\``],
      link: r.link,
    }
    // La firma è la risorsa, non il run: un commit nuovo con la CI ancora rossa è lo stesso «deploy NON
    // avviato», e si corregge il messaggio (commit e job nuovi) invece di ripeterlo nel thread, che è
    // quello che succedeva a ogni push (21/10/2026). Nel thread va invece il PERCHÉ, dal log del job.
    // `testoCon` rifà il testo coi commit rossi di prima, che `pianoAllarmi` ricorda: corretto il
    // messaggio, il primo commit spariva e non si capiva più chi l'aveva aperto (21/10/2026).
    const testoCon = (prima = []) =>
      testoAllarme(prima.length ? { ...x, dettagli: [...x.dettagli, `earlier ${prima.join(', ')}`] } : x, qa.ambiente)
    rotti.push({ nome: r.nome, firma: 'test', testo: testoCon(), commit, testoCon, da: t.da, ...((attesa && perso) || daConfermare ? { silenzioso: true } : {}), ...logDelJob(t.errore) })
  }
  return { rotti, inCorso, ultimo }
}

// Un run della CI che nessun runner prende: in coda da più di `codaMs`. Il quadro diceva «test avviati»
// e basta, e la CI non scriveva niente perché non girava: un GitHub Actions fermo non si vedeva in
// nessun canale. Stesso nome della risorsa, così se poi la CI fallisce l'allarme continua nella
// discussione; firma `coda`, che `pianoAllarmi` chiude appena un runner lo prende, anche se i test
// sono ancora in corso. Il testo porta l'ORA d'inizio e non da quanto aspetta: una durata cambierebbe a
// ogni giro, e con lei il messaggio. Puro.
function allarmeCoda(r, t, ambiente, { ora, codaMs, incidenti }) {
  if (!t?.inCodaDa || ora - tempo(t.inCodaDa) < codaMs) return null
  const sha7 = t.sha ? String(t.sha).slice(0, 7) : null
  const commit = sha7 && (t.url ? `[${sha7}](${t.url})` : `\`${sha7}\``)
  // La riga della CI per un rilascio che non parte: `deploy NOT started`, la conseguenza per prima.
  // Si riconosce da «no runner has picked it up» (vedi `allarmiDalCanale`), non dal fatto, che è lo
  // stesso dei check rossi.
  const dove = ambiente === 'staging' ? 'nothing reached staging' : 'nothing reached production'
  const x = {
    emoji: '🔴',
    nome: r.nome,
    stato: 'deploy NOT started',
    dettagli: [
      `CI run queued ${dalle(t.inCodaDa, ora)}, no runner has picked it up, ${dove}`,
      incidenti.length ? `GitHub incident: ${incidenti.map(linkIncidente).join(', ')}` : null,
      t.oggetto,
      commit,
      t.autore && `by \`${t.autore}\``,
    ],
    link: r.link,
  }
  return { nome: r.nome, firma: 'coda', testo: testoAllarme(x, ambiente) }
}

const MAX_PRIMA = 5

// I commit rossi prima di quello di adesso: quelli già ricordati, più il commit dell'allarme aperto se
// è cambiato. Solo per gli allarmi che sanno rifare il testo (la CI). Puro.
function conPrima(a, r) {
  if (!r.testoCon) return []
  const prima = (a?.prima ?? []).filter((c) => c !== r.commit)
  if (a?.commit && r.commit && a.commit !== r.commit && !prima.includes(a.commit)) prima.push(a.commit)
  return prima.slice(-MAX_PRIMA)
}

const commitDi = (r, prima) => (r.testoCon ? { commit: r.commit ?? null, prima } : {})

// Cosa dire nel canale, confrontando gli allarmi aperti con quello che è rotto adesso. Puro/testabile.
//   apri    una risorsa rotta che non lo era
//   ancora  una risorsa già aperta che si è rotta di nuovo (firma diversa)
//   aggiorna lo stesso guasto con un testo nuovo (il motivo arrivato dopo, il commit col suo link): si
//           corregge il messaggio che c'è, invece di ripeterlo nella discussione
//   chiudi  una risorsa aperta che non è più rotta, e non è in corso: un rilascio che riparte dopo un
//           fallimento non ha ancora riparato niente, e un ✅ prima dell'esito sarebbe una promessa.
//           Un allarme dei test (quello con `da`) chiude solo se dopo di lui è successo qualcosa
//           (`dati.ultimo`): un run che GitHub non elenca più non è un run passato
// Con le build non lette non si chiude niente: un fallimento che non si vede non è un fallimento finito.
export function pianoAllarmi(aperti = {}, dati = null, { primoGiro = false } = {}) {
  if (!dati) return { azioni: [], aperti }
  const azioni = []
  const nuovi = { ...aperti }
  const rottiOra = new Set(dati.rotti.map((r) => r.nome))
  for (const r0 of dati.rotti) {
    const a = aperti[r0.nome]
    // I commit rossi di prima dello stesso allarme della CI, dal più vecchio, gli ultimi `MAX_PRIMA`.
    const prima = conPrima(a, r0)
    const r = prima.length && r0.testoCon ? { ...r0, testo: r0.testoCon(prima) } : r0
    // In silenzio (un rilancio automatico in arrivo): non si apre niente, ma resta «rotto», così un
    // allarme già aperto non si chiude col ✅ e si corregge.
    if (!a && r0.silenzioso) continue
    if (!a) {
      nuovi[r.nome] = { ts: null, testo: r.testo, firma: r.firma, da: r.da ?? null, chiaveLog: r.chiaveLog ?? null, ...commitDi(r, prima) }
      if (!primoGiro) azioni.push({ tipo: 'apri', nome: r.nome, testo: r.testo, ...(r.log ? { log: r.log } : {}) })
      continue
    } else if (a.firma == null) {
      // Ritrovato nel canale dopo un riavvio (`ritrovaAllarmi`): è lo stesso rosso, non uno nuovo.
      // Il testo letto dal canale è quello che Slack restituisce (emoji in codice, link riscritti):
      // confrontato col nostro sembrerebbe sempre diverso, e ogni riavvio modificherebbe il messaggio.
      nuovi[r.nome] = { ...a, firma: r.firma, testo: r.testo, da: r.da ?? a.da ?? null, chiaveLog: r.chiaveLog ?? null, ...commitDi(r, prima) }
      continue
    } else if (a.firma !== r.firma) {
      nuovi[r.nome] = { ...a, firma: r.firma, testo: r.testo, da: r.da ?? null, ...commitDi(r, prima) }
      azioni.push({ tipo: 'ancora', nome: r.nome, testo: r.testo, ts: a.ts })
      // Dalla coda al rosso (il run cancellato, o partito e fallito): il messaggio diceva che nessun
      // runner l'aveva preso, e non è più vero. Si corregge, oltre a dirlo nella discussione.
      if ((a.firma ?? (a.coda ? 'coda' : null)) === 'coda' && a.ts) azioni.push({ tipo: 'aggiorna', nome: r.nome, testo: r.testo, ts: a.ts })
    } else if (a.testo !== r.testo && a.ts) {
      nuovi[r.nome] = { ...a, testo: r.testo, da: r.da ?? a.da ?? null, ...commitDi(r, prima) }
      azioni.push({ tipo: 'aggiorna', nome: r.nome, testo: r.testo, ts: a.ts })
    }
    // Il log di un job che il thread non ha ancora: il primo arrivato dopo l'apertura, o quello di un
    // commit nuovo ancora rosso.
    if (r.log && r.chiaveLog && r.chiaveLog !== (nuovi[r.nome].chiaveLog ?? null) && nuovi[r.nome].ts) {
      nuovi[r.nome] = { ...nuovi[r.nome], chiaveLog: r.chiaveLog }
      azioni.push({ tipo: 'log', nome: r.nome, testo: r.log, ts: nuovi[r.nome].ts })
    }
  }
  for (const [nome, a] of Object.entries(aperti)) {
    // Un allarme della coda si chiude quando un runner prende il run: i test che poi girano non sono più
    // il guasto che diceva.
    const coda = (a.firma ?? (a.coda ? 'coda' : null)) === 'coda'
    if (rottiOra.has(nome) || (dati.inCorso.includes(nome) && !coda) || dati.buildIgnote) continue
    if (a.da && !(tempo(dati.ultimo?.[nome]) > tempo(a.da))) continue
    delete nuovi[nome]
    azioni.push({ tipo: 'chiudi', nome, testo: a.testo, ts: a.ts })
  }
  return { azioni, aperti: nuovi }
}

// Esegue il piano nel canale e restituisce gli allarmi aperti aggiornati (col `ts` dei messaggi nuovi).
// Un «apri» che non parte non resta aperto senza messaggio: si toglie, e il giro dopo riprova.
export async function eseguiAllarmi(api, canale, piano, { ora = Date.now() } = {}) {
  const aperti = { ...piano.aperti }
  const senzaAnteprime = { unfurl_links: false, unfurl_media: false }
  for (const z of piano.azioni) {
    try {
      if (z.tipo === 'apri') {
        const r = await api('chat.postMessage', { channel: canale, text: z.testo, ...senzaAnteprime })
        aperti[z.nome] = { ...aperti[z.nome], ts: r.ts }
        if (z.log) await api('chat.postMessage', { channel: canale, thread_ts: r.ts, text: z.log, ...senzaAnteprime })
      } else if (z.tipo === 'ancora' && z.ts) {
        await api('chat.postMessage', { channel: canale, thread_ts: z.ts, text: z.testo, ...senzaAnteprime })
      } else if (z.tipo === 'log' && z.ts) {
        await api('chat.postMessage', { channel: canale, thread_ts: z.ts, text: z.testo, ...senzaAnteprime })
      } else if (z.tipo === 'aggiorna' && z.ts) {
        await api('chat.update', { channel: canale, ts: z.ts, text: z.testo })
      } else if (z.tipo === 'chiudi' && z.ts) {
        const quando = new Date(ora).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })
        // Prima si cambia il messaggio: se qualcuno l'ha cancellato, Slack mette la risposta della
        // discussione nel canale, da sola. Così il messaggio che manca ferma tutte e due.
        await api('chat.update', { channel: canale, ts: z.ts, text: `✅ ${z.testo.replace(/^\S+\s+/u, '')}${SEP}resolved at ${quando}` })
        await api('chat.postMessage', { channel: canale, thread_ts: z.ts, text: `✅ resolved at ${quando}`, ...senzaAnteprime })
      }
    } catch (err) {
      log.error('quadro: allarme non scritto', { canale, azione: z.tipo, risorsa: z.nome, err: err.message })
      if (z.tipo === 'apri') delete aperti[z.nome]
    }
  }
  return aperti
}

// Gli allarmi ancora aperti nel canale, dai messaggi del bot dell'ambiente giusto: per ogni risorsa
// decide il più recente, aperto se inizia con 🔴 o ❌ (uno chiuso è stato cambiato in ✅). La firma non si sa,
// e il primo giro la prende dal guasto che vede (vedi `pianoAllarmi`). Per un check rosso della CI il
// `da` è l'ora del messaggio, di poco dopo il run: così si chiude solo se dopo è successo qualcosa,
// come uno aperto senza riavvii. `messaggi` come li dà `conversations.history`, dal più recente. Puro.
export function allarmiDalCanale(messaggi = [], { bot = {}, tag } = {}) {
  const aperti = {}
  const visti = new Set()
  for (const m of messaggi) {
    // Solo i messaggi scritti col token del bot, che porta il suo utente. Quelli arrivati da un
    // webhook della stessa app hanno il `bot_id` ma non l'utente, e non si possono modificare: presi
    // come aperti, a ogni riavvio avrebbero ricevuto un altro «✅ risolto» restando rossi (21/10/2026).
    if (!m.user || m.user !== bot.user) continue
    if (m.thread_ts && m.thread_ts !== m.ts) continue
    // Slack restituisce gli emoji come codici (`:red_circle:`), non come li ha ricevuti: con i soli
    // caratteri non si ritrovava niente, e i rossi aperti prima del riavvio restavano rossi (21/10/2026).
    const x = /^(🔴|🟠|❌|✅|:red_circle:|:large_orange_circle:|:x:|:white_check_mark:) `([^`]+)` \[([^\]]+)\]/u.exec(m.text ?? '')
    if (!x || x[3] !== tag || visti.has(x[2])) continue
    visti.add(x[2])
    if (x[1] === '✅' || x[1] === ':white_check_mark:') continue
    // Il messaggio può essere di prima del passaggio all'inglese (23/10/2026): le due forme valgono uguali.
    // Quello della coda si riconosce dal testo: si chiude in un altro modo (vedi `pianoAllarmi`). La
    // firma resta da sapere, come per gli altri ritrovati. Dal 01/12/2026 dice `deploy NOT started` come
    // i check rossi, quindi lo distingue la frase della coda; `CI not started` è la forma di prima.
    const coda = / CI not started |no runner has picked it up/.test(m.text)
    const da = !coda && / deploy (?:NON avviato|NOT started) /.test(m.text) ? new Date(Number(m.ts) * 1000).toISOString() : null
    aperti[x[2]] = { ts: m.ts, testo: m.text, firma: null, da, ...(coda ? { coda: true } : {}) }
  }
  return aperti
}

// Quanto indietro si guarda nel canale: un rosso più vecchio di così lo si lascia com'è.
const ORE_ALLARMI_RITROVATI = 72

// Rilegge dal canale gli allarmi aperti prima di un riavvio. Vuole `channels:history` (e
// `groups:history` per un canale privato): senza, lancia, e chi chiama va avanti come prima.
export async function ritrovaAllarmi(api, canale, ambiente, { ora = Date.now(), ore = ORE_ALLARMI_RITROVATI } = {}) {
  const io = await api('auth.test', {})
  const r = await api('conversations.history', { channel: canale, oldest: String(Math.floor((ora - ore * 3_600_000) / 1000)), limit: '200' })
  return allarmiDalCanale(r.messages ?? [], { bot: { user: io.user_id, bot: io.bot_id }, tag: AMBIENTI[ambiente]?.tag ?? String(ambiente).toUpperCase() })
}

// ── La guardia del quadro ────────────────────────────────────────────────────────────────────────
//
// Un quadro fermo è peggio di nessun quadro: dice «niente di rotto» con l'ora di ieri, e l'unico
// segno è un orario che nessuno confronta con l'orologio. Quindi se un ambiente non si aggiorna da
// `sogliaMs` lo si dice UNA volta, e una volta quando torna. Pura/testabile: entra lo stato di prima
// e gli esiti del giro, escono lo stato nuovo e gli avvisi da mandare.
//
// ⚠️ Copre il quadro che gira e fallisce (Slack che risponde errore, AWS che non si legge), non
// Dadaguard spento: un processo morto non avvisa di niente, e lì serve un controllo da fuori.
const SOGLIA_FERMO_MS = 10 * 60_000

export function guardiaQuadro(stato = {}, esiti = [], { ora = Date.now(), avvio = ora, sogliaMs = SOGLIA_FERMO_MS } = {}) {
  const nuovo = { ...stato }
  const avvisi = []
  for (const e of esiti) {
    // Il riferimento di un ambiente mai riuscito è l'avvio: un quadro che non parte mai avvisa lo stesso.
    const s = { ultimoOk: avvio, avvisato: false, ...(nuovo[e.ambiente] ?? {}) }
    if (e.azione !== 'errore') {
      if (s.avvisato) avvisi.push({ ambiente: e.ambiente, tipo: 'rientrato', fermoDa: s.ultimoOk })
      nuovo[e.ambiente] = { ultimoOk: ora, avvisato: false }
      continue
    }
    const avvisa = !s.avvisato && ora - tempo(s.ultimoOk) >= sogliaMs
    if (avvisa) avvisi.push({ ambiente: e.ambiente, tipo: 'fermo', fermoDa: s.ultimoOk, errore: e.errore ?? null })
    nuovo[e.ambiente] = { ...s, avvisato: s.avvisato || avvisa }
  }
  return { stato: nuovo, avvisi }
}

// La riga per il canale degli allarmi, con la grammatica del canale: emoji, nome fra backtick,
// ambiente fra quadre, esito in maiuscolo. Puro/testabile.
// La List di un'area ha la sua guardia (`lista-prodotto`, `lista-cron`): si dice «la List», non «il canvas».
export function testoAvviso(a, { ora = Date.now(), url = null } = {}) {
  const lista = String(a.ambiente).startsWith('lista-')
  const amb = lista ? String(a.ambiente).slice('lista-'.length) : a.ambiente
  const tag = `${lista ? 'LIST ' : ''}${AMBIENTI[amb]?.tag ?? String(amb).toUpperCase()}`
  if (a.tipo === 'rientrato') return `✅ \`deploy board\` [${tag}] recovered · updating again after ${eta(a.fermoDa, ora)} stopped`
  const link = url ? `${SEP}<${url}/deploy|deploys on Dadaguard>` : ''
  return `⚠️ \`deploy board\` [${tag}] STOPPED · ${lista ? 'the List' : 'the canvas'} has not updated for ${eta(a.fermoDa, ora)}${SEP}last error: ${tronca(a.errore ?? 'unknown', 200)}${link}`
}

export function startQuadro(leggiDati, env = process.env) {
  const cfg = quadroConfig(env)
  if (!cfg.token || !Object.keys(cfg.canali).length) {
    log.info('quadro: nessun DADAGUARD_SLACK_BOT_TOKEN o DADAGUARD_QUADRO_CANALI, quadro spento')
    return null
  }
  log.info('quadro: attivo', { ogni: `${cfg.intervalMs / 1000}s`, canali: cfg.canali })
  const webhook = env.DADAGUARD_SLACK_WEBHOOK || null
  const avvio = Date.now()
  let guardia = {}
  const allarmi = {} // ambiente → allarmi aperti
  const visti = new Set() // ambienti che hanno già avuto un giro con i dati: il primo prende nota e basta
  const api = (m, c) => chiamaSlack(m, c, cfg.token)
  const ultimi = new Map() // canvas → ultimo markdown con cui è allineato
  const liste = nuovaMemoriaListe() // area → List, colonne e righe: si riempie al primo giro
  // Lo stato dei test da GitHub Actions: senza le credenziali dell'App le righe non ne hanno, e lo si
  // dice qui, una volta, invece che a ogni giro.
  const github = nuovoGithub(githubConfig(env))
  if (!github) log.warn('quadro: nessuna GitHub App (DADAGUARD_GITHUB_APP_ID e DADAGUARD_GITHUB_APP_KEY), righe senza stato dei test')
  // Gli incidenti aperti di GitHub: acceso da sé con la GitHub App.
  const statoGithub = nuovoGithubStatus(githubStatusConfig(env, { conApp: Boolean(github) }))
  // Gli eventi dalla coda (vedi server/notify/eventi.js): senza la coda il quadro va avanti coi soli giri.
  const eventi = nuoviEventi()
  const coda = String(env.DADAGUARD_QUADRO_CODA ?? '').trim() || null
  // Quello che dicono gli avvisi e gli allarmi dopo ogni scrittura, che venga da un giro o da un evento.
  const dopo = async (esiti) => {
    const errori = esiti.filter((e) => e.azione === 'errore')
    if (errori.length) log.error('quadro: giro con errori', { errori: errori.map((e) => `${e.ambiente}: ${e.errore}`) })
    // Ogni 15 secondi un log per giro sarebbero 5.760 righe al giorno: si scrive solo se qualcosa è cambiato.
    if (esiti.some((e) => e.azione !== 'invariato' && e.azione !== 'spento')) log.info('quadro: giro', { esiti: esiti.map((e) => `${e.ambiente}:${e.azione}`) })
    const g = guardiaQuadro(guardia, esiti, { avvio })
    guardia = g.stato
    for (const a of g.avvisi) {
      const testo = testoAvviso(a, { url: cfg.publicUrl })
      log.warn('quadro: avviso', { testo })
      // Un avviso «fermo» non partito si riprova al giro dopo: si torna a «non avvisato».
      if (webhook && !(await postSlack(webhook, { text: testo })) && a.tipo === 'fermo') guardia[a.ambiente].avvisato = false
    }
    for (const e of esiti) {
      // Senza dati (il giro è morto prima) non si apre e non si chiude niente.
      if (!e.allarmi) continue
      // Il primo giro tace solo se non sa cosa c'è già nel canale. Riletto il canale, un rosso che non
      // c'è si scrive subito: è quello arrivato mentre Dadaguard era spento o si rilasciava, e tacerlo
      // vorrebbe dire non scriverlo mai, perché la CI lo lascia al quadro (21/10/2026).
      let muto = false
      if (!visti.has(e.ambiente))
        try {
          allarmi[e.ambiente] = { ...(await ritrovaAllarmi(api, cfg.canali[e.ambiente], e.ambiente)), ...(allarmi[e.ambiente] ?? {}) }
        } catch (err) {
          muto = true
          log.warn('quadro: allarmi aperti non riletti dal canale, quelli di prima del riavvio restano senza ✅', { ambiente: e.ambiente, err: err.message })
        }
      const piano = pianoAllarmi(allarmi[e.ambiente] ?? {}, e.allarmi, { primoGiro: muto })
      visti.add(e.ambiente)
      if (piano.azioni.length) log.info('quadro: allarmi', { ambiente: e.ambiente, azioni: piano.azioni.map((z) => `${z.tipo}:${z.nome}`) })
      allarmi[e.ambiente] = await eseguiAllarmi(api, cfg.canali[e.ambiente], piano)
    }
  }
  // Il giro è diviso in due, e le due metà non si aspettano:
  //   LETTURA    AWS e GitHub, la parte lenta (fino a minuti). Una alla volta
  //   SCRITTURA  canvas, List e allarmi, dall'ultima lettura più gli eventi arrivati. Una alla volta:
  //              due scritture insieme cercherebbero lo stesso canvas, non lo troverebbero tutti e due e
  //              ne creerebbero due, cioè il doppione che il giro di prova del 04/10/2026 ha già fatto
  // Un evento chiede solo una scrittura, che parte subito invece di aspettare la lettura in corso: è
  // tutto il guadagno della coda. Le richieste che arrivano mentre si scrive diventano UNA scrittura
  // dopo, non una per evento.
  let letti = null // { dati, stati, incidenti }: l'ultima lettura riuscita
  let leggendo = false
  let scrivendo = false
  let ancora = false
  const scrivi = async () => {
    if (!letti) return
    if (scrivendo) {
      ancora = true
      return
    }
    scrivendo = true
    try {
      do {
        ancora = false
        const { dati, stati, incidenti } = letti
        const esiti = await aggiornaQuadri(cfg, {
          leggiDati: async () => dati,
          // `people` si rilegge a ogni scrittura, come la config del resto: un alias aggiunto vale subito.
          persone: loadConfig().people ?? null,
          ultimi,
          liste,
          // Gli stati di GitHub li ha già letti la lettura: qui si riusano, senza chiamate.
          github: github && { org: github.org, leggi: async () => stati, lettoAlle: github.lettoAlle },
          incidenti,
          eventi,
        }).catch((err) => {
          log.error('quadro: scrittura fallita', { err: err.message })
          return Object.keys(cfg.canali).map((ambiente) => ({ ambiente, azione: 'errore', errore: err.message }))
        })
        await dopo(esiti)
      } while (ancora)
    } catch (err) {
      log.error('quadro: guardia fallita', { err: err.message })
    } finally {
      scrivendo = false
    }
  }
  const leggi = async () => {
    const dati = await leggiDati()
    // Coi repository nominati dalla CI (vedi `applicaRepo`): senza, una riga che li conosce solo da lì
    // non avrebbe mai i suoi run, e il rosso della coda scadrebbe dopo un minuto e mezzo come «verde».
    const qLetto = applicaRepo(quadro({ ...dati, persone: null }, cfg.ambienti), eventi.repo())
    const stati = github ? await github.leggi(repoDelQuadro(qLetto, { org: github.org ?? null }), { ora: Date.now() }) : null
    // `leggi` non lancia: la pagina di stato che non risponde lascia gli incidenti di prima.
    const incidenti = statoGithub ? await statoGithub.leggi({ ora: Date.now() }) : []
    letti = { dati, stati, incidenti }
  }
  const tick = () => {
    if (leggendo) return
    leggendo = true
    leggi()
      .then(scrivi)
      // Una lettura che muore (AWS che non si legge) è un errore per OGNI ambiente: per la guardia conta
      // quanto è vecchio il canvas, non dove si è rotto il giro.
      .catch((err) => {
        log.error('quadro: giro fallito', { err: err.message })
        return dopo(Object.keys(cfg.canali).map((ambiente) => ({ ambiente, azione: 'errore', errore: err.message })))
      })
      .catch((err) => log.error('quadro: guardia fallita', { err: err.message }))
      .finally(() => {
        leggendo = false
      })
  }
  if (coda) ascoltaCoda(coda, eventi, () => scrivi())
  else log.info('quadro: nessuna DADAGUARD_QUADRO_CODA, il quadro si aggiorna solo coi giri')
  tick()
  const timer = setInterval(tick, cfg.intervalMs)
  timer.unref?.()
  return timer
}
