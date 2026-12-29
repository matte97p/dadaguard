// Le porte aperte: cosa, fra sicurezza e accessi, chiede a qualcuno di fare qualcosa. Puro: lo legge la
// pagina Porte e lo provano i test.
//
// Prima la risposta stava in tre pagine (Sicurezza, Accessi, Ruoli IAM) e bisognava sapere in quale
// guardare. Qui e' una coda sola, divisa per QUANDO e non per strumento: oggi, presto, da sapere. Dal 28/12/2026
// la pagina Sicurezza non c'e' piu': era lo stesso elenco un'altra volta, e il firewall sta nella sua scheda.
import { fraseAccesso } from './accessi.js'

const LIVELLO = { high: 'crit', medium: 'warn', low: 'info', info: 'info' }
export const FAMIGLIE = ['internet', 'chiavi', 'persone', 'traffico']
const FAMIGLIA = { public: 'internet', expiring: 'chiavi', secret: 'chiavi', iam: 'chiavi' }
const RANGO = { crit: 0, warn: 1, info: 2 }

// Le porte che si chiamano per nome: «SSH (porta 22)» si capisce, «tcp 22» no.
const NOMI_PORTE = { 21: 'FTP', 22: 'SSH', 23: 'Telnet', 1433: 'SQL Server', 3306: 'MySQL', 3389: 'RDP', 5432: 'Postgres', 5601: 'Kibana', 6379: 'Redis', 9200: 'Elasticsearch', 11211: 'Memcached', 27017: 'MongoDB' }
export function nomePorta(ports, t = (k) => k) {
  if (!ports || ports === 'all') return t('porte.ogniPorta')
  const nome = NOMI_PORTE[ports]
  return nome ? t('porte.portaNome', { nome, p: ports }) : t('porte.porta', { p: ports })
}

// Cosa c'e' che non va, in parole. Il server manda il codice del controllo accanto al testo tecnico: senza
// codice (un server piu' vecchio) o senza una frase per quel codice resta il testo del server.
export function frasePorta(f, t = (k) => k) {
  const k = `porte.cosa.${f.codice}`
  const frase = f.codice ? t(k, { ...f.dati, porta: nomePorta(f.dati?.ports, t) }) : null
  return frase && frase !== k ? frase : f.detail
}

// Cosa fare, per quel controllo: il consiglio della categoria (chiavi, policy e secondo fattore insieme) vale solo per un
// codice che non ha il suo.
function farePorta(f, t) {
  const k = `porte.fare.${f.codice}`
  const frase = f.codice ? t(k, f.dati) : null
  return frase && frase !== k ? frase : t(`porte.fare.${f.category}`)
}

export const linkIam = (l) => {
  const p = new URLSearchParams({ view: l.view, account: l.account ?? '' })
  if (l.arn) p.set('arn', l.arn)
  if (l.needle) p.set('needle', l.needle)
  return `/iam?${p}`
}

// Il link alla stessa voce in «Chi e' entrato», con la stessa finestra: li' si parte da un'ora, e una voce di
// stamattina non ci sarebbe.
export const linkAccesso = (v, ore) => `/accessi?${new URLSearchParams({ ore, voce: v.id })}`

const regolaBreve = (r, t) => [t(`waf.source.${r.sourceKind ?? 'other'}`), r.ruleId ? (r.ruleId.length > 12 ? `${r.ruleId.slice(0, 12)}…` : r.ruleId) : null].filter(Boolean).join(' · ')

// Quello che il firewall ha fatto su una zona. Le richieste osservate (`log`) sono PASSATE: stanno in un elenco a
// parte e non si sommano mai a quelle fermate.
function elenchiWaf(z, t) {
  const fermano = (z.rules ?? []).filter((r) => r.blocking)
  const osservano = (z.rules ?? []).filter((r) => !r.blocking)
  const riga = (r, i) => ({ key: `${r.ruleId}:${r.action}:${i}`, id: regolaBreve(r, t), meta: `${r.action} · ${(r.count ?? 0).toLocaleString()}` })
  return [
    { titolo: t('porte.waf.percorsi'), mono: true, righe: fermano.flatMap((r, i) => (r.paths ?? []).map((p) => ({ key: `${i}:${p}`, id: p, meta: r.action }))) },
    { titolo: t('porte.waf.regole'), righe: fermano.map(riga) },
    { titolo: t('porte.waf.siti'), mono: true, righe: (z.hosts ?? []).map((h) => ({ id: h.host, meta: (h.count ?? 0).toLocaleString() })) },
    z.logged > 0 && { titolo: t('porte.waf.osservate'), nota: t('porte.waf.osservateNota', { n: z.logged.toLocaleString() }), righe: osservano.map(riga) },
  ].filter(Boolean)
}

// Le zone che non diventano una voce: quelle non lette, quelle senza blocchi e quelle di cui Cloudflare non dice
// niente. «Non lo so» e «non e' successo» restano due cose diverse.
export function zoneWaf(waf) {
  const zone = waf?.zones ?? []
  return {
    errori: zone.filter((z) => z.error && !z.noDataset).map((z) => ({ zona: z.zone, errore: z.error })),
    pulite: zone.filter((z) => !z.error && !z.noDataset && !(z.blocked > 0)).length,
    ignote: zone.filter((z) => z.noDataset).map((z) => z.zone),
  }
}

// `findings` da /api/security, `accessi` = le voci di daSistemare() sulle ultime `ore`, `waf` da /api/waf.
export function vociPorte({ findings = [], accessi = [], ore = 24, waf = null, accountFilter = [], t = (k) => k } = {}) {
  const passa = (k) => k == null || !accountFilter?.length || accountFilter.includes(k)
  const voci = []
  findings.filter((f) => passa(f.account)).forEach((f, i) => {
    voci.push({
      key: `sec:${f.category}:${f.account}:${f.resource}:${i}`,
      famiglia: FAMIGLIA[f.category] ?? 'chiavi',
      livello: LIVELLO[f.severity] ?? 'info',
      icona: f.category,
      nome: f.resource,
      dove: [t(`sec.cat.${f.category}`), f.accountLabel].filter(Boolean).join(' · '),
      sotto: [f.accountLabel, frasePorta(f, t)].filter(Boolean).join(' · '),
      cosa: frasePorta(f, t),
      perche: f.codice === 'sgOpen' ? null : t(`porte.perche.${f.category}`),
      fare: f.severity === 'info' ? null : farePorta(f, t),
      to: f.link ? linkIam(f.link) : null,
    })
  })
  for (const v of accessi) {
    const { titolo, perche } = fraseAccesso(v, t)
    voci.push({
      key: `acc:${v.id}`,
      famiglia: 'persone',
      livello: v.livello,
      icona: 'iam',
      nome: titolo,
      sotto: [t(`accessi.tipo.${v.tipo}`), (v.chi ?? []).join(', ')].filter(Boolean).join(' · '),
      cosa: titolo,
      perche,
      fare: t(`porte.fare.${v.tipo}`),
      quando: v.ultima ?? null,
      to: linkAccesso(v, ore),
    })
  }
  // Traffico fermato: non e' una porta aperta, e' una porta chiusa che puo' fermare chi doveva passare.
  // Sta fra le cose da sapere, coi percorsi colpiti, che sono quello che dice se il blocco e' sbagliato.
  for (const z of waf?.zones ?? []) {
    if (z.error || z.noDataset || !(z.blocked > 0)) continue
    voci.push({
      key: `waf:${z.zoneId ?? z.zone}`,
      famiglia: 'traffico',
      livello: 'info',
      icona: 'waf',
      nome: z.zone,
      sotto: t('porte.waf.sotto', { n: z.blocked.toLocaleString(), h: waf.hours }),
      cosa: t('porte.waf.cosa', { n: z.blocked.toLocaleString(), h: waf.hours }),
      perche: t('porte.waf.perche'),
      elenchi: elenchiWaf(z, t),
      to: null,
    })
  }
  return voci.sort((a, b) => (RANGO[a.livello] ?? 9) - (RANGO[b.livello] ?? 9))
}

export const contaFamiglie = (voci) => Object.fromEntries(FAMIGLIE.map((f) => [f, voci.filter((v) => v.famiglia === f).length]))

// I controlli di sicurezza che AWS non ha lasciato fare, una riga per account e motivo: con la sessione scaduta falliscono
// tutti insieme, e dieci righe uguali non le legge nessuno.
export function controlliNonLetti(unread = [], accountFilter = []) {
  const m = new Map()
  for (const u of unread ?? []) {
    if (u.account != null && accountFilter?.length && !accountFilter.includes(u.account)) continue
    const k = `${u.account}|${u.motivo}`
    if (!m.has(k)) m.set(k, { account: u.accountLabel ?? u.account, motivo: u.motivo, controlli: [] })
    if (!m.get(k).controlli.includes(u.what)) m.get(k).controlli.push(u.what)
  }
  return [...m.values()]
}
