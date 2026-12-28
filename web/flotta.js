// Le FRASI della pagina Flotta, fuori dal componente: come si dice a parole un problema di un Mac e
// l'azione che lo risolve, e come si legge una serie di sette giorni. Le regole (cosa e' un problema,
// quanto e' grave, quale azione) le decide il server in `server/flotta.js`; qui c'e' solo la lingua.
//
// Stanno qui e non dentro `FlottaPage.jsx` per poterle provare: una frase sbagliata sotto un titolo
// rosso costa la fiducia nella card, e le prove sono in `test/flotta.test.js`.
//
// Tutto puro: nessun React, nessuna fetch.

// Un numero con la virgola giusta per la lingua, a un decimale. `null` resta `null`.
const num = (x, lang) => (x == null || !Number.isFinite(Number(x)) ? null : String(Math.round(Number(x) * 10) / 10).replace('.', lang === 'it' ? ',' : '.'))
const elenco = (xs = []) => xs.filter(Boolean).join(', ')

// I tipi di problema che la pagina sa dire: deve essere lo stesso elenco di `LIVELLO` in
// server/flotta.js, e lo controlla una prova.
export const TIPI_PROBLEMA = [
  'oom',
  'dev-fermo',
  'container',
  'vm-sotto-obiettivo',
  'immagine-indietro',
  'doctor-ko',
  'lavoro-sul-mac',
  'salute-muta',
  'tool-mancanti',
  'app-pesante',
  'avvio-storto',
  'guasto',
  'motore-non-supportato',
  'opt-out-attivi',
]
export const TIPI_AZIONE = [
  'memoriaVm',
  'riavviaApp',
  'liberaMemoria',
  'aggiorna',
  'doctor',
  'dentroContainer',
  'riavviaSalute',
  'riavviaContainer',
  'cambiaMotore',
  'togliOptOut',
  'aspettaTest',
  'senzaReload',
  'spegniCopie',
  'guarda',
]

// Le parole di UNA causa dell'app pesante (`diagnosiApp` in shared/devEnv.js): «pesa uvicorn: il
// server stesso cresce», «test in corso», «il reload», «2 copie accese».
export function fraseCausa(c, t = (k) => k, lang = 'it') {
  switch (c?.k) {
    case 'categoria':
      return t('flotta.causa.categoria', { cat: c.cat, spiega: t(`flotta.cat.spiega.${c.cat}`) })
    case 'test':
      return t('flotta.causa.test', { gb: num(c.gb, lang), n: c.n ?? 0 })
    case 'reload':
      return t('flotta.causa.reload', { gb: num(c.gb, lang) })
    case 'copie':
      return t('flotta.causa.copie', { n: c.n ?? 0 })
    default:
      return ''
  }
}

export function fraseProblema(p, t = (k) => k, lang = 'it') {
  if (!p) return ''
  const k = `flotta.p.${p.tipo}`
  switch (p.tipo) {
    case 'oom': {
      const base = t(k, { n: p.quante ?? 0 })
      return p.uccisi?.length ? `${base}: ${t('flotta.p.oomUccisi', { nomi: elenco(p.uccisi) })}` : base
    }
    case 'dev-fermo':
      return [t(k), p.classe, p.dettaglio].filter(Boolean).join(': ')
    case 'container':
      return t(k, { n: p.nomi?.length ?? 0, giri: p.giri ?? 2, nomi: elenco(p.nomi) })
    case 'vm-sotto-obiettivo':
      return t(p.stimata ? 'flotta.p.vm-sotto-obiettivo.stimata' : k, { gb: num(p.vmGb, lang), obiettivo: num(p.obiettivoGb, lang) })
    case 'immagine-indietro':
      return p.giorni != null && p.giorni > 0 ? t(k, { n: p.giorni }) : t('flotta.p.immagine-indietro.versione')
    case 'doctor-ko':
      return p.falliti?.length ? `${t(k, { n: p.quante ?? 0 })}: ${elenco(p.falliti)}` : t(k, { n: p.quante ?? 0 })
    case 'lavoro-sul-mac':
      return t(k, { n: p.quante ?? 0 })
    case 'salute-muta':
      return t(k, { n: p.oreZitta ?? 24 })
    case 'tool-mancanti':
      return p.nomi?.length ? `${t(k, { n: p.quante ?? p.nomi.length })}: ${elenco(p.nomi)}` : t(k, { n: p.quante ?? 0 })
    case 'app-pesante': {
      const base = t(k, { app: p.app, gb: num(p.gb, lang), soglia: num(p.sogliaGb, lang) })
      const cause = (p.cause ?? []).map((c) => fraseCausa(c, t, lang)).filter(Boolean)
      if (!cause.length) return base
      const testo = cause.join('; ')
      return `${base}. ${testo.charAt(0).toUpperCase()}${testo.slice(1)}`
    }
    case 'avvio-storto':
      return t(k, { esito: p.esito ?? '?' })
    case 'guasto':
      return [t(k, { classe: p.classe ?? '?' }), p.dettaglio].filter(Boolean).join(': ')
    case 'motore-non-supportato':
      return t(k, { motore: p.motore ?? t('flotta.motoreIncerto') })
    case 'opt-out-attivi':
      return t(k, { nomi: elenco(p.nomi) })
    default:
      return p.tipo
  }
}

export function fraseAzione(a, t = (k) => k, lang = 'it') {
  if (!a) return ''
  const k = `flotta.a.${a.k}`
  switch (a.k) {
    case 'memoriaVm':
      if (a.gb == null) return t('flotta.a.memoriaVm.senzaObiettivo')
      return t(a.motore === 'docker-desktop' ? 'flotta.a.memoriaVm.desktop' : k, { gb: a.gb })
    case 'riavviaApp':
      return t(k, { app: a.app, gb: num(a.gb, lang) })
    case 'cambiaMotore':
      return t(k, { ammessi: elenco(a.ammessi) })
    case 'togliOptOut':
      return t(k, { nomi: elenco(a.nomi) })
    case 'aspettaTest':
      return t(k, { app: a.app })
    case 'senzaReload':
      return t(k, { app: a.app, gb: num(a.gb, lang) })
    case 'spegniCopie':
      return a.quali?.length ? t('flotta.a.spegniCopie.quali', { n: a.n ?? a.quali.length, quali: elenco(a.quali) }) : t(k, { n: a.n ?? 0 })
    default:
      return t(TIPI_AZIONE.includes(a.k) ? k : 'flotta.a.guarda')
  }
}

// Una serie di sette giorni in tre numeri: l'ultimo valore, il minimo e il massimo, e per gli OOM il
// totale. I punti `null` sono ore senza righe (Mac spento): non sono zeri, e non entrano nei conti.
export function valoreSerie(serie = [], peggio = 'max') {
  const v = (serie ?? []).filter((x) => x != null && Number.isFinite(Number(x))).map(Number)
  if (!v.length) return { punti: 0, ultimo: null, min: null, max: null, totale: 0 }
  return {
    punti: v.length,
    ultimo: v[v.length - 1],
    min: Math.min(...v),
    max: Math.max(...v),
    totale: peggio === 'somma' ? v.reduce((a, b) => a + b, 0) : null,
  }
}

// La storia delle IMMAGINI dagli avvii (dal piu' recente): una voce per immagine diversa, con la data
// di costruzione e da quando e' in uso su questa macchina. Il container dichiara spesso la stessa
// immagine senza la data, quindi due avvii consecutivi con la stessa immagine sono una voce sola.
export function storiaImmagini(avvii = []) {
  const fuori = []
  for (const a of [...avvii].sort((x, y) => (y.quando ?? 0) - (x.quando ?? 0))) {
    if (!a?.immagine) continue
    const ultima = fuori[fuori.length - 1]
    if (ultima && ultima.immagine === a.immagine) {
      ultima.dal = Math.min(ultima.dal, a.quando ?? ultima.dal)
      ultima.creata = ultima.creata ?? a.creata ?? null
      continue
    }
    fuori.push({ immagine: a.immagine, creata: a.creata ?? null, dal: a.quando ?? 0 })
  }
  return fuori
}

// ── La flotta come coda (dal 28/12/2026) ───────────────────────────────────────────────────────────
//
// Prima era una matrice di nove colonne per Mac: per sapere cosa fare bisognava incrociare riga e colonna. Ora una
// riga per Mac dice la cosa peggiore a parole, e la memoria libera della VM si vede nel suo andamento.
const MEMORIA = new Set(['oom', 'vm-sotto-obiettivo'])

// `corpo(m, altri)` disegna il resto della scheda (grafici, container, avvii): resta alla pagina. `quando` scrive un istante.
export function gruppiFlotta({ macchine = [], nonViste = [], giorni = 3, corpo, quando = String, t = (k) => k, lang = 'it' } = {}) {
  const voce = (m) => {
    const [primo, ...altri] = m.problemi ?? []
    const libera = m.nonVisto ? null : m.vm?.disponibileGb
    const chi = [m.utente, m.nonVisto && m.visto ? t('flotta.visto', { quando: quando(m.visto) }) : null].filter(Boolean).join(' · ')
    return {
      key: m.chiave ?? m.macchina,
      // Un Mac che non si vede da giorni non chiama: quello che non andava puo' essere gia' a posto.
      livello: m.nonVisto ? 'off' : m.livello,
      etichetta: m.nonVisto ? t('flotta.liv.nonVisto') : t(`flotta.liv.${m.livello}`),
      icona: 'ec2',
      nome: m.macchina,
      sotto: [primo && !m.nonVisto ? fraseProblema(primo, t, lang) : null, !primo || m.nonVisto ? chi : null].filter(Boolean).join(' · '),
      dove: [m.utente, m.motore, m.vm?.ramMacGb != null ? t('flotta.ramMac', { gb: num(m.vm.ramMacGb, lang) }) : null].filter(Boolean).join(' · '),
      quando: m.visto ? quando(m.visto) : null,
      cifra: libera != null ? `${num(libera, lang)} GB` : null,
      cifraSotto: libera != null ? t('flotta.liberi') : null,
      cifraNeutra: !(m.problemi ?? []).some((p) => MEMORIA.has(p.tipo)),
      linea: libera != null && m.serie?.mem ? m.serie.mem : null,
      dominio: [0, m.vm?.gb ?? null],
      cosa: primo ? fraseProblema(primo, t, lang) : t('flotta.nienteDaSistemare'),
      perche: altri.length ? t('flotta.eAltri', { n: altri.length }) : null,
      fare: primo?.azione ? fraseAzione(primo.azione, t, lang) : null,
      comando: primo?.azione?.comando ?? null,
      corpo: corpo?.(m, altri) ?? null,
    }
  }
  const male = macchine.filter((m) => m.livello === 'crit' || m.livello === 'warn')
  const bene = macchine.filter((m) => !male.includes(m))
  return [
    { key: 'fare', titolo: t('flotta.daSistemare'), sotto: t('flotta.daSistemareSotto'), voci: male.map(voce), quante: 10 },
    { key: 'bene', titolo: t('flotta.inOrdine'), voci: bene.map(voce) },
    { key: 'spenti', titolo: t('flotta.nonViste', { g: giorni }), sotto: t('flotta.nonVisteSotto'), voci: nonViste.map((m) => voce({ ...m, nonVisto: true })), quante: 3 },
  ]
}

// `?mac=` porta il nome che aveva il Mac quando il canale ne ha parlato: puo' essere un nome vecchio, o l'id.
export const trovaMac = (macchine = [], nome) =>
  nome ? (macchine.find((m) => m.macchina === nome || m.chiave === nome || (m.alias ?? []).includes(nome)) ?? null) : null

// ── Cosa gira dentro alle app (dal 08/10/2026) ─────────────────────────────────────────────────────
//
// Il COLORE di ogni categoria di processi, uguale ovunque (la barra del dettaglio, la legenda). La
// palette dei grafici ha quattro colori e le categorie sono nove: un colore generato in piu' sarebbe
// indistinguibile dagli altri, quindi le categorie si raggruppano per quello che dicono di una app
// che cresce, e il resto va nel grigio di contesto:
//   · il server (uvicorn per Python, node per vite e next: un servizio ne ha uno solo dei due);
//   · il reload, i worker e i test, che sono le tre cause che la diagnosi nomina;
//   · build, python, avvio e altro in grigio: ci sono, ma non sono la notizia.
// Ogni pezzo della barra porta comunque il nome della sua categoria nel titolo.
export const GRUPPI_CATEGORIE = Object.freeze([
  { k: 'server', cat: ['uvicorn', 'node'], colore: 'var(--chart-1)' },
  { k: 'reload', cat: ['reload'], colore: 'var(--chart-2)' },
  { k: 'test', cat: ['test'], colore: 'var(--chart-3)' },
  { k: 'worker', cat: ['worker'], colore: 'var(--chart-4)' },
  { k: 'resto', cat: ['build', 'python', 'avvio', 'altro'], colore: 'var(--chart-neutro)' },
])
export const COLORE_CATEGORIA = Object.freeze(Object.fromEntries(GRUPPI_CATEGORIE.flatMap((g) => g.cat.map((c) => [c, g.colore]))))
export const coloreCategoria = (cat) => COLORE_CATEGORIA[cat] ?? 'var(--chart-neutro)'

// «uvicorn 9,2 GB · reload 0,4 GB · test 0,1 GB (2)»: le categorie di un'app dalla piu' pesante, per
// il titolo della cella e della barra. Il numero di processi solo quando e' piu' di uno.
export function elencoCategorie(a, t = (k) => k, lang = 'it') {
  return [...(a?.categorie ?? [])]
    .sort((x, y) => y.mb - x.mb)
    .map((c) => `${c.cat} ${pesoMb(c.mb, lang)}${c.n > 1 ? ` (${c.n})` : ''}`)
    .join(' · ')
}

// Un peso in MB detto come si legge: sotto i 100 MB in MB («40 MB», non «0 GB»), sopra in GB.
export const pesoMb = (mb, lang = 'it') => (mb == null ? '-' : mb < 100 ? `${Math.round(mb)} MB` : `${num(mb / 1024, lang)} GB`)

// Le righe della sezione «Cosa gira»: per ogni app il totale, i processi e i pezzi della barra, larghi
// in proporzione a `scalaMb` (la memoria della VM, come la sezione dei container sopra; senza, l'app
// piu' pesante). Un'app senza categorie (`app_mb` soltanto) ha un pezzo solo, grigio, e i processi a
// `null`: il totale si sa, la composizione no.
export function righeProcessi(app = [], scalaMb = null) {
  const voci = (app ?? []).filter((a) => a && (a.mb ?? a.gb * 1024) > 0)
  if (!voci.length) return []
  const mbDi = (a) => a.mb ?? Math.round(a.gb * 1024)
  const scala = Math.max(scalaMb ?? 0, ...voci.map(mbDi))
  return voci.map((a) => {
    const tot = mbDi(a)
    const conCat = a.categorie?.length > 0
    const pezzi = conCat
      ? a.categorie.filter((c) => c.mb > 0).map((c) => ({ cat: c.cat, n: c.n, mb: c.mb, colore: coloreCategoria(c.cat), pct: (c.mb / scala) * 100 }))
      : [{ cat: null, n: null, mb: tot, colore: 'var(--chart-neutro)', pct: (tot / scala) * 100 }]
    return { nome: a.nome, mb: tot, gb: a.gb, processi: a.processi ?? null, conCategorie: conCat, pezzi }
  })
}

// La legenda della sezione, una volta sola: i gruppi che compaiono in almeno una barra, con le
// categorie vere fra parentesi quando il gruppo ne ha piu' d'una.
export function legendaProcessi(righe = [], t = (k) => k) {
  const viste = new Set(righe.flatMap((r) => r.pezzi.map((p) => p.cat).filter(Boolean)))
  return GRUPPI_CATEGORIE.filter((g) => g.cat.some((c) => viste.has(c))).map((g) => {
    const dentro = g.cat.filter((c) => viste.has(c))
    const nome = t(`flotta.gruppo.${g.k}`)
    return { k: g.k, colore: g.colore, etichetta: g.cat.length > 1 ? `${nome} (${dentro.join(', ')})` : nome }
  })
}

// La riga del lanciatore delle app: servizi accesi, copie e il reload delle copie. «non lo so» resta
// fuori: senza il blocco la riga non c'e', e un reload `null` non si dice.
export function rigaCopie(c, t = (k) => k) {
  if (!c) return null
  const pezzi = []
  if (c.servizi) pezzi.push(c.servizi.length ? t('flotta.run.servizi', { nomi: elenco(c.servizi) }) : t('flotta.run.nessunServizio'))
  if (c.copie != null) {
    if (c.copie === 0) pezzi.push(t('flotta.run.nessunaCopia'))
    else {
      const quali = Object.entries(c.copieServizi ?? {})
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([n, xs]) => t('flotta.run.copia', { n, nomi: xs.length ? elenco(xs) : '-' }))
      pezzi.push(quali.length ? `${t('flotta.run.copie', { n: c.copie })} (${quali.join('; ')})` : t('flotta.run.copie', { n: c.copie }))
      if (c.reload != null) pezzi.push(t(c.reload ? 'flotta.run.reloadSi' : 'flotta.run.reloadNo'))
    }
  }
  return pezzi.length ? pezzi.join(' · ') : null
}
