// CHE COSA PROVA UNA VARIABILE D'AMBIENTE. Da qui passano gli archi `env`, cioè gran parte del grafo, e
// la prova dev'essere una prova: un arco inventato fa concludere il falso, uno mancante si vede.
//
// La prima versione spezzava ogni valore in parole e cercava i nomi dei servizi fra quelle. Bastava un
// commento dentro una configurazione YAML, o una parola comune usata come nome di un servizio, per creare
// una dipendenza, e da un arco falso ne passavano altri a catena. Le regole, in ordine:
//
//   1. INDIRIZZO. Un hostname, un ARN o un URL AWS che nomina la risorsa: è il modo in cui la si chiama.
//   2. VALORE INTERO. `JOBS_QUEUE=acme-jobs`: il nome è tutto il valore.
//   3. DENTRO UN ELENCO O UN PERCORSO. `ALLOWED=acme-jobs,acme-mail` può essere qualunque cosa (repo ammessi,
//      prefissi di chiavi): vale solo se il nome della variabile dice il tipo della risorsa (`QUEUES=…`).
//
// Una PAROLA COMUNE (`backend`, `orders`) non basta mai da sola: anche come valore intero vuole il tipo nel
// nome della variabile, e in un hostname conta solo se è il nome della macchina, non un pezzo qualunque.
// Un SERVIZIO ECS si raggiunge per indirizzo: il suo nome da solo lo scrive chi lo rilascia o lo osserva.
// L'eccezione è chi lo comanda via API (`run_task`, `update_service`), che ha bisogno di due dati insieme:
// `REPORT_CLUSTER` e `REPORT_TASK_FAMILY`. Lo stesso prefisso li lega, e il cluster deve essere quello vero.
//
// UN ARCO VUOL DIRE: se quello si ferma, questo ne soffre. Per questo restano fuori, anche se il nome c'è:
//   - chi SORVEGLIA. `FAMILY=<nome>` senza prefisso è la configurazione di un guardiano: agisce sul task, ma
//     senza quel task funziona lo stesso. E un JSON con cluster e nome di tanti servizi è un elenco di cose da
//     tenere d'occhio o da aggiornare, non di cose da cui si dipende: la coppia vale solo fra variabili vere
//   - chi legge i LOG di un altro (`LOG_GROUP=…`): il registro resta, anche a servizio fermo
//   - chi può CHIAMARE questo servizio (`CORS_ALLOWED_ORIGINS=…`, `ALLOWED_HOSTS=…`): l'arco andrebbe nell'altro
//     verso, e nemmeno quello è certo, perché un permesso non è un uso
//   - a chi SCRIVE: `posta@example.com` è un destinatario, non una macchina a cui ci si collega
// In un DOCUMENTO su più righe (la configurazione di un agente in una variabile sola) contano gli indirizzi,
// tolti i commenti: tutto il resto è prosa.
//
// Tutto puro: i valori entrano, si confrontano e non escono.

// Il nome della variabile dice di che risorsa si parla. Vale per il tipo, non per la risorsa.
const TIPO_NEL_NOME = {
  lambda: /function|lambda|(^|_)fn(_|$)/,
  sqs: /queue|sqs/,
  dynamodb: /table|dynamo/,
  s3: /bucket|s3/,
  kinesis: /stream|kinesis/,
  sns: /topic|sns/,
  sfn: /state_?machine|step_?function|sfn/,
  rds: /(^|_)db|database|rds|postgres|mysql|aurora/,
  elasticache: /redis|cache|valkey/,
  opensearch: /opensearch|elasticsearch|domain/,
  sagemaker: /sagemaker|endpoint/,
  bedrock: /model|bedrock|llm|profile/,
  apigateway: /api/,
  asg: /asg|scaling/,
  ec2: /instance|ec2/,
  eks: /eks|cluster/,
  cloudfront: /cloudfront|distribution|cdn/,
}
const SOLO_INDIRIZZO = new Set(['ecs', 'ecs-scheduled', 'alb'])

const parolaComune = (id) => /^[a-z]+$/.test(id)
const senzaCommenti = (v) => (v.includes('\n') ? v.replace(/(^|\s)#.*$/gm, '$1') : v)

// Toglie le email e lascia gli indirizzi con le credenziali davanti, che hanno anche loro una `@`:
// `postgres://u:p@db.acme.com`, `u:p@db.acme.com:5432`, `git@codice.acme.example:repo`. Un URL
// si salta intero, tranne i parametri dopo `?`. Fuori da un URL è un'email solo ciò che non ha un `utente:` prima né
// una porta o un percorso dopo.
const URL_O_EMAIL = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>,;?]*|(?<![\w.+-]|[^\s:]:)(?:mailto:)?[\w.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}(?![\w-]|\.[a-z0-9]|[:/])/g
const senzaEmail = (v) => (v.includes('@') ? v.replace(URL_O_EMAIL, (m) => (m.includes('://') ? m : ' ')) : v)
const CHI_CHIAMA = /(^|_)(cors|allow|allowed|trusted)_(\w+_)?(origins?|hosts?|domains?)(_|$)/

// Le variabili come coppie nome/valore, minuscole, senza commenti, email ed elenchi di chi può chiamare. Un oggetto JSON in una variabile vale
// come tante variabili, una per proprietà: `{"table":"orders"}` dice la stessa cosa di `TABLE=orders`.
// Accetta anche una stringa sola, `NOME=valore` o senza nome.
export function leggiEnv(env) {
  const [, nomeSolo = '', valoreSolo = env] = typeof env === 'string' ? (/^(\w+)=(.*)$/s.exec(env) ?? []) : []
  const voci = typeof env === 'string' ? [{ nome: nomeSolo, valore: valoreSolo }] : (env ?? [])
  const out = []
  const aggiungi = (nome, valore, json = false) => {
    const v = senzaEmail(senzaCommenti(String(valore ?? '')).toLowerCase())
    // `queueUrl` in un JSON e `QUEUE_URL` in una variabile sono lo stesso nome.
    const n = nome.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
    if (v.trim() && !CHI_CHIAMA.test(n)) out.push({ nome: n, valore: v, ...(json ? { json } : {}) })
  }
  const foglie = (nome, x) => {
    if (typeof x === 'string') aggiungi(nome, x, true)
    else if (Array.isArray(x)) aggiungi(nome, x.filter((y) => typeof y === 'string').join(','), true)
    if (Array.isArray(x)) for (const y of x) typeof y === 'object' && foglie(nome, y)
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) foglie(`${nome}_${k}`, y)
  }
  for (const { nome, valore } of voci) {
    const v = String(valore ?? '')
    if (/^\s*[{[]/.test(v)) {
      try {
        foglie(nome ?? '', JSON.parse(v))
        continue
      } catch {
        /* non è JSON: resta un valore qualunque */
      }
    }
    aggiungi(nome ?? '', v)
  }
  return out
}

// Il testo di tutte le variabili, per chi cerca hostname o endpoint e non gli serve il nome.
export const testoEnv = (env) => leggiEnv(env).map((x) => x.valore).join(' \n ')

const TLD = 'com|net|org|io|co|dev|cloud|app|ai|sh|xyz|tech|info|eu|it|de|fr|uk|us|internal|local|lan|aws'
const FQDN = new RegExp(`(?:[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?\\.)+(?:${TLD})(?![a-z0-9-])`, 'g')
const URL_ = /[a-z][a-z0-9+.-]*:\/\/([^\s"'<>,;]+)/g
// `host:porta` senza schema. Porte da quattro cifre, o 80 e 443: `acme-api:41` è un'immagine, non un indirizzo.
const HOST_PORTA = /(?<![\w./@:-])([a-z0-9][a-z0-9.-]*):(?:\d{4,5}|80|443)(?![\w.])/g
const DSN = /(?:^|[\s;])(?:host|hostname|server)\s*=\s*([a-z0-9][a-z0-9.-]*)/g
const ARN = /arn:aws[a-z-]*:[^"'\s,}\]]+/g
// Etichette che AWS mette davanti al nome: `master.<redis>.…`.
const DAVANTI = new Set(['master', 'replica', 'primary', 'reader', 'clustercfg'])
// Il dominio REGISTRABILE di un host: `api.acme.co.uk` è di `acme.co.uk`, non di `co.uk`, che è di nessuno. Un suffisso di
// due pezzi si riconosce dalla forma: un paese di due lettere preceduto da una di queste categorie. L'elenco completo
// (Public Suffix List) ha migliaia di voci e cambia ogni settimana: qui serve a dare un nodo a ogni fornitore, e una
// voce che manca dà il risultato di prima. Pura.
const CATEGORIE = new Set(['ac', 'co', 'com', 'edu', 'go', 'gob', 'gouv', 'gov', 'govt', 'ltd', 'mil', 'ne', 'net', 'nhs', 'or', 'org', 'plc', 'sch'])
export function dominio(host) {
  const pezzi = host.toLowerCase().split('.')
  const [categoria, paese] = pezzi.slice(-2)
  return pezzi.slice(pezzi.length > 2 && paese.length === 2 && CATEGORIE.has(categoria) ? -3 : -2).join('.')
}

// Un ARN e un host AWS dicono anche di che TIPO è la risorsa: `…:repository/backend` è un'immagine e
// `…:log-group:/ecs/backend` un registro, non il servizio che si chiama `backend`.
const TIPO_DA_ARN = {
  lambda: 'lambda', ecs: 'ecs', sqs: 'sqs', dynamodb: 'dynamodb', s3: 's3', kinesis: 'kinesis', sns: 'sns', states: 'sfn',
  rds: 'rds', elasticache: 'elasticache', es: 'opensearch', sagemaker: 'sagemaker', bedrock: 'bedrock', acm: 'acm',
  autoscaling: 'asg', ec2: 'ec2', eks: 'eks', cloudfront: 'cloudfront', elasticloadbalancing: 'alb', apigateway: 'apigateway',
}
const TIPO_DA_HOST = { s3: 's3', sqs: 'sqs', rds: 'rds', cache: 'elasticache', es: 'opensearch', aoss: 'opensearch' }
// Risorse che nessuno chiama col nome di una macchina: `http://worker:8080` non è la Lambda `worker`.
const SENZA_HOST = new Set(['lambda', 'sqs', 'dynamodb', 's3', 'kinesis', 'sns', 'sfn', 'bedrock', 'sagemaker', 'cloudfront', 'acm'])
const famiglia = (tipo) => (tipo === 'ecs-scheduled' ? 'ecs' : tipo)

// Gli indirizzi citati. Pura/testabile.
//   host       host completi e, fuori da AWS, le loro etichette
//   macchine   la prima etichetta degli host che possono essere nostri: una parola comune conta solo lì.
//              `backend.acme.internal` è il backend, `eu.backend.vendor.com` e `backend.vendor.com` no
//   perTipo    tipo di risorsa → nomi citati da un ARN o da un host AWS di quel tipo
export function indirizzi(valore, dominiPropri = new Set()) {
  const out = { host: new Set(), macchine: new Set(), perTipo: new Map() }
  const delTipo = (tipo, nomi) => {
    if (!tipo) return
    if (!out.perTipo.has(tipo)) out.perTipo.set(tipo, new Set())
    for (const n of nomi) if (n) out.perTipo.get(tipo).add(n)
  }
  const host = (h, percorso = []) => {
    const pulito = h.replace(/\.+$/, '')
    if (!pulito || /^[\d.]+$/.test(pulito)) return
    out.host.add(pulito)
    const etichette = pulito.split('.')
    const macchina = DAVANTI.has(etichette[0]) && etichette[1] ? etichette[1] : etichette[0]
    if (pulito.endsWith('.amazonaws.com')) {
      const servizio = etichette.find((e) => Object.hasOwn(TIPO_DA_HOST, e))
      // `s3.eu-west-1.amazonaws.com/acme-assets`: il nome è nel percorso, e la prima etichetta è AWS.
      delTipo(TIPO_DA_HOST[servizio], [...(macchina === servizio ? [] : [macchina]), ...percorso])
      return
    }
    for (const e of etichette) out.host.add(e)
    if (etichette.length === 1 || /\.(internal|local|lan)$/.test(pulito) || dominiPropri.has(dominio(pulito))) out.macchine.add(macchina)
  }

  for (const [arn] of valore.matchAll(ARN)) {
    delTipo(TIPO_DA_ARN[arn.split(':')[2]], [arn, ...arn.split(/[:/]/)])
  }
  const senzaArn = valore.replace(ARN, ' ')
  for (const m of senzaArn.matchAll(URL_)) {
    const [autorita, ...percorso] = m[1].split(/[/?#]/)
    const h = autorita.slice(autorita.lastIndexOf('@') + 1).replace(/:\d+$/, '')
    if (m[0].startsWith('s3://')) delTipo('s3', [h])
    else host(h, percorso)
  }
  // Fuori dagli URL, che possono avere host e porte anche nel percorso o nelle credenziali.
  const fuori = senzaArn.replace(URL_, ' ')
  for (const re of [HOST_PORTA, DSN]) for (const m of fuori.matchAll(re)) host(m[1])
  for (const m of fuori.matchAll(FQDN)) host(m[0])
  return out
}

// Chi viene comandato via API ECS: coppie di variabili con lo stesso prefisso, una per il cluster e una per il
// servizio o il task. Senza prefisso, o dentro un JSON, non è una coppia: vedi in testa. Pura/testabile.
const ultimo = (v) => v.trim().split('/').pop()
export const famigliaTask = (v) => ultimo(v).split(':')[0]
const RUMORE = new Set(['ecs', 'aws', 'name', 'arn', 'id'])
export function bersagliEcs(voci) {
  const cluster = new Map()
  const bersagli = []
  for (const { nome, valore, json } of voci) {
    if (json) continue
    const parole = nome.split(/[^a-z0-9]+/).filter((p) => p && !RUMORE.has(p))
    const senza = (...tolte) => parole.filter((p) => !tolte.includes(p)).join('_')
    if (parole.includes('cluster')) cluster.set(senza('cluster', 'service', 'task'), ultimo(valore))
    else if (parole.includes('service')) bersagli.push({ tipo: 'ecs', prefisso: senza('service', 'task'), nome: ultimo(valore) })
    else if (parole.includes('family') || (parole.includes('task') && parole.includes('definition'))) {
      bersagli.push({ tipo: 'ecs-scheduled', prefisso: senza('task', 'family', 'definition'), nome: famigliaTask(valore) })
    }
  }
  return bersagli.filter((b) => b.prefisso && cluster.has(b.prefisso)).map((b) => ({ ...b, cluster: cluster.get(b.prefisso) }))
}

// Le risorse citate per ARN, o per URL se sono code SQS, tutte in forma di ARN. Serve a ritrovare quelle che
// il grafo conosce solo come sorgente di una Lambda: la coda c'è, ma non è un servizio. Pura/testabile.
const URL_CODA = /https?:\/\/(?:sqs\.([a-z0-9-]+)|([a-z0-9-]+)\.queue)\.amazonaws\.com\/(\d{12})\/([\w.-]+)/g
export function arnCitati(env) {
  const out = new Set()
  for (const { valore } of leggiEnv(env)) {
    for (const [arn] of valore.matchAll(ARN)) out.add(arn)
    for (const [, a, b, conto, coda] of valore.matchAll(URL_CODA)) out.add(`arn:aws:sqs:${a ?? b}:${conto}:${coda}`)
  }
  return out
}

// Fra gli ARN citati, quelli di code, stream, tabelle e topic: sono l'indirizzo con cui li si usa. Come gli host, dicono
// chi usa una risorsa che nessuno monitora. Pura/testabile.
const SORGENTE = /^arn:aws[a-z-]*:(?:sqs|kinesis|dynamodb|sns):/
export const sorgentiCitate = (env) => [...arnCitati(env)].filter((a) => SORGENTE.test(a))

// I ruoli IAM che il servizio assume o passa ad altri: il loro ARN sta in una variabile. Con le maiuscole
// originali, a differenza di tutto il resto qui dentro: il nome di un ruolo le distingue. Pura/testabile.
const RUOLO = /arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=.@/-]+/g
export const ruoliCitati = (env) => [...new Set((env ?? []).flatMap(({ valore }) => senzaCommenti(String(valore ?? '')).match(RUOLO) ?? []))]

// Gli host AWS di database, cache, domini di ricerca e load balancer citati. Se nessuno di quelli monitorati ha
// quell'indirizzo, qui resta comunque scritto chi lo usa. Pura/testabile.
const HOST_RISORSA = /(?<![\w.-])[a-z0-9][a-z0-9.-]*\.(?:rds|cache|es|elb)\.amazonaws\.com(?![\w-])/g
export const hostCitati = (env) => [...new Set(leggiEnv(env).flatMap(({ valore }) => valore.match(HOST_RISORSA) ?? []))]

// Quali servizi sono citati. Ogni candidato ha `ids` (tutti gli identificativi) e, se si sanno, `type` e
// `nomi`: gli identificativi veri della risorsa, senza il nome che il servizio ha qui da noi, che nessuna
// configurazione è tenuta a conoscere. `ecs` = { cluster, nome } per i servizi e i task ECS.
export function servizioCitato(env, dominiPropri = new Set()) {
  const voci = leggiEnv(env)
  const comandati = bersagliEcs(voci)
  const letture = voci.map(({ nome, valore }) => {
    const documento = valore.trim().includes('\n')
    return {
      nome,
      documento,
      intero: valore.trim().replace(/^["']|["']$/g, ''),
      parole: documento ? new Set() : new Set(valore.split(/[\s,;:'"(){}[\]|=/@?&]+/).filter(Boolean)),
      ...indirizzi(valore, dominiPropri),
    }
  })
  const daIndirizzo = (v, id, type) => {
    const insiemi = type ? [v.perTipo.get(famiglia(type))] : [...v.perTipo.values()]
    if (insiemi.some((s) => s?.has(id))) return true
    return parolaComune(id) ? v.macchine.has(id) && !SENZA_HOST.has(type) : v.host.has(id)
  }
  return ({ ids, nomi = ids, type, ecs }) =>
    (ecs != null && comandati.some((b) => b.tipo === type && b.nome === ecs.nome && (!ecs.cluster || b.cluster === ecs.cluster))) ||
    letture.some((v) =>
      ids.some((id) => {
        if (daIndirizzo(v, id, type)) return true
        if (v.documento || SOLO_INDIRIZZO.has(type) || !nomi.includes(id)) return false
        const diceIlTipo = TIPO_NEL_NOME[type]?.test(v.nome) ?? false
        if (v.intero === id) return !parolaComune(id) || diceIlTipo
        return diceIlTipo && v.parole.has(id)
      }),
    )
}
