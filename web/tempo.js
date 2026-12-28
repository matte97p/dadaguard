// Il tempo: rilasci e cron come segni sulla stessa scala. Fuori dal .jsx perche' i test girano con
// `node --test`, che non carica JSX. Tutto puro.
import { buildRecenti, esitoBuild, rangoLivello } from './adattatori.js'
import { livelloCorsa, nomeCron } from './rilasci.js'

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
    // «Rotta» si decide sull'ultimo giro FINITO: uno partito adesso non ha ancora rimesso a posto niente.
    const esito = finiti.findLast((e) => e.livello !== 'info')
    return { ...c, ultimo, rotta: esito?.livello === 'crit', falliti: finiti.filter((e) => e.livello === 'crit').length, corso: finiti.some((e) => e.livello === 'info') }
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

