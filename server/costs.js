import { CostExplorerClient, GetCostAndUsageCommand, GetCostCategoriesCommand } from '@aws-sdk/client-cost-explorer'
import { clientOpts } from './runtime/awsClient.js'
import { monthEndProjection } from '../shared/spesaSerie.js'

// Costo dell'account, mese corrente (MTD). Cost Explorer è GLOBALE → us-east-1, ~$0.01 a chiamata
// → SEMPRE on-demand. Separiamo per RECORD_TYPE: il CONSUMO (usage, per servizio) dai CREDITI/rimborsi,
// così il netto è leggibile → consumo lordo + crediti (negativi) = quanto paghi davvero.
// Intervallo del mese di riferimento per Cost Explorer (End è ESCLUSIVO). `month` = 'YYYY-MM'
// (assente/non valido → mese corrente). Per il mese in corso l'End è cappato a domani, così non si
// chiedono date future. Puro/testabile.
export function monthRange(month, now) {
  const valid = typeof month === 'string' && /^\d{4}-\d{2}$/.test(month)
  const y = valid ? Number(month.slice(0, 4)) : now.getUTCFullYear()
  const m = valid ? Number(month.slice(5, 7)) : now.getUTCMonth() + 1 // 1-12
  const start = `${y}-${String(m).padStart(2, '0')}-01`
  const firstOfNext = new Date(Date.UTC(y, m, 1)) // primo del mese successivo (End esclusivo)
  const tomorrow = new Date(now)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  const end = (firstOfNext <= tomorrow ? firstOfNext : tomorrow).toISOString().slice(0, 10)
  return { start, end }
}

export async function getCosts({ profile, roleArn, externalId, month, accountId, type, categoryName = COST_CATEGORY }) {
  const ce = new CostExplorerClient(clientOpts({ profile, roleArn, externalId, region: 'us-east-1' }))

  const { start, end } = monthRange(month, new Date())
  // Consolidated billing: il payer vede i costi di TUTTA l'org → senza filtro il suo card sommerebbe
  // anche gli altri account (doppioni). Quando l'id è noto, restringi al singolo account (LINKED_ACCOUNT).
  const filter = buildFilter({ accountId, type, categoryName })

  // paginazione: con molti servizi i Groups arrivano su più pagine (NextPageToken) → vanno
  // accumulati tutti, altrimenti il consumo risulta troncato (e il netto sbagliato).
  const groups = []
  let pageToken
  do {
    const res = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: start, End: end },
        Granularity: 'MONTHLY',
        Metrics: ['UnblendedCost'],
        Filter: filter,
        GroupBy: [
          { Type: 'DIMENSION', Key: 'SERVICE' },
          { Type: 'DIMENSION', Key: 'RECORD_TYPE' },
        ],
        NextPageToken: pageToken,
      }),
    )
    groups.push(...(res.ResultsByTime?.flatMap((r) => r.Groups ?? []) ?? []))
    pageToken = res.NextPageToken
  } while (pageToken)
  const agg = aggregateMonth(groups)
  return { period: { start, end }, currency: 'USD', ...agg }
}

// Le AI non sono "un servizio come gli altri": da sole possono valere la maggior parte del conto
// (da noi ~70%), e sommarle all'infrastruttura rende illeggibile l'andamento di QUEST'ULTIMA — sale
// l'uso dei modelli e sembra che sia cresciuto tutto. Bedrock è AWS; i modelli Claude sono fatturati
// via AWS Marketplace, non via Bedrock (vedi la trappola dei costi: non sono la stessa voce).
export function isAiService(service) {
  return /bedrock|marketplace/i.test(String(service ?? ''))
}

// Aggregazione dei gruppi [SERVICE, RECORD_TYPE] di un mese. Puro/testabile.
//
// I RECORD_TYPE non sono tutti consumo, e trattarli come tale è il modo classico di sbagliare il
// conto: `Credit`/`Refund` sono importi NEGATIVI (registrazioni, non uno sconto sul listino) e `Tax`
// è addebitata SOPRA il consumo. Prima le tasse finivano dentro il consumo per servizio, gonfiandolo.
//   consumo (listino) + tasse + crediti = quanto paghi davvero
export function aggregateMonth(groups = []) {
  const usageByService = new Map()
  let credits = 0 // crediti + rimborsi (negativi)
  let tax = 0
  let aiGross = 0
  for (const g of groups) {
    const [service, recordType] = g.Keys ?? []
    const amt = Number(g.Metrics?.UnblendedCost?.Amount ?? 0)
    if (recordType === 'Credit' || recordType === 'Refund') {
      credits += amt
      continue
    }
    if (recordType === 'Tax') {
      tax += amt
      continue
    }
    usageByService.set(service, (usageByService.get(service) ?? 0) + amt)
    if (isAiService(service)) aiGross += amt
  }

  // items = consumo per servizio (a listino, prima di crediti e tasse). Ogni riga porta se è AI:
  // il totale AI sta già in cima, ma senza il marcatore sulle righe non si vede DA COSA è fatto —
  // e su Cost Explorer i modelli arrivano col loro nome ("Claude Opus 5 (Amazon Bedrock Edition)"),
  // quindi la riga c'è già: manca solo dire che quella è la voce che alimenta il numero viola.
  const items = [...usageByService.entries()]
    .map(([service, amount]) => ({ service, amount, ai: isAiService(service) }))
    .filter((i) => Math.abs(i.amount) > 0.005)
    .sort((a, b) => b.amount - a.amount)

  const gross = items.reduce((s, i) => s + i.amount, 0)
  return { items, gross, tax, credits, aiGross, infraGross: gross - aiGross, total: gross + tax + credits }
}

// Proiezione di fine mese ("run-rate"): sta in shared/spesaSerie.js, perche' la usa anche la pagina
// (la proiezione di un servizio solo, nella dashboard giorno per giorno). Riesportata qui: il server e i
// test la prendono da sempre da questo file.
export { monthEndProjection }

// ─── Trend: 13 mesi, consumo a listino vs fatturato ──────────────────────────────────────────────
// "Quanto costa" senza "sta crescendo?" non fa agire nessuno: un numero solo non distingue un mese
// caro da una tendenza. Una CHIAMATA sola copre tutti i mesi (granularità mensile su un periodo
// lungo), non una al mese: Cost Explorer si paga a richiesta.

// Finestra del trend: `months` mesi che FINISCONO col mese corrente (incluso, in corso). End è
// esclusivo → il primo del mese prossimo. Puro/testabile.
export function trendRange(now, months = 13) {
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth() // 0-11
  const start = new Date(Date.UTC(y, m - (months - 1), 1))
  const end = new Date(Date.UTC(y, m + 1, 1))
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) }
}

// Un mese per riga, con le voci già separate (vedi aggregateMonth). `partial` marca il mese in corso:
// sul grafico va tratteggiato, altrimenti l'ultimo punto sembra un crollo (è solo un mese incompleto).
// Puro/testabile.
export function aggregateTrend(resultsByTime = [], nowMonth = null) {
  return resultsByTime.map((r) => {
    const month = String(r?.TimePeriod?.Start ?? '').slice(0, 7)
    const a = aggregateMonth(r?.Groups ?? [])
    return {
      month,
      usage: a.gross, // a listino, prima di crediti e tasse
      aiUsage: a.aiGross,
      infraUsage: a.infraGross,
      tax: a.tax,
      credits: a.credits,
      invoiced: a.total, // quanto pagato davvero
      partial: nowMonth ? month === nowMonth : false,
    }
  })
}

export async function getCostTrend({ profile, roleArn, externalId, accountId, months = 13, type, categoryName = COST_CATEGORY, now = new Date() }) {
  const ce = new CostExplorerClient(clientOpts({ profile, roleArn, externalId, region: 'us-east-1' }))
  const { start, end } = trendRange(now, months)
  const filter = buildFilter({ accountId, type, categoryName })
  const results = []
  let pageToken
  do {
    const res = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: start, End: end },
        Granularity: 'MONTHLY',
        Metrics: ['UnblendedCost'],
        Filter: filter,
        GroupBy: [
          { Type: 'DIMENSION', Key: 'SERVICE' },
          { Type: 'DIMENSION', Key: 'RECORD_TYPE' },
        ],
        NextPageToken: pageToken,
      }),
    )
    // Paginando, lo STESSO mese può tornare su più pagine: i gruppi si fondono per mese, altrimenti
    // si otterrebbero due punti per lo stesso mese (e un grafico a zig-zag inventato).
    for (const r of res.ResultsByTime ?? []) {
      const seen = results.find((x) => x.TimePeriod?.Start === r.TimePeriod?.Start)
      if (seen) seen.Groups = [...(seen.Groups ?? []), ...(r.Groups ?? [])]
      else results.push({ ...r, Groups: [...(r.Groups ?? [])] })
    }
    pageToken = res.NextPageToken
  } while (pageToken)
  const nowMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  return { currency: 'USD', months: aggregateTrend(results, nowMonth) }
}

// ─── Giorno per giorno: la dashboard della scheda Andamento ─────────────────────────────────────
// «Quanto stiamo spendendo» guardato a mesi arriva tardi: un servizio che raddoppia oggi si vede nel
// totale del mese fra tre settimane. Qui un valore al giorno per servizio, sugli ultimi 30 o 90 giorni.
//
// Quanto costa, scritto perche' e' il vincolo del disegno. UNA GetCostAndUsage per account copre la
// finestra intera: granularita' DAILY, raggruppata per [SERVICE, RECORD_TYPE]. Il secondo
// raggruppamento non e' un capriccio: e' quello del mese (getCosts), e serve a tenere fuori dal
// consumo per servizio crediti e tasse con le stesse regole (vedi aggregateMonth), invece di inventarne
// altre. Cost Explorer pagina (NextPageToken) quando i gruppi sono tanti e ogni pagina e' una richiesta:
//   costo di un caricamento = 0,01 $ x account x pagine (di solito una; 90 giorni x 40 servizi possono
//   farne due o tre)
//   al giorno, nel caso peggiore = 0,01 $ x account x pagine x 2 finestre x 4 (cache di 6 ore in
//   index.js), cioe' 0,24 $ al giorno per tre account a una pagina, chiunque apra la pagina.
// Il filtro Livello (Cost Category), se scelto, e' una chiave di cache in piu', come per gli altri.
export const GIORNI_SPESA = [30, 90]

// La finestra dalla query: 30 o 90, e qualsiasi altra cosa diventa la piu' vicina delle due. Un
// numero libero vorrebbe dire una chiave di cache per numero, cioe' una chiamata a pagamento per
// ogni valore che qualcuno scrive nell'indirizzo. Puro.
export function giorniSpesa(q) {
  const n = Number(q)
  return Number.isFinite(n) && n >= 60 ? 90 : 30
}

const ymd = (d) => d.toISOString().slice(0, 10)

// [start, end) della richiesta: `giorni` giorni che finiscono OGGI incluso (End esclusivo = domani), e
// comunque dal primo del mese, perche' «questo mese finora» va contato tutto anche il 31 con la
// finestra di 30 giorni. Date UTC: Cost Explorer ragiona in UTC. Puro/testabile.
export function dailyRange(now, giorni = 30) {
  const fine = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
  const finestra = new Date(fine.getTime() - giorni * 86_400_000)
  const mese = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  return { start: ymd(finestra < mese ? finestra : mese), end: ymd(fine) }
}

// ResultsByTime giornalieri (gruppi [SERVICE, RECORD_TYPE]) nella forma compatta della pagina: le date
// della finestra, e per servizio un importo al giorno nello stesso ordine. Ogni giorno passa da
// aggregateMonth, quindi la regola su crediti e tasse e' la stessa del mese:
//   consumo (listino) + tasse + crediti = quanto paghi davvero, giorno per giorno.
// I giorni senza righe ci sono lo stesso, a zero: un giorno che manca sull'asse sembra un buco nei dati,
// ed e' invece un giorno in cui non si e' speso. Importi al centesimo: la risposta resta piccola
// (90 giorni x 40 servizi sono qualche decina di KB) e il centesimo e' gia' la precisione del conto.
// Puro/testabile.
export function aggregateDaily(resultsByTime = [], { start, end } = {}) {
  const giorni = []
  for (let g = start; g && g < end; ) {
    giorni.push(g)
    const d = new Date(`${g}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + 1)
    g = ymd(d)
  }
  const pos = new Map(giorni.map((g, i) => [g, i]))
  const cent = (x) => Math.round(x * 100) / 100
  const servizi = new Map()
  const crediti = giorni.map(() => 0)
  const tasse = giorni.map(() => 0)
  for (const r of resultsByTime) {
    const i = pos.get(String(r?.TimePeriod?.Start ?? '').slice(0, 10))
    if (i == null) continue
    const a = aggregateMonth(r.Groups ?? [])
    crediti[i] += a.credits
    tasse[i] += a.tax
    for (const it of a.items) {
      if (!servizi.has(it.service)) servizi.set(it.service, { servizio: it.service, ai: it.ai, valori: giorni.map(() => 0), totale: 0 })
      const s = servizi.get(it.service)
      s.valori[i] += it.amount
      s.totale += it.amount
    }
  }
  return {
    giorni,
    servizi: [...servizi.values()]
      .sort((a, b) => b.totale - a.totale)
      .map(({ servizio, ai, valori }) => ({ servizio, ai, valori: valori.map(cent) })),
    crediti: crediti.map(cent),
    tasse: tasse.map(cent),
  }
}

export async function getCostDaily({ profile, roleArn, externalId, accountId, type, categoryName = COST_CATEGORY, giorni = 30, now = new Date() }) {
  const ce = new CostExplorerClient(clientOpts({ profile, roleArn, externalId, region: 'us-east-1' }))
  const { start, end } = dailyRange(now, giorni)
  // Stesso filtro degli altri: sul payer, senza `accountId`, Cost Explorer risponde con tutta l'org e
  // la sua riga sommerebbe gli altri account (doppioni).
  const filter = buildFilter({ accountId, type, categoryName })
  const results = []
  let pageToken
  do {
    const res = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: start, End: end },
        Granularity: 'DAILY',
        Metrics: ['UnblendedCost'],
        Filter: filter,
        GroupBy: [
          { Type: 'DIMENSION', Key: 'SERVICE' },
          { Type: 'DIMENSION', Key: 'RECORD_TYPE' },
        ],
        NextPageToken: pageToken,
      }),
    )
    // Come nel trend: paginando, lo stesso giorno puo' tornare su due pagine, e i gruppi si fondono.
    for (const r of res.ResultsByTime ?? []) {
      const seen = results.find((x) => x.TimePeriod?.Start === r.TimePeriod?.Start)
      if (seen) seen.Groups = [...(seen.Groups ?? []), ...(r.Groups ?? [])]
      else results.push({ ...r, Groups: [...(r.Groups ?? [])] })
    }
    pageToken = res.NextPageToken
  } while (pageToken)
  return { period: { start, end }, currency: 'USD', oggi: ymd(now), ...aggregateDaily(results, { start, end }) }
}

// ─── Attribuzione per COMPONENTE (tag di allocazione costi) ──────────────────────────────────────
// Il servizio AWS dice COSA costa (RDS, S3), il tag dice DI CHI è (reporting-db, teleport): è il
// secondo che fa decidere. Richiede che il tag sia attivato come "cost allocation tag" — se non lo è,
// Cost Explorer risponde con tutto in `untagged` (e lo diciamo, invece di mostrare una lista vuota).
// Il nome del tag è CASE-SENSITIVE in Cost Explorer, e sbagliare la maiuscola non dà errore: dà
// tutto "non taggato". Da noi il tag attivo è `Component` (verificato con
// `aws ce list-cost-allocation-tags --status Active`, che è anche il modo di controllarlo altrove).
export const COMPONENT_TAG = process.env.DADAGUARD_COMPONENT_TAG || 'Component'

// Gruppi [TAG, SERVICE] → componenti ordinati per spesa, ognuno col dettaglio per servizio AWS.
// Le chiavi TAG arrivano come `chiave$valore` (valore vuoto = risorsa non taggata). Puro/testabile.
//
// Qui NON si filtrano crediti e tasse: Cost Explorer ammette due soli raggruppamenti, e con
// [TAG, SERVICE] il tipo di record non arriva affatto. L'esclusione la fa la QUERY (vedi
// `notCreditsOrTax`), altrimenti i crediti — che sono negativi — si sottrarrebbero al componente
// sbagliato e l'attribuzione mentirebbe.
export function aggregateComponents(groups = [], tagKey = COMPONENT_TAG) {
  const byComponent = new Map()
  for (const g of groups) {
    const [rawTag, service] = g.Keys ?? []
    const amt = Number(g.Metrics?.UnblendedCost?.Amount ?? 0)
    const value = String(rawTag ?? '').slice(String(tagKey).length + 1) // via il prefisso `chiave$`
    const key = value || null // null = non taggato: la UI lo dice a parole, non lo nasconde
    if (!byComponent.has(key)) byComponent.set(key, { component: key, amount: 0, services: new Map() })
    const c = byComponent.get(key)
    c.amount += amt
    c.services.set(service, (c.services.get(service) ?? 0) + amt)
  }
  return [...byComponent.values()]
    .map((c) => ({
      component: c.component,
      amount: c.amount,
      services: [...c.services.entries()]
        .map(([service, amount]) => ({ service, amount }))
        .filter((i) => Math.abs(i.amount) > 0.005)
        .sort((a, b) => b.amount - a.amount),
    }))
    .filter((c) => Math.abs(c.amount) > 0.005)
    .sort((a, b) => b.amount - a.amount)
}

// Solo consumo: crediti/rimborsi (negativi) e tasse (addebitate sopra) non appartengono a un
// componente né a un livello.
const NOT_RECORDS = { Not: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Credit', 'Refund', 'Tax'] } } }

// Cost Category «Livello» (da noi: compute, database, storage, llms, deploy…): è il filtro "TYPE"
// della pagina di analytics. Sovrascrivibile perché il NOME della category è una scelta di chi
// l'ha creata, non una costante di AWS. È la PREDEFINITA: le altre category dell'account si
// scelgono dal menu, e il loro elenco si deduce da Cost Explorer (getCostCategoryNames).
export const COST_CATEGORY = process.env.DADAGUARD_COST_CATEGORY || 'Livello'

// Le category da NON mostrare nel menu, separate da virgola (DADAGUARD_COST_CATEGORIES_HIDDEN): una
// category che serve a un report o a un budget, ma che a chi guarda la pagina non dice niente. La
// predefinita non si nasconde: è quella che la pagina usa quando non si sceglie.
export function categorieNascoste(valore = process.env.DADAGUARD_COST_CATEGORIES_HIDDEN) {
  return String(valore ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
}

// Le Cost Category che esistono, lette da Cost Explorer invece che scritte in config: chi ne crea
// una nuova la ritrova nel menu senza toccare niente. GetCostCategories senza nome restituisce i
// NOMI delle category con spesa nella finestra; tredici mesi coprono anche una category nata da
// poco o usata a tratti. Si paga come ogni chiamata di Cost Explorer: chi la usa la tiene in cache.
export async function getCostCategoryNames({ profile, roleArn, externalId, now = new Date() }) {
  const ce = new CostExplorerClient(clientOpts({ profile, roleArn, externalId, region: 'us-east-1' }))
  const { start, end } = trendRange(now, 13)
  const nomi = new Set()
  let pageToken
  do {
    const res = await ce.send(new GetCostCategoriesCommand({ TimePeriod: { Start: start, End: end }, NextPageToken: pageToken }))
    for (const n of res.CostCategoryNames ?? []) if (n) nomi.add(n)
    pageToken = res.NextPageToken
  } while (pageToken)
  return [...nomi]
}

// L'elenco per il menu: la predefinita sempre (è quella che si usa quando non si sceglie, anche se
// Cost Explorer non ha risposto), poi le altre in ordine alfabetico, senza doppioni e senza quelle
// nascoste. Una nascosta non si può nemmeno chiedere: scegliCategoria legge questo elenco. Puro/testabile.
export function ordinaCategorie(nomi = [], predefinita = COST_CATEGORY, nascoste = categorieNascoste()) {
  const altre = [...new Set(nomi)].filter((n) => n && n !== predefinita && !nascoste.includes(n)).sort((a, b) => a.localeCompare(b))
  return [predefinita, ...altre]
}

// La category di una richiesta: quella chiesta solo se esiste davvero, altrimenti la predefinita.
// Un nome qualsiasi non arriva a Cost Explorer: ogni chiamata si paga, e una category inesistente
// risponde tutto «non categorizzato», che si legge come un dato invece che come un errore.
export function scegliCategoria(richiesta, nomi = [], predefinita = COST_CATEGORY) {
  return typeof richiesta === 'string' && nomi.includes(richiesta) ? richiesta : predefinita
}

// Il filtro di una richiesta, in un posto solo. `And` di Cost Explorer vuole ALMENO DUE termini:
// con un termine si passa quello nudo, con zero si passa `undefined` (nessun filtro) — mandare un
// `And` di un elemento è un errore di validazione, non un filtro più semplice. Puro/testabile.
export function buildFilter({ accountId, type, onlyUsage = false, categoryName = COST_CATEGORY } = {}) {
  const terms = []
  if (accountId) terms.push({ Dimensions: { Key: 'LINKED_ACCOUNT', Values: [String(accountId)] } })
  // `type` vuoto o 'all' = nessun filtro. Il valore speciale '__none__' seleziona ciò che NON è
  // categorizzato: `Values: ['']` non funziona, si nega l'insieme dei valori noti… che non conosciamo
  // qui, quindi il non-categorizzato si guarda dalla ripartizione, non dal filtro.
  if (type && type !== 'all' && type !== '__none__') {
    terms.push({ CostCategories: { Key: categoryName, Values: [String(type)] } })
  }
  if (onlyUsage) terms.push(NOT_RECORDS)
  if (terms.length === 0) return undefined
  if (terms.length === 1) return terms[0]
  return { And: terms }
}

// Nome storico, ora un caso particolare di buildFilter (tenuto perché i test lo fissano).
export function notCreditsOrTax(accountFilter) {
  return accountFilter ? { And: [accountFilter, NOT_RECORDS] } : NOT_RECORDS
}

export async function getCostByComponent({ profile, roleArn, externalId, accountId, month, type, categoryName = COST_CATEGORY, tagKey = COMPONENT_TAG }) {
  const ce = new CostExplorerClient(clientOpts({ profile, roleArn, externalId, region: 'us-east-1' }))
  const { start, end } = monthRange(month, new Date())
  const filter = buildFilter({ accountId, type, categoryName, onlyUsage: true })
  const groups = []
  let pageToken
  do {
    const res = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: start, End: end },
        Granularity: 'MONTHLY',
        Metrics: ['UnblendedCost'],
        Filter: filter,
        GroupBy: [
          { Type: 'TAG', Key: tagKey },
          { Type: 'DIMENSION', Key: 'SERVICE' },
        ],
        NextPageToken: pageToken,
      }),
    )
    groups.push(...(res.ResultsByTime?.flatMap((r) => r.Groups ?? []) ?? []))
    pageToken = res.NextPageToken
  } while (pageToken)
  const components = aggregateComponents(groups, tagKey)
  return { period: { start, end }, currency: 'USD', tagKey, components }
}

// ─── Ripartizione per LIVELLO (Cost Category) ────────────────────────────────────────────────────
// È il "TYPE" della pagina di analytics: raggruppa la spesa per categoria di costo (compute,
// database, storage, llms…) invece che per servizio AWS. Una Cost Category è definita sul payer ma
// si legge ANCHE dagli account membri (verificato: staging risponde con i suoi livelli), quindi non
// serve interrogare il payer per tutti.
//
// Doppio scopo: la ripartizione da mostrare, e i VALORI per il menu del filtro — così non serve una
// chiamata in più solo per sapere quali livelli esistono.

// Gruppi [COST_CATEGORY, SERVICE] → livelli ordinati per spesa, con il dettaglio per servizio.
// Le chiavi arrivano come `Nome$valore` (valore vuoto = spesa non categorizzata, che NON si nasconde:
// una categorizzazione incompleta va vista, altrimenti si legge come completa). Puro/testabile.
export function aggregateCategories(groups = [], categoryName = COST_CATEGORY) {
  const byLevel = new Map()
  for (const g of groups) {
    const [rawKey, service] = g.Keys ?? []
    const amt = Number(g.Metrics?.UnblendedCost?.Amount ?? 0)
    const value = String(rawKey ?? '').slice(String(categoryName).length + 1)
    const key = value || null
    if (!byLevel.has(key)) byLevel.set(key, { category: key, amount: 0, services: new Map() })
    const c = byLevel.get(key)
    c.amount += amt
    c.services.set(service, (c.services.get(service) ?? 0) + amt)
  }
  return [...byLevel.values()]
    .map((c) => ({
      category: c.category,
      amount: c.amount,
      services: [...c.services.entries()]
        .map(([service, amount]) => ({ service, amount }))
        .filter((i) => Math.abs(i.amount) > 0.005)
        .sort((a, b) => b.amount - a.amount),
    }))
    .filter((c) => Math.abs(c.amount) > 0.005)
    .sort((a, b) => b.amount - a.amount)
}

export async function getCostByCategory({ profile, roleArn, externalId, accountId, month, categoryName = COST_CATEGORY }) {
  const ce = new CostExplorerClient(clientOpts({ profile, roleArn, externalId, region: 'us-east-1' }))
  const { start, end } = monthRange(month, new Date())
  // Nessun filtro `type` qui: questa È la vista che mostra i livelli, filtrarla su uno solo la
  // renderebbe una riga sola e toglierebbe i valori al menu.
  const filter = buildFilter({ accountId, onlyUsage: true })
  const groups = []
  let pageToken
  do {
    const res = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: start, End: end },
        Granularity: 'MONTHLY',
        Metrics: ['UnblendedCost'],
        Filter: filter,
        GroupBy: [
          { Type: 'COST_CATEGORY', Key: categoryName },
          { Type: 'DIMENSION', Key: 'SERVICE' },
        ],
        NextPageToken: pageToken,
      }),
    )
    groups.push(...(res.ResultsByTime?.flatMap((r) => r.Groups ?? []) ?? []))
    pageToken = res.NextPageToken
  } while (pageToken)
  return { period: { start, end }, currency: 'USD', categoryName, categories: aggregateCategories(groups, categoryName) }
}
