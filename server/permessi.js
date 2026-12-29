// Chi puo' vedere Soldi e Accessi. Lo decide il SERVER, dalla persona che ha fatto il login: prima era un
// interruttore nella barra (Sviluppo/DevOps), che nascondeva due voci di menu e lasciava i dati a chiunque.
//
// Dadaguard non ha un login suo: chi sei lo dice Cloudflare Access, che sta davanti (vedi deploy/) e aggiunge
// a ogni richiesta un JWT firmato con l'email. Qui si verifica la FIRMA, e non ci si fida dell'intestazione con
// l'email in chiaro: chi raggiunge il container senza passare dal login se la scriverebbe da se'.
//
// Un'area si apre a un permesso AWS (`aws: <permission set>`, vedi permessiAws.js), a un'email o a un dominio. Il
// permesso e' la strada giusta quando c'e' Identity Center: le persone stanno gia' li', e si tolgono da li'.
//
// Senza la sezione `permessi:` della config non cambia niente: tutti vedono tutto. Con la sezione, un'area
// elencata si apre solo a chi c'e' scritto, e se non si sa chi e' (nessun login davanti, firma sbagliata,
// chiavi non lette) resta CHIUSA.
import { createPublicKey, verify } from 'node:crypto'

// Le rotte di ogni area, per prefisso. `test/permessi.test.js` controlla che ogni rotta del server stia qui o
// fra quelle aperte: una rotta nuova coi costi dentro, dimenticata, sarebbe un permesso che non c'e'.
export const ROTTE = {
  soldi: ['/api/costs', '/api/waste', '/api/efficienza', '/api/freetier', '/api/budgets', '/api/quotas', '/api/meta/spesa-giornaliera'],
  accessi: ['/api/teleport', '/api/flotta', '/api/accessi', '/api/iam', '/api/security', '/api/waf', '/api/meta/login-falliti'],
}
export const AREE = Object.keys(ROTTE)

const voci = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
// `{ aws: nome }`, e niente altro dentro: una chiave in piu' sarebbe una condizione che nessuno applica.
const permessoAws = (v) => (v && typeof v === 'object' && Object.keys(v).length === 1 && typeof v.aws === 'string' && v.aws.trim()) || null
const elenco = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter(Boolean)

// Una sezione scritta male FERMA la config invece di passare: `soldii:` ignorato in silenzio lascerebbe Soldi
// aperta a tutti proprio a chi crede di averla chiusa.
export function leggiPermessi(doc) {
  if (doc == null) return null
  const male = (cosa) => new Error(`config non valido: permessi.${cosa}`)
  if (typeof doc !== 'object' || Array.isArray(doc)) throw new Error("config non valido: 'permessi' deve essere un oggetto")
  const aree = doc.aree ?? {}
  if (typeof aree !== 'object' || Array.isArray(aree)) throw male('aree deve essere una mappa area → elenco di email')
  for (const k of Object.keys(aree)) if (!AREE.includes(k)) throw male(`aree.${k} non esiste (${AREE.join(', ')})`)
  for (const [k, v] of Object.entries(aree)) {
    for (const voce of voci(v)) {
      if (permessoAws(voce)) continue
      const chi = typeof voce === 'object' ? voce : String(voce).trim()
      if (chi === '') continue
      if (chi && typeof chi === 'object') throw male(`aree.${k}: ${JSON.stringify(chi)} non si capisce (aws: <nome del permission set>)`)
      if (!/^[^@\s]*@[^@\s]+$/.test(chi)) throw male(`aree.${k}: «${chi}» non e' un'email, un dominio (@example.com) o un permesso (aws: <nome>)`)
    }
  }
  const perArea = (f) => Object.fromEntries(Object.entries(aree).map(([k, v]) => [k, f(v)]))
  const team = String(doc.cloudflareAccess?.team ?? '').trim().toLowerCase()
  const aud = elenco(doc.cloudflareAccess?.aud)
  if (!/^[a-z0-9-]+$/.test(team)) throw male('cloudflareAccess.team manca (il nome in <team>.cloudflareaccess.com)')
  if (!aud.length) throw male("cloudflareAccess.aud manca (l'Application Audience Tag dell'applicazione)")
  return { emittente: `https://${team}.cloudflareaccess.com`, aud, aree: perArea((v) => elenco(voci(v).filter((x) => !permessoAws(x))).map((x) => x.toLowerCase())), aws: perArea((v) => voci(v).map(permessoAws).filter(Boolean)) }
}

const daBase64 = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'))
// Gli orologi di due macchine non battono uguale.
const TOLLERANZA_S = 60

// L'email dentro il JWT, o il motivo per cui non ci si puo' fidare. `chiavi(kid)` rende la chiave pubblica (JWK).
export async function verificaLogin(token, { emittente, aud, chiavi, adesso = Date.now() }) {
  if (!token) return { email: null, motivo: 'senzaLogin' }
  const parti = String(token).split('.')
  let testa, corpo
  try {
    if (parti.length !== 3) throw new Error('forma')
    testa = daBase64(parti[0])
    corpo = daBase64(parti[1])
  } catch {
    return { email: null, motivo: 'loginNonValido' }
  }
  // L'algoritmo e' fisso: accettare quello scritto nel token vuol dire accettare anche «none».
  if (testa?.alg !== 'RS256') return { email: null, motivo: 'loginNonValido' }
  let jwk
  try {
    jwk = await chiavi(testa.kid)
  } catch {
    return { email: null, motivo: 'loginNonLetto' }
  }
  try {
    const firmato = jwk && verify('RSA-SHA256', Buffer.from(`${parti[0]}.${parti[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parti[2], 'base64url'))
    const s = adesso / 1000
    const valido =
      firmato &&
      corpo?.iss === emittente &&
      elenco(corpo.aud).some((a) => aud.includes(a)) &&
      Number(corpo.exp) > s - TOLLERANZA_S &&
      (corpo.nbf == null || Number(corpo.nbf) < s + TOLLERANZA_S)
    // Un token di servizio e' valido ma non e' una persona: non ha email.
    return valido && typeof corpo.email === 'string' && corpo.email.includes('@') ? { email: corpo.email.toLowerCase(), motivo: null } : { email: null, motivo: 'loginNonValido' }
  } catch {
    return { email: null, motivo: 'loginNonValido' }
  }
}

const ORA = 60 * 60_000
const MINUTO = 60_000

// Le chiavi pubbliche del team, tenute un'ora. Cloudflare le ruota: una `kid` mai vista fa rileggere, ma non
// piu' di una volta al minuto, o un token inventato a ogni richiesta diventerebbe una chiamata a ogni richiesta.
export function chiaviDi(emittente, { leggi = (url) => fetch(url, { signal: AbortSignal.timeout(5000) }), adesso = Date.now } = {}) {
  let lette = null
  let inVolo = null
  const rileggi = () =>
    (inVolo ??= (async () => {
      const r = await leggi(`${emittente}/cdn-cgi/access/certs`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const { keys } = await r.json()
      lette = { at: adesso(), per: new Map((keys ?? []).map((k) => [k.kid, k])) }
    })().finally(() => (inVolo = null)))
  return async (kid) => {
    const eta = lette ? adesso() - lette.at : Infinity
    if (eta > ORA || (!lette.per.has(kid) && eta > MINUTO)) {
      // Chiavi vecchie ma che conoscono gia' questa `kid`: se Cloudflare non risponde valgono ancora.
      await rileggi().catch((e) => {
        if (!lette?.per.has(kid)) throw e
      })
    }
    return lette.per.get(kid) ?? null
  }
}

const deposito = new Map()
const chiaviCondivise = (emittente) => deposito.get(emittente) ?? deposito.set(emittente, chiaviDi(emittente)).get(emittente)

const inElenco = (email, voci) => voci.some((v) => (v.startsWith('@') ? email.endsWith(v) : v === email))

// Cosa vede chi sta chiedendo: `{ email, aree: { soldi, accessi }, motivo, serve }`. `serve` dice, per ogni area
// chiusa, quali permessi AWS la aprono: e' quello che la persona deve chiedere. `conPermesso(nomi)` rende la
// mappa permesso → email; se non si riesce a leggere, chi non entra per email resta fuori e il motivo lo dice.
export async function chiSei(headers, permessi, { chiavi, conPermesso } = {}) {
  if (!permessi) return { email: null, aree: Object.fromEntries(AREE.map((a) => [a, true])), motivo: null, serve: {} }
  const { email, motivo } = await verificaLogin(headers['cf-access-jwt-assertion'], { ...permessi, chiavi: chiavi ?? chiaviCondivise(permessi.emittente) })
  const nomi = [...new Set(Object.values(permessi.aws).flat())]
  const daAws = AREE.some((a) => permessi.aws[a]?.length && email && !inElenco(email, permessi.aree[a]))
  let mappa = new Map()
  let nonLetti = false
  if (daAws) {
    try {
      mappa = await conPermesso(nomi)
    } catch {
      nonLetti = true
    }
  }
  const aperta = (a) => !permessi.aree[a] || Boolean(email && (inElenco(email, permessi.aree[a]) || permessi.aws[a].some((n) => mappa.get(n)?.has(email))))
  const aree = Object.fromEntries(AREE.map((a) => [a, aperta(a)]))
  const serve = Object.fromEntries(AREE.filter((a) => email && !aree[a] && permessi.aws[a].length).map((a) => [a, permessi.aws[a]]))
  return { email, aree, motivo: motivo ?? (Object.values(aree).every(Boolean) ? null : nonLetti ? 'permessiNonLetti' : 'nonInElenco'), serve }
}

// Mette la guardia davanti alle rotte delle aree. Va chiamata PRIMA di dichiararle.
export function proteggi(app, leggiConfig, opzioni) {
  for (const [area, rotte] of Object.entries(ROTTE)) {
    app.use(rotte, async (req, res, next) => {
      try {
        const io = await chiSei(req.headers, leggiConfig(), opzioni)
        if (io.aree[area]) return next()
        res.status(403).set('Cache-Control', 'no-store').json({ error: `area «${area}» non aperta a questo login`, area, motivo: io.motivo })
      } catch (err) {
        res.status(500).json({ error: err.message })
      }
    })
  }
  app.get('/api/me', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store').json(await chiSei(req.headers, leggiConfig(), opzioni))
    } catch (err) {
      res.status(500).json({ error: err.message })
    }
  })
}
