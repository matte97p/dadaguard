import { log } from '../log.js'
import { personaMappata } from '../identitaMacchine.js'

// Il MESSAGGIO DIRETTO alla persona del Mac che ha finito la memoria (dal 11/12/2026).
//
// Gli avvisi sulla salute dei Mac vanno nel canale della flotta, e chi li legge non e' chi puo' agire:
// la persona davanti a quel Mac il canale spesso non lo apre. Qui due regole, e solo due, scrivono a
// LEI in privato:
//   · la VM di Docker ha chiuso dei processi per memoria finita, almeno `oomMinimo` nell'ultima ora;
//   · lo swap del Mac supera la sua RAM da piu' di un giorno.
//
// ⚠️ Spento di default. Si accende in config, sotto `teleport`:
//   messaggiPersonali:
//     acceso: true
//     slack: { <persona o macchina>: <id utente Slack, U…> }
//     oomMinimo: 2                 # facoltativo
//     testi: { oom: "…{n}…", swap: "…{swap}…{ram}…" }   # facoltativo
// La mappa persona → Slack sta SOLO in config (in cloud `DADAGUARD_CONFIG`, che e' privata): qui non
// c'e' il nome di nessuno. Chi non e' nella mappa non riceve niente, e non lo riceve nessun altro al
// posto suo.
//
// ⚠️ Un messaggio privato resta nei messaggi di una persona e non si ritira: al massimo UNO al giorno
// per persona e per regola, anche se ha due Mac, anche se la regola resta vera per una settimana.
//
// Scrive il bot del quadro (`DADAGUARD_SLACK_BOT_TOKEN`) con `chat.postMessage` e l'id della persona
// come canale: senza il token non parte niente.

export const OOM_FINESTRA_MS = 60 * 60_000
export const SWAP_DURATA_MS = 24 * 60 * 60_000
export const UNA_AL_GIORNO_MS = 24 * 60 * 60_000
// Un inizio di swap che nessun giro rivede da un mese e' un Mac che non c'e' piu': si dimentica.
const SWAP_DIMENTICA_MS = 30 * 24 * 60 * 60_000
const OOM_MINIMO = 2

// I testi di default. Generici di proposito: il comando con cui chi legge libera la memoria e' di
// ogni installazione, e va nei `testi` della config, insieme alla frase concordata con chi li riceve.
export const TESTI = {
  oom: "Il tuo Mac: la VM di Docker ha chiuso {n} processi nell'ultima ora perché la memoria era finita. Ferma le app che non usi.",
  swap: 'Il tuo Mac: da più di un giorno usa più swap ({swap} GB) che RAM ({ram} GB), e tutto rallenta. Chiudi le app che non usi, o riavvia il Mac.',
}

const ID_SLACK = /^[UW][A-Z0-9]{2,}$/

// La config, letta una volta per giro. `null` = spento, per qualunque ragione: un `acceso` che non e'
// `true`, una mappa vuota, nessun id valido. Un id che non sembra un utente Slack si scarta e si dice
// QUANTI (non quali: in un log il nome di una persona accanto al suo id e' gia' la mappa).
export function configMessaggiPersonali(cfgTeleport = {}) {
  const c = cfgTeleport?.messaggiPersonali
  if (!c || c.acceso !== true) return null
  const slack = new Map()
  let scartati = 0
  for (const [chi, id] of Object.entries(c.slack ?? {})) {
    if (ID_SLACK.test(String(id ?? '').trim())) slack.set(norm(chi), String(id).trim())
    else scartati += 1
  }
  if (scartati) log.warn('messaggi personali: voci della mappa senza un id Slack valido, ignorate', { scartati })
  if (!slack.size) return null
  const minimo = Number(c.oomMinimo)
  return {
    slack,
    oomMinimo: Number.isFinite(minimo) && minimo >= 1 ? minimo : OOM_MINIMO,
    testi: {
      oom: typeof c.testi?.oom === 'string' && c.testi.oom.trim() ? c.testi.oom : TESTI.oom,
      swap: typeof c.testi?.swap === 'string' && c.testi.swap.trim() ? c.testi.swap : TESTI.swap,
    },
  }
}

const norm = (x) => String(x ?? '').trim().toLowerCase()

// A chi scrivere per questa macchina: la persona (anche col nome canonico di `people`), poi la
// macchina stessa. `null` se nessuna delle tre e' nella mappa.
export function destinatario(m, slack, persone = null) {
  for (const k of [m.utente, personaMappata(m.utente, persone), m.macchina]) {
    const id = k ? slack.get(norm(k)) : null
    if (id) return id
  }
  return null
}

const riempi = (testo, valori) => testo.replace(/\{(\w+)\}/g, (tutto, k) => (valori[k] != null ? String(valori[k]) : tutto))
const gb = (mb) => Math.round(mb / 102.4) / 10

// Cosa mandare in questo giro, e lo stato per il prossimo. Puro.
//
// Lo stato e' `{ swapDa: { macchina: ms }, inviati: { "<id>/<regola>": ms } }`.
//   · `swapDa`: la salute si legge sulle ultime 24 ore, e un Mac chiuso per una notte spezza la fila
//     di righe: «da piu' di un giorno» si ricorda qui. Si tiene il piu' vecchio inizio visto finche'
//     le righe dicono «sopra»; una riga che dice «sotto» lo cancella; una macchina che non manda
//     righe lo conserva (lo swap non scende da solo a Mac chiuso: scende al riavvio).
//   · `inviati`: quando si e' scritto l'ultima volta a quella persona per quella regola.
//
// ⚠️ Primo giro (stato assente) → si prende nota e non si manda niente, come per il canale: su ECS lo
// stato non sopravvive al rilascio, e senza questa regola ogni rilascio riscriverebbe a chi ha gia'
// ricevuto il messaggio di oggi. Il prezzo: un OOM nell'ora del rilascio non arriva a nessuno.
export function daMandare(macchine = [], statoPrec = null, { adesso = Date.now(), cfg, persone = null } = {}) {
  const primoGiro = !statoPrec
  const swapDa = {}
  for (const [macchina, da] of Object.entries(statoPrec?.swapDa ?? {})) {
    if (Number.isFinite(da) && adesso - da < SWAP_DIMENTICA_MS) swapDa[macchina] = da
  }
  const inviati = {}
  for (const [k, quando] of Object.entries(statoPrec?.inviati ?? {})) {
    if (Number.isFinite(quando) && adesso - quando < UNA_AL_GIORNO_MS) inviati[k] = quando
  }

  const messaggi = []
  for (const m of macchine) {
    if (!m?.macchina) continue
    if (m.swapSopraRamDa != null) swapDa[m.macchina] = Math.min(swapDa[m.macchina] ?? Infinity, m.swapSopraRamDa)
    else if (m.swapMacMb != null && m.ramMacGb != null) delete swapDa[m.macchina]

    const id = destinatario(m, cfg.slack, persone)
    if (!id) continue
    const candidati = []
    const n = (m.oomSalite ?? []).filter((x) => adesso - x.quando <= OOM_FINESTRA_MS).reduce((t, x) => t + x.quante, 0)
    if (n >= cfg.oomMinimo) candidati.push({ regola: 'oom', testo: riempi(cfg.testi.oom, { n }) })
    const da = swapDa[m.macchina]
    if (da != null && adesso - da >= SWAP_DURATA_MS && m.swapSopraRamDa != null) {
      candidati.push({ regola: 'swap', testo: riempi(cfg.testi.swap, { swap: gb(m.swapMacMb), ram: m.ramMacGb }) })
    }
    for (const c of candidati) {
      const chiave = `${id}/${c.regola}`
      if (chiave in inviati) continue
      inviati[chiave] = adesso
      if (!primoGiro) messaggi.push({ id, regola: c.regola, macchina: m.macchina, chiave, testo: c.testo })
    }
  }
  return { messaggi, stato: { swapDa, inviati } }
}

// Il giro: decide e manda. Un invio fallito toglie la sua voce da `inviati`, cosi' il giro dopo riprova.
// Nel log la regola e la macchina, non l'id della persona.
export async function giroMessaggiPersonali(macchine, statoPrec, { cfg, persone = null, manda, adesso = Date.now() }) {
  const { messaggi, stato } = daMandare(macchine, statoPrec, { adesso, cfg, persone })
  for (const msg of messaggi) {
    const ok = await manda(msg.id, { text: msg.testo })
    log.info('watch: messaggio personale', { regola: msg.regola, macchina: msg.macchina, inviato: ok })
    if (!ok) delete stato.inviati[msg.chiave]
  }
  return { messaggi, stato }
}
