// Le porte aperte: cosa, fra sicurezza e accessi, chiede a qualcuno di fare qualcosa. Puro: lo legge la
// pagina Porte e lo provano i test.
//
// Prima la risposta stava in tre pagine (Sicurezza, Accessi, Ruoli IAM) e bisognava sapere in quale
// guardare. Qui e' una coda sola, divisa per QUANDO e non per strumento: oggi, presto, da sapere.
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

export const linkIam = (l) => {
  const p = new URLSearchParams({ view: l.view, account: l.account ?? '' })
  if (l.arn) p.set('arn', l.arn)
  if (l.needle) p.set('needle', l.needle)
  return `/iam?${p}`
}

// `findings` da /api/security, `accessi` = le voci di daSistemare(), `waf` da /api/waf.
export function vociPorte({ findings = [], accessi = [], waf = null, accountFilter = [], t = (k) => k } = {}) {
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
      fare: f.severity === 'info' ? null : t(`porte.fare.${f.category}`),
      to: f.link ? linkIam(f.link) : '/sicurezza',
      linkIam: Boolean(f.link),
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
      to: `/accessi#${v.ancora}`,
    })
  }
  // Traffico fermato: non e' una porta aperta, e' una porta chiusa che puo' fermare chi doveva passare.
  // Sta fra le cose da sapere, coi percorsi colpiti, che sono quello che dice se il blocco e' sbagliato.
  for (const z of waf?.zones ?? []) {
    if (z.error || !(z.blocked > 0)) continue
    const regole = (z.rules ?? []).filter((r) => r.blocking)
    voci.push({
      key: `waf:${z.zoneId ?? z.zone}`,
      famiglia: 'traffico',
      livello: 'info',
      icona: 'waf',
      nome: z.zone,
      sotto: t('porte.waf.sotto', { n: z.blocked.toLocaleString(), h: waf.hours }),
      cosa: t('porte.waf.cosa', { n: z.blocked.toLocaleString(), h: waf.hours }),
      perche: t('porte.waf.perche'),
      elenchi: [{ titolo: t('coda.risorse'), righe: regole.flatMap((r) => (r.paths ?? []).map((p) => ({ id: p, meta: r.action }))), mono: true }],
      to: '/sicurezza',
    })
  }
  return voci.sort((a, b) => (RANGO[a.livello] ?? 9) - (RANGO[b.livello] ?? 9))
}

export const contaFamiglie = (voci) => Object.fromEntries(FAMIGLIE.map((f) => [f, voci.filter((v) => v.famiglia === f).length]))
