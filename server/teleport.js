// Superficie "Accessi" — chi entra dove, cosa si e' rotto, e chi ha il dev-env indietro.
//
// Perche' esiste: i dati ci sono gia' tutti e non li guarda nessuno. L'audit di Teleport registra ogni
// login con esito e motivo, ogni sessione verso un database e ogni tunnel AWS, col nome della persona;
// il dev-env manda una riga per avvio con la versione dell'immagine. Il 28/08/2026 il connector e'
// stato applicato nominando ruoli che sul cluster non esistevano: Teleport ha rifiutato l'INTERA login
// di chi passava da quelle mappature, il team e' rimasto fuori due ore, e la notizia e' arrivata come
// un messaggio in chat («non riesco a entrare, puo' essere GitHub?») mentre la riga con la causa era
// nel log dal primo tentativo.
//
// Read-only, come tutto il resto di Dadaguard: due `FilterLogEvents` e nessuna scrittura.
//
// ⚠️ Niente nomi nostri qui dentro: log group e account arrivano dalla config (`teleport:` in
// services.yaml o DADAGUARD_CONFIG). Senza quella sezione la superficie non esiste e la pagina lo dice.
import { CloudWatchLogsClient, FilterLogEventsCommand, StartQueryCommand, GetQueryResultsCommand } from '@aws-sdk/client-cloudwatch-logs'
import { clientOpts } from './runtime/awsClient.js'
import { annotaIdentita, fonteUtente, idMacchina } from './identitaMacchine.js'
import { bloccoLanciatore, creataEffettiva, processiPerApp, statoCopie } from '../shared/devEnv.js'

export const key = 'teleport'

const ORE_DEFAULT = 24
// Rete di sicurezza per i chiamanti che il tetto non lo passano: la decisione sta in `finestre.conf`.
// ⚠️ Non deve stare SOTTO il tetto piu' alto del catalogo, o sarebbe lui a decidere per un chiamante
// che ha chiesto di piu' (con 5000 qui e 10000 la' la riga del catalogo non valeva niente). 10000 e'
// anche il massimo che una StartQuery di Insights accetta, quindi e' un tetto e non una scelta.
const MAX_EVENTI = 10_000

// Le prime parole di una query dicono il mestiere: separare «ha guardato» da «ha scritto» e' la
// domanda vera su un database di produzione, e QUALE scrittura e' la seconda.
//
// ⚠️ Della query non esce il TESTO, mai: dentro a una `WHERE` ci sono i dati dei clienti, e questa
// pagina la guarda chi non ha (e non deve avere) accesso a quei dati. Quello che esce e' il verbo, e
// la parola dell'oggetto solo se sta nel vocabolario CHIUSO qui sotto: una parola scritta da chi ha
// fatto la query non puo' passare per una che non e' in elenco.
//
// I due insiemi sono separati perche' sono due notizie diverse, e il 02/09/2026 il canale le ha dette
// con la stessa riga: qualcuno ha rifatto una matview di reportistica (15 DDL, zero righe di clienti
// toccate) e quella riga era identica a quella che avrebbe avuto un `UPDATE` sui dati veri.
const VERBI_DATI = new Set(['insert', 'update', 'delete', 'truncate', 'merge'])
const VERBI_STRUTTURA = new Set(['create', 'alter', 'drop', 'grant', 'revoke'])
// Parole che stanno FRA il verbo e l'oggetto e non dicono niente: `create or replace view`.
const RIEMPITIVI = new Set(['or', 'replace', 'if', 'not', 'exists', 'unique', 'concurrently', 'global', 'local', 'recursive'])
// ⚠️ Una TEMPORANEA non e' una scrittura su produzione: vive nella sessione e sparisce alla
// disconnessione. Il 02/09/2026 il canale ha suonato per un `CREATE TEMP VIEW` fatto come
// `dev_readonly` sul reader, cioe' per una view di lavoro dentro a una lettura.
const TEMPORANEE = new Set(['temp', 'temporary'])
// La parola `temp` non e' l'unico modo di dire «temporanea»: un oggetto creato NELLO SCHEMA temporaneo
// lo e' altrettanto, e li' la parola non c'e'. `CREATE OR REPLACE FUNCTION pg_temp.count_estimate(...)`
// lo manda TablePlus da se' a ogni tabella aperta, per stimare i conteggi: vive nella sessione, sparisce
// alla disconnessione e non tocca la struttura. Il 15/09/2026 il canale ha contato otto di quelle come
// DDL su produzione e ha nominato chi non aveva cambiato niente, accanto a chi invece stava creando
// tabelle vere: un nome in piu' in una riga rossa costa la fiducia nella riga.
// Postgres lo scrive anche numerato (`pg_temp_3`), che e' il nome vero dello schema di quella sessione.
const SCHEMA_TEMPORANEO = /^pg_(?:temp|toast_temp)(?:_\d+)?$/
const OGGETTI = new Set([
  'view', 'table', 'index', 'materialized', 'schema', 'function', 'procedure', 'trigger', 'sequence',
  'policy', 'role', 'user', 'extension', 'type', 'database', 'publication', 'subscription',
])
// Dove punta una scrittura sui DATI: `insert into X`, `delete from X`, `truncate table X`. Queste
// parole si scavalcano per arrivare al nome della tabella.
const VERSO = new Set(['into', 'from', 'table', 'only'])
// Il nome esce solo se e' un identificatore NUDO, eventualmente qualificato con lo schema. Tutto il
// resto (virgolette, parentesi, un valore finito lì per un parse andato storto) non esce.
const NOME_NUDO = /^[a-z_][a-z0-9_$]{0,62}(\.[a-z_][a-z0-9_$]{0,62})?$/
// Un identificatore QUOTATO (`"import-programmati"`). In Postgres le doppie virgolette delimitano un
// NOME e non un valore, quindi quello che sta dentro e' un identificatore e non un dato del cliente:
// esce, ma solo se dentro ci sono i caratteri di un nome (niente spazi, niente punteggiatura).
// ⚠️ Senza, il tokenizer si fermava al trattino: `delete from "import-programmati"` diventava «su
// import», cioe' una tabella che non esiste, dentro a un allarme rosso di produzione. Un nome
// falso costa la fiducia nell'intera riga, e il 23/09/2026 e' uscito due volte in due giorni.
const DENTRO_QUOTE = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/
// Una PARTE di nome nudo: `tenders`, `public`. I nomi qualificati (`public.tenders`) si compongono
// unendo due parti col punto, e non si leggono piu' come un token solo: il punto e' un separatore, e
// trattarlo come un carattere del nome rende impossibile riconoscere `"public"."import-programmati"`,
// dove le parti sono quotate una per una.
const PARTE_NUDA = /^[a-z_][a-z0-9_$]{0,62}$/
// Le parole della query, col loro testo originale e con DOVE stanno. `p` e' la forma con cui si
// confrontano le parole chiave (minuscola), `grezzo` quella che si stampa, `inizio`/`fine` servono a
// sapere se due parole sono separate da un punto e quindi sono un nome solo.
// ⚠️ La parte quotata mangia QUALSIASI cosa stia fra le virgolette (`"[^"\n]*"`) e si valida dopo. Con
// un tetto dentro alla regex, un nome piu' lungo del tetto non veniva riconosciuto come quotato e si
// ricadeva sulla lettura nuda, che e' esattamente il troncone da cui si parte.
const TOKEN = /"[^"\n]*"|[A-Za-z_][A-Za-z0-9_$]*/g
function tokenizza(query) {
  const testo = String(query ?? '')
  const fuori = []
  for (const m of testo.matchAll(TOKEN)) {
    const grezzo = m[0]
    const quotata = grezzo.startsWith('"')
    fuori.push({
      grezzo,
      quotata,
      p: quotata ? grezzo : grezzo.toLowerCase(),
      dentro: quotata ? grezzo.slice(1, -1) : null,
      inizio: m.index,
      fine: m.index + grezzo.length,
      testo,
    })
  }
  return fuori
}
// Le parti del nome qualificato che comincia al token `i`: `public` e `tenders` in `public.tenders`,
// e lo stesso se una delle due (o tutte e due) e' quotata. Si uniscono solo se fra loro c'e' UN punto
// e nient'altro: uno spazio o una parentesi vogliono dire che sono due cose diverse.
function partiDelNome(t, i) {
  const parti = [t[i]]
  // Due sole: schema e nome. Un terzo livello in Postgres e' il database, che qui non si scrive mai.
  while (parti.length < 2) {
    const ultimo = parti[parti.length - 1]
    const dopo = t[parti.length + i]
    if (!dopo || dopo.inizio !== ultimo.fine + 1 || ultimo.testo[ultimo.fine] !== '.') break
    parti.push(dopo)
  }
  return parti
}
// Il nome di una parte, come si stampa, o `null` se non si puo' dire senza inventarlo. Un quotato che
// dentro ha un nome nudo minuscolo esce SENZA virgolette (`"tenders"` e `tenders` sono la stessa
// tabella per Postgres, e due scritture come due voci diverse farebbero annunciare due volte la
// stessa cosa); tutti gli altri quotati tengono le virgolette, perche' li' le maiuscole contano.
function parteStampabile(q) {
  if (!q.quotata) return PARTE_NUDA.test(q.p) ? q.p : null
  if (!DENTRO_QUOTE.test(q.dentro)) return null
  return PARTE_NUDA.test(q.dentro) ? q.dentro : q.grezzo
}
// Il nome che comincia al token `i`, gia' pronto da stampare, e se e' nello schema TEMPORANEO.
// ⚠️ `nome: null` vuol dire che il messaggio non dice su cosa: e' la risposta giusta. Stampare il
// pezzo che si e' riusciti a leggere manda a cercare un oggetto che non esiste.
function nomeStampabile(t, i) {
  const parti = partiDelNome(t, i)
  const testa = parti[0]
  const schema = testa.quotata ? testa.dentro : testa.p
  // Lo schema temporaneo vale anche scritto fra virgolette, ed e' la forma che manda qualche client.
  if (parti.length === 2 && SCHEMA_TEMPORANEO.test(String(schema).toLowerCase())) return { nome: null, temporaneo: true }
  if (parti.length === 1 && SCHEMA_TEMPORANEO.test(String(schema).toLowerCase())) return { nome: null, temporaneo: true }
  const pezzi = parti.map(parteStampabile)
  if (pezzi.some((x) => x === null)) return { nome: null, temporaneo: false }
  return { nome: pezzi.join('.'), temporaneo: false }
}
// Parole che stanno DOVE starebbe un nome e nome non sono. Senza questo elenco il messaggio direbbe
// «su on», che e' peggio del silenzio: sembra un nome vero e manda a cercare un oggetto che non esiste.
// ⚠️ `on` FERMA e non si scavalca: in `create index on t (...)` l'indice non ha nome e `t` e' la
// tabella, quindi scavalcando si stamperebbe una tabella sotto la parola «oggetto», che e' falso.
const NON_NOMI = new Set(['on', 'to', 'from', 'as', 'in', 'with', 'owner', 'set', 'rename', 'add', 'column', 'and', 'or', 'all', 'default', 'using'])
// Queste invece si SCAVALCANO: stanno fra la parola dell'oggetto e il suo nome senza dire niente
// (`alter table only tenders`, `drop table if exists x`).
const PRIMA_DEL_NOME = new Set(['only', 'if', 'not', 'exists'])

// Una versione VERA e' un digest. L'heartbeat manda anche la parola con cui dichiara di non sapere
// («sconosciuta», quando l'avvio non ha potuto leggere l'immagine), e sui dati veri del 31/08/2026 ce
// n'erano: contandola come versione diceva «cinque versioni in giro» su quattro versioni e una riga
// senza il dato. Si riconosce la FORMA e non la parola, perche' la parola la scrive un altro script.
const FORMA_DIGEST = /^(?:[a-z0-9]+:)?[A-Fa-f0-9]{12,}$/
const versioneNota = (v) => FORMA_DIGEST.test(String(v ?? '').trim())
// Cosa ha fatto una query, o `null` se non ha scritto (e una temporanea non ha scritto).
//
// Torna `{ tipo, etichetta, bersaglio }`: `tipo` divide i dati dei clienti dalla struttura,
// `etichetta` e' quello che si legge nel messaggio (`UPDATE`, `CREATE VIEW`, `ALTER INDEX`), e
// `bersaglio` e' il nome, che pero' vuol dire due cose diverse: per le scritture sui DATI e' la
// TABELLA (`insert into x`), per le DDL e' l'OGGETTO stesso (`create function public.foo`). In un
// `ALTER INDEX x RENAME TO y` la tabella non e' nominata affatto, quindi chi accumula tiene i due
// insiemi separati (`bersagli` e `oggettiStruttura`): confonderli direbbe una cosa falsa.
//
// ⚠️ Limite noto, e detto: un `WITH … UPDATE` (CTE che scrive) comincia per `with` e qui passa per una
// lettura. Riconoscerlo vuol dire leggere dentro alle parentesi, cioe' dentro al testo della query.
//
// ⚠️ Secondo limite, piu' importante: questo dice cosa e' stato MANDATO, non cosa il database ha
// accettato. L'audit di Teleport registra la query quando la inoltra, prima della risposta: sui dati
// veri (27.293 eventi `db.session.query` in sette giorni, codice `TDB02I`) il campo `success` e' `true`
// in tutti quanti, e un evento per la query fallita non esiste. Quindi uno statement rifiutato da
// Postgres conta come una scrittura, ed e' cosi' che `dev_readonly` e' finito fra chi scrive in
// produzione. Quello che si puo' dedurre senza indovinare sta in `rifiutata()` qui sotto.
function azione(query) {
  const t = tokenizza(query)
  const parole = t.map((x) => x.p)
  const verbo = t[0]?.quotata ? '' : (parole[0] ?? '')
  const dati = VERBI_DATI.has(verbo)
  if (!dati && !VERBI_STRUTTURA.has(verbo)) return null

  let oggetto = null
  let bersaglio = null
  for (let i = 1; i < Math.min(parole.length, 8); i++) {
    const p = parole[i]
    if (RIEMPITIVI.has(p)) continue
    if (TEMPORANEE.has(p)) return null
    if (dati) {
      if (VERSO.has(p)) continue
      const letto = nomeStampabile(t, i)
      if (letto.temporaneo) return null
      bersaglio = letto.nome
      break
    }
    if (!OGGETTI.has(p)) break
    const doppio = p === 'materialized' && parole[i + 1] === 'view'
    oggetto = doppio ? 'materialized view' : p
    // Il nome DELL'OGGETTO, che per una DDL sta subito dopo la parola dell'oggetto: `CREATE FUNCTION
    // public.foo`, `ALTER INDEX idx_x`, `DROP VIEW v`. Non e' la tabella (vedi sopra: in un `ALTER
    // INDEX x RENAME TO y` la tabella non e' nominata affatto), ed e' per questo che viaggia come
    // `oggetto` e non come `bersaglio`: chiamarlo tabella direbbe una cosa falsa.
    // ⚠️ Vale la stessa regola del resto: esce solo un identificatore NUDO, mai il testo della query.
    let j = i + (doppio ? 2 : 1)
    while (PRIMA_DEL_NOME.has(parole[j])) j++
    const candidato = parole[j]
    if (candidato && !NON_NOMI.has(candidato)) {
      const letto = nomeStampabile(t, j)
      if (letto.temporaneo) return null
      bersaglio = letto.nome
    }
    break
  }

  const etichetta = [verbo, oggetto].filter(Boolean).join(' ').toUpperCase()
  return { tipo: dati ? 'dati' : 'struttura', etichetta, bersaglio }
}

// Una scrittura che NON puo' essere andata a buon fine, e il perche' in due parole. `null` quando non
// lo sappiamo, che e' il caso normale: qui non si indovina, si deduce da due fatti.
//
//   · l'endpoint e' il `reader`: e' una replica fisica in sola lettura, e QUALSIASI scrittura ci muore
//     sopra con `cannot execute UPDATE in a read-only transaction`. Non e' un permesso, e' il nodo.
//     Succede per davvero, ed e' sempre la stessa causa: una connessione salvata nel client SQL che
//     punta alla porta di lettura mentre l'utente e' quello che scrive (visto il 27/08 e il 01/09/2026).
//   · l'utente di database e' dichiarato di sola lettura in config (`teleport.utentiSolaLettura`).
//     DICHIARATO, non dedotto dal nome: `dev_readonly` si chiama cosi' per convenzione nostra, e un
//     giorno qualcuno chiamera' `reporting` un utente che non scrive. Chi conosce il database lo
//     scrive in config; il codice non lo immagina.
//
// Una scrittura rifiutata non conta fra le scritture: non e' successo niente, e un allarme rosso su
// niente e' il modo piu' veloce per far ignorare gli allarmi rossi.
export function rifiutata(campi, solaLettura = new Set()) {
  if (campi.db_labels?.access === 'reader') return 'on the reader, which is read-only'
  if (campi.db_user && solaLettura.has(campi.db_user)) return `${campi.db_user} cannot write`
  return null
}

// Una riga di log JSON, o null se non e' JSON (il cluster scrive anche righe di testo).
function comeJson(messaggio) {
  const grezzo = String(messaggio ?? '').trim()
  if (!grezzo.startsWith('{')) return null
  try {
    return JSON.parse(grezzo)
  } catch {
    return null
  }
}

// Gli eventi che ci interessano, in UNA chiamata: `?a ?b` in un filter pattern e' un OR.
// Il tetto vale sia sul numero sia sul tempo: senza, un log group grosso si porta via il minuto.
// Gli stessi eventi, ma chiesti a INSIGHTS invece che a FilterLogEvents.
//
// Perche'. `FilterLogEvents` scorre il log group a pagine da 1 MB, IN SERIE: sulla pagina Accessi
// erano cinque o sei viaggi prima che comparisse qualcosa, ed e' la ragione per cui quella pagina
// «va, ma lentissima». Non e' una scoperta nuova in questo file: la stessa misura sta gia' venti
// righe sotto per `login()`, dove FilterLogEvents costava 2 minuti e 46 secondi e Insights pochi
// secondi, perche' la finestra la macina in parallelo.
//
// ⚠️ Torna a casa `@message` INTERO, come fa `login()`: il parser che sta sotto non cambia di una
// riga, e quindi non cambia nemmeno cosa la pagina mostra. Aggregare dentro Insights (contare per
// persona con `stats`) sarebbe piu' veloce ancora, ma vorrebbe dire riscrivere quel parser e con lui
// le regole su cosa e' una scrittura e cosa un tentativo: un'altra volta, e con le sue prove.
async function eventiInsights(aws, { logGroup, filtro, da, limite = MAX_EVENTI }) {
  const cw = new CloudWatchLogsClient(clientOpts(aws))
  const fine = Math.floor(Date.now() / 1000)
  const avvio = await cw.send(
    new StartQueryCommand({
      logGroupName: logGroup,
      startTime: Math.floor(da / 1000),
      endTime: fine,
      limit: limite,
      queryString: `${filtro} | fields @timestamp, @message | sort @timestamp desc | limit ${limite}`,
    }),
  )
  const queryId = avvio.queryId
  if (!queryId) return []
  let esito
  const scadenza = Date.now() + ATTESA_QUERY_MS
  let passo = PASSO_QUERY_MS
  do {
    await new Promise((r) => setTimeout(r, passo))
    passo = Math.min(passo * 2, PASSO_QUERY_MAX_MS)
    esito = await cw.send(new GetQueryResultsCommand({ queryId }))
  } while (['Scheduled', 'Running'].includes(esito.status) && Date.now() < scadenza)
  // Una query ancora in corso non e' un risultato vuoto: si alza, e chi chiama lo vede come errore
  // invece che come «non e' successo niente», che sulla pagina degli accessi e' una bugia pesante.
  if (esito.status !== 'Complete') throw new Error(`query non completata (${esito.status})`)
  return (esito.results ?? []).map((riga) => {
    const istante = riga.find((c) => c.field === '@timestamp')?.value
    return {
      // Insights rende `@timestamp` in UTC senza fuso: senza la `Z` viene letto come ora locale, e
      // ogni evento risulterebbe spostato di un paio d'ore. Stessa trappola gia' segnata in `login()`.
      timestamp: istante ? Date.parse(istante.replace(' ', 'T') + 'Z') : null,
      message: riga.find((c) => c.field === '@message')?.value,
    }
  })
}

async function eventi(aws, { logGroup, filterPattern, da, limite = MAX_EVENTI }) {
  const cw = new CloudWatchLogsClient(clientOpts(aws))
  const fuori = []
  let token
  do {
    const out = await cw.send(
      new FilterLogEventsCommand({
        logGroupName: logGroup,
        startTime: da,
        filterPattern,
        limit: Math.min(1000, limite - fuori.length),
        nextToken: token,
      }),
    )
    fuori.push(...(out.events ?? []))
    token = out.nextToken
  } while (token && fuori.length < limite)
  return fuori
}

// Chi ha provato a entrare, com'e' andata, e chi sta usando i database.
//
// ⚠️ Il motivo della login fallita si tiene per intero, e non si accorcia a «errore»: e' la differenza
// fra «una sessione scaduta» (normale) e «un ruolo che sul cluster non esiste» (tutto il team fuori).
export async function audit(aws, { logGroup, ore = ORE_DEFAULT, utentiSolaLettura = [], limite } = {}) {
  if (!logGroup) return null
  const da = Date.now() - ore * 3600_000
  const solaLettura = new Set(utentiSolaLettura)
  // `session.start` e `session.end` sono le sessioni SSH sulle macchine (nodi `mac-dev`): la parte che
  // risponde a «chi e' entrato sul computer di chi», che per un accesso del genere non e' un extra.
  // Il tetto arriva da `finestre.conf` attraverso chi chiama: MAX_EVENTI resta come rete di
  // sicurezza per i chiamanti che non lo passano (il watchdog), ma la decisione sta nel catalogo.
  const massimo = Number.isFinite(limite) ? limite : MAX_EVENTI
  const righe = await eventiInsights(aws, {
    logGroup,
    // Lo stesso insieme di eventi del vecchio `filterPattern`, scritto nella lingua di Insights.
    filtro:
      'filter @message like /user\\.login|db\\.session\\.start|db\\.session\\.query|session\\.start|session\\.end/',
    da,
    limite: massimo,
  })

  const persone = new Map()
  const chiave = (nome) => {
    if (!persone.has(nome)) {
      // `primaFallita`/`ultimaFallita`: i due istanti della raffica, non solo quante sono. Tre fallite
      // in due minuti sono un guasto in corso, tre in ventiquattro ore sono tre giornate diverse, e il
      // conteggio da solo le racconta identiche. Sono separati da `ultima`, che e' l'ultimo evento di
      // QUALSIASI tipo: una persona che dopo le fallite e' entrata ha `ultima` recente e la raffica
      // finita mezz'ora prima.
      persone.set(nome, { utente: nome, loginOk: 0, loginFallite: 0, motivo: null, primaFallita: null, ultimaFallita: null, sessioniDb: 0, sessioniDbNegate: 0, query: 0, scritture: 0, sessioniSsh: 0, ultima: null, teams: null, organizzazione: null, ultimoLoginOk: null })
    }
    return persone.get(nome)
  }
  // Per database: quante query, quante scritture, e QUANTE PERSONE. Un database toccato da una persona
  // sola e' una cosa; lo stesso numero fatto da sei persone e' un'altra.
  const database = new Map()
  const perDatabase = (servizio, nome) => {
    const k = `${servizio ?? '?'}/${nome ?? '?'}`
    if (!database.has(k))
      database.set(k, {
        servizio: servizio ?? '?',
        nome: nome ?? '?',
        query: 0,
        scritture: 0,
        // Le scritture divise per COSA hanno toccato: i dati dei clienti o la struttura. `scritture`
        // resta il totale, perche' e' la colonna su cui si ordina la tabella e il numero del
        // riepilogo, ma non e' quello che decide il colore di un messaggio.
        scrittureDati: 0,
        scrittureStruttura: 0,
        // Quali scritture, contate per etichetta (`ALTER INDEX` → 7): «+15 statement» non si traduce
        // in niente, «7 ALTER INDEX» sì. Ogni etichetta si porta dietro il suo `tipo`: senza, chi
        // compone il messaggio sa che c'e' stata una scrittura sui dati ma non sa QUALE delle
        // etichette lo era, e mostrando le due piu' numerose finiva per dire solo DDL sotto a un
        // titolo rosso. `bersagli` sono le tabelle, solo per i dati, e `oggettiStruttura` i nomi
        // degli oggetti creati o modificati dalle DDL: due insiemi e non uno, perche' una funzione
        // non e' una tabella e mostrarla come tale manderebbe a cercare la cosa sbagliata.
        azioni: new Map(),
        bersagli: new Set(),
        oggettiStruttura: new Set(),
        // Le scritture MANDATE e non andate a buon fine (vedi `rifiutata`), coi loro perche'. Stanno
        // fuori da `scritture`: contarle vorrebbe dire chiamare scrittura una cosa che non e'
        // successa. Restano perche' sono un'informazione loro: qualcuno sta lavorando dalla porta
        // sbagliata e non lo sa.
        tentate: 0,
        motiviTentate: new Set(),
        // Con che utente di database e da quale endpoint: e' la differenza fra chi era in lettura sul
        // reader e chi ha aperto il writer, cioe' la prima domanda che si fa chi legge il messaggio.
        //
        // ⚠️ Strutturata (`{ utente, endpoint }`) e non una frase gia' scritta: chi compone il
        // messaggio deve poter TOGLIERE quello che ha gia' detto. Con tre persone che scrivono col
        // proprio login la frase pronta diceva «da tizio, caio, sempronio (dev_caio su endpoint
        // ignoto, dev_tizio su endpoint ignoto, dev_readonly su endpoint ignoto)»: gli stessi nomi due
        // volte, e tre volte la parola che dice di non sapere.
        utentiDb: new Map(),
        persone: new Set(),
        scriventi: new Set(),
        // Quante scritture ha fatto CIASCUNO, divise per natura. Non e' un doppione di `scriventi`:
        // serve a dire nel messaggio i nomi di chi ha scritto DALL'ULTIMO messaggio, e con un insieme
        // di nomi quel conto non si puo' fare (chi c'era gia' ieri e scrive ancora oggi non risulta
        // mai «nuovo»). Il 23/09/2026 un `DELETE` fatto da una persona sola e' stato annunciato con
        // due nomi, perche' il secondo aveva scritto quindici ore prima ed era ancora nella finestra.
        // ⚠️ Divise per natura anche qui: con un insieme solo, la riga gialla delle DDL nominava chi
        // aveva toccato i soli dati, e viceversa.
        scriventiDati: new Map(),
        scriventiStruttura: new Map(),
        // L'istante dell'ultima scrittura su questo database: serve a chi annuncia, per dire una cosa
        // sola una volta invece di ripeterla a ogni giro per tutta la finestra. Diviso per NATURA,
        // perche' le due notizie viaggiano separate: senza, un `CREATE INDEX` farebbe ripartire anche
        // la riga rossa delle scritture sui dati, che non ha niente di nuovo da dire.
        ultimaScrittura: null,
        ultimaScritturaDati: null,
        ultimaScritturaStruttura: null,
        ambiente: null,
      })
    return database.get(k)
  }

  // I tentativi RIFIUTATI, per coppia persona + utente-di-database + database. Il conteggio da solo
  // dice che qualcuno ha sbattuto; il rimedio sta in QUESTA coppia. Il 01/09/2026 tre persone hanno
  // preso quattordici rifiuti in un giorno e nessuno dei tre aveva lo stesso problema: chi chiedeva
  // `dev_readwrite` al tunnel di sola lettura, chi il proprio nome dove l'utente e' uno solo, chi
  // `postgres` o `supabase_admin`, che quel tunnel non concede mai. Tre rimedi diversi dietro lo
  // stesso numero.
  const negati = new Map()
  const perNegato = (utente, dbUser, dbName, servizio) => {
    const k = [utente, dbUser ?? '?', dbName ?? '?', servizio ?? '?'].join('\u0000')
    if (!negati.has(k))
      negati.set(k, { utente, dbUser: dbUser ?? '?', nome: dbName ?? '?', servizio: servizio ?? '?', quante: 0, ultima: null })
    return negati.get(k)
  }

  // Quali database ha toccato ciascuno, non solo quante query ha fatto. Un numero da solo («124
  // query») non si traduce in niente: la domanda dopo e' sempre «su cosa?», e la risposta era in
  // un'altra tabella da incrociare a mano.
  const toccati = new Map()
  const perToccato = (utente, nome) => {
    if (!toccati.has(utente)) toccati.set(utente, new Map())
    const suoi = toccati.get(utente)
    if (!suoi.has(nome)) suoi.set(nome, { nome, query: 0, scritture: 0 })
    return suoi.get(nome)
  }

  // Sessioni SSH per MACCHINA: chi e' entrato, quante volte, e quando l'ultima. La chiave e' il nodo e
  // non la persona, perche' la domanda arriva sempre da quel verso: «chi e' stato sul mio Mac?».
  const macchine = new Map()
  const perMacchina = (nodo) => {
    const k = nodo ?? '?'
    if (!macchine.has(k))
      macchine.set(k, { macchina: k, sessioni: 0, chi: new Set(), ultima: null, iniziate: new Set(), finite: new Set() })
    return macchine.get(k)
  }

  // La TRACCIA per il grafico della pagina: un elemento per evento che conta, col suo istante. Si
  // binna in fondo (`andamentoAudit`), insieme al resto e nella stessa cache.
  const traccia = []
  for (const ev of righe) {
    const dati = comeJson(ev.message)
    const campi = dati?.fields ?? dati
    const tipo = campi?.event ?? dati?.event_type
    const utente = campi?.user ?? dati?.user
    if (!tipo || !utente) continue
    const segna = (cosa, extra = {}) => traccia.push({ quando: ev.timestamp, tipo: cosa, utente, ...extra })
    const p = chiave(utente)
    p.ultima = Math.max(p.ultima ?? 0, ev.timestamp ?? 0)
    if (tipo === 'user.login') {
      if (campi.success === false) {
        segna('login-fallita')
        p.loginFallite += 1
        const quando = ev.timestamp ?? 0
        p.primaFallita = p.primaFallita == null ? quando : Math.min(p.primaFallita, quando)
        p.ultimaFallita = Math.max(p.ultimaFallita ?? 0, quando)
        // L'ultimo motivo vince: durante un guasto la gente riprova, e la riga utile e' la piu' recente.
        // ⚠️ «L'ultimo» per TEMPO, non «l'ultimo letto»: `FilterLogEvents` ordina per stream, non fra
        // stream diversi, quindi senza il confronto sull'istante il motivo mostrato dipende da come sono
        // spezzati i log. E' lo stesso inciampo delle sessioni SSH aperte (piu' sotto), scoperto la' e
        // corretto qui prima che succedesse.
        const motivo = String(campi.error ?? '').split('\n').pop().trim()
        if (motivo && quando >= (p.motivoQuando ?? 0)) {
          p.motivo = motivo
          p.motivoQuando = quando
        }
      } else {
        segna('login')
        p.loginOk += 1
        const quando = ev.timestamp ?? 0
        p.ultimoLoginOk = Math.max(p.ultimoLoginOk ?? 0, quando)
        // I TEAM che il connector ha visto al login, dentro `attributes` come { organizzazione: [team] }.
        // E' la fonte viva di «di che team fa parte questa persona» senza un token GitHub, ed e' anche
        // quella giusta: i ruoli del certificato li decide esattamente questa lista, non l'organigramma.
        // ⚠️ Sono i team di cui e' membro DIRETTO: GitHub, all'endpoint che Teleport usa, non risale ai
        // team padre, ed e' il motivo per cui la scala dei ruoli ripete il baseline su ogni gradino.
        const org = campi.attributes && Object.keys(campi.attributes)[0]
        const teams = org ? campi.attributes[org] : null
        // L'ultimo login per TEMPO vince: se qualcuno e' entrato in un team stamattina, la lista di
        // stamattina e' quella vera, e `FilterLogEvents` non ordina fra stream diversi.
        if (Array.isArray(teams) && quando >= (p.teamsQuando ?? 0)) {
          p.teams = [...teams].sort()
          p.organizzazione = org
          p.teamsQuando = quando
        }
      }
    } else if (tipo === 'db.session.start') {
      // ⚠️ Un tentativo RIFIUTATO non e' una sessione, e sommarlo alle altre e' il modo in cui
      // sparisce: chi ha sbattuto contro un permesso finisce dentro il numero di chi e' entrato. Il
      // 01/09/2026 sette tentativi negati in un giorno, due persone, tre utenti di database diversi,
      // e questa pagina diceva soltanto «sessioni». Il motivo lo porta il log dal primo tentativo.
      if (campi.success === false) {
        segna('negato')
        p.sessioniDbNegate += 1
        const quando = ev.timestamp ?? 0
        const n = perNegato(utente, campi.db_user, campi.db_name, campi.db_service)
        n.quante += 1
        n.ultima = Math.max(n.ultima ?? 0, quando)
        // L'ultimo motivo per TEMPO, e nella stessa colonna delle login fallite: la domanda che
        // quella colonna risponde e' «perche' questa persona ha sbattuto», e un utente di database
        // che il ruolo non concede e' una risposta come «ruolo che non esiste». Il confronto sugli
        // istanti c'e' per la stessa ragione di la': `FilterLogEvents` ordina per stream, non fra
        // stream diversi, quindi senza di lui il motivo mostrato dipende da come sono spezzati i log.
        if (quando >= (p.motivoQuando ?? 0)) {
          p.motivo = String(campi.error ?? '').split('\n').pop().trim() || null
          p.motivoQuando = quando
        }
      } else {
        segna('db')
        p.sessioniDb += 1
      }
    } else if (tipo === 'session.start' || tipo === 'session.end') {
      // ⚠️ Il nodo si legge da `server_hostname`, non da `server_id`: il secondo e' un UUID, cioe'
      // esattamente il nome che non aiuta chi legge «chi e' entrato dove».
      const m = perMacchina(campi.server_hostname ?? campi.server_id)
      // ⚠️ Si appaiano gli ID di sessione, NON si conta piu' o meno uno. La prima stesura teneva un
      // contatore (`+1` allo start, `-1` all'end, con una guardia per non andare sotto zero) e il
      // 31/08/2026 la pagina ha detto «1 aperta adesso» su due sessioni entrambe chiuse: un contatore
      // dipende dall'ORDINE, e `FilterLogEvents` restituisce le righe ordinate per stream, non fra
      // stream diversi, quindi un `end` letto prima del suo `start` non decrementava (la guardia) e lo
      // `start` poi incrementava. Con gli insiemi l'ordine non conta.
      const sid = campi.sid ?? null
      if (tipo === 'session.start') {
        segna('ssh')
        m.sessioni += 1
        m.chi.add(utente)
        p.sessioniSsh += 1
        if (sid) m.iniziate.add(sid)
      } else if (sid) {
        m.finite.add(sid)
      }
      m.ultima = Math.max(m.ultima ?? 0, ev.timestamp ?? 0)
    } else if (tipo === 'db.session.query') {
      const d = perDatabase(campi.db_service, campi.db_name)
      segna('query')
      d.query += 1
      d.persone.add(utente)
      d.ambiente = d.ambiente ?? campi.db_labels?.env ?? null
      p.query += 1
      // Il nome con cui quel database si chiama in pagina: il `db_name` quando c'e', altrimenti il
      // servizio (Redis non manda `db_name`, e «?» non e' un nome).
      const suo = perToccato(utente, campi.db_name && campi.db_name !== '?' ? campi.db_name : (campi.db_service ?? '?'))
      suo.query += 1
      const fatta = azione(campi.db_query)
      const perche = fatta ? rifiutata(campi, solaLettura) : null
      if (fatta && perche) {
        d.tentate += 1
        d.motiviTentate.add(perche)
      } else if (fatta) {
        segna('scrittura', { prod: (campi.db_labels?.env ?? d.ambiente) === 'prod' })
        d.scritture += 1
        if (fatta.tipo === 'dati') {
          d.scrittureDati += 1
          d.ultimaScritturaDati = Math.max(d.ultimaScritturaDati ?? 0, ev.timestamp ?? 0)
        } else {
          d.scrittureStruttura += 1
          d.ultimaScritturaStruttura = Math.max(d.ultimaScritturaStruttura ?? 0, ev.timestamp ?? 0)
        }
        if (fatta.etichetta)
          d.azioni.set(fatta.etichetta, {
            tipo: fatta.tipo,
            quante: (d.azioni.get(fatta.etichetta)?.quante ?? 0) + 1,
          })
        if (fatta.bersaglio) (fatta.tipo === 'dati' ? d.bersagli : d.oggettiStruttura).add(fatta.bersaglio)
        // L'endpoint e' `null` quando il db service non porta la label `access`, e resta `null`: la
        // frase «su endpoint ignoto» occupava una riga per dire che non lo sappiamo.
        if (campi.db_user)
          d.utentiDb.set(`${campi.db_user}\u0000${campi.db_labels?.access ?? ''}`, {
            utente: campi.db_user,
            endpoint: campi.db_labels?.access ?? null,
          })
        d.scriventi.add(utente)
        const suoiPerNatura = fatta.tipo === 'dati' ? d.scriventiDati : d.scriventiStruttura
        suoiPerNatura.set(utente, (suoiPerNatura.get(utente) ?? 0) + 1)
        d.ultimaScrittura = Math.max(d.ultimaScrittura ?? 0, ev.timestamp ?? 0)
        p.scritture += 1
        suo.scritture += 1
      }
    }
  }

  // I rifiuti ordinati come si leggono: prima chi ha sbattuto di piu', poi il piu' recente.
  const rifiuti = [...negati.values()].sort((a, b) => b.quante - a.quante || (b.ultima ?? 0) - (a.ultima ?? 0))
  const rifiutiDi = new Map()
  for (const n of rifiuti) rifiutiDi.set(n.utente, [...(rifiutiDi.get(n.utente) ?? []), n])

  const elenco = [...persone.values()]
    // ⚠️ `negati` sta sulla riga della persona e non in una tabella a parte: la domanda arriva sempre
    // da quel verso («perche' questa persona non entra»), e una seconda tabella vorrebbe dire
    // incrociare due elenchi a mano proprio nel momento in cui si ha fretta.
    .map(({ motivoQuando, teamsQuando, ...p }) => ({
      ...p,
      negati: rifiutiDi.get(p.utente) ?? [],
      // I database toccati, dal piu' usato: e' il valore dietro al numero delle query.
      db: [...(toccati.get(p.utente)?.values() ?? [])].sort((a, b) => b.query - a.query),
    }))
    .sort((a, b) => (b.ultima ?? 0) - (a.ultima ?? 0))
  const db = [...database.values()]
    // `persone` resta il NUMERO (ci si ordina la colonna) e `chi` porta i nomi: un conteggio senza i
    // nomi obbliga ad aprire l'altra tabella per sapere di chi si sta parlando.
    // Le azioni escono ORDINATE per quante sono: chi legge il messaggio ne vede due, e devono essere
    // le due che contano, non le due che il log ha incontrato per prime.
    .map((d) => ({
      ...d,
      persone: d.persone.size,
      chi: [...d.persone].sort(),
      scriventi: [...d.scriventi],
      // `{ persona: quante }`, non un insieme: vedi il commento in `perDatabase`.
      scriventiDati: Object.fromEntries(d.scriventiDati),
      scriventiStruttura: Object.fromEntries(d.scriventiStruttura),
      azioni: [...d.azioni.entries()]
        .map(([etichetta, { quante, tipo }]) => ({ etichetta, quante, tipo }))
        .sort((a, b) => b.quante - a.quante || a.etichetta.localeCompare(b.etichetta)),
      bersagli: [...d.bersagli].sort(),
      oggettiStruttura: [...d.oggettiStruttura].sort(),
      motiviTentate: [...d.motiviTentate].sort(),
      utentiDb: [...d.utentiDb.values()].sort((a, b) => a.utente.localeCompare(b.utente)),
    }))
    .sort((a, b) => b.query - a.query)
  // Aperta = ha uno `start` e nessun `end` con lo STESSO id. Un `end` il cui `start` e' fuori dalla
  // finestra non conta come apertura (non sta in `iniziate`), e uno `start` senza `end` resta aperto,
  // che e' l'informazione giusta: qualcuno e' dentro adesso.
  const ssh = [...macchine.values()]
    .map(({ iniziate, finite, ...m }) => ({
      ...m,
      chi: [...m.chi],
      aperte: [...iniziate].filter((sid) => !finite.has(sid)).length,
    }))
    .sort((a, b) => (b.ultima ?? 0) - (a.ultima ?? 0))
  return {
    ore,
    persone: elenco,
    database: db,
    ssh,
    sessioniSsh: ssh.reduce((n, m) => n + m.sessioni, 0),
    sshAperte: ssh.reduce((n, m) => n + m.aperte, 0),
    loginFallite: elenco.reduce((n, p) => n + p.loginFallite, 0),
    query: elenco.reduce((n, p) => n + p.query, 0),
    scritture: elenco.reduce((n, p) => n + p.scritture, 0),
    sessioniDb: elenco.reduce((n, p) => n + p.sessioniDb, 0),
    // I rifiuti stanno a parte dal totale delle sessioni, non dentro: sono la domanda opposta.
    sessioniDbNegate: elenco.reduce((n, p) => n + p.sessioniDbNegate, 0),
    // Le coppie rifiutate di tutti, per chi guarda «cosa si e' rotto» prima di «a chi».
    negati: rifiuti,
    // ⚠️ Se si e' toccato il tetto, quelli sotto sono un CAMPIONE e non un totale: dirlo, perche' un
    // numero parziale spacciato per totale e' peggio di nessun numero.
    // ⚠️ Si confronta col tetto EFFETTIVO, non con MAX_EVENTI: da quando il tetto lo dichiara il
    // catalogo, confrontarlo con la costante direbbe «completo» su una risposta tagliata a 1500,
    // cioe' un dato parziale che si legge come completo.
    troncato: righe.length >= massimo,
    // Il motivo piu' frequente fra le fallite: e' la riga che risponde a «cosa sta succedendo adesso».
    motivoPiuComune: piuComune(elenco.filter((p) => p.motivo).map((p) => p.motivo)),
    // Gli stessi eventi nel tempo, per le tessere e il grafico della pagina.
    andamento: andamentoAudit(traccia, { adesso: Date.now(), ore, troncato: righe.length >= massimo }),
  }
}

// ── L'ANDAMENTO DELL'AUDIT, per il cruscotto della pagina Accessi (dal 07/10/2026) ────────────────
//
// I numeri della pagina (login fallite, scritture in produzione, SSH, accessi negati, persone) sono
// totali della finestra; qui gli stessi eventi si contano per FASCIA, cosi' la tessera dice se il
// numero e' di adesso o di tre ore fa, e il grafico mostra quando e' successo cosa.
//
// Le fasce sono tante quante si leggono in un grafico largo una colonna (fino a 36), e di una misura
// che si dice a voce: due minuti su un'ora, dieci su sei ore, un'ora su un giorno, sei su sette.
export const PASSI_ANDAMENTO = [60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000, 7_200_000, 10_800_000, 21_600_000, 43_200_000, 86_400_000]
export const FASCE_MAX = 36

export function passoAndamento(ore, max = FASCE_MAX) {
  const durata = Math.max(1, Number(ore) || ORE_DEFAULT) * 3_600_000
  return PASSI_ANDAMENTO.find((p) => durata / p <= max) ?? PASSI_ANDAMENTO.at(-1)
}

// `eventi`: [{ quando, tipo, utente, prod? }], con tipo fra `login-fallita`, `login`, `negato`, `db`,
// `ssh`, `scrittura`, `query`. Le serie che escono sono quelle che la pagina disegna:
//   · loginFallite, negati, ssh (sessioni iniziate), scritture e scrittureProd: conteggi per fascia;
//   · persone: quante persone DIVERSE hanno fatto qualcosa nella fascia (anche una login fallita).
// Una fascia senza eventi e' zero, perche' l'audit e' completo: lo zero qui e' un fatto. Tranne al
// tetto: Insights torna dalle righe piu' recenti, quindi mancano le PIU' VECCHIE, e le fasce prima del
// primo evento letto sono `null` («non lo so»), non zero.
export function andamentoAudit(eventi = [], { adesso = Date.now(), ore = ORE_DEFAULT, troncato = false, passoMs = null } = {}) {
  const passo = passoMs ?? passoAndamento(ore)
  const punti = Math.max(1, Math.ceil((Math.max(1, Number(ore) || ORE_DEFAULT) * 3_600_000) / passo))
  const inizio = Math.floor(adesso / passo) * passo - (punti - 1) * passo
  const zeri = () => Array(punti).fill(0)
  const serie = { loginFallite: zeri(), negati: zeri(), ssh: zeri(), scritture: zeri(), scrittureProd: zeri() }
  const persone = Array.from({ length: punti }, () => new Set())
  let primo = null
  for (const e of eventi) {
    if (!Number.isFinite(e?.quando)) continue
    const i = Math.floor((e.quando - inizio) / passo)
    if (i < 0 || i >= punti) continue
    primo = primo == null ? e.quando : Math.min(primo, e.quando)
    if (e.utente) persone[i].add(e.utente)
    if (e.tipo === 'login-fallita') serie.loginFallite[i] += 1
    else if (e.tipo === 'negato') serie.negati[i] += 1
    else if (e.tipo === 'ssh') serie.ssh[i] += 1
    else if (e.tipo === 'scrittura') {
      serie.scritture[i] += 1
      if (e.prod) serie.scrittureProd[i] += 1
    }
  }
  const fuori = { ...serie, persone: persone.map((x) => x.size) }
  if (troncato) {
    const k = primo == null ? punti : Math.floor((primo - inizio) / passo)
    for (const nome of Object.keys(fuori)) for (let i = 0; i < k; i++) fuori[nome][i] = null
  }
  return { inizio, passoMs: passo, punti, troncato: Boolean(troncato), ...fuori }
}

function piuComune(valori) {
  const conta = new Map()
  for (const v of valori) conta.set(v, (conta.get(v) ?? 0) + 1)
  let top = null
  for (const [v, n] of conta) if (!top || n > top.quante) top = { motivo: v, quante: n }
  return top
}


// Chi e' ENTRATO, quando, e con quali team GitHub. E' una lettura A PARTE da quella di `audit()`, e la
// differenza non e' estetica: `audit()` chiede login, sessioni e query in un colpo solo e si ferma a
// 5000 eventi, e su una settimana le sole query riempiono il tetto. Il campione che torna puo' non
// contenere NESSUNA login, ed e' quello che e' successo in produzione il 01/09/2026: la pagina Accessi
// mostrava nove persone e la mappa usciva vuota.
//
// ⚠️ E usa Logs Insights, non `FilterLogEvents`. Filtrare sette giorni di questo log group con
// `FilterLogEvents` vuol dire scorrerlo tutto a pagine da 1 MB: misurato, 2 minuti e 46 secondi, cioe'
// una richiesta che il browser abbandona prima. Insights la stessa finestra la macina in pochi secondi
// perche' la esegue in parallelo, e costa ~0,005 $/GB letto (~120 MB a giro, cioe' spiccioli, e in piu'
// il risultato sta in cache per dieci minuti).
//
// Ritorna `null` se il permesso manca: chi legge deve poter dire «non lo so» invece di «nessuno».
const ATTESA_QUERY_MS = 20_000
// Il passo del polling CRESCE: `GetQueryResults` risponde coi risultati PARZIALI accumulati fino a
// quel momento, quindi con un tetto di 10000 righe di `@message` intero un passo fisso da mezzo
// secondo scarica decine di volte quasi lo stesso megabyte, e il rischio e' sfondare `ATTESA_QUERY_MS`
// proprio durante la raffica che si voleva vedere (li' la lettura alza, `statoAccessi` la prende come
// errore, e il canale TACE nel momento peggiore). Il primo passo resta corto perche' la maggior parte
// delle query finisce subito.
const PASSO_QUERY_MS = 500
const PASSO_QUERY_MAX_MS = 3_000

export async function login(aws, { logGroup, ore = 168, limite = 1000 } = {}) {
  if (!logGroup) return null
  const cw = new CloudWatchLogsClient(clientOpts(aws))
  const fine = Math.floor(Date.now() / 1000)
  const inizio = fine - Math.round(ore * 3600)

  const avvio = await cw.send(
    new StartQueryCommand({
      logGroupName: logGroup,
      startTime: inizio,
      endTime: fine,
      limit: limite,
      // `filter` sul testo grezzo e non sui campi JSON: gli `attributes` sono un oggetto con dentro un
      // array, e Insights lo spacchetta in `attributes.Org.0`, `.1`, ... che a leggerlo dopo e' peggio.
      // Qui si riporta a casa il messaggio intero e lo si legge con lo stesso parser degli altri eventi.
      queryString: 'filter @message like "user.login" | fields @timestamp, @message | sort @timestamp desc | limit ' + limite,
    }),
  )
  const queryId = avvio.queryId
  if (!queryId) return null

  let esito
  const scadenza = Date.now() + ATTESA_QUERY_MS
  let passo = PASSO_QUERY_MS
  do {
    await new Promise((r) => setTimeout(r, passo))
    passo = Math.min(passo * 2, PASSO_QUERY_MAX_MS)
    esito = await cw.send(new GetQueryResultsCommand({ queryId }))
  } while (['Scheduled', 'Running'].includes(esito.status) && Date.now() < scadenza)

  // Una query ancora in corso non e' un risultato vuoto: chi chiama deve distinguerli.
  if (esito.status !== 'Complete') return { incompleta: esito.status, persone: [] }

  const persone = new Map()
  for (const riga of esito.results ?? []) {
    const messaggio = riga.find((c) => c.field === '@message')?.value
    const istante = riga.find((c) => c.field === '@timestamp')?.value
    const dati = comeJson(messaggio)
    const campi = dati?.fields ?? dati
    if ((campi?.event ?? dati?.event_type) !== 'user.login' || campi?.success === false) continue
    const utente = campi.user
    if (!utente) continue
    // Insights rende `@timestamp` in UTC senza fuso: senza la `Z` viene letto come ora locale.
    const quando = istante ? Date.parse(istante.replace(' ', 'T') + 'Z') : null
    const p = persone.get(utente) ?? { utente, loginOk: 0, teams: null, organizzazione: null, ultimoLoginOk: null }
    p.loginOk += 1
    // La query torna gia' dal piu' recente al piu' vecchio: i team li fissa la PRIMA riga che si vede
    // per quella persona, che e' il suo ultimo login, cioe' i team che aveva l'ultima volta che e'
    // entrata. Le righe piu' vecchie non li sovrascrivono.
    if (p.teams == null) {
      const org = campi.attributes && Object.keys(campi.attributes)[0]
      const teams = org ? campi.attributes[org] : null
      if (Array.isArray(teams)) {
        p.teams = [...teams].sort()
        p.organizzazione = org
      }
    }
    p.ultimoLoginOk = Math.max(p.ultimoLoginOk ?? 0, quando ?? 0) || null
    persone.set(utente, p)
  }

  return {
    ore,
    persone: [...persone.values()].sort((a, b) => (b.ultimoLoginOk ?? 0) - (a.ultimoLoginOk ?? 0)),
    // Al tetto il campione e' parziale, e su una mappa di accessi va detto: mancherebbe chi e' entrato
    // solo all'inizio della finestra.
    troncato: (esito.results ?? []).length >= limite,
    letti: esito.statistics?.recordsScanned ?? null,
  }
}

// L'ultima riga di heartbeat per MACCHINA: chi e' partito, con che versione dell'immagine, con che
// esito, e quanti tool gli mancano sul Mac.
//
// ⚠️ Per macchina e non per persona: la stessa persona ha il portatile e il container, e sono due
// stati diversi. Una versione vecchia su una sola delle due e' esattamente il caso che spiega meta'
// dei «a me non funziona».
// Le classi comparse nelle ultime 24 ore e mai prima, dentro alla finestra guardata.
export function classiNuove(guasti, ora = Date.now(), recenti = 86_400_000) {
  const prima = new Set()
  const dopo = new Map()
  for (const g of guasti) {
    if (!g.classe) continue
    if (ora - g.quando > recenti) prima.add(g.classe)
    else dopo.set(g.classe, g)
  }
  return [...dopo.entries()]
    .filter(([classe]) => !prima.has(classe))
    .map(([classe, g]) => ({ classe, passo: g.passo, macchina: g.macchina, utente: g.utente, primaRiga: g.primaRiga, quando: g.quando }))
    .sort((a, b) => b.quando - a.quando)
}

// Le macchine i cui ULTIMI DUE avvii sono finiti male. `degradato` non conta: quello e' un avvio
// riuscito con un pezzo spento, e metterlo qui vorrebbe dire chiamare "fermo" chi sta lavorando.
export function bloccate(avviiPerMacchina) {
  const fuori = []
  for (const [chiave, avvii] of avviiPerMacchina) {
    const ultimi = [...avvii].sort((a, b) => b.quando - a.quando).slice(0, 2)
    if (ultimi.length < 2) continue
    if (!ultimi.every((a) => a.esito === 'ko')) continue
    const [macchina, lato] = chiave.split('/')
    fuori.push({ macchina, lato, classe: ultimi[0].classe ?? null, dettaglio: ultimi[0].primaRiga ?? null, quando: ultimi[0].quando })
  }
  return fuori.sort((a, b) => b.quando - a.quando)
}

export async function heartbeat(aws, { logGroup, giorni = 7, immagineAttesa = null } = {}) {
  if (!logGroup) return null
  const da = Date.now() - giorni * 86_400_000
  const righe = await eventi(aws, { logGroup, filterPattern: '', da })

  const perMacchina = new Map()
  // I GUASTI, non solo l'ultimo esito per macchina: dal 10/09/2026 il dev-env manda anche `passo`,
  // `classe` e la prima riga ripulita quando un avvio non parte. Senza raccoglierli qui, la pagina
  // sa CHI e' rotto e non COSA si e' rotto, che era il difetto di partenza.
  const guasti = []
  // Gli avvii per macchina in ordine di tempo: servono a distinguere «e' inciampato una volta» da
  // «non parte piu'», che sono due notizie diverse e meritano colori diversi.
  const avviiPerMacchina = new Map()
  // Tutti i nomi visti per quella macchina, non solo quello dell'ultimo avvio: l'heartbeat manda
  // l'utente Teleport se c'e' una sessione e altrimenti quello di SISTEMA, quindi la stessa persona
  // compare con due nomi (visto il 31/08/2026 su due macchine su cinque: l'utente del cluster e quello
  // del portatile, che non si somigliano) e quale dei due finisce in tabella dipende
  // da com'e' andato l'ultimo avvio. La pagina sceglie quello che Teleport conosce.
  const nomiVisti = new Map()
  // L'IDENTITA' di ogni nome (dal 07/10/2026): prima e ultima riga, gli id del Mac e gli utenti con la
  // loro fonte. Serve alla pagina Flotta per riconoscere lo stesso Mac sotto due nomi
  // (server/identitaMacchine.js), e si raccoglie su TUTTE le righe, non sulla storia che ha un tetto.
  const identita = {}
  for (const ev of righe) {
    const r = comeJson(ev.message)
    if (!r?.macchina) continue
    annotaIdentita(identita, r, ev.timestamp ?? 0)
    const chiave = `${r.macchina}/${r.lato ?? '?'}`
    if (r.utente) {
      if (!nomiVisti.has(chiave)) nomiVisti.set(chiave, new Set())
      nomiVisti.get(chiave).add(r.utente)
    }
    if (r.classe) {
      guasti.push({
        classe: r.classe,
        passo: r.passo ?? null,
        macchina: r.macchina,
        utente: r.utente ?? null,
        // La riga arriva gia' ripulita dal dev-env (path, host, token, numeri lunghi): qui non si
        // ripulisce una seconda volta, si mostra. Se un giorno arrivasse sporca il posto da correggere
        // e' `pulisci_riga` nel heartbeat, non questa pagina.
        primaRiga: r.prima_riga ?? null,
        esito: r.esito ?? null,
        quando: ev.timestamp ?? 0,
      })
    }
    if (!avviiPerMacchina.has(chiave)) avviiPerMacchina.set(chiave, [])
    // ⚠️ La riga d'errore viaggia anche QUI, non solo nei `guasti`: la riga rossa di chi non parte
    // piu' porta la sola classe, e `porta-occupata` non dice QUALE porta, che e' l'unica cosa su cui
    // si puo' agire (visto il 16/09/2026: due avvii fermati da una porta di app, allarme muto).
    avviiPerMacchina.get(chiave).push({
      esito: r.esito ?? null,
      quando: ev.timestamp ?? 0,
      classe: r.classe ?? null,
      primaRiga: r.prima_riga ?? null,
      // Il resto della riga serve alla STORIA della macchina nella pagina Flotta (gli ultimi avvii con
      // esito e passo, e le immagini che si sono succedute): `bloccate()` non li guarda.
      lato: r.lato ?? null,
      passo: r.passo ?? null,
      immagine: r.immagine ?? null,
      creata: creataEffettiva(r) ?? null,
      fileCreata: r.file_creata ?? null,
      durata: r.durata != null ? Number(r.durata) : null,
      macchinaId: idMacchina(r),
    })

    const precedente = perMacchina.get(chiave)
    if (!precedente || (ev.timestamp ?? 0) > precedente.quando) {
      perMacchina.set(chiave, {
        macchina: r.macchina,
        lato: r.lato ?? null,
        utente: r.utente ?? null,
        // Dal 07/10/2026, facoltativi: l'id stabile del Mac e da dove viene `utente`.
        macchinaId: idMacchina(r),
        utenteDa: fonteUtente(r),
        immagine: r.immagine ?? null,
        // QUANDO e' stata costruita quell'immagine, se l'avvio l'ha mandata: e' il campo con cui
        // «indietro» diventa un ordine invece di una stima, perche' fra due digest diversi non si sa
        // quale sia il piu' nuovo mentre due date si confrontano.
        // ⚠️ La piu' vecchia fra container e file della root (`creataEffettiva`): il container da solo
        // si aggiorna con un `compose up`, i file solo con l'update del dev-env.
        creata: creataEffettiva(r) ?? null,
        fileCreata: r.file_creata ?? null,
        esito: r.esito ?? null,
        toolMancanti: Number(r.tool_mancanti ?? 0),
        // ⚠️ I NOMI dei tool che mancano, quando l'avvio li manda: «2» non dice cosa installare, e la
        // risposta non sta in nessun'altra pagina, va chiesta al proprietario del Mac. Li mandano solo
        // i dev-env aggiornati, quindi il numero resta la forma che regge sempre.
        toolMancantiNomi: Array.isArray(r.tool_mancanti_nomi) ? r.tool_mancanti_nomi : [],
        durata: r.durata != null ? Number(r.durata) : null,
        quando: ev.timestamp ?? 0,
      })
    }
  }

  const elenco = [...perMacchina.entries()]
    .map(([chiave, m]) => ({ ...m, utenti: [...(nomiVisti.get(chiave) ?? [])] }))
    .sort((a, b) => b.quando - a.quando)
  // Le versioni in giro: solo quelle DICHIARATE, perche' «sconosciuta» non e' una versione e contarla
  // gonfia il numero che la pagina mostra piu' grande di tutti.
  const versioni = new Map()
  for (const m of elenco) if (versioneNota(m.immagine)) versioni.set(m.immagine, (versioni.get(m.immagine) ?? 0) + 1)
  return {
    giorni,
    // La versione ATTESA, se la config la dice. Serve a rispondere alla domanda che il ripiego non puo'
    // porsi: se nessuno ha ancora aggiornato, «la piu' nuova che qualcuno ha visto» e' la vecchia, e la
    // pagina direbbe che vanno tutti bene. Senza questo campo resta il ripiego, dichiarato come tale.
    attesa: immagineAttesa,
    macchine: elenco,
    versioni: [...versioni.entries()].map(([immagine, quante]) => ({ immagine, quante })).sort((a, b) => b.quante - a.quante),
    conToolMancanti: elenco.filter((m) => m.toolMancanti > 0).length,
    // I guasti, dal piu' recente. La pagina li mostra e i segnali ci lavorano sopra.
    guasti: guasti.sort((a, b) => b.quando - a.quando),
    // Una classe MAI VISTA prima e' la notizia piu' preziosa qui dentro: e' un guasto che non sappiamo
    // ancora di avere. «Mai vista» si misura DENTRO la finestra (le classi comparse nelle ultime 24
    // ore contro quelle di prima): senza memoria fuori dalla finestra e' l'unica definizione onesta, e
    // il giorno in cui la finestra scorre oltre la prima apparizione la classe torna nuova una volta
    // sola. Meglio ridirla una volta che non dirla mai.
    classiNuove: classiNuove(guasti),
    // Chi non parte PIU': gli ultimi due avvii di quella macchina sono andati male tutti e due. Uno
    // solo non basta, ed e' la differenza fra «e' inciampato» e «e' fermo»: la porta occupata di un
    // minuto fa la libera lui, e un canale che parla al primo inciampo si spegne da solo.
    bloccate: bloccate(avviiPerMacchina),
    // Le macchine che non hanno dichiarato la versione: non sono indietro, sono senza il dato, e
    // vanno contate a parte invece di sparire dentro «versioni in giro».
    senzaVersione: elenco.filter((m) => !versioneNota(m.immagine)).length,
    // Gli ultimi avvii di ogni MACCHINA (host e container insieme), dal piu' recente: la pagina Flotta
    // ne fa la storia degli avvii e quella delle immagini. Un tetto per macchina, perche' il payload
    // e' lo stesso della pagina Accessi e sette giorni di avvii di chi riavvia spesso sono tanti.
    storia: storiaAvvii(avviiPerMacchina),
    // Per nome: prima e ultima riga, id del Mac, utenti con la fonte (vedi server/identitaMacchine.js).
    identita,
  }
}

export const AVVII_IN_STORIA = 12

// `{ macchina: [avvio, ...] }` dai gruppi `macchina/lato`: i due lati della stessa macchina sono una
// storia sola, perche' chi la guarda chiede «com'e' andato l'ultimo avvio sul Mac di X», non «sul lato».
export function storiaAvvii(avviiPerMacchina = new Map(), quanti = AVVII_IN_STORIA) {
  const perMacchina = new Map()
  for (const [chiave, avvii] of avviiPerMacchina) {
    const macchina = chiave.slice(0, chiave.lastIndexOf('/'))
    perMacchina.set(macchina, [...(perMacchina.get(macchina) ?? []), ...avvii])
  }
  return Object.fromEntries(
    [...perMacchina].map(([m, avvii]) => [m, [...avvii].sort((a, b) => b.quando - a.quando).slice(0, quanti)]),
  )
}

// ── La SALUTE delle macchine (dal 06/10/2026) ──────────────────────────────────────────────────────
//
// Ogni 15 minuti il dev-env manda una riga sul suo log group (`…/dev-env/salute`, separato dal
// heartbeat, che e' una riga per AVVIO): memoria e `oom_kill` della VM di Docker, container non sani,
// memoria per app, RAM e swap del Mac. Qui si riassume per macchina, e le domande sono due:
//   · la VM ha finito la memoria? `oom_kill` e' un contatore dal boot della VM, quindi la notizia e'
//     quanto e' SALITO nella finestra, non il suo valore. Se scende la VM e' ripartita: si riparte da lui.
//   · un container e' non sano da piu' di un giro? Uno solo e' un riavvio in corso, due di fila no.
//
// Puro, per le prove: prende gli eventi di CloudWatch (timestamp + message) e torna le macchine.
export function riassumiSalute(eventi = []) {
  const perMacchina = new Map()
  for (const ev of eventi) {
    const r = comeJson(ev.message)
    if (!r?.macchina || !r.salute) continue
    if (!perMacchina.has(r.macchina)) perMacchina.set(r.macchina, [])
    perMacchina.get(r.macchina).push({ quando: ev.timestamp ?? 0, utente: r.utente ?? null, s: r.salute })
  }
  const macchine = []
  for (const [macchina, righe] of perMacchina) {
    righe.sort((a, b) => a.quando - b.quando)
    let oomNuovi = 0
    let oomQuando = null
    // Le singole salite col loro istante: il messaggio diretto alla persona (notify/messaggiPersonali.js)
    // conta solo quelle dell'ultima ora, e il totale della finestra non lo sa dire.
    const oomSalite = []
    let prima = null
    for (const { quando, s } of righe) {
      const v = Number(s.vm?.oom_kill)
      if (!Number.isFinite(v)) continue
      if (prima != null) {
        const salito = v >= prima ? v - prima : v
        if (salito > 0) {
          oomNuovi += salito
          oomQuando = quando
          oomSalite.push({ quando, quante: salito })
        }
      }
      prima = v
    }
    const ultima = righe[righe.length - 1]
    const s = ultima.s
    // Da quando i container non sani lo sono di fila, contando all'indietro dall'ultima riga.
    let nonSaniGiri = 0
    let nonSaniDa = null
    for (let i = righe.length - 1; i >= 0; i--) {
      if (!(righe[i].s.container?.non_sani ?? []).length) break
      nonSaniGiri += 1
      nonSaniDa = righe[i].quando
    }
    const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null)
    // Lo swap del Mac SOPRA la sua RAM: da quando lo e' di fila, contando all'indietro dall'ultima riga.
    // `null` se l'ultima riga non lo e', o se non dice swap e RAM (un «non lo so» non e' un «si'»).
    let swapSopraRamDa = null
    for (let i = righe.length - 1; i >= 0; i--) {
      const swap = num(righe[i].s.mac?.swap_usata_mb)
      const ram = num(righe[i].s.mac?.ram_gb)
      if (swap == null || ram == null || !(swap > ram * 1024)) break
      swapSopraRamDa = righe[i].quando
    }
    macchine.push({
      macchina,
      utente: ultima.utente,
      quando: ultima.quando,
      righe: righe.length,
      vmMemGb: num(s.docker?.vm_mem_gb),
      vmMemImpostataGb: num(s.docker?.vm_mem_impostata_gb),
      memDisponibileGb: num(s.vm?.mem_disponibile_gb),
      oomTotale: num(s.vm?.oom_kill),
      oomNuovi,
      oomQuando,
      oomSalite,
      swapSopraRamDa,
      nonSani: s.container?.non_sani ?? [],
      nonSaniGiri,
      nonSaniDa,
      uccisiPerMemoria: s.container?.uccisi_per_memoria ?? [],
      ramMacGb: num(s.mac?.ram_gb),
      swapMacMb: num(s.mac?.swap_usata_mb),
      memoriaLiberaMacPct: num(s.mac?.memoria_libera_pct),
      appMb: s.app_mb ?? {},
      // Dal 08/10/2026: per servizio i processi e le categorie (`app`), e lo stato del lanciatore delle
      // app (servizi accesi, copie, reload). Facoltativi: un Mac vecchio non li manda, ed e' `null`.
      app: processiPerApp(s.app),
      copie: statoCopie(bloccoLanciatore(s)),
      // Quanto usa ogni container (`docker stats`): e' la ripartizione che risponde a «chi si e'
      // mangiato la VM?». Una riga senza il blocco lascia l'elenco vuoto, non una fila di zeri.
      contenitori: contenitoriDi(s.container?.uso),
      // Dal 07/10/2026: il motore di Docker, la memoria che la VM DOVREBBE avere, e come si usa il
      // dev-env. Tutti facoltativi: un campo che manca e' «non lo so», mai zero, e `null` lo dice.
      ...motoreDocker(s.docker),
      vmMemObiettivoGb: num(s.docker?.vm_mem_obiettivo_gb),
      vmCpu: num(s.docker?.vm_cpu),
      optOut: Array.isArray(s.uso?.opt_out) ? s.uso.opt_out.map(String) : null,
      doctor: doctorDi(s.uso?.doctor),
      ultimoUp: s.uso?.ultimo_up ?? null,
      ultimoUpdate: s.uso?.ultimo_update ?? null,
      comandiMac: comandiSulMac(righe),
    })
  }
  return macchine.sort((a, b) => b.quando - a.quando)
}

// `{ dev: { mem_mb, cpu_pct } }` → `[{ nome, memMb, cpuPct }]`, dal piu' pesante. I campi che mancano
// restano `null`.
export function contenitoriDi(uso) {
  if (!uso || typeof uso !== 'object') return []
  const n = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null)
  return Object.entries(uso)
    .map(([nome, u]) => ({ nome, memMb: n(u?.mem_mb), cpuPct: n(u?.cpu_pct) }))
    .sort((a, b) => (b.memMb ?? -1) - (a.memMb ?? -1) || a.nome.localeCompare(b.nome))
}

// Il MOTORE di Docker del Mac. Lo dice `docker.motore` dal 07/10/2026; prima c'era solo `desktop`, la
// riga che il demone dice di se', e da quella si deduce quel che si puo': «Docker Desktop …» e' Docker
// Desktop, «Docker Engine - Community» e' un engine nudo dentro a una VM, cioe' colima o OrbStack, e
// quale dei due non si sa. Per questo torna i CANDIDATI e non un nome: «non e' Docker Desktop» e' un
// fatto anche senza sapere quale dei due sia.
export function motoreDocker(docker = {}) {
  const dichiarato = docker?.motore ? String(docker.motore) : null
  if (dichiarato) return { motore: dichiarato, motoreCandidati: [dichiarato], desktop: docker?.desktop ?? null }
  const desktop = docker?.desktop ? String(docker.desktop) : null
  if (/^Docker Desktop/i.test(desktop ?? '')) return { motore: 'docker-desktop', motoreCandidati: ['docker-desktop'], desktop }
  if (/^Docker Engine/i.test(desktop ?? '')) return { motore: null, motoreCandidati: ['colima', 'orbstack'], desktop }
  return { motore: null, motoreCandidati: [], desktop }
}

// L'ultimo doctor del dev-env, come lo riporta la riga. Senza `quando` non c'e' modo di dire se e'
// lo stesso controllo della riga prima, quindi resta `null`: un KO senza data ripeterebbe l'allarme.
function doctorDi(d) {
  if (!d || typeof d !== 'object') return null
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : null)
  return {
    quando: d.quando ?? null,
    ok: n(d.ok),
    warn: n(d.warn),
    ko: n(d.ko),
    falliti: Array.isArray(d.falliti) ? d.falliti.map(String) : [],
  }
}

// I comandi dei repo che Claude ha provato a lanciare sul Mac invece che nel container. Ogni riga dice
// quanti dalla riga PRIMA, quindi si SOMMANO sulla finestra: `bloccati` li ha fermati l'hook,
// `forzati` sono passati con la variabile di fuga. `null` se nessuna riga porta i campi (dev-env vecchio).
function comandiSulMac(righe) {
  let bloccati = 0
  let forzati = 0
  let visto = false
  for (const { s } of righe) {
    const b = Number(s.uso?.bloccati_mac)
    const f = Number(s.uso?.sul_mac)
    if (Number.isFinite(b)) {
      bloccati += b
      visto = true
    }
    if (Number.isFinite(f)) {
      forzati += f
      visto = true
    }
  }
  return visto ? { bloccati, forzati } : null
}

// L'ultima riga di salute per macchina negli ultimi `giorni`, come `{ macchina: istante }`. Serve a
// una domanda sola: l'agent di QUELLA macchina ha mai parlato di recente? Una macchina che non ha mai
// mandato una riga ha un dev-env che l'agent non ce l'ha ancora, e non un agent rotto.
// Insights e non FilterLogEvents: sette giorni di righe sono ~700 a macchina, e qui serve un massimo.
export async function ultimeSalute(aws, { logGroup, giorni = 7 } = {}) {
  if (!logGroup) return null
  const cw = new CloudWatchLogsClient(clientOpts(aws))
  const fine = Math.floor(Date.now() / 1000)
  const avvio = await cw.send(
    new StartQueryCommand({
      logGroupName: logGroup,
      startTime: fine - giorni * 86_400,
      endTime: fine,
      queryString: 'filter ispresent(macchina) | stats max(@timestamp) as ultima by macchina | limit 1000',
    }),
  )
  if (!avvio.queryId) return null
  let esito
  const scadenza = Date.now() + ATTESA_QUERY_MS
  let passo = PASSO_QUERY_MS
  do {
    await new Promise((r) => setTimeout(r, passo))
    passo = Math.min(passo * 2, PASSO_QUERY_MAX_MS)
    esito = await cw.send(new GetQueryResultsCommand({ queryId: avvio.queryId }))
  } while (['Scheduled', 'Running'].includes(esito.status) && Date.now() < scadenza)
  if (esito.status !== 'Complete') throw new Error(`query non completata (${esito.status})`)
  return leggiUltime(esito.results ?? [])
}

// Le righe di `stats max(@timestamp) by macchina`. Insights rende il massimo come millisecondi o come
// data UTC senza fuso, secondo la versione: si leggono tutte e due, e la seconda con la `Z`.
export function leggiUltime(righe = []) {
  const fuori = {}
  for (const riga of righe) {
    const macchina = riga.find((c) => c.field === 'macchina')?.value
    const v = String(riga.find((c) => c.field === 'ultima')?.value ?? '')
    const t = /^\d+$/.test(v) ? Number(v) : Date.parse(v.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? '' : 'Z'))
    if (macchina && Number.isFinite(t)) fuori[macchina] = t
  }
  return fuori
}

export async function salute(aws, { logGroup, ore = ORE_DEFAULT, giorniUltime = 7 } = {}) {
  if (!logGroup) return null
  // Una riga ogni 15 minuti per macchina: in 24 ore sono ~100 a testa, ben sotto il tetto di `eventi`.
  // ⚠️ Le ultime righe dei sette giorni sono una lettura a parte e FACOLTATIVA: se non torna, l'allarme
  // sull'agent muto resta spento (`ultime: null`), e il resto della salute si vede lo stesso.
  const [righe, ultime] = await Promise.all([
    eventi(aws, { logGroup, filterPattern: '', da: Date.now() - ore * 3_600_000 }),
    ultimeSalute(aws, { logGroup, giorni: giorniUltime }).catch(() => null),
  ])
  const macchine = riassumiSalute(righe)
  return {
    ore,
    macchine,
    conOom: macchine.filter((m) => m.oomNuovi > 0).length,
    conNonSani: macchine.filter((m) => m.nonSani.length > 0).length,
    giorniUltime,
    ultime,
  }
}

// ── La SETTIMANA di salute, per la pagina Flotta (dal 07/10/2026) ─────────────────────────────────
//
// La pagina Flotta chiede tre cose alle stesse righe: lo stato delle ultime 24 ore (lo stesso di
// `salute()`), l'ultima riga di ogni macchina nei sette giorni (lo stesso di `ultimeSalute()`) e
// l'ANDAMENTO di sette giorni, cioe' se le cose stanno peggiorando. Erano tre letture, e qui e' una
// sola: sette giorni di righe da Insights, poi le tre risposte si ricavano in memoria.
//
// ⚠️ L'andamento si BINNA qui e non nel browser: una riga ogni 15 minuti per sette giorni sono ~670
// righe a macchina, e al browser servono quattro numeri per ora. Il binning e' quello che rende la
// risposta piccola, e il criterio di ogni serie e' il caso PEGGIORE dell'ora (il minimo della memoria
// libera, il massimo dello swap): una linea fatta di medie nasconde proprio il picco che si cerca.
export const PASSO_SERIE_MS = 3_600_000

const numero = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null)
const arrotonda = (x, cifre = 1) => (x == null ? null : Math.round(x * 10 ** cifre) / 10 ** cifre)

// Il carico dei container: la somma dei `cpu_pct` di `container.uso`, come la manda `docker stats`
// (100 = un core pieno). `null` quando la riga non porta il blocco, che non e' «carico zero».
export function caricoContainer(s) {
  const uso = s?.container?.uso
  if (!uso || typeof uso !== 'object') return null
  let somma = null
  for (const c of Object.values(uso)) {
    const v = numero(c?.cpu_pct)
    if (v != null) somma = (somma ?? 0) + v
  }
  return somma
}

// Le serie per macchina, un punto per ora da `inizio` ad `adesso`. Un'ora senza righe resta `null`:
// e' un Mac spento o chiuso, e disegnarla come zero direbbe «memoria finita» o «nessun carico».
//   · mem: la memoria disponibile della VM, il MINIMO dell'ora (GB)
//   · oom: i processi uccisi per memoria NATI nell'ora, con la stessa regola di `riassumiSalute`
//     (il contatore e' dal boot della VM: conta quanto sale, e se scende la VM e' ripartita)
//   · swap: lo swap del Mac, il MASSIMO dell'ora (GB)
//   · cpu: il carico dei container, il MASSIMO dell'ora (percento, 100 = un core)
export function binnaSalute(eventi = [], { adesso = Date.now(), giorni = 7, passoMs = PASSO_SERIE_MS } = {}) {
  const punti = Math.ceil((giorni * 86_400_000) / passoMs)
  const inizio = Math.floor(adesso / passoMs) * passoMs - (punti - 1) * passoMs
  const perMacchina = new Map()
  for (const ev of eventi) {
    const r = comeJson(ev.message)
    if (!r?.macchina || !r.salute || !Number.isFinite(ev.timestamp)) continue
    if (!perMacchina.has(r.macchina)) perMacchina.set(r.macchina, [])
    perMacchina.get(r.macchina).push({ quando: ev.timestamp, s: r.salute })
  }
  const serie = {}
  for (const [macchina, righe] of perMacchina) {
    righe.sort((a, b) => a.quando - b.quando)
    const vuota = () => Array(punti).fill(null)
    const mem = vuota()
    const oom = vuota()
    const swap = vuota()
    const cpu = vuota()
    let prima = null
    const peggiore = (arr, i, v, verso) => {
      if (v == null) return
      arr[i] = arr[i] == null ? v : verso === 'min' ? Math.min(arr[i], v) : Math.max(arr[i], v)
    }
    for (const { quando, s } of righe) {
      const i = Math.floor((quando - inizio) / passoMs)
      const kill = numero(s.vm?.oom_kill)
      // Il contatore va seguito anche FUORI dalla finestra (righe piu' vecchie del primo punto), o il
      // primo valore dentro la finestra si conterebbe come una salita.
      if (kill != null) {
        const salito = prima == null ? 0 : kill >= prima ? kill - prima : kill
        if (i >= 0 && i < punti) oom[i] = (oom[i] ?? 0) + salito
        prima = kill
      }
      if (i < 0 || i >= punti) continue
      peggiore(mem, i, numero(s.vm?.mem_disponibile_gb), 'min')
      const swapMb = numero(s.mac?.swap_usata_mb)
      peggiore(swap, i, swapMb == null ? null : swapMb / 1024, 'max')
      peggiore(cpu, i, caricoContainer(s), 'max')
    }
    serie[macchina] = {
      mem: mem.map((v) => arrotonda(v)),
      oom,
      swap: swap.map((v) => arrotonda(v)),
      cpu: cpu.map((v) => arrotonda(v, 0)),
    }
  }
  return { inizio, passoMs, punti, macchine: serie }
}

// Le tre risposte della settimana dalle stesse righe. Puro, per le prove: `eventi` e' quello che
// torna da Insights (timestamp + message), `troncato` se la lettura ha toccato il tetto.
//   · `macchine`, `conOom`, `conNonSani`: le ultime `ore`, con la regola di `salute()`;
//   · `ultime`: l'ultima riga di ogni macchina nei `giorni`, la forma di `ultimeSalute()`;
//   · `serie`: l'andamento binnato (vedi `binnaSalute`).
export function settimanaDiSalute(eventi = [], { adesso = Date.now(), ore = ORE_DEFAULT, giorni = 7, passoMs = PASSO_SERIE_MS, troncato = false } = {}) {
  const da = adesso - ore * 3_600_000
  const recenti = eventi.filter((e) => (e.timestamp ?? 0) >= da)
  const macchine = riassumiSalute(recenti)
  const ultime = {}
  const identita = {}
  for (const ev of eventi) {
    const r = comeJson(ev.message)
    if (!r?.macchina || !Number.isFinite(ev.timestamp)) continue
    if (!(ultime[r.macchina] >= ev.timestamp)) ultime[r.macchina] = ev.timestamp
    annotaIdentita(identita, r, ev.timestamp)
  }
  return {
    ore,
    macchine,
    conOom: macchine.filter((m) => m.oomNuovi > 0).length,
    conNonSani: macchine.filter((m) => m.nonSani.length > 0).length,
    giorniUltime: giorni,
    ultime,
    serie: binnaSalute(eventi, { adesso, giorni, passoMs }),
    // Per nome, sui sette giorni: la stessa forma dell'heartbeat (server/identitaMacchine.js).
    identita,
    // ⚠️ Al tetto mancano le righe PIU' VECCHIE (Insights torna dalle piu' recenti): le 24 ore restano
    // intere, l'andamento no, e la pagina lo deve dire invece di disegnare una settimana corta.
    troncato,
  }
}

export async function saluteSettimana(aws, { logGroup, giorni = 7, ore = ORE_DEFAULT, limite = MAX_EVENTI } = {}) {
  if (!logGroup) return null
  const adesso = Date.now()
  const righe = await eventiInsights(aws, {
    logGroup,
    filtro: 'filter ispresent(macchina)',
    da: adesso - giorni * 86_400_000,
    limite,
  })
  return settimanaDiSalute(righe, { adesso, ore, giorni, troncato: righe.length >= limite })
}
