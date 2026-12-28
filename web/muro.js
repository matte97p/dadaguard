// Le regole della home a muro, fuori dal .jsx: i test girano con `node --test`, che non carica JSX, e
// queste sono le righe che decidono cosa sta dove. Tutto puro.
//
// Il muro e' la flotta intera in una schermata: una casella per servizio, divisa per ambiente. Quello
// che ha un problema e' una casella grande col nome e la causa, il resto e' piccolo e quieto. Una
// casella e' UN servizio, non un segnale: se lo stesso servizio e' giu' e ha un deploy fallito e' una
// casella sola che porta le due cose, perche' si va a guardare una volta.
import { livelloServizio, rangoLivello, peggiore, buildRecenti, esitoBuild } from './adattatori.js'
import { areaDi } from './nowSignals.js'
import { displayName, familyPrefixes, serviceKey, splitFamily } from './serviceName.js'
import { nomeNodo } from './topoImpact.js'
import { chiaveDi } from './topoGraph.js'
import { adiacenze, dipendentiConPercorso, raggiungibili } from '../shared/topologia.js'
import { livelloCorsa, nomeCron } from './rilasci.js'

const SENZA = '__none__'
const chiaveConto = (s) => (typeof s?.account === 'string' ? s.account : s?.account?.key) ?? SENZA

// Oltre questo numero le caselle quiete di un ambiente diventano quadratini divisi per tipo: con
// centinaia di Lambda i nomi uno accanto all'altro sono un elenco del telefono, non un colpo d'occhio.
export const MURO_COMPATTO = 36

// Il muro: una zona per ambiente, nell'ordine del selettore in alto, con prima quelle che hanno un guasto:
// sul telefono un ambiente sano in testa spingeva la produzione rotta sotto lo schermo. `righe` sono i segnali gia'
// filtrati per ruolo; i servizi si passano tutti, perche' il colore di una casella e' un fatto e non
// dipende da chi guarda: un guaio di DevOps resta colorato anche per chi sviluppa, ma piccolo.
export function zoneDelMuro({ ambienti = [], righe = [], services = [], accountFilter = [], compatto = MURO_COMPATTO } = {}) {
  const passa = (k) => !accountFilter?.length || accountFilter.includes(k)
  const zone = new Map()
  const diConto = new Map()
  for (const a of ambienti) {
    const conti = (a.accounts ?? []).filter(passa)
    if (!conti.length) continue
    zone.set(a.key, { key: a.key, label: a.label, casi: [], tessere: [] })
    for (const c of conti) diConto.set(c, a.key)
  }
  // Un conto che il selettore non elenca (quello del solo allarme, uno letto a meta') ha la sua zona, col
  // nome che porta il segnale: finire sotto «senza un ambiente» direbbe che non si sa dove guardare.
  const zonaDi = (conto, label = null) => {
    const k = diConto.get(conto ?? SENZA) ?? conto ?? SENZA
    if (!zone.has(k)) zone.set(k, { key: k, label: k === SENZA ? null : label ?? k, fuori: true, casi: [], tessere: [] })
    return zone.get(k)
  }

  const spese = []
  const casi = new Map()
  const occupati = new Set()
  for (const r of righe) {
    if (areaDi(r) === 'spesa') {
      spese.push(r)
      continue
    }
    const nome = r.servizio?.name ?? r.nome ?? r.title
    const k = `${r.accountKey ?? SENZA}|${nome}`
    const gia = casi.get(k)
    if (gia) {
      gia.righe.push(r)
      gia.servizio ??= r.servizio ?? null
      if (rangoLivello(r.livello) < rangoLivello(gia.livello)) gia.livello = r.livello
      continue
    }
    const caso = { key: k, nome, titolo: r.title, livello: r.livello, accountKey: r.accountKey ?? null, servizio: r.servizio ?? null, righe: [r] }
    casi.set(k, caso)
    zonaDi(r.accountKey, r.accountLabel).casi.push(caso)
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
    if (c.servizio) occupati.add(serviceKey(c.servizio))
    c.righe.sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
  }

  for (const s of services) {
    const conto = chiaveConto(s)
    if (!passa(conto) || occupati.has(serviceKey(s))) continue
    zonaDi(conto, s.account?.label).tessere.push({ key: serviceKey(s), nome: displayName(s), tipo: s.type ?? null, livello: livelloServizio(s), servizio: s })
  }

  const out = [...zone.values()].map((z) => {
    z.casi.sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello))
    z.tessere.sort((a, b) => ordineTessera(a) - ordineTessera(b) || String(a.tipo).localeCompare(String(b.tipo)) || a.nome.localeCompare(b.nome))
    const livelli = [...z.casi, ...z.tessere].map((x) => x.livello)
    const conta = { crit: 0, warn: 0, info: 0, ok: 0, off: 0 }
    for (const l of livelli) conta[l]++
    // La testa che i nomi dell'ambiente hanno in comune (`acme-production-cron-`) nella casella non dice
    // niente e toglie posto alla parte che distingue. Il nome intero resta nel `title` e nel caso aperto.
    const nomi = [...z.casi.map((c) => String(c.titolo ?? '')), ...z.tessere.filter((x) => x.tipo !== 'bedrock').map((x) => x.nome)]
    const prefissi = familyPrefixes(nomi)
    for (const c of z.casi) c.corto = splitFamily(c.titolo, prefissi).tail
    for (const x of z.tessere) x.corto = splitFamily(x.nome, prefissi).tail
    // Quanto spazio chiede: una casella grande ne vale quattro. Le zone piccole stanno due per riga.
    const peso = z.casi.length * 4 + z.tessere.length
    return { ...z, livello: peggiore(livelli), conta, compatta: z.tessere.length > compatto, stretta: peso <= 20 }
  })
  out.sort((a, b) => Number(b.livello === 'crit') - Number(a.livello === 'crit'))
  return { zone: out, casi: out.flatMap((z) => z.casi).sort((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello)), spese }
}
const ordineTessera = (x) => (x.livello === 'off' ? 5 : rangoLivello(x.livello))

// Le tessere di una zona compatta, un gruppo per tipo, dal piu' numeroso. Il tipo con piu' caselle e'
// quello che si riconosce per primo, e l'ordine non cambia finche' non cambia la flotta.
export function gruppiPerTipo(tessere = []) {
  const m = new Map()
  for (const x of tessere) {
    if (!m.has(x.tipo)) m.set(x.tipo, [])
    m.get(x.tipo).push(x)
  }
  return [...m].map(([tipo, voci]) => ({ tipo, voci })).sort((a, b) => b.voci.length - a.voci.length || String(a.tipo).localeCompare(String(b.tipo)))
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
  return cambiamenti
    .filter((e) => e.etichetta !== 'guasto' && e.ts <= quando && (e.conti ?? []).some((c) => conti.has(`${c}|${e.servizio}`)))
    .slice(0, quanti)
    .map((e) => ({ ...e, suo: (e.conti ?? []).some((c) => conti.get(`${c}|${e.servizio}`)) }))
}

// ── Il tempo ────────────────────────────────────────────────────────────────────────────────────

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

// Gli eventi di un cron come segni sul tempo: le corse passate col loro esito, e la prossima, vuota.
const segniCron = (c, da, fino) => {
  const passati = (c.runs ?? [])
    .map((r) => ({ t: new Date(r.startedAt ?? NaN).getTime(), fine: r.endedAt ? new Date(r.endedAt).getTime() : null, livello: livelloCorsa(r), esito: r.outcome, id: r.id }))
    .filter((e) => Number.isFinite(e.t) && e.t >= da)
  const poi = new Date(c.nextRunAt ?? NaN).getTime()
  return Number.isFinite(poi) && poi <= fino && c.enabled !== false ? [...passati, { t: poi, livello: 'off', futuro: true, id: `poi:${c.key}` }] : passati
}

// Le corsie di «Tempo»: una per servizio rilasciato e una per cron, con i loro eventi. In cima chi ha
// l'ultimo evento andato male, poi chi si e' mosso piu' di recente.
//
// `perCron` e' quante corse il server legge al massimo per ogni cron. Chi gira ogni minuto ne ha molte di
// piu': `lettaDa` dice da quando si sa, e prima di li' il vuoto e' «non letto», non «non ha girato».
// Queste corsie vanno in fondo, perche' mostrano pochi minuti di una giornata.
export function corsieDelTempo({ deploys = {}, crons = [], accountFilter = [], now = Date.now(), ore = 24, avanti = 3, perCron = null } = {}) {
  const da = now - ore * 3_600_000
  const fino = now + avanti * 3_600_000
  const passa = (k) => !accountFilter?.length || accountFilter.includes(k)
  const m = new Map()
  for (const b of buildRecenti(deploys ?? {}, { now, ore, accountKeys: accountFilter })) {
    const k = `deploy|${b.accountKey}|${b.service}`
    if (!m.has(k)) m.set(k, { key: k, tipo: 'deploy', nome: b.service ?? '?', account: b.accountKey, accountLabel: b.accountLabel, eventi: [] })
    m.get(k).eventi.push({
      t: b.at,
      fine: b.endedAt ? new Date(b.endedAt).getTime() : null,
      livello: esitoBuild(b),
      riavvio: b.kind === 'restart',
      aMano: b.aMano,
      chi: b.forcedBy ?? b.author ?? null,
      commit: b.commit ?? null,
      id: b.id,
    })
  }
  for (const c of crons ?? []) {
    if (!passa(c.account)) continue
    const eventi = segniCron(c, da, fino)
    if (!eventi.length) continue
    const primo = Math.min(...eventi.filter((e) => !e.futuro).map((e) => e.t))
    const lettaDa = perCron && (c.runs ?? []).length >= perCron && primo > da ? primo : null
    m.set(`cron|${c.key}`, { key: `cron|${c.key}`, tipo: 'cron', nome: nomeCron(c), account: c.account, accountLabel: c.accountLabel, cron: c.key, eventi, lettaDa })
  }
  const corsie = [...m.values()].map((c) => {
    c.eventi.sort((a, b) => a.t - b.t)
    const finiti = c.eventi.filter((e) => !e.futuro)
    const ultimo = finiti.at(-1) ?? null
    return { ...c, ultimo, rotta: ultimo?.livello === 'crit', falliti: finiti.filter((e) => e.livello === 'crit').length, corso: finiti.some((e) => e.livello === 'info') }
  })
  corsie.sort((a, b) => Number(b.rotta) - Number(a.rotta) || Number(b.corso) - Number(a.corso) || Number(Boolean(a.lettaDa)) - Number(Boolean(b.lettaDa)) || (b.ultimo?.t ?? 0) - (a.ultimo?.t ?? 0))
  return { da, now, fino, corsie }
}

// Gli eventi vicini fusi in un segno solo, dal piu' grave: su 24 ore larghe mille pixel venti corse
// dello stesso quarto d'ora sarebbero un segno sopra l'altro, e il rosso puo' finire sotto.
export function raggruppaSegni(eventi = [], { da, fino, fasce = 108 } = {}) {
  const passo = (fino - da) / fasce
  const m = new Map()
  for (const e of eventi) {
    if (e.t < da || e.t > fino) continue
    const i = Math.min(fasce - 1, Math.floor((e.t - da) / passo))
    const k = `${i}|${e.futuro ? 1 : 0}`
    if (!m.has(k)) m.set(k, { t: da + (i + 0.5) * passo, futuro: Boolean(e.futuro), livello: e.livello, eventi: [] })
    const g = m.get(k)
    g.eventi.push(e)
    if (rangoLivello(e.livello) < rangoLivello(g.livello)) g.livello = e.livello
  }
  return [...m.values()].sort((a, b) => a.t - b.t)
}

// Le tacche dell'asse: ore intere, ogni `ogni` ore, dentro la finestra.
export function tacche({ da, fino, ogni = 3 }) {
  const out = []
  const d = new Date(da)
  d.setMinutes(0, 0, 0)
  while (d.getHours() % ogni !== 0 || d.getTime() < da) d.setHours(d.getHours() + 1)
  for (; d.getTime() <= fino; d.setHours(d.getHours() + ogni)) out.push(d.getTime())
  return out
}

export const quota = (t, da, fino) => Math.max(0, Math.min(100, ((t - da) / (fino - da)) * 100))

