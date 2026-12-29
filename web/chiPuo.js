// Chi puo' entrare: le persone con quello che possono fare, e chi arriva a una risorsa. Puro: lo leggono la pagina
// «Chi puo' entrare» e i test.
//
// La domanda e' «cosa puo' fare Tizio?», e la risposta stava in due pagine: i permessi del portale AWS in «Ruoli
// IAM» (per permesso, coi gruppi dentro) e team e ruoli Teleport in fondo ad «Accessi». Qui la riga e' la persona.

const perNome = (f) => (a, b) => f(a).localeCompare(f(b))
const unici = (xs) => [...new Set(xs.filter(Boolean))]

// Il permesso che AWS stessa chiama cosi': puo' fare tutto su quell'account. Un permesso largo con un altro nome qui
// non si riconosce, quindi si dice «hanno AdministratorAccess» e mai «sono gli unici».
export const eAdmin = (nome) => nome === 'AdministratorAccess'

// Le assegnazioni del portale girate per persona. Un gruppo di cui non si leggono i membri resta un gruppo: dentro
// c'e' qualcuno, e non si sa chi. Un gruppo vuoto non fa entrare nessuno.
function daPortale(sso) {
  const persone = new Map()
  const gruppi = new Map()
  const metti = (m, nome, permesso) => m.set(nome, [...(m.get(nome) ?? []), permesso])
  for (const ps of sso?.permissionSets ?? [])
    for (const a of ps.assignments ?? []) {
      const permesso = { account: a.account, ...(a.accountKey ? { accountKey: a.accountKey } : {}), permissionSet: ps.name }
      if (a.type !== 'group') metti(persone, a.name, permesso)
      else if (a.members == null) metti(gruppi, a.name, permesso)
      else for (const m of a.members) metti(persone, m, { ...permesso, via: a.name })
    }
  return { persone, gruppi }
}

// `mappa` da /api/accessi/mappa (team, ruoli Teleport e portale gia' uniti dal server), `sso` da /api/iam/sso.
// Senza Teleport resta il portale. Con Teleport ma col portale non letto dalla mappa, si usa quello che c'e'.
export function personeEGruppi({ mappa = null, sso = null } = {}) {
  const portale = daPortale(sso)
  const persone = mappa?.configurato
    ? (mappa.persone ?? []).map((p) => ({ ...p, nome: p.persona, permessi: p.permessi ?? [] }))
    : [...portale.persone].map(([nome, permessi]) => ({ nome, permessi, gruppiSso: unici(permessi.map((x) => x.via)) }))
  return {
    persone: persone.map((p) => ({ ...p, admin: unici(p.permessi.filter((x) => eAdmin(x.permissionSet)).map((x) => x.account)) })).sort(perNome((p) => p.nome)),
    gruppi: [...portale.gruppi].map(([nome, permessi]) => ({ nome, permessi })).sort(perNome((g) => g.nome)),
    team: (mappa?.configurato ? (mappa.teams ?? []) : []).slice().sort(perNome((x) => x.team)),
  }
}

// Chi puo' entrare negli account scelti in alto. Esce solo chi di sicuro non ci entra: un permesso su un account che la
// config non conosce, o un ruolo Teleport (che non dice su quale account vale), lasciano la riga in vista.
export function soloDegliAccount(chi, accountFilter = []) {
  if (!accountFilter?.length) return chi
  const entra = (x) => Boolean(x.ruoli?.length) || !x.permessi?.length || x.permessi.some((p) => !p.accountKey || accountFilter.includes(p.accountKey))
  return { ...chi, persone: chi.persone.filter(entra), gruppi: chi.gruppi.filter(entra) }
}

// I permessi di una persona per account: «Production: ReadOnly, BillingView».
export function perAccount(permessi = []) {
  const m = new Map()
  for (const p of permessi) m.set(p.account, unici([...(m.get(p.account) ?? []), p.permissionSet]))
  return [...m].map(([account, nomi]) => ({ account, nomi })).sort(perNome((x) => x.account))
}

// Chi arriva a una risorsa, dalla risposta di /api/iam/access: le persone (dal portale), poi ruoli e utenti IAM, ognuno
// col permesso che lo fa entrare. `ampio` = quel permesso vale su tutto, non solo su questa risorsa.
export function chiArriva({ matches = [], ssoMatches = [] } = {}) {
  const giro = (m, nome, via) => {
    const v = m.get(nome) ?? []
    if (!v.some((x) => x.nome === via.nome)) v.push(via)
    m.set(nome, v)
  }
  const persone = new Map()
  const gruppi = new Map()
  const ruoli = new Map()
  const utenti = new Map()
  for (const s of ssoMatches)
    for (const a of s.assignments ?? []) {
      const via = { nome: s.permissionSet, ampio: Boolean(s.broad) }
      if (a.type !== 'group') giro(persone, a.name, via)
      else if (a.members == null) giro(gruppi, a.name, via)
      else for (const m of a.members) giro(persone, m, via)
    }
  for (const p of matches) {
    const via = { nome: p.policy, ampio: Boolean(p.broad) }
    for (const x of p.entities?.roles ?? []) giro(ruoli, x, via)
    for (const x of p.entities?.users ?? []) giro(utenti, x, via)
    for (const x of p.entities?.groups ?? []) giro(gruppi, x, via)
  }
  const elenco = (m) => [...m].map(([nome, via]) => ({ nome, via, ampio: via.some((x) => x.ampio) })).sort((a, b) => a.nome.localeCompare(b.nome))
  return {
    persone: elenco(persone),
    gruppi: elenco(gruppi),
    ruoli: elenco(ruoli),
    utenti: elenco(utenti),
    // Cosa concede ogni permesso, prima quelli che valgono su tutto.
    permessi: [
      ...matches.map((m) => ({ nome: m.policy, ampio: Boolean(m.broad), azioni: m.actions ?? [] })),
      ...ssoMatches.map((m) => ({ nome: m.permissionSet, ampio: Boolean(m.broad), azioni: m.actions ?? [] })),
    ].sort((a, b) => Number(b.ampio) - Number(a.ampio) || a.nome.localeCompare(b.nome)),
  }
}

// Le azioni raccolte per servizio: `s3:GetObject`, `s3:PutObject` → { servizio: 's3', azioni: 'GetObject, PutObject' }.
export function azioniPerServizio(azioni = []) {
  const m = new Map()
  for (const a of azioni) {
    const i = a.indexOf(':')
    const [svc, act] = i > 0 ? [a.slice(0, i), a.slice(i + 1)] : ['*', a]
    m.set(svc, [...(m.get(svc) ?? []), act])
  }
  return [...m].map(([servizio, xs]) => ({ servizio, azioni: xs.join(', ') }))
}
