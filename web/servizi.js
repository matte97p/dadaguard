// Le regole della pagina Servizi e del pannello del servizio, separate dai componenti perche' sono
// quelle che decidono cosa si legge (la frase di una riga, quali controlli, quali link) e vanno
// provate senza un browser. Tutto tollerante: i campi nuovi del server (dettaglio, comando, altrove,
// slo, budgetErrore, team, slack, runbook) possono mancare, e allora si ricade su quello che c'e'.
import { livelloServizio } from './adattatori.js'
import { asList, matchesAny, corrispondeNome } from './filters.js'
import { countByStatus } from './format.js'
import { displayName } from './serviceName.js'

// I controlli, nell'ordine in cui si leggono: prima se risponde, poi se gira il codice giusto, poi
// come gira, poi quello che sta intorno. Le chiavi sono quelle di `checks` del server.
export const CONTROLLI = ['liveness', 'version', 'runtime', 'secrets', 'drift', 'security', 'alarms', 'backups']

// Livello di un singolo controllo: lo manda il server (`livello`, server/meta/stato.js). Senza,
// il controllo non e' stato letto e resta grigio, non diventa verde.
export const livelloControllo = (c) => livelloServizio({ livello: c?.livello })

export function controlliDi(s) {
  const ch = s?.checks ?? {}
  return CONTROLLI.filter((k) => ch[k]).map((k) => ({
    chiave: k,
    livello: livelloControllo(ch[k]),
    testo: ch[k].summary ?? ch[k].reason ?? null,
    check: ch[k],
  }))
}

// La frase «cosa succede» di una riga. Vince il `dettaglio` del server; poi il controllo colpevole
// (`cause`), che e' quello che ha reso rossa la riga; poi l'esecuzione, che su un servizio sano dice
// comunque qualcosa di utile (istanze, chiamate). Mai una frase inventata.
export function cosaSuccede(s) {
  if (typeof s?.dettaglio === 'string' && s.dettaglio) return s.dettaglio
  const causa = s?.cause ? s.checks?.[s.cause] : null
  const c = causa ?? s?.checks?.runtime ?? s?.checks?.liveness ?? null
  return c?.summary ?? c?.reason ?? null
}

// «Con problemi» = rosso o arancio, la stessa regola del verdetto in cima e dei badge del menu. Prima
// il filtro guardava `overall` (giu' e degradato) e il chip il livello: un servizio su con un drift
// arancio era «con problemi» per uno e non per l'altro.
const eProblema = (l) => l === 'crit' || l === 'warn'
export const conProblemi = (s) => eProblema(livelloServizio(s))

// Il filtro della flotta, tutto insieme: ambiente, tendine, ricerca, problemi. `conStato: false`
// lascia fuori stato e «con problemi», ed e' la lista su cui si contano i chip: i numeri dicono
// cosa compare premendoli, e premuto «Giu'» gli altri chip continuano a dire quanti ce ne sono,
// invece di scendere a zero e togliere la strada per tornare indietro.
//
// La ricerca guarda anche il TIPO: «bedrock» nel campo deve trovare i modelli, che si chiamano
// «Claude Sonnet 4.5» e non contengono la parola. E' la domanda che ha fatto nascere questo codice.
//
// `livelloDi`: come si giudica un servizio, se non bastano i suoi controlli (livelloConCaso).
export function passaFiltri(s, f = {}, { conStato = true, livelloDi = livelloServizio } = {}) {
  const cron = Boolean(s?.checks?.runtime?.schedule)
  const schedule = f.scheduleFilter ?? 'all'
  const managed = f.managedFilter ?? 'all'
  return (
    matchesAny(s?.account?.key ?? '__none__', f.accountFilter) &&
    matchesAny(s?.region, f.regionFilter) &&
    matchesAny(s?.type, f.typeFilter) &&
    (!conStato || matchesAny(s?.overall, f.statusFilter)) &&
    (schedule === 'all' || (schedule === 'cron') === cron) &&
    (managed === 'all' || (managed === 'managed' ? s?.managed === true : s?.managed === false)) &&
    corrispondeNome(f.nameQuery, s?.name, displayName(s), s?.type) &&
    (!conStato || !f.problemsOnly || eProblema(livelloDi(s)))
  )
}

// Opzioni delle tendine, dai servizi che ci sono: un tipo che la flotta non ha non si offre, perche'
// sceglierlo darebbe una pagina vuota senza dire perche'. L'etichetta tradotta se c'e', la chiave se no.
const etichetta = (t, k, grezzo) => {
  const v = t(k)
  return v === k ? grezzo : v
}
export function opzioniTipo(servizi = [], t = (k) => k) {
  return [...new Set(servizi.map((s) => s?.type).filter(Boolean))]
    .map((ty) => ({ value: ty, label: etichetta(t, `type.${ty}`, ty) }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
export function opzioniStato(servizi = [], t = (k) => k) {
  return countByStatus(servizi).map(({ status }) => ({ value: status, label: etichetta(t, `svc.stato.${status}`, status) }))
}

// «Terraform» si offre solo se qualche servizio dice se e' gestito: il dato nasce dalla scoperta con lo state, e una
// flotta che non l'ha mai letto avrebbe due pillole che svuotano sempre la lista.
export function opzioniTerraform(servizi = []) {
  const visti = new Set(servizi.map((s) => s?.managed))
  return [visti.has(true) && 'managed', visti.has(false) && 'unmanaged'].filter(Boolean)
}

// Quanti filtri sono scelti: e' il numero sul bottone «Filtri», che li tiene chiusi. Senza, un filtro scelto ieri
// resta acceso sotto un bottone chiuso e la lista sembra corta per nessun motivo. «Solo problemi» sta li' dentro,
// quindi conta; la ricerca no, perche' si vede sempre.
export function quanteTendine(f = {}) {
  return (
    [f.typeFilter, f.statusFilter, f.accountFilter, f.regionFilter].filter((l) => asList(l).length > 0).length +
    ((f.scheduleFilter ?? 'all') !== 'all' ? 1 : 0) +
    ((f.managedFilter ?? 'all') !== 'all' ? 1 : 0) +
    (f.problemsOnly ? 1 : 0)
  )
}

// «Apri altrove»: i link che il server ha gia' composto e filtrato (`altrove`), poi quelli vecchi
// per nome (`links`), poi l'indirizzo pubblico del servizio. Doppioni tolti per url: lo stesso
// posto con due nomi e' rumore.
export function linkAltrove(s, t = (k) => k) {
  const out = []
  for (const a of Array.isArray(s?.altrove) ? s.altrove : []) {
    if (!a?.url) continue
    const k = `svc.altrove.${a.chiave}`
    const label = t(k)
    out.push({
      label: label === k ? a.chiave : label,
      href: a.url,
      nota: a.filtro ?? null,
    })
  }
  for (const [label, url] of Object.entries(s?.links ?? {})) if (url) out.push({ label, href: url, nota: null })
  if (s?.url)
    out.push({
      label: t('svc.altrove.servizio'),
      href: s.url,
      nota: s.url.replace(/^https?:\/\//, ''),
    })
  const visti = new Set()
  return out.filter((l) => (visti.has(l.href) ? false : (visti.add(l.href), true)))
}

// La disponibilita' del mese contro l'obiettivo. `budgetErrore.rimasto` e' una frazione del budget
// (negativa se sforato); il livello segue quanto ne resta: finito e' rosso, sotto il 30% arancio.
export function sloDi(s) {
  const b = s?.budgetErrore
  const obiettivo = b?.obiettivo ?? s?.slo ?? null
  if (obiettivo == null) return null
  if (!b || b.rimasto == null)
    return {
      obiettivo,
      disponibilita: b?.disponibilita ?? null,
      rimasto: null,
      livello: 'off',
      sforato: false,
    }
  const pct = Math.round(b.rimasto * 100)
  return {
    obiettivo,
    disponibilita: b.disponibilita ?? null,
    rimasto: pct,
    sforato: Boolean(b.sforato) || pct < 0,
    livello: pct < 0 || b.sforato ? 'crit' : pct < 30 ? 'warn' : 'ok',
  }
}

// Percentuale leggibile da una frazione (0.999 → «99,9»), con la virgola in italiano.
export function pct(frazione, lang = 'it', cifre = 1) {
  if (frazione == null || !Number.isFinite(Number(frazione))) return null
  const v = (Number(frazione) * 100).toFixed(cifre).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
  return lang === 'it' ? v.replace('.', ',') : v
}

// La risorsa come la legge una persona. `resourceId` e' una chiave per la macchina: account, tipo e
// poi un campo per ogni identificativo possibile, quasi tutti vuoti (`acct|ecs||cluster|svc||||`), e
// nella scheda si vedeva cosi', con le barre. Account e tipo sono gia' scritti in cima alla scheda:
// qui restano solo i pezzi che dicono QUALE risorsa, separati da una barra. Pura/testabile.
export function risorsaLeggibile(resourceId) {
  if (!resourceId) return null
  // Di un ARN si legge l'ultima parte: il resto e' uguale per tutte le risorse dell'account.
  const pezzi = String(resourceId)
    .split('|')
    .slice(2)
    .filter(Boolean)
    .map((p) => (p.startsWith('arn:') ? p.split(':').slice(5).join(':').replace(/^(cluster|task-definition|loadbalancer)\//, '') || p : p))
  return pezzi.length ? pezzi.join(' / ') : null
}

// «Di chi e'»: team, canale e runbook arrivano dai tag della risorsa. Senza nessuno dei tre la
// sezione non si mostra: un elenco di trattini non dice niente.
export function diChi(s) {
  const team = (typeof s?.owner === 'object' && s.owner?.team) || s?.team || null
  const slack = s?.slack ?? null
  const runbook = s?.runbook ?? null
  return team || slack || runbook ? { team, slack, runbook } : null
}

// Una riga di log scritta in JSON, ridotta a quello che si legge: livello e messaggio. Il resto (id,
// codici, durate) sta nella scheda Log, che la mostra intera. Una riga che non e' JSON resta com'e'.
export function rigaLeggibile(messaggio) {
  const testo = String(messaggio ?? '').trim()
  if (!testo.startsWith('{')) return testo
  try {
    const o = JSON.parse(testo)
    const frase = o.msg ?? o.message ?? o.error?.message ?? o.error
    if (typeof frase !== 'string' || !frase) return testo
    const livello = o.level ?? o.levelname ?? o.severity
    return typeof livello === 'string' ? `${livello.toUpperCase()} ${frase}` : frase
  } catch {
    return testo
  }
}
