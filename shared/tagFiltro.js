// Il filtro per TAG dell'elenco dei cron: `?tag=<chiave>:<valore>` mostra solo i cron il cui job porta
// quel tag AWS. Più `tag` nello stesso indirizzo valgono insieme (AND): `?tag=team:data&tag=tier:batch`.
//
// Il tag si legge dove la pagina lo legge già per il Codice (server/codice.js): la task definition di
// un cron ECS, i tag della funzione di un cron Lambda. Nessun permesso nuovo.
//
// Chi installa sceglie quali chiavi la pagina offre come menu (DADAGUARD_FILTER_TAGS, vedi
// `chiaviFiltro`): senza, nessun menu, ma il parametro dell'indirizzo funziona lo stesso, perché è il
// link che un riepilogo in Slack manda a chi deve guardare solo i suoi cron.
//
// Chiave e valore si separano all'ULTIMO `:`: le chiavi con lo spazio dei nomi (`acme:team`) sono
// comuni, i valori con i due punti no. Il confronto ignora maiuscole e spazi ai bordi.

const norm = (v) => String(v ?? '').trim().toLowerCase()

// `chiave:valore` → `{ chiave, valore }`, o null se uno dei due manca. Pura.
export function filtroTag(s) {
  const testo = String(s ?? '').trim()
  const i = testo.lastIndexOf(':')
  if (i <= 0 || i === testo.length - 1) return null
  const chiave = testo.slice(0, i).trim()
  const valore = testo.slice(i + 1).trim()
  return chiave && valore ? { chiave, valore } : null
}

// I filtri validi, da un valore di query che può essere una stringa o una lista. Al massimo dieci:
// ogni filtro è un giro sulla lista dei cron, e un indirizzo non ne ha bisogno di più. Pura.
export function filtriTag(v) {
  const lista = Array.isArray(v) ? v : v == null ? [] : [v]
  const visti = new Set()
  const out = []
  for (const s of lista) {
    const f = filtroTag(s)
    const k = f && `${norm(f.chiave)}:${norm(f.valore)}`
    if (!f || visti.has(k)) continue
    visti.add(k)
    out.push(f)
    if (out.length >= 10) break
  }
  return out
}

// I tag come oggetto `{ chiave: valore }`, dalla forma di ECS (`[{ key, value }]`) o di Lambda
// (`{ chiave: valore }`). Pura.
export function tagComeOggetto(tags) {
  if (!tags) return {}
  if (Array.isArray(tags)) return Object.fromEntries(tags.map((t) => [t?.key ?? t?.Key, t?.value ?? t?.Value]).filter(([k]) => k != null))
  return { ...tags }
}

// Il valore di una chiave, senza badare alle maiuscole della chiave. Pura.
function valoreDi(tags, chiave) {
  const k = norm(chiave)
  for (const [kk, v] of Object.entries(tags ?? {})) if (norm(kk) === k) return v
  return undefined
}

// Se i tag soddisfano TUTTI i filtri. Nessun filtro = sì. Pura.
export function tagCorrisponde(tags, filtri = []) {
  return filtri.every((f) => {
    const v = valoreDi(tags, f.chiave)
    return v != null && norm(v) === norm(f.valore)
  })
}

// Le chiavi offerte come menu, da DADAGUARD_FILTER_TAGS (`team,owner`). Pura.
export function chiaviFiltro(env = process.env) {
  return [...new Set(String(env.DADAGUARD_FILTER_TAGS ?? '').split(',').map((x) => x.trim()).filter(Boolean))]
}

// La risposta di `/api/runs` filtrata per tag, con i valori dei menu, e SENZA i tag grezzi: la pagina
// ne usa solo i valori delle chiavi scelte, e un tag qualsiasi (un indirizzo email, un nome interno) non
// ha motivo di arrivare al browser. I valori dei menu si contano su TUTTI i cron, prima del filtro,
// altrimenti scelto un valore il menu offrirebbe solo quello. L'orchestratore non ha tag: con un filtro
// attivo la sua sezione si nasconde, come col filtro per account. Pura.
export function conFiltriTag(overview, { filtri = [], chiavi = [] } = {}) {
  const crons = overview?.crons ?? []
  const menu = {}
  for (const chiave of chiavi) {
    const valori = new Set()
    for (const c of crons) {
      const v = valoreDi(c.tags, chiave)
      if (v != null && String(v).trim()) valori.add(String(v).trim())
    }
    menu[chiave] = [...valori].sort((a, b) => a.localeCompare(b))
  }
  const senzaTag = ({ tags, ...c }) => (c.reaper ? { ...c, reaper: senzaTag(c.reaper) } : c)
  return {
    ...overview,
    crons: crons.filter((c) => tagCorrisponde(c.tags, filtri)).map(senzaTag),
    prefect: filtri.length ? null : overview?.prefect ?? null,
    filtriTag: menu,
    tagAttivi: filtri.map((f) => `${f.chiave}:${f.valore}`),
  }
}
