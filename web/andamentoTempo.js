// La vista «Nel tempo» di Rilasci e Cron: le stesse strisce e la stessa tabella per tutti e due. Qui si passa dalle
// serie di shared/tempiSerie.js e shared/cronSerie.js alle righe da disegnare. Puro, provato in
// test/andamento-tempo.test.js.
import { matchesAny } from './filters.js'
import { PEZZI, kpiTempi, perServizio, serieTempi } from '../shared/tempiSerie.js'
import { kpiCron, righeTabella, serieCron } from '../shared/cronSerie.js'

export const GIORNI = { deploy: [7, 30, 90], cron: [7, 30] }
const FASI = ['ci', 'attesa', 'coda', 'build', 'deploy']
const trova = (q, ...nomi) => !q.trim() || nomi.some((n) => String(n ?? '').toLowerCase().includes(q.trim().toLowerCase()))

export function andamentoRilasci(data, g, { giorni = 7, conti = [], servizi = [], q = '' } = {}) {
  const passa = (account, s) => matchesAny(account, conti) && matchesAny(s, servizi) && trova(q, s)
  const punti = (data?.punti ?? []).filter((p) => passa(p.a, p.s))
  // Dal push alla produzione quando GitHub si legge; altrimenti dall'avvio della build, e la pagina lo dice.
  const campo = punti.some((p) => p.lead != null) ? 'lead' : 'totale'
  const serie = serieTempi(punti, g)
  const kpi = kpiTempi(punti, { giorni })
  const linee = new Map(perServizio(punti, g, { campo, max: Infinity }).righe.map((r) => [r.k, r]))
  const righe = (data?.righe ?? [])
    .filter((r) => passa(r.account, r.servizio))
    .map((r) => {
      const k = `${r.account}|${r.servizio}`
      const suoi = punti.filter((p) => p.a === r.account && p.s === r.servizio)
      const ko = suoi.filter((p) => p.esito === 'ko').length
      const misura = r.lead ?? r.totale
      const fase = FASI.filter((f) => r[f]).sort((a, b) => r[b].p50 - r[a].p50)[0]
      return {
        k,
        nome: r.servizio,
        conto: r.accountLabel,
        n: suoi.length,
        ko,
        conEsito: suoi.length,
        p50: misura?.p50 ?? null,
        p90: misura?.p90 ?? null,
        valori: linee.get(k)?.valori ?? [],
        fase: fase ? { k: fase, p50: r[fase].p50 } : null,
        verde: r.ripristino,
        daStaging: r.daStaging,
        nonAbbinato: !r.daStaging && r.ambiente === 'produzione',
        lento: r.lenta ? { dopo: r.lenta.durationMs, prima: r.lenta.p50 } : null,
      }
    })
  return { campo, serie, kpi, righe, n: kpi.falliti?.tot ?? 0, pezzi: PEZZI.map((p) => p.k) }
}

export function andamentoCron(data, { conti = [], q = '' } = {}) {
  const suoi = (data?.crons ?? []).filter((c) => matchesAny(c.account, conti) && trova(q, c.nome, c.k))
  const righe = righeTabella(suoi).map((r) => ({
    k: r.k,
    nome: r.nome,
    conto: data.account?.[r.account]?.label ?? r.account,
    tipo: r.tipo,
    acceso: r.acceso,
    errore: r.errore ?? null,
    copertoDa: r.copertoDa ?? null,
    n: r.errore ? null : r.tot.corse,
    ko: r.tot.fallite,
    conEsito: r.tot.conEsito,
    saltate: r.tot.saltate,
    p50: r.finestra?.p50 ?? null,
    p90: r.finestra?.p90 ?? null,
    valori: r.p50 ?? [],
    lento: r.lento,
    ultima: r.ultima,
  }))
  return { serie: serieCron(suoi, { inizio: data?.inizio, passoMs: data?.passoMs, punti: data?.punti ?? 0 }), kpi: kpiCron(suoi), righe, uno: suoi.length === 1 ? suoi[0] : null }
}

// Di norma dal peggiore: chi fallisce di piu', poi chi e' rallentato, poi chi ci mette di piu'. Una colonna scelta
// vince; chi non ha quel numero sta in fondo in tutti e due i versi.
const VALORE = { n: (r) => r.n, ko: (r) => (r.ko == null || !r.conEsito ? null : r.ko / r.conEsito), saltate: (r) => r.saltate, p50: (r) => r.p50, verde: (r) => r.verde?.p50 ?? null }
export const COLONNE = Object.keys(VALORE)
export function ordinaAndamento(righe, ordine = null) {
  const nome = (a, b) => a.nome.localeCompare(b.nome) || a.k.localeCompare(b.k)
  const v = VALORE[ordine?.colonna]
  if (!v) return righe.toSorted((a, b) => (b.ko ?? 0) + (b.saltate ?? 0) - (a.ko ?? 0) - (a.saltate ?? 0) || Number(Boolean(b.lento)) - Number(Boolean(a.lento)) || (b.p50 ?? 0) - (a.p50 ?? 0) || nome(a, b))
  const segno = ordine.verso === 'su' ? -1 : 1
  return righe.toSorted((a, b) => {
    const [x, y] = [v(a), v(b)]
    if (x == null || y == null) return (x == null) - (y == null) || nome(a, b)
    return segno * (y - x) || nome(a, b)
  })
}

// Mai 0% con un fallimento dentro, mai 100% con uno riuscito.
export function percento(n, tot) {
  if (!tot || n == null) return null
  const p = (n / tot) * 100
  if (n > 0 && p < 1) return '<1%'
  return `${n < tot ? Math.min(99, Math.round(p)) : 100}%`
}
