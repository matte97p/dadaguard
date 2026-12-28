// La pagina Spesa, senza JSX: quale mese si guarda, da cosa e' fatta la sua spesa, e se cresce. Lo legge la pagina e lo
// provano i test.
//
// Un periodo solo per tutta la pagina: il MESE scelto. I giorni, l'elenco e il confronto parlano sempre di quello, cosi'
// due numeri vicini non vengono mai da due finestre diverse.
import { totaliGiorno, unisciConti } from '../shared/spesaSerie.js'

export const PER = ['servizio', 'livello', 'componente', 'ambiente']

const MESE = /^\d{4}-(0[1-9]|1[0-2])$/

// Lo stato dall'indirizzo: una vista si manda con un link. Un mese scritto male, o nel futuro, torna a quello corrente.
export function statoSpesa(params, corrente) {
  const mese = params.get('mese') ?? ''
  return {
    mese: MESE.test(mese) && mese <= corrente ? mese : corrente,
    per: PER.includes(params.get('per')) ? params.get('per') : 'servizio',
    livello: params.get('livello') || null,
    categoria: params.get('categoria') || '',
  }
}

// Le schede di prima portano dove adesso sta la risposta: gli sprechi e i budget hanno un posto solo.
export function vecchiaScheda(pagina, params) {
  if (pagina === '/spesa') {
    const tab = params.get('tab')
    if (tab === 'sprechi') return '/soldi'
    if (tab === 'budget') return '/limiti'
    return tab ? '/spesa' : null
  }
  if (pagina === '/efficienza') return params.get('lente') === 'squadra' ? '/spesa?per=componente' : null
  if (pagina === '/limiti') return params.has('tab') ? '/limiti' : null
  return null
}

// I mesi da quando si spende: prima della prima spesa non c'e' niente da scegliere, e una fila di zeri occupa mezza riga.
export function mesiSpesi(mesi) {
  const primo = mesi.findIndex((m) => Math.abs(m.usage) > 0.005)
  return primo < 0 ? mesi.slice(-1) : mesi.slice(primo)
}

export function mesePrima(mese) {
  const [a, m] = mese.split('-').map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`
}

const giorniDelMese = (mese) => new Date(Date.UTC(Number(mese.slice(0, 4)), Number(mese.slice(5)), 0)).getUTCDate()
const giorno = (mese, d) => `${mese}-${String(d).padStart(2, '0')}`

// La spesa giornaliera del solo mese scelto, dal primo all'ultimo giorno: quelli che devono ancora venire sono `null`,
// cosi' il disegno dice anche a che punto del mese siamo. `null` se quel mese e' fuori dalla finestra letta: un mese
// letto a meta' sembrerebbe un mese piu' economico.
export function soloMese(dati, mese) {
  if (!dati?.giorni?.length || dati.giorni[0] > giorno(mese, 1) || dati.giorni.at(-1) < giorno(mese, 1)) return null
  const giorni = Array.from({ length: giorniDelMese(mese) }, (_, i) => giorno(mese, i + 1))
  const posto = new Map(dati.giorni.map((g, i) => [g, i]))
  const prendi = (v = []) => giorni.map((g) => (posto.has(g) ? v[posto.get(g)] ?? 0 : null))
  return {
    ...dati,
    giorni,
    servizi: (dati.servizi ?? []).map((s) => ({ ...s, valori: prendi(s.valori) })),
    crediti: prendi(dati.crediti),
    tasse: prendi(dati.tasse),
  }
}

// Gli acquisti UNA TANTUM del mese (un abbonamento annuale pagato in un giorno): dentro al grafico dei giorni schiaccerebbero
// tutti gli altri a una riga piatta. Escono dal disegno, col loro nome e il loro giorno, e restano nei totali e nell'elenco.
// Uno e' una tantum se quasi tutto cade in un giorno solo e quel giorno pesa piu' di tutto il resto messo insieme.
export function unaTantum(dati) {
  const giorni = dati?.giorni ?? []
  const servizi = dati?.servizi ?? []
  const acquisti = servizi.flatMap((s) => {
    const totale = s.valori.reduce((a, v) => a + (v ?? 0), 0)
    const i = s.valori.reduce((m, v, k) => ((v ?? 0) > (s.valori[m] ?? 0) ? k : m), 0)
    const picco = s.valori[i] ?? 0
    const resto = servizi.reduce((a, x) => a + (x === s ? 0 : x.valori[i] ?? 0), 0)
    return totale > 0 && picco >= totale * 0.9 && picco > resto * 2 && picco >= 100 ? [{ servizio: s.servizio, giorno: giorni[i], usd: picco }] : []
  })
  const fuori = new Set(acquisti.map((a) => a.servizio))
  return { acquisti, dati: fuori.size ? { ...dati, servizi: servizi.filter((s) => !fuori.has(s.servizio)) } : dati }
}

// Il mese contro quello prima, sugli STESSI giorni: a meta' mese il confronto col mese intero direbbe sempre che si
// spende meno. Oggi non conta, perche' e' a meta'. `null` se il mese prima non si e' letto tutto.
export function stessiGiorni(dati, mese, valori) {
  const prima = mesePrima(mese)
  if (!dati?.giorni?.length || !valori || dati.giorni[0] > giorno(prima, 1)) return null
  const fino = dati.oggi?.startsWith(mese) ? Number(dati.oggi.slice(8)) - 1 : 31
  if (fino < 1) return null
  let ora = 0
  let allora = 0
  dati.giorni.forEach((g, i) => {
    if (Number(g.slice(8)) > fino) return
    if (g.startsWith(mese)) ora += valori[i] ?? 0
    else if (g.startsWith(prima)) allora += valori[i] ?? 0
  })
  return { ora, prima: allora, giorni: Math.min(fino, giorniDelMese(mese)), variazione: allora > 0.005 ? (ora - allora) / allora : null, nuovo: allora <= 0.005 && ora > 0.005 }
}

// Da quanto un aumento merita il colore: un quarto in piu', e non per pochi spiccioli.
export const cresce = (c) => Boolean(c && ((c.variazione >= 0.25 && c.ora - c.prima >= 5) || (c.nuovo && c.ora >= 5)))

const visibili = (dati, accountLabels) => Object.entries(dati ?? {}).filter(([, a]) => a && !a.error && (!accountLabels || accountLabels.has(a.label)))

const aggiungi = (m, k, v) => m.set(k, (m.get(k) ?? 0) + v)
const inOrdine = (m) => [...m].map(([nome, usd]) => ({ nome, usd })).filter((x) => Math.abs(x.usd) > 0.005).sort((a, b) => Math.abs(b.usd) - Math.abs(a.usd))

// Le voci della spesa del mese viste da un lato solo (`per`), dalla piu' cara, sommate fra gli account visibili. `parti` e'
// quello che c'e' dentro, `conti` di quale account: una delle due e' sempre la domanda dopo. `nome: null` e' la spesa
// senza categoria o senza tag: resta in elenco, perche' nasconderla farebbe sembrare completa un'attribuzione che non lo e'.
export function vociSpesa({ per, costi, categorie, componenti, accountLabels = null } = {}) {
  const m = new Map()
  const metti = (nome, usd, conto, parti) => {
    const v = m.get(nome) ?? { key: `${per}:${nome ?? ''}`, nome, usd: 0, conti: new Map(), parti: new Map() }
    v.usd += usd
    aggiungi(v.conti, conto, usd)
    for (const p of parti ?? []) aggiungi(v.parti, p.service, p.amount)
    m.set(nome, v)
  }
  if (per === 'livello') for (const [, a] of visibili(categorie, accountLabels)) for (const c of a.categories ?? []) metti(c.category ?? null, c.amount, a.label, c.services)
  else if (per === 'componente') for (const [, a] of visibili(componenti, accountLabels)) for (const c of a.components ?? []) metti(c.component ?? null, c.amount, a.label, c.services)
  else
    for (const [, a] of visibili(costi, accountLabels))
      if (per === 'ambiente') metti(a.label, a.gross ?? 0, a.label, a.items)
      else for (const i of a.items ?? []) metti(i.service, i.amount, a.label)
  const voci = [...m.values()].filter((v) => Math.abs(v.usd) > 0.005)
  const totale = voci.reduce((s, v) => s + Math.max(0, v.usd), 0)
  return {
    totale,
    voci: voci
      .map((v) => ({ ...v, quota: totale > 0 ? (Math.max(0, v.usd) / totale) * 100 : null, conti: inOrdine(v.conti), parti: inOrdine(v.parti) }))
      .sort((a, b) => b.usd - a.usd || String(a.nome).localeCompare(String(b.nome))),
  }
}

// Il conto del mese, sommato: dal listino al pagato. `previsto` c'e' solo per il mese in corso.
export function contoMese(costi, accountLabels = null) {
  const conti = visibili(costi, accountLabels).map(([, a]) => a)
  if (!conti.length) return null
  const somma = (f) => conti.reduce((s, a) => s + (f(a) || 0), 0)
  return {
    listino: somma((a) => a.gross),
    crediti: somma((a) => a.credits),
    tasse: somma((a) => a.tax),
    ai: somma((a) => a.aiGross),
    pagato: somma((a) => a.total ?? a.gross),
    // Un account senza proiezione porta quello che ha speso: contarlo zero abbasserebbe la previsione.
    previsto: conti.some((a) => a.projection) ? somma((a) => a.projection?.net ?? a.total ?? a.gross) : null,
  }
}

// La spesa giornaliera degli account visibili, unita, coi totali gia' pronti.
export function giornaliera(dati, accountLabels = null) {
  const conti = visibili(dati, accountLabels).map(([, a]) => a)
  if (!conti.length) return null
  const uniti = unisciConti(conti)
  return { ...uniti, totali: totaliGiorno(uniti) }
}

// Gli account che non hanno risposto, da dire sopra i numeri che non li contano.
export const nonLetti = (dati, accountLabels = null) => Object.values(dati ?? {}).filter((a) => a?.error && (!accountLabels || accountLabels.has(a.label))).map((a) => ({ conto: a.label, errore: a.error }))

// L'icona di una voce: quella che gia' distingue i servizi nel resto della dashboard.
const ICONE = [
  [/elastic container service|\becs\b/i, 'ecs'],
  [/relational|\brds\b|aurora/i, 'rds'],
  [/lambda/i, 'lambda'],
  [/bedrock|claude|marketplace|sagemaker/i, 'bedrock'],
  [/elasticache/i, 'elasticache'],
  [/compute cloud|ec2/i, 'ec2'],
  [/load balancing/i, 'alb'],
  [/storage service|\bs3\b/i, 's3'],
  [/dynamodb/i, 'dynamodb'],
  [/opensearch/i, 'opensearch'],
  [/kinesis/i, 'kinesis'],
  [/queue|sqs/i, 'sqs'],
  [/notification|sns/i, 'sns'],
  [/codebuild|codepipeline|registry/i, 'deploy'],
  [/cloudwatch/i, 'alarm'],
  [/route 53|cloudfront|virtual private cloud|vpc/i, 'web'],
  [/key management|secrets manager|waf|guardduty/i, 'secret'],
]
export const iconaSpesa = (nome) => ICONE.find(([re]) => re.test(nome ?? ''))?.[1] ?? 'spesa'
