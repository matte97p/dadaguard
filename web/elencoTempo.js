// Le righe del posto «Tempo» (`/tempo`, `/deploy`, `/cron`): un servizio rilasciato, un cron o una porta aperta a
// mano, ognuno col suo stato, cosa e' successo e i suoi segni sulla linea del tempo. Puro, provato in
// test/elenco-tempo.test.js; il disegno sta in components/ElencoTempo.jsx.
//
// Una forma sola per tutti e tre. Prima Deploy e Cron erano due pagine con due tabelle, due pannelli e due modi di
// scegliere il periodo, e Tempo una terza: la stessa domanda («cosa e' andato male, e si e' ripreso?») aveva tre
// risposte da imparare.
import { esitoBuild, rangoLivello } from './adattatori.js'
import { AZIONI_A_MANO, humanActor, isByHand, isManualRestart } from './deployKinds.js'
import { avvisoReaper, durataCorsa, durataTipica, livelloCorsa, motivoCorsa, nomeCron, statoCron } from './rilasci.js'
import { compactBuildReason, explainAwsError, fmtAgo, fmtMs, fmtSchedule, shortActor } from './format.js'

export const ORE = [24, 168, 720]
export const MOSTRA = ['tutto', 'problemi', 'corso', 'mano']
export const GRUPPI = ['crit', 'warn', 'info', 'ok', 'off']
// Chi sta bene non deve spingere via niente: se ne vedono tanti cosi', il resto su richiesta.
export const QUANTI = { crit: Infinity, warn: Infinity, info: Infinity, ok: 15, off: 5 }
const ORA = 3_600_000

const tempo = (x) => (x == null ? NaN : new Date(x).getTime())
export const fasePerBene = (type = '') => type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, ' ')
const portaDi = (b) => b?.kind === 'sg-open' || b?.kind === 'sg-close'
// Un riavvio fatto dal rilascio stesso non e' una notizia: e' il rilascio. Se pero' e' fallito si dice.
const dicePoco = (b) => isManualRestart(b) && !isByHand(b) && esitoBuild(b) !== 'crit'

// ── Rilasci ─────────────────────────────────────────────────────────────────────────────────────

// Un'apertura di porta, un hotfix o una shell riusciti sono ambra, non verdi: non sono guasti, ma sono la cosa da
// notare, e il verde insegnerebbe a non guardarli.
export function livelloBuild(b) {
  const l = esitoBuild(b)
  return l === 'ok' && (b.kind === 'sg-open' || b.trigger === 'hotfix' || b.kind === 'exec') ? 'warn' : l
}

// Chi l'ha avviata. «Forzato da» solo se dietro c'e' una PERSONA: su una pipeline e' il contrario, e chi legge si
// mette a cercare un collega che non esiste.
export function chiBuild(b, t = (k) => k) {
  if (b.forcedBy) return t(humanActor(b) ? 'deploys.forcedBy' : 'deploys.byActor', { who: shortActor(b.forcedBy) })
  if (b.trigger && b.trigger !== 'auto') return t(`deploys.trigger.${b.trigger}`)
  return b.author ? t('deploys.by', { who: shortActor(b.author) }) : t('rilasci.dep.dallaCi')
}

// Il motivo di AWS in una frase; senza una frase nostra, il comando fallito senza lo script intero.
const motivoBuild = (b, t) => {
  if (!b.failReason) return null
  const e = explainAwsError(b.failReason)
  return e?.key ? t(e.key, e.params) : compactBuildReason(b.failReason)
}

// Cosa e' successo, e la riga sotto: su un fallimento il motivo che da' AWS, su un'azione a mano cosa ha fatto.
export function cosaBuild(b, t = (k) => k) {
  const l = esitoBuild(b)
  if (isManualRestart(b)) {
    const frase = b.kind === 'restart' && !humanActor(b) ? (b.actorKind === 'ci' ? 'deploys.restartOfDeploy' : 'deploys.restartAuto') : AZIONI_A_MANO[b.kind].frase
    const porte = (b.porte ?? []).join(', ') || '?'
    if (l === 'crit') return { cosa: t(`tl.respinta.${b.kind}`, { porte }), hint: motivoBuild(b, t) }
    return { cosa: t(frase, { porte }), hint: null }
  }
  if (l === 'crit') return { cosa: b.failPhase ? t('deploys.failedIn', { phase: fasePerBene(b.failPhase) }) : t('rilasci.dep.cosa.fallito'), hint: motivoBuild(b, t) }
  if (l === 'info') return { cosa: b.phase ? t('rilasci.dep.cosa.inCorso', { fase: fasePerBene(b.phase) }) : t('tl.staUscendo'), hint: null }
  if (l === 'off') return { cosa: t('rilasci.dep.cosa.fermato'), hint: null }
  const dura = b.provider !== 'cloudflare' && b.durationMs != null
  // Un hotfix riuscito e' ambra: la riga dice subito perche', o sembra un rilascio qualunque colorato per sbaglio.
  if (b.trigger === 'hotfix') return { cosa: t('tl.hotfix'), hint: dura ? t('rilasci.dep.cosa.ok', { d: fmtMs(b.durationMs) }) : null }
  return { cosa: dura ? t('rilasci.dep.cosa.ok', { d: fmtMs(b.durationMs) }) : t('rilasci.dep.cosa.okSenzaDurata'), hint: null }
}

const eventoBuild = (b, i) => ({
  t: tempo(b.startedAt),
  fine: Number.isFinite(tempo(b.endedAt)) ? tempo(b.endedAt) : null,
  livello: livelloBuild(b),
  esito: esitoBuild(b),
  aMano: isByHand(b),
  id: String(b.id ?? `${b.project ?? b.service ?? ''}#${b.number ?? i}`),
  build: b,
})

// Lo stato di un servizio si legge sull'ultimo RILASCIO finito: uno partito adesso non ha ancora rimesso a posto
// niente, e un riavvio riuscito dopo un rilascio fallito non porta il codice nuovo.
function statoRilasci(eventi) {
  const rilascio = eventi.find((e) => !isManualRestart(e.build) && (e.esito === 'ok' || e.esito === 'crit'))
  const vivo = eventi.find((e) => e.esito === 'info')
  if (rilascio?.esito === 'crit') return ['crit', rilascio]
  if (vivo) return ['info', vivo]
  // Un'azione a mano respinta (un permesso che manca) non ha rotto niente: e' da guardare.
  if (eventi[0].esito === 'crit') return ['warn', eventi[0]]
  if (rilascio?.build.trigger === 'hotfix') return ['warn', rilascio]
  return ['ok', eventi[0]]
}

// Una porta aperta a mano resta da richiudere finche' l'ultima azione riuscita e' un'apertura.
function statoPorta(eventi) {
  const ultima = eventi.find((e) => e.esito === 'ok')
  return ultima?.build.kind === 'sg-open' ? ['warn', ultima] : ['ok', eventi[0]]
}

export function vociRilasci(deploys, { now = Date.now(), ore = 24, conti = [], t = (k) => k } = {}) {
  const da = now - ore * ORA
  const m = new Map()
  for (const [account, acc] of Object.entries(deploys ?? {})) {
    if (conti?.length && !conti.includes(account)) continue
    for (const [i, b] of (acc?.builds ?? []).entries()) {
      const e = eventoBuild(b, i)
      if (!Number.isFinite(e.t) || e.t < da) continue
      const nome = b.service || b.project || '?'
      const key = `${portaDi(b) ? 'porta' : 'deploy'}|${account}|${nome}`
      if (!m.has(key)) m.set(key, { key, tipo: portaDi(b) ? 'porta' : 'deploy', account, accountLabel: acc.label ?? account, nome, eventi: [] })
      m.get(key).eventi.push(e)
    }
  }
  return [...m.values()].map((v) => {
    v.eventi.sort((a, b) => b.t - a.t)
    const contano = v.eventi.filter((e) => !dicePoco(e.build))
    const buoni = contano.length ? contano : v.eventi
    // La riga racconta l'evento che ha deciso lo stato: sotto «Da sistemare» deve esserci il fallimento, anche se
    // dopo qualcuno ha aperto una shell per capirlo.
    const [livello, racconta] = v.tipo === 'porta' ? statoPorta(buoni) : statoRilasci(buoni)
    const { cosa, hint } = cosaBuild(racconta.build, t)
    const incorso = livello === 'crit' && buoni.some((e) => e.esito === 'info')
    const b = racconta.build
    return {
      ...v,
      titolo: v.tipo === 'porta' ? t('deploys.sgPort', { porte: [...new Set(v.eventi.flatMap((e) => e.build.porte ?? []))].join(', ') || '?' }) : v.nome,
      sotto: [v.accountLabel, v.tipo === 'porta' ? v.nome : null].filter(Boolean).join(' · '),
      livello,
      gruppo: livello,
      evento: racconta.id,
      cosa,
      hint: [hint, incorso ? t('tl.ancheInCorso') : null, livello === 'crit' && hint ? null : chiBuild(b, t), !(livello === 'crit' && hint) && b.commit ? String(b.commit).slice(0, 8) : null].filter(Boolean).join(' · ') || null,
      quando: b.inProgress ? racconta.t : racconta.fine ?? racconta.t,
      aMano: v.eventi.some((e) => e.aMano),
      inCorso: v.eventi.some((e) => e.esito === 'info'),
      lettaDa: null,
      cerca: [v.nome, ...v.eventi.flatMap((e) => [e.build.commit, e.build.author, e.build.forcedBy])],
    }
  })
}

// ── Cron ────────────────────────────────────────────────────────────────────────────────────────

// Le esecuzioni dell'orchestratore raggruppate per flusso, nella stessa forma dei cron AWS: l'elenco e' uno solo.
export function prefectComeCron(prefect = null) {
  return [...Map.groupBy(prefect?.runs ?? [], (r) => r.cron ?? '?')].map(([nome, runs]) => ({
    key: `prefect/${nome}`,
    name: nome,
    type: 'prefect',
    enabled: true,
    // Non dichiara una cadenza leggibile: meglio niente che un numero inventato.
    scheduleMinutes: null,
    nextRunAt: null,
    runs: runs.toSorted((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)),
  }))
}

export const ultimoPezzo = (nome) => String(nome ?? '').split('/').at(-1)
export const percorso = (nome) => String(nome ?? '').split('/').slice(0, -1).join('/')

export const tipoCron = (c) => (c?.type === 'lambda' || c?.type === 'prefect' ? c.type : 'ecs')

const eventoCorsa = (r, reaper = false) => ({
  t: tempo(r.startedAt),
  fine: Number.isFinite(tempo(r.endedAt)) ? tempo(r.endedAt) : null,
  livello: livelloCorsa(r),
  esito: r.outcome,
  id: String(r.id ?? r.startedAt),
  reaper,
  corsa: r,
})

// «Cosa e' successo» di un cron, e sotto quello che serve per decidere: il motivo, o quanto manca rispetto al solito.
export function cosaCron(c, stato, t = (k) => k, now = Date.now()) {
  const runs = c.runs ?? []
  const viva = runs.find((r) => r.running)
  const ultima = runs.find((r) => !r.running)
  const tipica = durataTipica(c)
  const guasto = avvisoReaper(c, t)
  if (viva) {
    const da = durataCorsa(viva, now) ?? 0
    if (ultima?.outcome === 'failed') return { cosa: t('rilasci.cron.inCorsoDopoFallita', { d: fmtMs(da) }), hint: guasto ?? motivoCorsa(ultima, t) }
    const solito = tipica ? t(da > tipica ? 'rilasci.cron.oltreSolito' : 'rilasci.cron.diSolito', { d: fmtMs(tipica) }) : t('rilasci.cron.senzaTipica')
    return { cosa: t('rilasci.cron.inCorsoDa', { d: fmtMs(da) }), hint: guasto ?? solito, quota: tipica ? da / tipica : null }
  }
  if (!runs.length) {
    if (stato === 'off') return { cosa: t('rilasci.cron.spento'), hint: t('rilasci.cron.spentoHint') }
    return { cosa: t(stato === 'ok' ? 'rilasci.cron.nonAttesa' : 'rilasci.cron.nonPartito'), hint: guasto ?? c.error ?? null }
  }
  const d = durataCorsa(ultima)
  if (ultima.outcome === 'failed') return { cosa: t('tl.corsa.ultimaFallita'), hint: guasto ?? motivoCorsa(ultima, t) }
  if (ultima.outcome === 'unknown') return { cosa: t('tl.corsa.ignota'), hint: guasto ?? motivoCorsa(ultima, t) }
  if (ultima.outcome === 'cancelled') return { cosa: t('tl.corsa.annullata'), hint: guasto }
  const bene = d != null ? t('tl.corsa.ok', { d: fmtMs(d) }) : t('tl.corsa.okSenzaDurata')
  // Il cron e' andato, chi lo riavvia no: la notizia e' quella, non la corsa riuscita.
  return guasto ? { cosa: guasto, hint: bene } : { cosa: bene, hint: null }
}

// `perCron` e' quante corse il server legge al massimo per ognuno. Chi gira ogni minuto ne ha molte di piu':
// `lettaDa` dice da quando si sa, e prima di li' il vuoto e' «non letto», non «non ha girato».
export function voceCron(c, { now = Date.now(), ore = 24, avanti = 0, perCron = null, t = (k) => k } = {}) {
  const da = now - ore * ORA
  const eventi = (c.runs ?? []).map((r) => eventoCorsa(r)).filter((e) => Number.isFinite(e.t)).sort((a, b) => b.t - a.t)
  const stato = statoCron(c)
  const { cosa, hint, quota = null } = cosaCron(c, stato, t, now)
  const primo = eventi.at(-1)?.t ?? null
  // Una «prossima» gia' passata e' un dato vecchio di qualche minuto, non un orario da aspettare.
  const poi = c.enabled === false || !(tempo(c.nextRunAt) > now) ? NaN : tempo(c.nextRunAt)
  const cadenza = c.scheduleMinutes ? fmtSchedule(`${c.scheduleMinutes}m`, t) : t(`runs.type.${tipoCron(c)}`)
  return {
    key: `cron|${c.key}`,
    tipo: 'cron',
    account: c.account ?? null,
    accountLabel: c.accountLabel ?? null,
    nome: c.name,
    // Il nome si legge, il percorso si consulta: davanti a cento righe con lo stesso prefisso non si trova niente.
    // Sotto c'e' il nome che lo stesso cron ha in «Adesso» e in «Servizi»: senza, sembravano due cose diverse.
    titolo: ultimoPezzo(nomeCron(c)),
    sotto: [c.accountLabel, cadenza, c.infra ? t('rilasci.cron.infra') : null, c.name && c.name !== ultimoPezzo(nomeCron(c)) ? c.name : percorso(nomeCron(c))].filter(Boolean).join(' · '),
    livello: stato,
    gruppo: stato,
    infra: Boolean(c.infra),
    eventi,
    evento: eventi.find((e) => e.esito === 'running')?.id ?? eventi[0]?.id ?? null,
    prossima: Number.isFinite(poi) ? poi : null,
    segniPoi: Number.isFinite(poi) && poi <= now + avanti * ORA ? [poi] : [],
    lettaDa: perCron && eventi.length >= perCron && primo > da ? primo : null,
    cosa,
    hint,
    quota,
    quando: eventi[0]?.t ?? null,
    aMano: false,
    inCorso: eventi.some((e) => e.esito === 'running'),
    cerca: [c.name, nomeCron(c), c.key, c.family, c.function, c.etichetta, c.codice],
    cron: c,
  }
}

export function vociCron(crons = [], { conti = [], ...o } = {}) {
  return crons.filter((c) => !conti?.length || conti.includes(c.account)).map((c) => voceCron(c, o))
}

// ── L'elenco ────────────────────────────────────────────────────────────────────────────────────

const trova = (v, q) => !q || [v.titolo, v.nome, ...v.cerca].some((x) => String(x ?? '').toLowerCase().includes(q))
const PASSA = {
  tutto: () => true,
  problemi: (v) => v.livello === 'crit' || v.livello === 'warn',
  corso: (v) => v.inCorso,
  mano: (v) => v.aMano,
}
export const passaMostra = (v, mostra) => (PASSA[mostra] ?? PASSA.tutto)(v)
export function filtraVoci(voci, { q = '', servizi = [] } = {}) {
  const cercato = q.trim().toLowerCase()
  return voci.filter((v) => (!servizi.length || servizi.includes(v.nome)) && trova(v, cercato))
}
export const contaMostra = (voci) => Object.fromEntries(MOSTRA.map((k) => [k, voci.filter((v) => passaMostra(v, k)).length]))

// Dal piu' grave; a pari gravita' chi si e' mosso per ultimo, e i cron dell'infrastruttura dopo quelli del prodotto.
export function ordinaVoci(voci) {
  return voci.toSorted((a, b) => rangoLivello(a.livello) - rangoLivello(b.livello) || Number(Boolean(a.infra)) - Number(Boolean(b.infra)) || (b.quando ?? 0) - (a.quando ?? 0) || a.titolo.localeCompare(b.titolo))
}
export function gruppiTempo(voci, { aperti = [] } = {}) {
  const ordinate = ordinaVoci(voci)
  return GRUPPI.map((k) => {
    const tutte = ordinate.filter((v) => v.gruppo === k)
    const righe = aperti.includes(k) ? tutte : tutte.slice(0, QUANTI[k])
    return { k, n: tutte.length, righe, altre: tutte.length - righe.length }
  }).filter((g) => g.n > 0)
}

// Un evento per riga, dal piu' recente. Le corse del reaper di un job ci sono, col suo nome accanto: in un elenco per
// orario una corsa fallita deve vedersi, di chiunque sia.
export function inOrdine(voci, { mostra = 'tutto', da = -Infinity } = {}) {
  const passa = { problemi: (e) => e.livello === 'crit' || e.livello === 'warn', corso: (e) => e.livello === 'info', mano: (e) => e.aMano }[mostra] ?? (() => true)
  const fuori = []
  for (const v of voci) {
    const reaper = (v.cron?.reaper?.runs ?? []).map((r) => eventoCorsa(r, true)).filter((e) => Number.isFinite(e.t))
    for (const e of [...v.eventi, ...reaper]) if (e.t >= da && passa(e)) fuori.push({ v, e })
  }
  return fuori.sort((a, b) => b.e.t - a.e.t)
}

// La frase di UN evento, per l'elenco in ordine di tempo e per il pannello.
export function cosaEvento(e, t = (k) => k) {
  if (e.build) return cosaBuild(e.build, t)
  const motivo = motivoCorsa(e.corsa, t)
  const chiave = { running: 'inCorso', failed: 'fallita', cancelled: 'annullata', unknown: 'ignota', scheduled: 'inCoda' }[e.esito] ?? 'andata'
  return { cosa: t(`tl.corsa.${chiave}`), hint: motivo }
}
export const durataEvento = (e, now = Date.now()) => (e.build ? (isManualRestart(e.build) || e.build.provider === 'cloudflare' || e.build.durationMs == null ? null : e.build.durationMs) : durataCorsa(e.corsa, now))

// ── La linea del tempo ──────────────────────────────────────────────────────────────────────────

// Gli eventi vicini fusi in un segno solo, dal piu' grave: venti corse nello stesso quarto d'ora sarebbero un segno
// sopra l'altro, e il rosso puo' finire sotto. Un evento da solo tiene la sua durata.
export function segniRiga(v, { da, fino, fasce = 60 }) {
  const passo = (fino - da) / fasce
  const m = new Map()
  const metti = (e, futuro) => {
    if (e.t < da || e.t > fino) return
    const i = Math.min(fasce - 1, Math.floor((e.t - da) / passo))
    const k = `${futuro ? 'poi' : 'x'}${i}`
    const g = m.get(k) ?? { k, da: da + i * passo, a: da + (i + 1) * passo, livello: e.livello, futuro, n: 0, id: e.id, t: e.t, aMano: false }
    if (rangoLivello(e.livello) < rangoLivello(g.livello)) Object.assign(g, { livello: e.livello, id: e.id, t: e.t })
    g.n += 1
    g.aMano ||= Boolean(e.aMano)
    if (e.fine && g.n === 1) g.a = Math.max(g.a, Math.min(fino, e.fine))
    m.set(k, g)
  }
  for (const e of v.eventi) if (!(e.build && dicePoco(e.build))) metti(e, false)
  for (const p of v.segniPoi ?? []) metti({ t: p, livello: 'off', id: null }, true)
  return [...m.values()].sort((a, b) => a.da - b.da)
}

// Le tacche dell'asse: ore intere sulla giornata, mezzanotti sopra.
export function tacche({ da, fino, ore = 24 }) {
  const giorni = ore > 24
  const ogni = ore > 168 ? 5 : ore > 24 ? 1 : 4
  const d = new Date(da)
  d.setMinutes(0, 0, 0)
  const avanza = (n) => (giorni ? d.setDate(d.getDate() + n) : d.setHours(d.getHours() + n))
  if (giorni) d.setHours(0)
  while (d.getTime() < da || (!giorni && d.getHours() % ogni)) avanza(1)
  const out = []
  for (; d.getTime() <= fino; avanza(ogni)) out.push(d.getTime())
  return out
}
export const quota = (x, da, fino) => Math.max(0, Math.min(100, ((x - da) / (fino - da)) * 100))

// ── Il verdetto ─────────────────────────────────────────────────────────────────────────────────

// Sulle voci di tutto l'ambiente, non su quelle filtrate: la frase deve restare vera con una ricerca dimenticata.
export function verdettoTempo(voci, tipo = 'tutto') {
  const n = (l) => voci.filter((v) => v.livello === l).length
  const crit = n('crit')
  const warn = n('warn')
  const corso = voci.filter((v) => v.inCorso).length
  const nome = { deploy: 'dep', cron: 'cron' }[tipo] ?? 'tutto'
  const code = corso ? ['tl.v.eInCorso', { n: corso }] : null
  if (crit) return { livello: 'crit', forte: [`tl.v.${nome}.rotti`, { n: crit }], resto: warn ? ['tl.v.eDaGuardare', { n: warn }] : code }
  if (warn) return { livello: 'warn', forte: [`tl.v.${nome}.guardare`, { n: warn }], resto: code }
  if (!voci.length) return { livello: null, forte: [`tl.v.${nome}.niente`, {}], resto: null }
  return { livello: 'ok', forte: [`tl.v.${nome}.bene`, {}], resto: code }
}

// Quale voce apre un indirizzo: `cron=` (i link di Slack), `apri=` (una riga di questa pagina) o un solo `service=`.
export function voceDaIndirizzo(params, voci) {
  if (params.get('cron')) return `cron|${params.get('cron')}`
  if (params.get('apri')) return params.get('apri')
  const s = (params.get('service') ?? '').split(',').filter(Boolean)
  if (s.length !== 1) return null
  const trovate = voci.filter((v) => v.nome === s[0])
  return trovate.length === 1 ? trovate[0].key : null
}

// `mostra` com'e' oggi, dai nomi di prima: i link salvati e quelli dei riepiloghi continuano a valere.
export function mostraDaIndirizzo(params) {
  const m = params.get('mostra')
  if (MOSTRA.includes(m)) return m
  return m === 'falliti' || params.get('problems') === '1' || params.get('status') === 'failed' ? 'problemi' : 'tutto'
}

export const quandoBreve = (ts, t = (k) => k, now = Date.now()) => (ts ? fmtAgo(ts, t, now) : '')
