import { fromIni, fromTemporaryCredentials } from '@aws-sdk/credential-providers'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { ricordaCredenziali } from './credenziali.js'

// Opzioni client AWS SDK dal contesto: { region, profile, roleArn, externalId }.
//  - roleArn → AssumeRole: in cloud il task role assume un ruolo read-only cross-account
//    (pattern Datadog/Vanta; ExternalId contro il confused-deputy). Niente chiavi custodite.
//  - profile → credential file / SSO (uso locale).
//  - niente → catena di default (env / role del container).
// Un provider per account (per roleArn/profile), che RICORDA le credenziali: senza, ogni client creato (uno per
// check × servizio) fa la sua AssumeRole, e con molti servizi si arriva a centinaia per refresh = throttling (429).
// Ricordare il provider non bastava: è quello che faceva questa cache, e ogni client chiedeva lo stesso le sue
// (vedi credenziali.js).
const credCache = new Map()
function credentialsFor(aws) {
  if (aws.roleArn) {
    const k = `role:${aws.roleArn}|${aws.externalId ?? ''}`
    if (!credCache.has(k)) {
      credCache.set(
        k,
        ricordaCredenziali(fromTemporaryCredentials({
          params: { RoleArn: aws.roleArn, ExternalId: aws.externalId, RoleSessionName: 'dadaguard' },
        })),
      )
    }
    return credCache.get(k)
  }
  if (aws.profile) {
    const k = `profile:${aws.profile}`
    if (!credCache.has(k)) credCache.set(k, ricordaCredenziali(fromIni({ profile: aws.profile })))
    return credCache.get(k)
  }
  return undefined
}

// Riconosce gli errori di throttling AWS (429 / TooManyRequests / Throttling / "Rate exceeded"):
// quando i retry adattivi non bastano (es. burst di discovery su molti servizi), permette di mostrare
// un messaggio pulito invece dell'eccezione grezza dell'SDK.
export function isThrottle(err) {
  if (!err) return false
  const name = err.name || ''
  return (
    err.$metadata?.httpStatusCode === 429 ||
    name === 'TooManyRequestsException' ||
    name === 'ThrottlingException' ||
    name === 'Throttling' ||
    // `RequestLimitExceeded` è il nome che usa EC2, `SlowDown` quello di S3.
    /throttl|too\s*many\s*requests|rate exceeded|request\s*limit\s*exceeded|slow\s*down/i.test(`${name} ${err.message || ''}`)
  )
}

// Fallback EN leggibili: usati quando cleanAwsReason è chiamata senza `t` (endpoint che non propagano
// la lingua) — così l'utente vede comunque un messaggio pulito, mai la chiave i18n grezza.
const AWS_REASON_EN = {
  throttled: 'AWS rate limit, retry on refresh',
  denied: 'access denied (insufficient permissions)',
  notfound: 'resource not found',
  expired: 'credentials expired, log in again',
  timeout: 'timeout',
  error: 'AWS error',
}

function awsReasonKey(err) {
  if (isThrottle(err)) return 'throttled'
  const name = err?.name || ''
  if (/AccessDenied|Unauthorized|Forbidden/i.test(name)) return 'denied'
  if (/NotFound|NoSuchEntity|NoSuchKey|NoSuchBucket/i.test(name)) return 'notfound'
  if (/Expired(Token|Credentials)|CredentialsError|InvalidClientTokenId/i.test(name)) return 'expired'
  if (name === 'AbortError' || /Timeout/i.test(name)) return 'timeout'
  return null
}

// La richiesta non è arrivata ad AWS, o si è persa per strada: DNS, connessione rifiutata o caduta. Node lo dice nel
// `code`, mentre `name` è un generico `Error`. Sono i codici che riprova anche l'SDK.
const RETE = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN'])

// Il motivo in una parola, per chi lo deve contare o tradurre: throttled, denied, notfound, expired, timeout,
// network, error. `network` e la sessione SSO scaduta stanno qui e non in `awsReasonKey`: la dashboard mostra già il
// messaggio dell'errore, che per la sessione dice anche quale comando lanciare.
export function awsReason(err) {
  const noto = awsReasonKey(err)
  if (noto) return noto
  if (RETE.has(err?.code)) return 'network'
  return err?.name === 'CredentialsProviderError' && /expired/i.test(err.message ?? '') ? 'expired' : 'error'
}

// Lo stesso testo di `cleanAwsReason` per chi ha in mano solo il motivo: una lettura segnata nel registro non si porta
// dietro l'eccezione. `error` è il nome dell'errore, e serve quando il motivo da solo non dice niente.
export function awsReasonText({ reason, error = null }, t = (k) => k) {
  if (reason === 'network' || reason === 'error') return error ?? AWS_REASON_EN.error
  const tr = t('aws.' + reason)
  return tr === 'aws.' + reason ? (AWS_REASON_EN[reason] ?? reason) : tr
}

// Il nome con cui cercare l'errore. In un errore di rete è il codice (`ENOTFOUND`), non `Error`. Il `code` di una
// DOMException è un numero e non dice niente: lì resta il nome.
export function awsErrorName(err) {
  if (typeof err?.code === 'string' && ['network', 'timeout'].includes(awsReason(err))) return err.code
  return err?.name ?? 'Error'
}

// Può riuscire se si riprova: AWS ha rallentato, non ha risposto o si è rotta lei. Un permesso negato no.
export function isRetryable(err) {
  return ['throttled', 'timeout', 'network'].includes(awsReason(err)) || (err?.$metadata?.httpStatusCode ?? 0) >= 500
}

// "Non ti è permesso" (per scegliere una strada alternativa invece di arrendersi al check).
export function isDenied(err) {
  return awsReasonKey(err) === 'denied'
}

// Traduce un errore AWS in un messaggio pulito e azionabile per l'utente, invece dell'eccezione SDK
// grezza (es. "AccessDenied: User ... is not authorized to perform ..."). Con `t` localizza (it/en);
// senza `t` ripiega sui testi EN. `err.message` resta il fallback per gli errori non riconosciuti.
export function cleanAwsReason(err, t = (k) => k) {
  const k = awsReasonKey(err)
  if (!k) return err?.message || AWS_REASON_EN.error
  const tr = t('aws.' + k)
  return tr === 'aws.' + k ? AWS_REASON_EN[k] : tr // t identità/assente → EN leggibile, non la chiave
}

// ─── Traccia delle chiamate AWS (DADAGUARD_TRACE=1) ─────────────────────────────────────────────
// Contare quante chiamate partono e verso QUALE servizio AWS è l'unico modo di sapere dove va il
// tempo: due volte oggi ho stimato a occhio e mi sono sbagliato (le metriche CloudWatch sono già
// unite in batch da cw.js, il collo era altrove). Il conteggio si aggancia al livello più basso — il
// gestore HTTP — così vede TUTTE le chiamate, comprese le AssumeRole e i retry, senza dover
// strumentare un modulo alla volta.
// Spenta per default: costa un wrapper per richiesta e in produzione non serve.
const TRACE = process.env.DADAGUARD_TRACE === '1'
const traced = new Map() // host → { n, ms }

class TracingHandler extends NodeHttpHandler {
  async handle(request, options) {
    const host = String(request?.hostname ?? '?').split('.')[0] // "monitoring", "ecs", "cloudtrail"…
    const t0 = performance.now()
    try {
      return await super.handle(request, options)
    } finally {
      const cur = traced.get(host) ?? { n: 0, ms: 0 }
      cur.n += 1
      cur.ms += performance.now() - t0
      traced.set(host, cur)
    }
  }
}

export function traceReset() {
  traced.clear()
}

// Riepilogo ordinato dal servizio che costa più tempo. `null` se la traccia è spenta.
export function traceReport() {
  if (!TRACE) return null
  return Object.fromEntries(
    [...traced.entries()]
      .sort((a, b) => b[1].ms - a[1].ms)
      .map(([host, v]) => [host, { chiamate: v.n, ms: Math.round(v.ms) }]),
  )
}

// UN gestore HTTP per tutti i client, cioè un solo gruppo di connessioni. Un client nasce quasi per ogni lettura, e
// con un gestore suo ogni lettura rifaceva DNS, TCP e TLS: il tempo andava lì, e con molte letture insieme qualche
// connessione scadeva. I limiti restano quelli dell'SDK: 50 connessioni per host, e chi arriva dopo aspetta.
// Un client non va quindi chiuso con `destroy()`: chiuderebbe le connessioni di tutti.
const gestoreHttp = TRACE ? new TracingHandler() : new NodeHttpHandler()

export function clientOpts(aws = {}) {
  // Retry ADATTIVO: sotto throttling (429/TooManyRequests) l'SDK applica un rate-limit client-side e
  // ritenta con backoff, invece di far fallire subito. maxAttempts alzato (override: DADAGUARD_AWS_MAX_ATTEMPTS).
  const opts = {
    retryMode: 'adaptive',
    maxAttempts: Number(process.env.DADAGUARD_AWS_MAX_ATTEMPTS) || 6,
    requestHandler: gestoreHttp,
  }
  if (aws.region) opts.region = aws.region
  const creds = credentialsFor(aws)
  if (creds) opts.credentials = creds
  return opts
}
