// Le regole di «Adesso», fuori dal .jsx: i test girano con `node --test`, che non carica JSX, e queste
// sono le righe che decidono cosa si legge aprendo la dashboard. Tutto puro.
//
// La home e' un elenco solo di cose da fare. Una riga e' UNA cosa da andare a guardare, non un segnale:
// se lo stesso servizio e' giu' e ha un deploy fallito e' una riga sola, perche' ci si va una volta.
import { livelloServizio, rangoLivello } from './adattatori.js'
import { areaDi } from './nowSignals.js'
import { controlliDi } from './servizi.js'
import { serviceKey } from './serviceName.js'
import { nomeNodo } from './topoImpact.js'
import { chiaveDi } from './topoGraph.js'
import { adiacenze, dipendentiConPercorso, raggiungibili } from '../shared/topologia.js'

const SENZA = '__none__'
const chiaveConto = (s) => (typeof s?.account === 'string' ? s.account : s?.account?.key) ?? SENZA

// I segnali raccolti per cosa, dal piu' grave. `righe` arrivano gia' filtrate per ambiente e ruolo.
export function casiDi({ righe = [], services = [] } = {}) {
  const casi = new Map()
  for (const r of righe) {
    const nome = r.servizio?.name ?? r.nome ?? r.title
    // La spesa ha chiavi sue: un servizio AWS che costa di piu' e un servizio nostro omonimo non sono la
    // stessa cosa.
    const k = `${areaDi(r) === 'spesa' ? 'spesa|' : ''}${r.accountKey ?? SENZA}|${nome}`
    const gia = casi.get(k)
    if (gia) {
      gia.righe.push(r)
      gia.servizio ??= r.servizio ?? null
      if (rangoLivello(r.livello) < rangoLivello(gia.livello)) gia.livello = r.livello
      continue
    }
    casi.set(k, { key: k, nome, titolo: r.title, livello: r.livello, accountKey: r.accountKey ?? null, accountLabel: r.accountLabel ?? null, servizio: r.servizio ?? null, righe: [r] })
  }
  // Il servizio dietro un segnale che non lo porta con se' (un cron, un deploy): stesso conto e stesso
  // nome. Con due omonimi di tipo diverso non si sceglie, e il caso resta senza.
  const perNome = new Map()
  for (const s of services) {
    const k = `${chiaveConto(s)}|${s.name}`
    perNome.set(k, perNome.has(k) ? null : s)
  }
  for (const c of casi.values()) {
    c.servizio ??= perNome.get(c.key) ?? null
    c.righe.sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
  }
  return [...casi.values()].sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
}

// Cosa merita la home: quello che e' rotto o da guardare, e quello corretto che aspetta un giro. Un rilascio
// a mano riuscito e una build piu' lenta del solito sono successi, non cose da sistemare: stanno in «Tempo»,
// e qui allungavano l'elenco. `livello` e' gia' quello dell'interfaccia.
export function perLaHome(r) {
  if (r?.level === 'fixed') return true
  if (r?.livello !== 'crit' && r?.livello !== 'warn') return false
  return !(r.livello === 'warn' && (r.kind === 'deploy' || r.kind === 'slow-build'))
}

// I casi divisi nei gruppi della pagina. La spesa sta a parte: non ferma niente, e in fila ai servizi
// rotti non si capiva piu' cosa fermava qualcosa e cosa no. `rilasciati`: falliti, ma con una versione
// nuova gia' fuori che aspetta il prossimo giro.
export function dividiCasi(casi = []) {
  const out = { rotti: [], guardare: [], spesa: [], rilasciati: [] }
  for (const c of casi) {
    if (areaDi(c.righe[0]) === 'spesa') out.spesa.push(c)
    else if (c.livello === 'crit') out.rotti.push(c)
    else if (c.livello === 'warn') out.guardare.push(c)
    else out.rilasciati.push(c)
  }
  return out
}

// Il resto della flotta, una voce per ambiente: quanti a posto e quanti spenti. Spento e non letto hanno
// lo stesso livello, e la pagina li nomina insieme: dirli «a posto» sarebbe falso.
export function restoDellaFlotta({ ambienti = [], services = [], accountFilter = [], casi = [] } = {}) {
  return ambienti
    .map((a) => {
      const conti = (a.accounts ?? []).filter((k) => !accountFilter?.length || accountFilter.includes(k))
      const suoi = services.filter((s) => conti.includes(chiaveConto(s))).map((s) => livelloConCaso(s, casi))
      return { key: a.key, label: a.label, ok: suoi.filter((l) => l === 'ok' || l === 'info').length, spenti: suoi.filter((l) => l === 'off').length, totale: suoi.length }
    })
    .filter((a) => a.totale > 0)
}

// La frase in parole semplici per un problema: la chiave del testo, che sta in i18n sotto `frase.`. Dice
// solo quello che il controllo prova: «non risponde» solo se nessuno ha risposto, «funziona male» per
// tutto quello che e' degradato senza sapere come.
const DA_CONTROLLO = {
  liveness: { crit: 'nonRisponde', warn: 'rispondeMale' },
  runtime: { crit: 'nonFunziona', warn: 'funzionaMale' },
  version: 'versione',
  secrets: 'segreto',
  drift: 'terraform',
  security: 'sicurezza',
  alarms: 'allarme',
  backups: { crit: 'backupNessuno', warn: 'backupVecchio' },
}
// Per alcuni tipi il controllo prova una cosa sola, e allora la frase la dice: «Bucket aperto a tutti» e non
// «funziona, ma con problemi». Solo i casi in cui server/runtime/<tipo>.js non puo' voler dire altro.
const ERRORI = { warn: 'funzionaErrori' }
const DA_TIPO = {
  acm: { crit: 'certScaduto', warn: 'certScade' },
  s3: { warn: 'bucketAperto' },
  sqs: { warn: 'codaPiena' },
  ecs: { warn: 'copieMancanti' },
  lambda: ERRORI,
  apigateway: ERRORI,
  'cloudflare-worker': ERRORI,
}
const DA_SEGNALE = {
  deploy: { crit: 'deployFallito', warn: 'aMano' },
  restart: 'riavvioRespinto',
  'slow-build': 'buildLenta',
  cron: { crit: 'cronFallito', warn: 'cronSaltato' },
  web: { crit: 'webErrori', warn: 'rispondeMale' },
  waf: 'waf',
  alarm: 'allarme',
  budget: 'budget',
  anomaly: 'anomalia',
  spesa: 'spesa',
}
export const FRASI = [...new Set([...Object.values(DA_CONTROLLO), ...Object.values(DA_TIPO), ...Object.values(DA_SEGNALE)].flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v)))), 'rotto', 'daGuardare', 'rilasciato']
const scegli = (v, livello) => (typeof v === 'string' ? v : v?.[livello]) ?? (livello === 'crit' ? 'rotto' : 'daGuardare')
export function fraseControllo(chiave, livello, { schedulato = false, tipo = null } = {}) {
  if (chiave !== 'runtime') return scegli(DA_CONTROLLO[chiave], livello)
  if (schedulato && livello === 'crit') return 'cronFallito'
  return DA_TIPO[tipo]?.[livello] ?? scegli(DA_CONTROLLO.runtime, livello)
}
export const fraseSegnale = (r) => (r?.level === 'fixed' ? 'rilasciato' : scegli(DA_SEGNALE[r?.kind], r?.livello))

// «Cosa succede», una voce per cosa che non va: i controlli del servizio che falliscono, spiegati uno per
// uno, e i segnali che non sono controlli (un deploy, un cron). Lo stesso segnale piu' volte e' una voce
// sola col suo conto: due deploy falliti di fila non sono due guasti.
export function vociDi(caso, servizio = caso?.servizio ?? null) {
  const voci = new Map()
  const metti = (v) => {
    const gia = voci.get(v.frase)
    if (!gia) voci.set(v.frase, { ...v, volte: 1 })
    // Il controllo che ripete quello che un segnale ha gia' detto non e' una seconda volta.
    else if (v.kind !== 'service') gia.volte++
  }
  for (const r of caso?.righe ?? []) {
    if (r.kind === 'service' && r.level !== 'fixed' && servizio) continue
    metti({ frase: fraseSegnale(r), livello: r.livello, testo: r.detail ?? null, full: r.full && r.full !== r.detail ? r.full : null, when: r.when ?? null, kind: r.kind, to: r.to ?? null, link: r.link ?? null })
  }
  // Un guasto gia' rilasciato lo racconta la sua riga: il controllo e' ancora rosso, ma e' quello vecchio.
  const rilasciato = (caso?.righe ?? []).some((r) => r.level === 'fixed')
  const segnale = (caso?.righe ?? []).find((r) => r.kind === 'service')
  const schedulato = Boolean(segnale?.schedulato) || (caso?.righe ?? []).some((r) => r.kind === 'cron')
  if (servizio && !rilasciato) {
    const colpevole = servizio.cause
    const guasti = controlliDi(servizio).filter((c) => c.livello === 'crit' || c.livello === 'warn')
    guasti.sort((a, b) => Number(b.chiave === colpevole) - Number(a.chiave === colpevole) || rangoLivello(a.livello) - rangoLivello(b.livello))
    for (const c of guasti) metti({ frase: fraseControllo(c.chiave, c.livello, { schedulato, tipo: servizio.type }), livello: c.livello, testo: c.testo ?? null, full: null, when: c.check?.fallitaAt ?? null, kind: 'service', to: null })
    if (!guasti.length && segnale) metti({ frase: scegli(null, segnale.livello), livello: segnale.livello, testo: segnale.detail ?? null, full: null, when: null, kind: 'service', to: null })
  }
  return [...voci.values()].sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
}

// Il caso di un servizio, fra quelli della pagina: il pannello dice le stesse cose da qualunque posto lo
// si apra.
export const casoDelServizio = (casi = [], s) => (s ? casi.find((c) => c.servizio && serviceKey(c.servizio) === serviceKey(s)) ?? null : null)

// Come sta un servizio, contando tutto quello che si sa: i suoi controlli e il suo caso (un deploy fallito, un cron
// saltato, troppe richieste in errore). Vince il piu' grave. Uno che la home mette fra le cose da guardare non puo'
// risultare «a posto» in un'altra pagina.
export function livelloConCaso(s, casi = []) {
  const suo = livelloServizio(s)
  const caso = casoDelServizio(casi, s)
  return caso && rangoLivello(caso.livello) < rangoLivello(suo) ? caso.livello : suo
}

// Chi ne soffre se questo servizio si ferma: prima chi lo usa davvero, poi chi ci arriva di rimbalzo.
// `edges` null vuol dire che le dipendenze non sono state lette, e la risposta e' null: «non letto» non
// e' «nessuno». `probabile` se l'arco e' dedotto da un nome e non scritto da AWS o da una persona.
export function chiNeSoffre(servizio, services = [], edges = null) {
  if (!servizio || !Array.isArray(edges)) return null
  const perChiave = new Map(services.map((s) => [chiaveDi(s), s]))
  return [...dipendentiConPercorso(chiaveDi(servizio), edges)]
    .map(([k, v]) => ({
      chiave: k,
      nome: perChiave.has(k) ? nomeNodo(perChiave.get(k)) : String(k).split('::').pop(),
      servizio: perChiave.get(k) ?? null,
      diretto: v.hops === 1,
      probabile: v.evidence === 'inferred',
    }))
    .sort((a, b) => Number(b.diretto) - Number(a.diretto) || a.nome.localeCompare(b.nome))
}

// Cosa e' cambiato prima di un guaio: gli eventi su quel servizio e su quello da cui dipende, dal piu'
// recente. Non dice che uno ha causato l'altro: dice cosa guardare per primo. Il guasto stesso no.
export function cambiatoPrima({ caso, cambiamenti = [], services = [], edges = null, quanti = 3 }) {
  if (!caso) return []
  const conti = new Map([[`${caso.accountKey ?? ''}|${caso.nome}`, true]])
  if (caso.servizio && Array.isArray(edges)) {
    const { avanti } = adiacenze(edges)
    const giu = raggiungibili(chiaveDi(caso.servizio), avanti)
    for (const s of services) if (giu.has(chiaveDi(s))) conti.set(`${chiaveConto(s)}|${s.name}`, false)
  }
  const quando = caso.righe?.map((r) => (r.kind === 'deploy' ? null : new Date(r.when ?? NaN).getTime())).find(Number.isFinite) ?? Infinity
  // Il deploy fallito di cui parla la scheda non e' una cosa cambiata «prima»: e' il problema stesso.
  const eLui = (e) => e.etichetta === 'fallito' && caso.righe?.some((r) => r.kind === 'deploy') && e.servizio === caso.nome
  return cambiamenti
    .filter((e) => e.etichetta !== 'guasto' && !eLui(e) && e.ts <= quando && (e.conti ?? []).some((c) => conti.has(`${c}|${e.servizio}`)))
    .slice(0, quanti)
    .map((e) => ({ ...e, suo: (e.conti ?? []).some((c) => conti.get(`${c}|${e.servizio}`)) }))
}

const etichettaAmbiente = (blocco, build) => build.find((b) => (blocco?.conti ?? []).includes(b.accountKey))?.accountLabel

// Cosa e' cambiato, dal piu' recente. Due fonti: la cronologia di /api/history (deploy, riavvii e inizio
// dei guasti, con «dopo il deploy X») e le build ancora in corso, che lo storico non conta perche' non
// hanno un esito. Senza storico si ripiega sulle build lette per i deploy.
export function righeCambiamenti({ build = [], storico = null, accountFilter = null }) {
  const blocchi = storico?.ambienti ?? {}
  const ambientiVisti = Object.entries(blocchi)
    .filter(([, b]) => !accountFilter?.length || (b?.conti ?? []).some((c) => accountFilter.includes(c)))
    .map(([k]) => k)
  const daStorico = (storico?.cronologia ?? [])
    .filter((e) => !accountFilter?.length || ambientiVisti.includes(e.ambiente))
    .map((e) => {
      const etichetta = e.tipo === 'guasto' ? 'guasto' : e.tipo === 'riavvio' ? 'riavvio' : e.esito === 'ok' ? 'rilascio' : 'fallito'
      const livello = e.tipo === 'guasto' ? (e.finito ? 'warn' : 'crit') : e.esito === 'ok' ? (e.tipo === 'riavvio' ? 'warn' : 'ok') : 'crit'
      return { key: `s:${e.tipo}:${e.ambiente}:${e.servizio}:${e.ts}`, ts: e.ts, etichetta, livello, servizio: e.servizio ?? e.allarme, conti: blocchi[e.ambiente]?.conti ?? [], env: etichettaAmbiente(blocchi[e.ambiente], build) ?? e.ambiente, chi: e.chi, commit: e.commit, dopoDeploy: e.dopoDeploy }
    })
  const sorgenteBuild = daStorico.length ? build.filter((b) => b.esito === 'info') : build
  const daBuild = sorgenteBuild.map((b) => ({
    key: `b:${b.id ?? `${b.accountKey}:${b.service}:${b.at}`}`,
    ts: b.at,
    etichetta: b.esito === 'info' ? 'inCorso' : b.aMano ? 'riavvio' : b.esito === 'ok' ? 'rilascio' : 'fallito',
    livello: b.esito === 'info' ? 'info' : b.aMano && b.esito === 'ok' ? 'warn' : b.esito,
    servizio: b.service,
    conti: [b.accountKey],
    env: b.accountLabel ?? b.accountKey,
    chi: b.author,
    commit: b.commit,
  }))
  return [...daStorico, ...daBuild].filter((r) => Number.isFinite(r.ts)).sort((a, b) => b.ts - a.ts)
}
