import { log } from '../log.js'
import { suoLogin, vociLogin } from '../loginPersonali.js'

// Il messaggio Slack di una transizione. La composizione è PURA (testabile senza rete); l'invio è
// una fetch sola, senza SDK.
//
// Cosa deve dire un messaggio di allarme perché serva a qualcosa, in quest'ordine: COSA è cambiato,
// DOVE, PERCHÉ (il segnale colpevole col suo testo), e da dove si continua a indagare. Niente
// altro: un messaggio che riporta l'intero stato del mondo non si legge.
//
// La FORMA non è una scelta libera: è quella che il team legge già in #aws-deploy (notifiche di
// deploy) e in #aws-cron-test (esiti dei cron). Un terzo dialetto costringerebbe a imparare due
// grammatiche per la stessa cosa, e la seconda si legge peggio della prima:
//
//   🚨 `nome` [PROD] GIÙ · esecuzione: dettaglio · <url|stato su Dadaguard>
//   └ emoji      └ backtick └ maiuscolo └ a parole  └ ":" apre  └ "·" separa
//
// Differenze rispetto a prima, tutte per allineamento: nome del servizio in backtick (non
// grassetto), ambiente in MAIUSCOLO tra parentesi quadre (non minuscolo tra tonde), esito a parole
// (non `→ *STATO*`), dettaglio sulla stessa riga dopo i due punti (non una citazione a capo). Fino al
// 15/12/2026 il dettaglio lo apriva un trattino lungo: tolto, perche' chi scrive un produttore nuovo
// non sa digitarlo e i suoi sosia passavano inosservati.
//
// ⚠️ Le emoji sono quelle del CANALE, e sono quattro: 🚨 allarme acceso, ⚠️ acceso ma da guardare,
// ✅ rientrato, ℹ️ un fatto che non è né l'uno né l'altro (standard §2, `#tech-devops-alert`).
// Fino al 18/09/2026 qui c'erano 🔴 e 🟡, prese dal canale dei RILASCI, dove 🔴 vuol dire «deploy
// fallito»: sullo stesso schermo la stessa faccia diceva due cose diverse. Si scrivono come emoji
// e non come shortcode (`:red_circle:`) perché è la forma che il lint dello standard riconosce, e
// una regola che il lint non vede è una regola che torna indietro da sola.
const EMOJI = {
  down: '🚨',
  degraded: '⚠️',
  recovery: '✅',
  // Alleggerimento dentro al rosso (down → degraded): non è un verde, ma nemmeno un allarme nuovo.
  // Un pallino giallo lo distingue a colpo d'occhio da entrambi nello scroll del canale.
  improvement: '⚠️',
}

// Ambiente come lo scrivono i cron e i deploy: `[PROD]`, `[STAGING]`. Gli altri account prendono la
// propria chiave in maiuscolo (`[SECURITY]`), che è più utile di un'etichetta lunga. Puro/testabile.
export function envTag(account) {
  const a = String(account ?? '').trim()
  if (!a) return ''
  if (/^prod/i.test(a)) return ' [PROD]'
  if (/^stag|^stg/i.test(a)) return ' [STAGING]'
  return ` [${a.toUpperCase()}]`
}

// NESSUNA menzione: il canale non si tagga, in nessun ambiente e per nessuna gravità (09/09/2026).
// Prima un guasto in produzione portava `<!channel>`, «come nei cron». Il ragionamento si morde la
// coda: se il canale fa così tanto rumore che un rosso ci si perde, la risposta è meno rumore, non
// una sveglia per tutti, e una sveglia che suona spesso è una sveglia che si smette di guardare.
// Un guasto si vede dove lo si vede scorrendo, cioè dal pallino in testa alla riga, e chi vuole
// essere svegliato imposta le notifiche su questo canale nel PROPRIO Slack: così la sceglie chi la
// riceve, invece di subirla per conto di altri otto.
//
// La funzione resta, e resta il posto dove si rimetterebbe una menzione MIRATA (una persona, non il
// canale) il giorno in cui esistesse una reperibilità con un nome sopra.
function mention() {
  return ''
}

// La causa: quale SEGNALE ha fatto scattare l'allarme, detto come lo direbbe un umano. `runtime` è il
// nome del modulo che fa il controllo, non del problema: lo stesso check copre ventidue tipi di
// risorsa, quindi "esecuzione" su un load balancer o su un certificato non dice niente. Il tipo
// viaggia già nella transizione, e per le Lambda a schedule lo dice `outcome` (che esiste solo sui
// cron). Tipo ignoto o non mappato → si resta su "esecuzione", che è sempre meglio di `runtime`.
export function causeLabel(tr, t) {
  if (!tr.cause) return ''
  // `causeType` batte il tipo della risorsa: un servizio ECS con 2/2 container su e un target fuori è
  // degradato DAI TARGET, e intestare la riga «task» punterebbe al segnale che sta bene.
  const tipo = tr.causeType ?? tr.type
  if (tr.cause === 'runtime' && tipo) {
    const suffisso = tipo === 'lambda' && tr.outcome ? 'lambda.cron' : tipo
    const k = `notify.cause.type.${suffisso}`
    const parola = t(k)
    if (parola !== k) return parola
  }
  return t(`notify.cause.${tr.cause}`)
}

// Quanto può essere lungo il dettaglio in chat. Sommati, i dettagli "spiegati" (soglia + finestra +
// quale target) allungano la riga: oltre questa soglia su mobile va a capo tre volte e non si legge
// più nessuna delle righe accanto. Chi vuole tutto apre Dadaguard, il link è in fondo al messaggio.
const MAX_DETAIL = 160
// Quanto si tiene almeno della TESTA quando si taglia — il resto va alla coda. La coda è l'ultimo pezzo
// separato da "·", cioè proprio quello aggiunto di proposito: la soglia, la conseguenza, «scatta a…».
// Tagliare in fondo — la cosa ovvia da fare — butta via l'unica frase che dice se il numero davanti è
// un problema e tiene i numeri, che da soli non decidono niente. Quindi si taglia in MEZZO, e la testa
// serve solo a dire di chi si sta parlando.
const MIN_TESTA = 40

// Il dettaglio arriva da un summary pensato per la card: può avere il `⚠` davanti (che qui è la terza
// icona dopo il pallino di stato) e andare a capo. Si normalizza qui, una volta, invece di ricordarsi
// di non metterlo in venti provider.
export function cleanDetail(s) {
  if (!s) return ''
  const one = String(s)
    .replace(/^[\s⚠️!]+/u, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (one.length <= MAX_DETAIL) return one
  // La coda parte dal confine "·" più vicino alla fine, se l'ultimo pezzo ci sta lasciando spazio alla
  // testa; sennò dagli ultimi caratteri disponibili — meglio una frase che comincia a metà che una che
  // non c'è.
  const maxCoda = MAX_DETAIL - MIN_TESTA
  const taglio = one.lastIndexOf(' · ')
  const coda = taglio > 0 && one.length - taglio <= maxCoda ? one.slice(taglio) : one.slice(-maxCoda)
  const testa = one.slice(0, Math.max(1, MAX_DETAIL - coda.length - 1)).trimEnd()
  return `${testa}…${coda}`
}

// Un dettaglio su più righe è un messaggio nella forma dello standard: la prima riga è la testa, le
// altre (righe `•` e `action:`) stanno sotto, una per riga. Si tengono al più `RIGHE_SOTTO`, ognuna
// in una riga sola e col suo tetto: un check che sbaglia non deve poter scrivere un muro in canale.
const RIGHE_SOTTO = 3
function righeDettaglio(detail) {
  const [testa, ...sotto] = String(detail ?? '').split('\n')
  return { testa, sotto: sotto.map((r) => rigaSicura(r)).filter(Boolean).slice(0, RIGHE_SOTTO) }
}

export function slackMessage(transitions, { url = null, t = (k) => k } = {}) {
  let ultimaHaSotto = false
  const lines = transitions.map((tr) => {
    const emoji = EMOJI[tr.kind] ?? EMOJI[tr.to] ?? EMOJI.down
    // Un alleggerimento arriva sullo stesso stato di un allarme (`degraded`): senza un'etichetta sua
    // si leggerebbe come un secondo rosso, cioè il contrario di quello che è successo.
    const stato = tr.kind === 'improvement' ? t('notify.status.improving') : t(`notify.status.${tr.to}`)
    const { testa, sotto } = righeDettaglio(tr.detail)
    // Un messaggio su più righe porta la sua testa, che dice già da dove viene il problema
    // («Bedrock answers with errors…»): la parola della causa davanti la ripeterebbe.
    const parola = tr.kind === 'alert' && !sotto.length ? causeLabel(tr, t) : ''
    const causa = parola ? ` · ${parola}` : ''
    const pulito = cleanDetail(testa)
    const dettaglio = pulito ? (sotto.length ? ` · ${pulito}` : `: ${pulito}`) : ''
    // Lo sforamento visto dalla sola finestra corta si DICE, invece di cambiare come suona la riga.
    // Prima quel flag serviva a non mettere il `<!channel>`, e tolto il tag sarebbe rimasto un dato
    // calcolato, propagato e provato che nessuno legge. Da qui in poi è una nota in coda, che è il
    // posto dello standard per la frase che dice cosa non sappiamo ancora.
    const forse = tr.provisional ? ` · ${t('notify.provisional')}` : ''
    ultimaHaSotto = sotto.length > 0
    const riga = `${mention()}${emoji} \`${tr.name}\`${envTag(tr.account)} ${stato}${causa}${dettaglio}${forse}`
    return [riga, ...sotto].join('\n')
  })
  // Il link chiude l'ultima riga con lo stesso "·" e la stessa etichetta dei messaggi di deploy, che
  // già rimandano qui: chi li legge riconosce la porta.
  // Sotto un messaggio su più righe il link va a capo, in fondo, come nei cron.
  const link = url ? `${ultimaHaSotto ? '\n' : ' · '}<${url}|${t('notify.open')}>` : ''
  return { text: lines.join('\n') + link }
}

// Il testo di un messaggio del watchdog con la riga di UNA risorsa passata da 🚨 (o ⚠️) a ✅: un messaggio
// puo' portare piu' allarmi, e al rientro di uno solo si cambia la sua riga, le altre restano come sono.
// Slack puo' rendere le emoji come shortcode. `null` se la riga non c'e' o e' gia' verde. Puro/testabile.
export function rigaRientrata(testo, nome, account) {
  const testa = `\`${nome}\`${envTag(account)}`
  const esc = testa.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^((?:<![^>\\n]+>\\s*)?)(?:🚨|⚠️|:rotating_light:|:warning:) (${esc} )`, 'mu')
  const s = String(testo ?? '')
  return re.test(s) ? s.replace(re, '$1✅ $2') : null
}

// Invio: una POST al webhook. Errori loggati e ingoiati — un guasto di Slack non deve far cadere il
// watchdog (e la prossima transizione riproverà). Timeout corto: qui non si aspetta nessuno.
export async function postSlack(webhook, payload, { timeoutMs = 5000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    })
    if (!res.ok) {
      log.error('slack: invio fallito', { status: res.status, body: (await res.text().catch(() => '')).slice(0, 200) })
      return false
    }
    return true
  } catch (err) {
    log.error('slack: invio fallito', { err: err.message })
    return false
  } finally {
    clearTimeout(timer)
  }
}

// ── I messaggi degli ACCESSI ────────────────────────────────────────────────────────────────────────
//
// Stessa grammatica di sopra, che e' quella che il canale legge gia' dai cron:
//   :emoji: `bersaglio` [ENV] COSA: dettaglio · <url|Accessi>
//
// ⚠️ Nessun `<!channel>`, nemmeno sulla sessione SSH. La destinazione di queste tre regole e' un canale
// dove per ora legge una persona sola: strappare tutti dal lavoro per una cosa che non e' un guasto del
// prodotto e' il modo di far silenziare il canale prima che serva davvero.
const EMOJI_ACCESSI = { allarme: '🚨', attenzione: '⚠️', info: 'ℹ️' }
// La parola sulla stima del numero, come la sceglie `daAnnunciare` (server/accessi.js), detta in inglese.
const STIMA = { almeno: 'at least', circa: 'about' }

const elenco = (nomi = []) => (nomi.length ? nomi.join(', ') : 'someone I cannot name')

// La riga d'errore che finisce in chat, messa in FORMA di riga: niente a capo (un messaggio Slack e'
// una riga sola, e una riga d'errore multilinea sfonda il formato di tutti gli altri segnali), niente
// backtick (aprono e chiudono il code span di chi la ospita, quindi il resto del messaggio esce
// storto) e un tetto, perche' il taglio a 120 caratteri lo fa il dev-env e una versione precedente
// puo' non farlo.
//
// ⚠️ Qui NON si redige: path, host e token li toglie `pulisci_riga` nel dev-env, ed e' l'unico posto
// in cui quelle regole esistono. Riscriverle qui vorrebbe dire due pulizie che un giorno non dicono
// piu' la stessa cosa, e quella di qui vedrebbe comunque solo cio' che e' gia' stato spedito.
const rigaSicura = (t, tetto = 160) => {
  const uno = String(t).replace(/\s+/g, ' ').replace(/`/g, "'").trim()
  return uno.length > tetto ? `${uno.slice(0, tetto - 1)}…` : uno
}

// COSA e' stato scritto, in una manciata di caratteri. Una sola azione si dice per nome (`3 UPDATE`),
// tante si dicono con le due che contano e quante restano: il messaggio deve stare su una riga, e
// l'elenco intero sta nella pagina, che e' linkata in coda.
//
// ⚠️ Sotto un titolo rosso le azioni sui DATI vengono per prime, anche se sono le meno numerose. Il
// 09/09/2026 il canale ha scritto «SCRITTURE (9 CREATE FUNCTION, 7 GRANT, +9) su utenti»: il rosso era
// acceso da un `UPDATE` su una tabella di clienti, e le due azioni mostrate erano le due piu' numerose,
// cioe' due DDL. La riga diceva il colore giusto e il motivo sbagliato, che e' il modo piu' veloce per
// insegnare a non fidarsi del colore.
function sommarioAzioni(azioni = [], natura) {
  const righe = azioni.filter((a) => a?.etichetta)
  const insieme = natura === 'struttura' ? 'DDL' : 'writes'
  if (!righe.length) return natura === 'struttura' ? 'DDL' : 'write statements'
  const ordinate =
    natura === 'struttura'
      ? righe
      : [...righe].sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'dati' ? -1 : 1))
  if (ordinate.length === 1) return ordinate[0].etichetta
  const testa = ordinate.slice(0, 2).map((a) => `${a.quante} ${a.etichetta}`)
  const resto = ordinate.length - 2
  return `${insieme} (${testa.join(', ')}${resto > 0 ? `, +${resto}` : ''})`
}

// Su COSA. Solo per le scritture sui dati: le tabelle le sa `azione()` da un `insert into X`, mentre
// un `ALTER INDEX` non nomina la tabella e qui non si indovina.
function sommarioTabelle(tabelle = []) {
  if (!tabelle.length) return ''
  const resto = tabelle.length - 2
  return ` on ${tabelle.slice(0, 2).join(', ')}${resto > 0 ? ` and ${resto} more` : ''}`
}

// Su COSA, per le DDL: il nome dell'oggetto creato o modificato. Senza, la riga dice che due funzioni
// sono nate in produzione e non quali, e chi legge deve aprire l'audit per la domanda piu' ovvia.
// Il genere resta neutro (`e altri N`) perche' nella stessa riga possono esserci una view e un indice.
function sommarioOggetti(oggetti = []) {
  if (!oggetti.length) return ''
  const resto = oggetti.length - 2
  return ` on ${oggetti.slice(0, 2).join(', ')}${resto > 0 ? ` and ${resto} more` : ''}`
}

// Quali login sono il nome di chi ha scritto lo decide server/loginPersonali.js, che e' la stessa
// risposta con cui `segnali()` sceglie il colore della riga: vedi il commento li'.

// CON CHE COSA hanno scritto, tolto quello che il messaggio ha gia' detto. Tre cose, in quest'ordine
// di importanza per chi legge:
//   · l'endpoint (`writer`, `reader`), che e' la prima domanda vera e si dice UNA volta anche se le
//     persone sono sei;
//   · i login che NON sono il nome di chi ha scritto (`dev_readonly`, `dev_readwrite` condivisi), che
//     sono l'informazione che il nome della persona non porta;
//   · niente, quando non c'e' nessuna delle due.
// Quello che spariva sotto la ripetizione: «da tizio, caio, sempronio (dev_caio su endpoint ignoto,
// dev_tizio su endpoint ignoto, dev_readonly su endpoint ignoto)» dice tre volte «endpoint ignoto»,
// due volte gli stessi nomi, e nasconde in fondo l'unica riga che vale: qualcuno ha scritto passando
// da `dev_readonly`.
function sommarioLogin(utentiDb = [], chi = []) {
  const voci = vociLogin(utentiDb)
  if (!voci.length) return ''
  const endpoint = [...new Set(voci.map((u) => u.endpoint).filter(Boolean))]
  const estranei = [...new Set(voci.filter((u) => !suoLogin(u.utente, chi)).map((u) => u.utente))]
  const pezzi = []
  if (estranei.length) pezzi.push(estranei.join(', '))
  if (endpoint.length) pezzi.push(`on ${endpoint.join(', ')}`)
  if (!pezzi.length) return ''
  return ` (${pezzi.join(' ')})`
}

// Le scritture MANDATE e non arrivate. Non e' un dettaglio da nascondere: e' la riga che spiega un
// login che non torna. Senza, il canale scriveva `dev_readonly` fra chi scrive in produzione e chi lo
// leggeva andava a cercare un permesso rotto, mentre erano statement che il database ha rifiutato.
//
// ⚠️ Sono un'aggiunta a una riga che esiste gia', mai una riga da sole: una scrittura che non e'
// avvenuta non merita un messaggio, e un allarme su niente insegna a ignorare gli allarmi.
function sommarioTentate(segnale) {
  const n = segnale.tentate ?? 0
  if (n <= 0) return ''
  const perche = (segnale.motiviTentate ?? [])[0]
  return ` · ${n} rejected${perche ? ` (${perche})` : ''}`
}

export function messaggioAccessi(segnale, { publicUrl = null } = {}) {
  const emoji = EMOJI_ACCESSI[segnale.livello] ?? '⚠️'
  const coda = publicUrl ? ` · ${linkPagina(segnale, publicUrl)}` : ''
  // Il database logico da solo non identifica niente: `postgres` e' il nome che hanno quasi tutti, e
  // chi legge non sa DI QUALE cluster si stia parlando quando ce n'e' piu' di uno. Davanti ci va il
  // servizio, che e' il nome del cluster (`<cluster>/postgres`), se non e' gia' la stessa parola.
  const bersaglioPieno = segnale.servizio && segnale.servizio !== segnale.bersaglio ? `${segnale.servizio}/${segnale.bersaglio}` : segnale.bersaglio
  const testa = `${emoji} \`${bersaglioPieno}\``

  if (segnale.tipo === 'scrittura') {
    // `nuove` sono quelle arrivate dall'ultimo messaggio, e il `+` lo dice: senza, un secondo messaggio
    // con un numero piu' piccolo del primo sembra un conteggio sbagliato invece di un delta.
    const quante = segnale.nuove ?? segnale.quante ?? 0
    // Quanto ci si puo' fidare del numero, in una parola: `almeno` quando e' un pavimento, `circa`
    // quando puo' dire piu' del vero. La sceglie `daAnnunciare` (vedi `stima`), perche' dipende da
    // com'e' andato il giro PRIMA e non da come si scrive la riga. ⚠️ Non si deduce da `parziale`:
    // sotto troncamento il ripiego ridice la finestra, e «almeno» su un numero che sovrastima e'
    // una bugia nell'altro verso.
    const stima = segnale.stima ? `${STIMA[segnale.stima] ?? segnale.stima} ` : ''
    const titolo = segnale.natura === 'struttura' ? 'SCHEMA CHANGES' : 'WRITES'
    const cosa = sommarioAzioni(segnale.azioni, segnale.natura)
    // Le tabelle solo sulla riga dei DATI (🚨 o ℹ️, vedi `segnali()`): sono i bersagli di quelle
    // scritture, e accanto a un elenco di DDL si leggerebbero come la tabella che le DDL hanno
    // toccato, che non e' quello che dicono. Sotto al giallo ci vanno invece i nomi degli OGGETTI
    // delle DDL, che sono un'altra cosa.
    const su = segnale.natura === 'struttura' ? sommarioOggetti(segnale.oggetti) : sommarioTabelle(segnale.tabelle)
    // ⚠️ `chiTutti` e non `chi`: i nomi nella riga sono quelli del delta, ma per capire quali login
    // sono il nome di una persona servono TUTTI quelli che hanno scritto nella finestra. Con `chi`,
    // il login di chi non era nel delta ricompariva fra parentesi come se fosse un login estraneo.
    const come = sommarioLogin(segnale.utentiDb, segnale.chiTutti ?? segnale.chi)
    const respinte = sommarioTentate(segnale)
    // ⚠️ La coda vale per TUTTA la riga e non solo per il numero: da un campione escono anche le
    // etichette, gli oggetti, le tabelle e l'elenco di CHI ha scritto, e un nome che manca da un
    // allarme rosso di produzione non lascia nessun segno. Il numero da solo hedgiato direbbe che il
    // resto e' esatto.
    const campione = segnale.parziale ? ' · only the most recent events were read, so names and numbers may be incomplete' : ''
    return `${testa}${envTag(segnale.ambiente)} ${titolo}: ${stima}+${quante} ${cosa}${su} by ${elenco(segnale.chi)}${come}${respinte}${campione}${coda}`
  }
  if (segnale.tipo === 'ssh') {
    const di = segnale.diChi?.length ? `a machine belonging to ${elenco(segnale.diChi)}` : 'a machine that never sent a startup'
    return `${testa} SSH SESSION OPENED: ${elenco(segnale.chi)} on ${di}${coda}`
  }
  if (segnale.tipo === 'versione') {
    const q = segnale.quante === 1 ? 'the only machine does not have it' : `none of the ${segnale.quante} machines has it`
    return `${testa} EXPECTED VERSION: ${q}${coda}`
  }
  if (segnale.tipo === 'guasto') {
    // La CLASSE per prima: e' il nome con cui quel guasto tornera' domani, e quello che si cerca in
    // chat fra un mese. La riga d'errore in coda arriva gia' ripulita dal dev-env, e serve a capire in
    // un secondo se e' roba nostra o del Mac di quella persona.
    const dove = segnale.passo ? ` in step \`${segnale.passo}\`` : ''
    const chi = segnale.chi?.length ? ` by ${elenco(segnale.chi)}` : ''
    const riga = segnale.dettaglio ? ` · \`${rigaSicura(segnale.dettaglio)}\`` : ''
    return `${testa} NEVER-SEEN FAILURE: \`${segnale.classe}\`${dove}${chi}${riga}${coda}`
  }
  if (segnale.tipo === 'dev-fermo') {
    // ⚠️ Due avvii falliti di fila, non uno: qui si sta dicendo che una persona non sta lavorando, e
    // se lo si dicesse al primo inciampo (una porta occupata che si libera da sola) il messaggio dopo
    // non lo leggerebbe piu' nessuno.
    const perche = segnale.classe ? `: \`${segnale.classe}\`` : ''
    const chi = segnale.chi?.length ? ` (${elenco(segnale.chi)})` : ''
    // La riga d'errore in coda come nel ramo qui sopra: la classe dice che tipo di guasto e', il
    // dettaglio dice su cosa, e senza quello un `porta-occupata` non ha un primo passo.
    const riga = segnale.dettaglio ? ` · \`${rigaSicura(segnale.dettaglio)}\`` : ''
    return `${testa} DEV-ENV DOES NOT START${chi}${perche}${riga} · two starts in a row${coda}`
  }
  if (segnale.tipo === 'oom') {
    // Il numero, e dove: «la VM da 8 GB su un Mac da 24» dice gia' il primo passo (alzarla).
    const chi = segnale.chi?.length ? ` (${elenco(segnale.chi)})` : ''
    const vm = segnale.vmMemGb != null ? ` · ${segnale.vmMemGb} GB VM${segnale.ramMacGb != null ? ` on a ${segnale.ramMacGb} GB Mac` : ''}` : ''
    const chiUcciso = segnale.uccisi?.length ? ` · killed: ${segnale.uccisi.join(', ')}` : ''
    const n = segnale.quante === 1 ? 'one process' : `${segnale.quante} processes`
    return `${testa} DEV-ENV OUT OF MEMORY${chi}: the VM kernel killed ${n}${vm}${chiUcciso}${coda}`
  }
  if (segnale.tipo === 'container') {
    const chi = segnale.chi?.length ? ` (${elenco(segnale.chi)})` : ''
    const riga = segnale.dettaglio ? ` · \`${rigaSicura(segnale.dettaglio)}\`` : ''
    return `${testa} DEV-ENV CONTAINERS UNHEALTHY${chi}${riga} · ${segnale.giri ?? 2} checks in a row${coda}`
  }
  // Gli avvisi sul dev-env del 07/10/2026: stessa forma degli altri, la persona fra parentesi, poi il
  // numero o il nome, e il primo passo quando ce n'e' uno solo.
  const chiTra = segnale.chi?.length ? ` (${elenco(segnale.chi)})` : ''
  if (segnale.tipo === 'immagine-vecchia') {
    const g = segnale.giorni === 1 ? 'one day' : `${segnale.giorni} days`
    return `${testa} DEV-ENV IMAGE OUT OF DATE${chiTra}: built ${g} before the newest one in use · update the dev-env${coda}`
  }
  if (segnale.tipo === 'salute-muta') {
    return `${testa} DEV-ENV HEALTH SILENT${chiTra}: no line for ${quanteOre(segnale.oreZitta)}, but the dev-env started ${quanteOre(segnale.oreDallAvvio)} ago · the login agent is not sending${coda}`
  }
  if (segnale.tipo === 'motore-non-supportato') {
    const quale = segnale.motore
      ? `\`${rigaSicura(segnale.motore, 40)}\``
      : `not Docker Desktop (${(segnale.candidati ?? []).map((c) => rigaSicura(c, 40)).join(' or ')})`
    return `${testa} UNSUPPORTED DOCKER ENGINE${chiTra}: ${quale} · allowed: ${(segnale.ammessi ?? []).join(', ')}${coda}`
  }
  if (segnale.tipo === 'vm-sotto-obiettivo') {
    const vm = `${segnale.stimata ? 'about ' : ''}${segnale.vmGb}`
    return `${testa} DEV-ENV VM BELOW TARGET${chiTra}: ${vm} GB of ${segnale.obiettivoGb} · the dev-env update raises it${coda}`
  }
  if (segnale.tipo === 'opt-out-attivi') {
    const nomi = (segnale.nomi ?? []).map((n) => `\`${rigaSicura(n, 60)}\``).join(', ')
    return `${testa} DEV-ENV OPT-OUTS ON${chiTra}: ${nomi}${coda}`
  }
  if (segnale.tipo === 'lavoro-sul-mac') {
    // Una frase che si legge senza conoscere l'hook: quanti comandi sono passati sul Mac scavalcando
    // il blocco, e quanti altri l'hook ha fermato. Niente causa: quella che c'era («di solito il
    // container e' spento») era una frase fissa, non una misura.
    const { bloccati = 0, forzati = 0 } = segnale
    const fermati = bloccati ? `, ${bloccati} more stopped by the hook` : ''
    return `${testa} CLAUDE RAN REPO COMMANDS ON THE MAC INSTEAD OF THE CONTAINER${chiTra}: ${forzati === 1 ? 'once' : `${forzati} times`} in 24 hours past the hook${fermati} · check that the dev-env container answers on this Mac${coda}`
  }
  if (segnale.tipo === 'doctor-ko') {
    const n = segnale.quante === 1 ? 'one failed check' : `${segnale.quante} failed checks`
    const quali = segnale.falliti?.length ? ` · \`${rigaSicura(segnale.falliti.join(', '))}\`` : ''
    return `${testa} DEV-ENV DOCTOR FAILED${chiTra}: ${n}${quali}${coda}`
  }
  return `${testa} ${segnale.tipo}${coda}`
}

const quanteOre = (n) => (n === 1 ? 'one hour' : `${n} hours`)

// Dove porta il link in fondo al messaggio. Dal 07/10/2026 le due domande hanno due pagine: chi entra
// dove sta su Accessi (con un'ancora sulla voce giusta dell'elenco «da sistemare»), come sta un Mac sta
// sulla Flotta, gia' aperta sul pannello di QUELLA macchina. I link vecchi (`/accessi?vista=…`) restano
// validi: la pagina li rimanda da se', quindi i messaggi gia' nel canale non si rompono.
export function linkPagina(segnale, publicUrl) {
  if (segnale.tipo === 'scrittura') return `<${publicUrl}/accessi#scritture|Access>`
  if (segnale.tipo === 'ssh') return `<${publicUrl}/accessi#ssh|Access>`
  // I guasti nuovi hanno per bersaglio il dev-env intero e la macchina a parte; la versione che non ha
  // nessuno e' una notizia di flotta, senza macchina.
  const mac = segnale.tipo === 'guasto' ? segnale.macchina : segnale.bersaglio && segnale.bersaglio !== 'dev-env' ? segnale.bersaglio : null
  return `<${publicUrl}/flotta${mac ? `?mac=${encodeURIComponent(mac)}` : ''}|Fleet>`
}
