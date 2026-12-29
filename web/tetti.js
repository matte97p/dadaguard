// Tutto quello che ha un tetto: i budget che ci siamo dati, le quote di AWS e il piano gratuito. Una domanda sola,
// «quanto manca?», quindi una lista sola, dal piu' vicino. Puro: lo leggono le pagine Limiti e Soldi e lo provano i test.
import { comandoAws } from '../shared/accessoAws.js'
import { livelloFree, livelloTetto } from './pages/spesaKit.js'

export const GRUPPI_TETTI = ['oltre', 'vicini', 'lontani']

// Solo una quota puo' essere rossa: oltre quella AWS rifiuta le richieste. Un budget superato e un piano gratuito finito
// sono soldi, e restano arancio.
const deiBudget = (b, conto) => ({
  key: `budget:${conto}:${b.name}`,
  tipo: 'budget',
  nome: b.name,
  conto,
  usato: b.actual,
  tetto: b.limit,
  unita: b.unit && b.unit !== 'USD' ? b.unit : '$',
  pct: b.actualPct ?? 0,
  previsto: b.forecast ?? null,
  previstoPct: b.forecastPct ?? null,
  periodo: b.timeUnit && b.timeUnit !== 'MONTHLY' ? b.timeUnit : null,
  stato: b.level,
  livello: b.level === 'ok' || !b.level ? 'ok' : 'warn',
  gruppo: b.level === 'over' ? 'oltre' : b.level === 'ok' || !b.level ? 'lontani' : 'vicini',
})
const delleQuote = (q, a) => ({
  key: `quota:${a.account ?? a.label}:${q.name}`,
  tipo: 'quota',
  nome: q.name,
  conto: a.label,
  usato: q.used,
  tetto: q.limit,
  unita: '',
  pct: q.pct,
  livello: livelloTetto(q.pct, 90, 80),
  gruppo: q.pct >= 100 ? 'oltre' : q.pct >= 80 ? 'vicini' : 'lontani',
})
const delGratuito = (x) => ({
  key: `free:${x.service}:${x.usageType}:${x.region ?? ''}`,
  tipo: 'freetier',
  nome: x.service,
  dettaglio: [x.usageType, x.region].filter(Boolean).join(' · '),
  conto: null,
  usato: x.used,
  tetto: x.limit,
  unita: x.unit ?? '',
  pct: x.pct,
  previsto: x.forecast ?? null,
  previstoPct: x.forecast != null && x.limit > 0 ? Math.round((x.forecast / x.limit) * 100) : null,
  livello: livelloFree(x.pct),
  gruppo: x.pct >= 100 ? 'oltre' : livelloFree(x.pct) === 'ok' ? 'lontani' : 'vicini',
})

// La percentuale che spiega perche' un tetto sta dove sta. Un budget al 37% e' «vicino» per la previsione, non per quello
// che ha speso: scritto «37%» accanto a un 84% sembrerebbe un errore. Vale per l'ordine, per la cifra e per la barra.
export function misura(v) {
  const futuro = v.tipo === 'budget' && v.previstoPct != null && (v.stato === 'willOver' || (v.stato === 'warn' && v.pct < 80))
  return { futuro, pct: (futuro ? v.previstoPct : v.pct) ?? 0 }
}

// Una scala sola per tutte le barre: tagliate a 100, un 104% e un 130% sarebbero lunghe uguali.
export const cimaTetti = (voci) => Math.max(100, ...voci.map((v) => misura(v).pct))

export function vociTetti({ budgets = null, quote = null, freetier = null, accountLabels = null } = {}) {
  const vede = (a) => a && !a.error && (!accountLabels || accountLabels.has(a.label))
  return [
    ...Object.values(budgets?.accounts ?? {}).filter(vede).flatMap((a) => (a.budgets ?? []).map((b) => deiBudget(b, a.label))),
    ...(quote?.accounts ?? []).filter(vede).flatMap((a) => (a.quotas ?? []).map((q) => delleQuote(q, a))),
    ...(freetier?.items ?? []).map(delGratuito),
  // Dentro un gruppo prima il rosso: una quota al 95% ferma qualcosa, un budget al 280% no.
  ].sort((a, b) => GRUPPI_TETTI.indexOf(a.gruppo) - GRUPPI_TETTI.indexOf(b.gruppo) || (b.livello === 'crit') - (a.livello === 'crit') || misura(b).pct - misura(a).pct || a.nome.localeCompare(b.nome))
}

// I servizi di un account che non hanno risposto, uno per motivo: «lambda, ec2: accesso negato».
const quoteMancanti = (a) => [...Map.groupBy(a.nonLette, (x) => x.error)].map(([motivo, righe]) => `${righe.map((x) => x.service).join(', ')}: ${motivo}`).join('; ')

// Le letture andate storte dentro a una risposta arrivata bene: un account negato non deve sembrare un account a posto.
export function tettiNonLetti({ budgets = null, quote = null, freetier = null, accountLabels = null } = {}) {
  const visibile = (a) => a && (!accountLabels || accountLabels.has(a.label))
  const vede = (a) => a?.error && visibile(a)
  return [
    ...(budgets?.error ? [{ cosa: 'budgets', errore: budgets.error }] : []),
    ...Object.values(budgets?.accounts ?? {}).filter(vede).map((a) => ({ cosa: 'budgets', conto: a.label, errore: a.error })),
    ...(quote?.accounts ?? []).filter(vede).map((a) => ({ cosa: 'quote', conto: a.label, errore: a.error })),
    ...(quote?.accounts ?? []).filter((a) => !a?.error && a?.nonLette?.length && visibile(a)).map((a) => ({ cosa: 'quote', conto: a.label, errore: quoteMancanti(a) })),
    ...(freetier?.error ? [{ cosa: 'freetier', errore: freetier.error }] : []),
  ]
}

// Le anomalie di costo viste da AWS, senza quelle che qualcuno ha gia' marcato come attese e senza quelle degli account
// nascosti dal filtro. Una di un account fuori dalla config resta: non si sa di chi e', e non deve sparire.
export const anomalieAperte = (budgets, accountLabels = null) =>
  (budgets?.anomalies ?? []).filter((a) => {
    const conto = budgets.accounts?.[a.accountKey]?.label
    return a.feedback !== 'YES' && (!accountLabels || !conto || accountLabels.has(conto))
  })

// Finita da piu' di una settimana: e' successa, ma non c'e' piu' niente da fermare. Senza date non si sa, e resta aperta.
const SETTIMANA_MS = 7 * 24 * 3_600_000
export function anomaliaPassata(a, now = Date.now()) {
  const fine = Date.parse(a.end ?? a.start ?? '')
  return Number.isFinite(fine) && now - fine > SETTIMANA_MS
}

// Il tipo di consumo di AWS senza la sigla della region, e le istanze come si dicono a voce: `EUC1-SpotUsage:m5.large` e'
// «Spot m5.large». Due anomalie dello stesso servizio si distinguono da qui. Quelli del Marketplace ripetono la region
// e usano il trattino basso: `EUC1-MP:EUC1_input_tokens-Units` e' «input tokens».
export const nomeConsumo = (u) =>
  (u ?? '')
    .replace(/^[A-Z]{2,4}\d{0,2}-/, '')
    .replace(/^MP:(?:[A-Z]{2,4}\d{0,2}_)?(.+?)(?:-Units)?$/, (_, nome) => nome.replaceAll('_', ' '))
    .replace(/^SpotUsage:/, 'Spot ')
    .replace(/^BoxUsage:/, 'On-Demand ') || null

// L'account id scritto quando lo si sa; altrimenti chiesto ad AWS, sulla stessa strada del comando (un `aws sts` annidato
// dentro un `tsh aws` cadrebbe di nuovo sul login SSO).
export function comandoBudget(nome, accesso) {
  const id = accesso?.accountId ? `'${accesso.accountId}'` : `"$(${comandoAws('aws sts get-caller-identity --query Account --output text', accesso)})"`
  return comandoAws(`aws budgets describe-budget --account-id ${id} --budget-name "${nome}"`, accesso)
}
