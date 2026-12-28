// I soldi, come elenco di cose da fare. Puro (niente JSX, niente fetch): lo legge la pagina Soldi e lo
// provano i test.
//
// Tre domande tenute separate, perche' chiedono tre azioni diverse:
//   · da recuperare     quello che si puo' smettere di pagare, col prezzo (risorse ferme e taglie);
//   · fuori dal previsto  budget sforati o che sforeranno, e le anomalie viste da AWS;
//   · vicino al tetto   quote e free tier: oltre, qualcosa si blocca o comincia a costare.
// Quello che non ha un prezzo certo resta in un gruppo a parte («da verificare»): sommarlo al resto
// darebbe un totale che nessuno sa giustificare.
import { buildItems } from './pages/wasteKit.js'
import { livelloFree, livelloTetto } from './pages/spesaKit.js'

const vcpu = (cpu) => (cpu == null ? '-' : `${(cpu / 1024).toLocaleString(undefined, { maximumFractionDigits: 2 })} vCPU`)
const gb = (mem) => (mem == null ? '-' : `${(mem / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} GB`)
const TIPI_LEVA = ['taglia', 'minimo', 'spot', 'orari', 'indici', 'morte', 'rds-taglia']

// Le tre frasi di una leva di efficienza (titolo, com'e' ora, cosa fare). Una funzione sola per
// Efficienza e Soldi: la stessa leva raccontata in due modi sembrerebbero due risparmi.
export function fraseLeva(l, { conto, t = (k) => k } = {}) {
  const d = l.dati ?? {}
  const x = {
    s: conto ? `${l.oggetto} (${conto})` : l.oggetto,
    n: d.minimo ?? d.n ?? d.servizi ?? d.repliche ?? 2,
    ore: d.oreFerme,
    gb: (d.gb ?? 0).toFixed(1),
    cpu: Math.round(d.cpuP95 ?? 0),
    mem: Math.round(d.memP95 ?? 0),
    memLibera: Math.round(d.memLiberaMin ?? 0),
    // `a` e' l'ambiente nelle leve di tutto un account, la taglia d'arrivo in quelle di una risorsa.
    a: conto ?? l.account,
  }
  if (d.da != null && d.a != null) {
    const oggetti = typeof d.da === 'object'
    x.da = oggetti ? `${vcpu(d.da.cpu)} · ${gb(d.da.memMb)}` : d.da
    x.a = oggetti ? `${vcpu(d.a.cpu)} · ${gb(d.a.memMb)}` : d.a
  }
  const tipo = TIPI_LEVA.includes(l.tipo) ? l.tipo : 'altro'
  return { titolo: t(`eff.card.leva.${tipo}.titolo`, x), ora: t(`eff.card.leva.${tipo}.ora`, x), fare: t(`eff.card.leva.${tipo}.fare`, x) }
}

// Quello che si puo' smettere di pagare. `voci` ha un prezzo ed e' ordinato da quello; `daVerificare`
// no (una risorsa accesa ma ferma puo' essere li' apposta).
export function vociRecupero({ sprechi = null, efficienza = null, accountLabels = null, t = (k) => k } = {}) {
  const visibile = (label) => !accountLabels || accountLabels.has(label)
  const voci = []
  const daVerificare = []
  for (const [conto, v] of Object.entries(sprechi ?? {})) {
    if (!v || v.error || !visibile(v.label)) continue
    for (const it of buildItems(v, t)) {
      if (it.level === 'riserva') continue
      const base = { key: `spreco:${conto}:${it.key}`, fonte: 'spreco', tipo: it.key, conto, contoLabel: v.label, region: v.region ?? null, titolo: it.title, ora: it.reason, risorse: it.names, comando: it.comando(it.names.map((n) => n.id)), livello: it.level, usd: it.usd ?? null }
      if (it.level === 'spreco' && it.usd > 0) voci.push(base)
      else daVerificare.push(base)
    }
  }
  for (const l of efficienza?.leve ?? []) {
    const label = efficienza.accounts?.[l.account]?.label ?? l.account
    if (!visibile(label) || !(l.usdMese > 0.5)) continue
    voci.push({ key: `leva:${l.account}:${l.tipo}:${l.oggetto}`, fonte: 'leva', tipo: l.risorsa, conto: l.account, contoLabel: label, oggetto: l.oggetto, ...fraseLeva(l, { t, conto: null }), come: l.come, rischio: l.rischio, usd: l.usdMese })
  }
  voci.sort((a, b) => b.usd - a.usd)
  return { voci, daVerificare, totale: voci.reduce((s, v) => s + v.usd, 0) }
}

// Dove vanno i soldi del mese, sommati fra gli ambienti: i primi `quanti` servizi e tutto il resto.
export function doveVanno(costi, { accountLabels = null, quanti = 5 } = {}) {
  const m = new Map()
  for (const a of Object.values(costi ?? {})) {
    if (!a || a.error || (accountLabels && !accountLabels.has(a.label))) continue
    for (const i of a.items ?? []) if (i.amount > 0) m.set(i.service, (m.get(i.service) ?? 0) + i.amount)
  }
  const tutti = [...m].map(([nome, usd]) => ({ nome, usd })).sort((a, b) => b.usd - a.usd)
  const primi = tutti.slice(0, quanti)
  const altri = tutti.slice(quanti)
  const totale = tutti.reduce((s, x) => s + x.usd, 0)
  return { totale, primi, altri: { quanti: altri.length, usd: altri.reduce((s, x) => s + x.usd, 0) } }
}

// I nomi di Cost Explorer sono lunghi e cominciano tutti uguale: il nome corto e' quello che si usa a
// voce.
export const nomeServizioAws = (n = '') =>
  n
    .replace(/^(Amazon|AWS)\s+/, '')
    .replace('Elastic Container Service', 'ECS')
    .replace('Relational Database Service', 'RDS')
    .replace(/^Elastic Compute Cloud.*$/, 'EC2')
    .replace('Simple Storage Service', 'S3')

// Quote e free tier oltre la soglia che merita uno sguardo, dalla piu' vicina al tetto.
export function viciniAlTetto({ quote = null, freetier = null, accountLabels = null } = {}) {
  const q = (quote?.accounts ?? [])
    .filter((a) => !a.error && (!accountLabels || accountLabels.has(a.label)))
    .flatMap((a) => (a.quotas ?? []).map((x) => ({ key: `quota:${a.account ?? a.label}:${x.name}`, tipo: 'quota', nome: x.name, conto: a.label, usato: x.used, tetto: x.limit, pct: x.pct, livello: livelloTetto(x.pct, 90, 80) })))
  const f = (freetier?.items ?? []).map((x) => ({ key: `free:${x.service}:${x.usageType}:${x.region ?? ''}`, tipo: 'freetier', nome: x.service, conto: null, unita: x.unit, usato: x.used, tetto: x.limit, pct: x.pct, livello: livelloFree(x.pct) }))
  return [...q, ...f].filter((x) => x.livello !== 'ok').sort((a, b) => b.pct - a.pct)
}
