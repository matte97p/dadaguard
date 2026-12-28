// Le voci di «Chi e' entrato»: prima quello da sistemare, poi le persone, i database e le macchine della finestra.
// Puro: lo leggono la pagina e i test. Cosa e' un problema lo decide `daSistemare` (web/accessi.js): qui si scrive.
import { fraseAccesso, inOrdine, linkAudit } from './accessi.js'

const nomeDb = (d) => (d.nome && d.nome !== '?' ? d.nome : d.servizio)

// Il testo di quello che una persona ha fatto: «9 login, 184 query su orders, 1 SSH».
export function attivita(p, t = (k) => k) {
  const db = (p.db ?? []).map((d) => d.nome).filter(Boolean)
  return [
    t('accessi.loginN', { n: p.loginOk ?? 0 }),
    p.query ? (db.length ? t('accessi.querySu', { n: p.query.toLocaleString(), db: db.slice(0, 3).join(', ') }) : t('accessi.queryN', { n: p.query.toLocaleString() })) : null,
    p.sessioniSsh ? t('accessi.sshN', { n: p.sessioniSsh }) : null,
  ]
    .filter(Boolean)
    .join(', ')
}

// `audit` e `voci` (da `daSistemare`) della finestra; `link` = i modelli della config ({ auditUserUrl, auditNodeUrl,
// webUrl }); `quando` scrive un istante. Ogni voce apre l'audit di Teleport, dove si agisce: qui si legge soltanto.
export function gruppiAccessi({ audit = {}, voci = [], link = {}, quando = String, t = (k) => k } = {}) {
  const utente = (u) => linkAudit(link.auditUserUrl, 'utente', u)
  const macchina = (m) => linkAudit(link.auditNodeUrl, 'macchina', m)
  const vai = (label, href) => (href ?? link.webUrl ? { label, href: href ?? link.webUrl } : null)
  const resto = inOrdine(audit, voci)

  const daFare = voci.map((v) => {
    const { titolo, perche } = fraseAccesso(v, t)
    const ssh = v.tipo === 'ssh'
    return {
      key: v.id,
      livello: v.livello,
      etichetta: t(`accessi.tipo.${v.tipo}`),
      icona: ssh ? 'ec2' : v.tipo === 'login' ? 'iam' : 'database',
      nome: titolo,
      sotto: (v.chi ?? []).join(', '),
      dove: t(`accessi.tipo.${v.tipo}`),
      quando: v.ultima ? quando(v.ultima) : null,
      // Il titolo e' gia' nella testata della scheda: qui si dice perche'.
      cosa: perche || titolo,
      fare: t(`porte.fare.${v.tipo}`),
      elenchi: [
        { titolo: t('accessi.chi'), righe: (v.chi ?? []).map((u) => ({ id: u, meta: (v.fuori ?? []).includes(u) ? t('accessi.fuori') : null })) },
        { titolo: t('accessi.dove'), righe: (v.negati ?? []).map((n) => ({ key: `${n.dbUser}/${n.nome}`, id: n.nome, meta: t('accessi.comeUtente', { u: n.dbUser, n: n.quante }) })) },
      ],
      link: ssh
        ? vai(t('accessi.az.sessione'), macchina(v.macchina))
        : vai(t(v.tipo === 'scrittura' ? 'accessi.az.query' : 'accessi.az.audit'), utente(v.utente ?? v.chi?.[0])),
    }
  })

  const persone = resto.persone.map((p) => ({
    key: `persona:${p.utente}`,
    livello: 'off',
    etichetta: t('accessi.g.persona'),
    icona: 'iam',
    nome: p.utente,
    sotto: attivita(p, t),
    dove: t('accessi.g.persona'),
    quando: p.ultima ? quando(p.ultima) : null,
    cosa: attivita(p, t),
    elenchi: [{ titolo: t('accessi.g.database'), righe: (p.db ?? []).map((d) => ({ id: d.nome, meta: d.query ? t('accessi.queryN', { n: d.query }) : null })) }],
    link: vai(t('accessi.az.audit'), utente(p.utente)),
  }))

  const database = resto.database.map((d) => {
    const chi = d.chi ?? []
    const numeri = [t('accessi.queryN', { n: (d.query ?? 0).toLocaleString() }), d.scritture > 0 ? t('accessi.scrittureN', { n: d.scritture }) : null].filter(Boolean).join(', ')
    return {
      key: `db:${d.servizio}/${d.nome}`,
      livello: 'off',
      etichetta: d.ambiente ?? t('accessi.g.unDatabase'),
      icona: 'database',
      nome: nomeDb(d),
      sotto: [d.ambiente, d.servizio !== nomeDb(d) ? d.servizio : null].filter(Boolean).join(' · '),
      quando: numeri,
      cosa: numeri,
      perche: chi.length ? null : t('accessi.personeN', { n: d.persone ?? 0 }),
      elenchi: [{ titolo: t('accessi.chi'), righe: chi.map((u) => ({ id: u })) }],
    }
  })

  const macchine = resto.ssh.map((m) => ({
    key: `ssh:${m.macchina}`,
    livello: 'off',
    etichetta: t('accessi.g.unaMacchina'),
    icona: 'ec2',
    nome: m.macchina,
    sotto: t('accessi.sshDi', { n: m.sessioni ?? 0, chi: (m.chi ?? []).join(', ') }),
    quando: m.ultima ? quando(m.ultima) : null,
    cosa: t('accessi.sshChiuse', { n: m.sessioni ?? 0 }),
    perche: t('accessi.sshRegistrate'),
    elenchi: [{ titolo: t('accessi.chi'), righe: (m.chi ?? []).map((u) => ({ id: u })) }],
    link: vai(t('accessi.az.sessione'), macchina(m.macchina)),
  }))

  return [
    { key: 'fare', titolo: t('accessi.daSistemare'), sotto: t('accessi.daSistemareSotto'), voci: daFare, quante: 10 },
    { key: 'persone', titolo: t('accessi.g.persone'), sotto: t('accessi.g.personeSotto'), voci: persone },
    { key: 'database', titolo: t('accessi.g.database'), sotto: t('accessi.g.databaseSotto'), voci: database },
    { key: 'macchine', titolo: t('accessi.g.macchine'), sotto: t('accessi.g.macchineSotto'), voci: macchine },
  ]
}

// La ricerca guarda quello che si vede nella riga e chi c'e' dentro la scheda.
export function cercaNeiGruppi(gruppi = [], query = '') {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return gruppi
  const testo = (v) => [v.nome, v.sotto, v.etichetta, ...(v.elenchi ?? []).flatMap((e) => (e.righe ?? []).flatMap((r) => [r.id, r.meta]))].filter(Boolean).join(' ').toLowerCase()
  return gruppi.map((g) => ({ ...g, voci: g.voci.filter((v) => testo(v).includes(q)) }))
}

// Dove porta un link di prima: la voce col suo nome (`?voce=`), o la prima del tipo che il link vecchio nominava.
export function voceDaAprire(voci = [], { voce = null, ancora = null } = {}) {
  if (voce) return voce
  return (ancora && voci.find((v) => v.ancora === ancora)?.id) || null
}
