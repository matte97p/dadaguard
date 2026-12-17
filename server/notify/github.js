import { createPrivateKey, sign } from 'node:crypto'
import { log } from '../log.js'
import { ripulisci } from '../util/ripulisci.js'
import { autoreGithub, oggettoCommit } from '../util/campiRiga.js'

// Lo stato dei TEST di una riga del quadro, letto da GitHub Actions. I test non li vede né ECS né
// CodeBuild: girano prima che la build esista, nel workflow del repository, e il quadro li chiede a
// GitHub con una GitHub App dell'organizzazione (permessi Actions e Metadata in lettura). Niente token
// personali: un token di una persona smette di funzionare quando quella persona se ne va, e vede
// tutto quello che vede lei.
//
// Il percorso, in tre passi, tutti con `fetch` e `node:crypto` (nessuna dipendenza nuova):
//   1. un JWT dell'App (RS256, firmato con la sua chiave privata, vale 10 minuti al massimo)
//   2. con quello, l'installazione dell'App sull'organizzazione e un token d'installazione (vale
//      un'ora: si tiene e si rinnova cinque minuti prima che scada)
//   3. con quello, i run dei repository delle righe del quadro nelle ultime 24 ore
//
// Cosa diventa cosa, per l'ultimo commit spinto su un ramo di rilascio:
//   in coda, in corso o in attesa di    🧪 test avviati
//   un'approvazione (action_required)
//   finito con failure, cancelled,      ❌ test falliti
//   timed_out o startup_failure
//   finito con success                  niente: la riga la racconta il deploy che segue
// Contano i run nati da un `push` sui rami di rilascio (`DADAGUARD_GITHUB_RAMI`): le pull request e
// i lanci a mano o a orario non sono un rilascio in arrivo. Contano TUTTI i workflow di quel push, non
// solo quello dei test: nei repository dove test e deploy stanno nello stesso workflow (i job di
// deploy con `needs:` sui test) un filtro per nome li perderebbe tutti, e se il deploy parte la riga
// passa comunque a ⏳ (CodeBuild vince sui test, vedi `conTest`).
//
// Il rate limit è di 5.000 richieste l'ora per installazione. Una lettura al minuto (`OGNI_MS`, o
// `GIRI_PER_GITHUB` giri se passano prima) e una richiesta per repository, CONDIZIONALE: l'indirizzo cambia solo una
// volta l'ora (la finestra parte dall'inizio dell'ora), quindi l'`ETag` della risposta di prima vale,
// e un `304 Not Modified` non consuma rate limit.
//
// Configurazione (senza le prime due il quadro funziona come prima, senza stati di test, e lo dice
// una volta nel log):
//   DADAGUARD_GITHUB_APP_ID    l'id dell'App
//   DADAGUARD_GITHUB_APP_KEY   la sua chiave privata: PEM, o il PEM in base64 (com'è spesso salvata)
//   DADAGUARD_GITHUB_ORG       facoltativa: solo i repository di questa organizzazione. Senza, quella
//                              di ogni repository, dall'indirizzo della build
//   DADAGUARD_GITHUB_RAMI      quale ramo è quale ambiente (default `produzione=main,staging=staging`)

const API = 'https://api.github.com'
// Una lettura dei run ogni tanti giri del quadro: i test durano minuti, e con 15 secondi fra i giri 4
// vuol dire una al minuto.
export const GIRI_PER_GITHUB = 4
// Dopo un errore che non è il rate limit (chiave sbagliata, App non installata) si riprova di rado.
const GIRI_DOPO_ERRORE = 40
// Le stesse due attese contate in TEMPO, perché un giro non dura 15 secondi: fra 25 secondi e 14
// minuti misurati l'08/10/2026, quindi «ogni 4 giri» voleva dire ogni 4-6 minuti, e «40 giri dopo un
// errore» quasi un'ora. Vale la prima delle due condizioni che scade, giri o tempo: con i giri veloci
// delle prove cambia niente.
export const OGNI_MS = 60_000
const DOPO_ERRORE_MS = 2 * 60_000
const FINESTRA_MS = 24 * 3_600_000
// Il token d'installazione vale un'ora: si rinnova prima, per non usarlo mentre scade.
const MARGINE_TOKEN_MS = 5 * 60_000
const IN_CORSO = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending'])
// Un run ancora IN CODA: nessun runner l'ha preso. Di solito per pochi secondi; per tanti minuti vuol
// dire runner che non si accendono, o GitHub Actions che non smista i job. `pending` (in attesa del
// gruppo di concorrenza) e `waiting` (in attesa di un'approvazione) restano fuori: aspettano qualcosa
// di noto, non un runner.
const IN_CODA = new Set(['queued', 'requested'])
// Un run fermo in attesa di un'approvazione finisce con `conclusion: action_required`: non è fallito e
// non è passato, sta aspettando qualcuno, quindi per la riga è ancora 🧪.
const IN_ATTESA = new Set(['action_required'])
// Un repository che l'App non vede (404: non è fra quelli dell'installazione, o non esiste più) si
// salta da solo e si riprova di rado: gli altri continuano.
const RIPROVA_NASCOSTO_MS = 30 * 60_000
const FALLITI = new Set(['failure', 'cancelled', 'timed_out', 'startup_failure'])
// L'annotazione con cui GitHub chiude un job il cui runner self-hosted è sparito a metà (la macchina
// spenta da sotto, per esempio un'istanza spot ripresa dal provider), e quella di un passo uscito con
// errore: la prima da sola non è un test rotto, la seconda sì.
const RUNNER_PERSO = 'The self-hosted runner lost communication with the server'
const PASSO_FALLITO = 'Process completed with exit code'
// L'annotazione con cui GitHub chiude un job annullato dal gruppo di concorrenza: è partito un altro
// run nella stessa coda (spesso di un altro ramo, anche una pull request) e questo è stato tolto.
// Non è un test rotto e non dice niente del commit.
const SUPERATO = 'Canceling since a higher priority waiting request'
// I job dei run finiti tenuti in memoria per i tempi dei deploy: qualche decina di repository per le
// ultime build di ognuno sta largamente sotto.
const MAX_RUN_IN_MEMORIA = 2000
// Le pagine di run lette per ramo (100 run l'una), e le richieste lasciate libere nell'ora per il
// quadro: i tempi dei deploy possono aspettare, gli stati dei test no. Dieci pagine e non tre: il
// un ramo molto attivo puo' avere centinaia di build in 30 giorni, e con 300 run letti meta'
// delle build restava senza CI. Le pagine dopo la prima tornano 304 finche' non cambiano.
const PAGINE_RUN = 10
const RISERVA_RICHIESTE = 1000

export function githubConfig(env = process.env) {
  const appId = String(env.DADAGUARD_GITHUB_APP_ID ?? '').trim()
  const chiave = String(env.DADAGUARD_GITHUB_APP_KEY ?? '').trim()
  if (!appId || !chiave) return null
  const rami = Object.fromEntries(
    String(env.DADAGUARD_GITHUB_RAMI || 'produzione=main,staging=staging')
      .split(',')
      .map((x) => x.split('=').map((y) => y.trim()))
      .filter(([amb, ramo]) => amb && ramo)
      .map(([amb, ramo]) => [ramo, amb]),
  )
  // Se la CI dei repository rilancia da sola i job rimasti senza runner (un workflow che lo fa sul primo
  // tentativo): solo allora l'allarme può dire «CI is re-running». Spento di default, perché Dadaguard
  // vede che il runner è sparito ma non chi rilancerà il job.
  const rilancio = /^(1|true|yes|on)$/i.test(String(env.DADAGUARD_GITHUB_RILANCIO_RUNNER_PERSI ?? '').trim())
  // I job «gate» per repository (`repo=job,job;altro=job`, nomi esatti): un job che fallisce solo perché
  // un job da cui dipende ha perso il runner, senza annotazione sua. Non contano nel decidere se il
  // runner è perso, come nel workflow che rilancia i job. Per repository perché lo stesso nome altrove
  // può essere un test vero.
  const gate = new Map(
    String(env.DADAGUARD_GITHUB_GATE ?? '')
      .split(';')
      .map((x) => x.split('='))
      .filter(([repo, jobs]) => repo?.trim() && jobs?.trim())
      .map(([repo, jobs]) => [repo.trim().toLowerCase(), jobs.split(',').map((j) => j.trim()).filter(Boolean)]),
  )
  return { appId, chiave, org: String(env.DADAGUARD_GITHUB_ORG ?? '').trim().toLowerCase() || null, rami, rilancio, gate }
}

// La chiave privata com'è salvata: il PEM, o il PEM in base64 (una riga sola, comoda da tenere in un
// parametro). Puro.
export function chiavePem(valore) {
  const v = String(valore ?? '').trim()
  return v.includes('-----BEGIN') ? v : Buffer.from(v, 'base64').toString('utf8')
}

const b64url = (x) => Buffer.from(x).toString('base64url')

// Il JWT dell'App: RS256, `iss` l'id, `iat` un minuto nel passato (gli orologi non sono mai d'accordo
// al secondo, e un `iat` nel futuro GitHub lo rifiuta), `exp` nove minuti avanti (il massimo è dieci).
// Puro/testabile.
export function jwtApp(appId, chiave, ora = Date.now()) {
  const s = Math.floor(ora / 1000)
  const iss = /^\d+$/.test(String(appId)) ? Number(appId) : String(appId)
  const corpo = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iat: s - 60, exp: s + 540, iss }))}`
  const firma = sign('RSA-SHA256', Buffer.from(corpo), createPrivateKey(chiavePem(chiave)))
  return `${corpo}.${firma.toString('base64url')}`
}

// `https://github.com/org/Repo.git` → `{ owner: 'org', repo: 'Repo' }`; `null` se non è GitHub. Puro.
export function repoDaUrl(url) {
  const m = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(String(url ?? ''))
  return m ? { owner: m[1], repo: m[2] } : null
}
export const chiaveRepo = (r) => `${r.owner}/${r.repo}`.toLowerCase()

// I repository da guardare: quelli delle build delle righe del quadro (applicazioni e IaC), di tutti
// gli ambienti. Le immagini condivise e i componenti esterni non hanno una build nostra. Puro.
export function repoDelQuadro(q, { org = null } = {}) {
  const visti = new Map()
  for (const qa of Object.values(q ?? {}))
    for (const r of [...(qa?.app ?? []), ...(qa?.infra ? [qa.infra] : [])]) {
      const x = repoDaUrl(r.repo)
      if (x && (!org || x.owner.toLowerCase() === org)) visti.set(chiaveRepo(x), x)
    }
  return [...visti.values()]
}

// Lo stato dei test di ogni repository e ambiente, dai suoi run: `ambiente|owner/repo` → `{ stato,
// da, url, sha }`. Conta solo l'ULTIMO commit spinto su ogni ramo di rilascio (i run dei commit di
// prima, cancellati da quello nuovo, non dicono niente). Fra i workflow di quel commit, uno in corso
// basta per 🧪; se sono tutti finiti, uno fallito basta per ❌; tutti verdi, niente. Puro/testabile.
export function statoDaRun(perRepo, rami) {
  const out = new Map()
  for (const [chiave, runs] of perRepo) {
    const perRamo = new Map()
    for (const r of runs ?? []) {
      const amb = rami[r.head_branch]
      if (r.event !== 'push' || !amb) continue
      perRamo.set(amb, [...(perRamo.get(amb) ?? []), r])
    }
    for (const [amb, lista] of perRamo) {
      const ultimo = lista.reduce((a, r) => (Date.parse(r.created_at) > Date.parse(a.created_at) ? r : a), lista[0])
      const delCommit = lista.filter((r) => r.head_sha === ultimo.head_sha)
      const inCorso = delCommit.filter((r) => IN_CORSO.has(r.status) || IN_ATTESA.has(r.conclusion))
      const falliti = delCommit.filter((r) => r.status === 'completed' && FALLITI.has(r.conclusion))
      const stato = inCorso.length ? 'in_corso' : falliti.length ? 'fallito' : null
      if (!stato) continue
      const da = delCommit.map((r) => r.run_started_at ?? r.created_at).sort()[0]
      // Gli id dei run falliti servono a chiedere quali job sono rossi (`jobsRossi`); non si scrivono.
      const runFalliti = stato === 'fallito' ? falliti.map((r) => r.id).filter(Boolean) : []
      // Un run rilanciato tiene il suo id e conta i tentativi: un rilancio automatico dei job rimasti
      // senza runner si fa di solito sul primo, quindi dal secondo in poi nessuno lo sta rifacendo.
      const primoTentativo = falliti.every((r) => (r.run_attempt ?? 1) === 1)
      // Quando è finito l'ultimo run rosso: da lì si conta l'attesa del rilancio automatico.
      const finitoAlle = stato === 'fallito' ? (falliti.map((r) => r.updated_at).filter(Boolean).sort().at(-1) ?? null) : null
      // Da quando il primo run del commit aspetta un runner: l'allarme della coda lo confronta con la soglia.
      const inCodaDa = stato === 'in_corso' ? (delCommit.filter((r) => IN_CODA.has(r.status)).map((r) => r.created_at).sort()[0] ?? null) : null
      // L'oggetto del commit e chi l'ha spinto (`actor`, non chi ha rilanciato il run: è quello che
      // scrive la CI in #aws-deploy), per la riga dell'allarme.
      const oggetto = oggettoCommit(ultimo.head_commit?.message)
      const autore = autoreGithub(ultimo.actor?.login)
      out.set(`${amb}|${chiave}`, {
        stato,
        da,
        url: (inCorso[0] ?? falliti[0]).html_url ?? null,
        sha: ultimo.head_sha,
        ...(runFalliti.length ? { runFalliti, primoTentativo } : {}),
        ...(finitoAlle ? { finitoAlle } : {}),
        ...(inCodaDa ? { inCodaDa } : {}),
        ...(oggetto ? { oggetto } : {}),
        ...(autore ? { autore } : {}),
      })
    }
  }
  return out
}

// I nomi dei job rossi di un run, per l'allarme: «check di CI rosso: `dependency-audit`» invece del
// generico «i check di CI sono rossi» (21/10/2026). Il nome lo sceglie chi scrive il workflow e finisce
// su Slack: via i caratteri con cui Slack costruisce link, menzioni e formattazione. Al massimo cinque.
// Puro/testabile.
export function jobsRossi(jobs) {
  const nomi = (jobs ?? [])
    .filter((j) => FALLITI.has(j.conclusion))
    .map((j) => String(j.name ?? '').replace(/[<>&`*_~|]/g, '').trim().slice(0, 60))
    .filter(Boolean)
  return [...new Set(nomi)].slice(0, 5)
}

// Se TUTTI i job rossi hanno perso il runner e nessuno ha un passo uscito con errore: il codice non
// c'entra, la CI è caduta con la macchina. `annotazioni` sono i messaggi delle annotazioni di ogni job
// rosso; un job senza annotazioni lette non conta come perso. Puro/testabile.
export function runnerPerso(annotazioni) {
  const lista = [...(annotazioni ?? [])]
  if (!lista.length) return false
  return lista.every((msgs) => {
    const m = (msgs ?? []).map((x) => String(x ?? ''))
    return m.some((x) => x.startsWith(RUNNER_PERSO)) && !m.some((x) => x.startsWith(PASSO_FALLITO))
  })
}

// Se TUTTI i job rossi sono stati annullati dal gruppo di concorrenza: un altro run ha preso il posto
// di questo, e il commit non ha niente di rosso. Un job annullato a mano non porta l'annotazione e
// resta rosso; un job senza annotazioni lette pure. Puro/testabile.
export function annullatoDallaCoda(jobs, annotazioni) {
  const rossi = (jobs ?? []).filter((j) => FALLITI.has(j.conclusion))
  const lista = [...(annotazioni ?? [])]
  if (!rossi.length || lista.length !== rossi.length) return false
  if (!rossi.every((j) => j.conclusion === 'cancelled')) return false
  return lista.every((msgs) => (msgs ?? []).some((x) => String(x ?? '').startsWith(SUPERATO)))
}

// Le righe che dicono perché un job è rosso, dal suo log: quelle marcate `##[error]` (tranne il
// generico «Process completed with exit code») e le ultime righe prima del primo errore, dove di solito
// c'è il test o il comando caduto. Senza orari, codici colore e righe di servizio di GitHub, e ripulite
// come le righe dei log degli allarmi: un log della CI può portare dati e segreti. Puro/testabile.
export function righeErrore(testo, { prima = 6, max = 8 } = {}) {
  const righe = String(testo ?? '')
    .split(/\r?\n/)
    .map((r) => r.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, '').replace(/\x1b\[[0-9;]*m/g, '').trimEnd())
  const i = righe.findIndex((r) => r.startsWith('##[error]'))
  if (i < 0) return []
  const servizio = (r) => !r.trim() || /^##\[(group|endgroup|debug|warning|notice)\]/.test(r) || /^(shell|env):/.test(r.trim())
  const contesto = righe.slice(0, i).filter((r) => !servizio(r)).slice(-prima)
  const errori = righe
    .slice(i)
    .filter((r) => r.startsWith('##[error]'))
    .map((r) => r.slice('##[error]'.length))
    .filter((r) => !/^Process completed with exit code/.test(r))
  return [...new Set([...contesto, ...errori].map((r) => ripulisci(r)).filter(Boolean))].slice(-max)
}

// L'oggetto di ogni commit che ha un run, per repository: `owner/repo` → Map(sha → oggetto). Serve alla
// riga rossa di una build o di un apply falliti, che da CodeBuild l'oggetto non lo sanno: la CI lo
// scrive, e su Dadaguard mancava. Puro/testabile.
export function oggettiDaRun(perRepo) {
  const out = new Map()
  for (const [chiave, runs] of perRepo ?? []) {
    const m = new Map()
    for (const r of runs ?? []) {
      const o = oggettoCommit(r.head_commit?.message)
      if (r.head_sha && o && !m.has(r.head_sha)) m.set(r.head_sha, o)
    }
    if (m.size) out.set(chiave, m)
  }
  return out
}

// Mette l'oggetto del commit sul tentativo fallito di un'applicazione e sulla riga IaC fallita. Il
// commit di CodeBuild può essere corto o intero: vale il prefisso. Puro/testabile.
export function applicaOggetti(q, oggetti) {
  if (!oggetti?.size) return q
  const cerca = (m, c) => {
    if (!m || !c) return null
    for (const [sha, o] of m) if (sha.startsWith(c) || c.startsWith(sha)) return o
    return null
  }
  for (const qa of Object.values(q ?? {}))
    for (const r of [...(qa?.app ?? []), ...(qa?.infra ? [qa.infra] : [])]) {
      const x = repoDaUrl(r.repo)
      const m = x && oggetti.get(chiaveRepo(x))
      if (r.tentativo) {
        const o = cerca(m, r.tentativo.commit)
        if (o) r.tentativo.oggetto = o
      } else if (r.tipo === 'iac' && r.stato === 'fallito') {
        const o = cerca(m, r.commit)
        if (o) r.oggetto = o
      }
    }
  return q
}

// Mette lo stato dei test sulle righe del quadro che vengono da quel repository, in quell'ambiente:
// un repository che rilascia due servizi li segna tutti e due. Puro/testabile.
export function applicaTest(q, stati) {
  if (!stati?.size) return q
  for (const [amb, qa] of Object.entries(q ?? {}))
    for (const r of [...(qa?.app ?? []), ...(qa?.infra ? [qa.infra] : [])]) {
      const x = repoDaUrl(r.repo)
      const t = x && stati.get(`${amb}|${chiaveRepo(x)}`)
      if (t) r.test = t
    }
  return q
}

export class LimiteGithub extends Error {}

// Il client: tiene installazioni, token, ETag e l'ultimo stato fra un giro e l'altro. `leggi` non
// lancia mai: GitHub che non risponde vuol dire righe senza stato dei test, non un quadro fermo.
// `deps.fetch` per le prove.
export function nuovoGithub(cfg, deps = {}) {
  if (!cfg) return null
  const fetchGh = deps.fetch ?? globalThis.fetch
  const mem = { giro: 0, prossimo: 0, prossimoAlle: 0, letto: null, pausaFino: 0, errore: null, installazioni: new Map(), token: new Map(), etag: new Map(), etagRun: new Map(), jobs: new Map(), errori: new Map(), annotazioni: new Map(), resta: null, stati: new Map(), oggetti: new Map(), nascosti: new Map() }

  async function gh(metodo, path, { auth, etag, testo = false } = {}) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 10_000)
    try {
      const res = await fetchGh(`${API}${path}`, {
        method: metodo,
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'dadaguard',
          Authorization: `Bearer ${auth}`,
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
        signal: ctrl.signal,
      })
      if (res.status === 304) return { stato: 304 }
      // Il rate limit esaurito risponde 403 (o 429) con `x-ratelimit-remaining: 0`, o con `retry-after`
      // per il limite secondario: si aspetta fin lì, invece di insistere e allungare la punizione.
      const resta = res.headers.get('x-ratelimit-remaining')
      // Il residuo dell'ora, per le letture che possono aspettare (i tempi dei deploy, vedi `jobsDi`).
      if (resta != null && Number.isFinite(Number(resta))) mem.resta = Number(resta)
      if ((res.status === 403 || res.status === 429) && (resta === '0' || res.headers.get('retry-after'))) {
        const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000
        const dopo = Number(res.headers.get('retry-after')) * 1000
        const e = new LimiteGithub(`github ${path.split('?')[0]}: rate limit (HTTP ${res.status})`)
        e.fino = reset > 0 ? reset : Date.now() + (dopo > 0 ? dopo : 60_000)
        throw e
      }
      // Solo lo status nel messaggio, mai l'intestazione: lì c'è il token.
      if (!res.ok) throw Object.assign(new Error(`github ${metodo} ${path.split('?')[0]}: HTTP ${res.status}`), { status: res.status })
      // Il log di un job è testo (GitHub risponde con un rinvio a un file, e fetch lo segue).
      if (testo) return { stato: res.status, testo: await res.text() }
      return { stato: res.status, json: await res.json(), etag: res.headers.get('etag') }
    } finally {
      clearTimeout(timer)
    }
  }

  // L'installazione dell'App sul proprietario dei repository: un'organizzazione, o in subordine un
  // utente. Non cambia, quindi si chiede una volta.
  async function installazione(owner, ora) {
    const k = owner.toLowerCase()
    if (!mem.installazioni.has(k)) {
      const jwt = jwtApp(cfg.appId, cfg.chiave, ora)
      const r = await gh('GET', `/orgs/${encodeURIComponent(owner)}/installation`, { auth: jwt }).catch((err) =>
        err.status === 404 ? gh('GET', `/users/${encodeURIComponent(owner)}/installation`, { auth: jwt }) : Promise.reject(err),
      )
      mem.installazioni.set(k, r.json.id)
    }
    return mem.installazioni.get(k)
  }

  async function token(owner, ora) {
    const id = await installazione(owner, ora)
    const t = mem.token.get(id)
    if (t && t.scade - MARGINE_TOKEN_MS > ora) return t.valore
    const r = await gh('POST', `/app/installations/${id}/access_tokens`, { auth: jwtApp(cfg.appId, cfg.chiave, ora) })
    mem.token.set(id, { valore: r.json.token, scade: Date.parse(r.json.expires_at) || ora + 3_600_000 })
    return r.json.token
  }

  async function leggiRepo(r, ora) {
    // La finestra parte dall'inizio dell'ora di 24 ore fa: l'indirizzo resta uguale per un'ora, e
    // l'ETag della risposta di prima con lui.
    const da = new Date(Math.floor((ora - FINESTRA_MS) / 3_600_000) * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const path = `/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}/actions/runs?event=push&per_page=50&created=${encodeURIComponent(`>=${da}`)}`
    const prima = mem.etag.get(path)
    try {
      const res = await gh('GET', path, { auth: await token(r.owner, ora), etag: prima?.etag })
      if (res.stato === 304 && prima) return { path, runs: prima.runs }
      const runs = res.json?.workflow_runs ?? []
      mem.etag.set(path, { etag: res.etag, runs })
      return { path, runs }
    } catch (err) {
      // Un token rifiutato (revocato, App reinstallata) si butta: al giro dopo se ne chiede un altro.
      if (err.status === 401) mem.token.clear()
      throw err
    }
  }

  async function leggi(repos, { ora = Date.now(), ogni = GIRI_PER_GITHUB } = {}) {
    mem.giro++
    if ((mem.giro < mem.prossimo && ora < mem.prossimoAlle) || ora < mem.pausaFino || !repos.length) return mem.stati
    try {
      const perRepo = new Map()
      const usati = new Set()
      for (const r of repos) {
        const k = chiaveRepo(r)
        if ((mem.nascosti.get(k) ?? 0) > ora) continue
        try {
          const { path, runs } = await leggiRepo(r, ora)
          usati.add(path)
          perRepo.set(k, runs)
          if (mem.nascosti.delete(k)) log.info('quadro: repository di nuovo visibile su GitHub', { repo: k })
        } catch (err) {
          // Un 404 è di QUEL repository (l'App non lo vede): si salta, lo si dice una volta col suo nome e
          // lo si riprova fra mezz'ora. Fermare tutti per uno toglierebbe i 🧪 anche dove si vedono.
          // Autenticazione e rate limit invece valgono per tutti, e salgono.
          if (err.status !== 404) throw err
          if (!mem.nascosti.has(k)) log.warn('quadro: repository non visibile alla GitHub App, lo salto', { repo: k, err: err.message })
          mem.nascosti.set(k, ora + RIPROVA_NASCOSTO_MS)
        }
      }
      // Le risposte delle finestre passate non servono più.
      for (const path of mem.etag.keys()) if (!usati.has(path)) mem.etag.delete(path)
      mem.stati = statoDaRun(perRepo, cfg.rami)
      mem.oggetti = oggettiDaRun(perRepo)
      await nominaJobRossi(mem.stati, ora)
      if (mem.errore) log.info('quadro: GitHub di nuovo leggibile, tornano gli stati dei test')
      mem.errore = null
      mem.letto = ora
      mem.prossimo = mem.giro + ogni
      mem.prossimoAlle = ora + OGNI_MS
    } catch (err) {
      // Una volta sola nel log finché l'errore resta lo stesso: ogni minuto sarebbero 1.440 righe al
      // giorno per una cosa nota. Lo stato di prima resta: meglio un 🧪 di un minuto fa che nessuno.
      if (mem.errore !== err.message) log.warn('quadro: GitHub non letto, righe senza stato dei test aggiornato', { err: err.message })
      mem.errore = err.message
      if (err instanceof LimiteGithub) mem.pausaFino = err.fino
      else {
        mem.prossimo = mem.giro + GIRI_DOPO_ERRORE
        mem.prossimoAlle = ora + DOPO_ERRORE_MS
      }
    }
    return mem.stati
  }

  // I run dei push sui rami di rilascio di UN repository da `da` in poi, per i tempi dei deploy
  // (server/tempiDeploy.js). Una richiesta per ramo, condizionale come quelle del quadro: l'inizio si
  // arrotonda all'ora, quindi l'indirizzo e il suo ETag restano uguali per un'ora. L'ETag sta in una
  // mappa sua: il giro del quadro pota quelle che non usa, e toglierebbe queste. Lancia sugli errori:
  // chi chiama decide cosa vuol dire un repository non letto.
  async function runDi(r, { da, ora = Date.now() } = {}) {
    const inizio = new Date(Math.floor((da ?? ora - FINESTRA_MS) / 3_600_000) * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const tutti = []
    for (const ramo of Object.keys(cfg.rami)) {
      // Su 90 giorni un ramo può avere più di 100 run: si va avanti a pagine, con un tetto. Oltre il
      // tetto restano fuori i run più vecchi, che sono gli ultimi della lista.
      for (let pagina = 1; pagina <= PAGINE_RUN; pagina++) {
        // Chiave senza la data: all'ora nuova la risposta vecchia si sostituisce invece di accumularsi.
        const base = `/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}/actions/runs?event=push&branch=${encodeURIComponent(ramo)}&per_page=100&page=${pagina}`
        const path = `${base}&created=${encodeURIComponent(`>=${inizio}`)}`
        const prima = mem.etagRun.get(base)
        const valida = prima?.path === path ? prima : null
        const res = await gh('GET', path, { auth: await token(r.owner, ora), etag: valida?.etag })
        let runs
        if (res.stato === 304 && valida) runs = valida.runs
        else {
          runs = res.json?.workflow_runs ?? []
          mem.etagRun.set(base, { path, etag: res.etag, runs })
        }
        tutti.push(...runs)
        if (runs.length < 100) break
      }
    }
    return tutti
  }

  // I job di un run, per dividere la CI dalle attese (server/tempiDeploy.js). Un run FINITO non cambia
  // più: i suoi job si tengono per sempre e non si richiedono, quindi dopo il primo giro si leggono solo
  // i run nuovi. La memoria ha un tetto: oltre, esce il run letto per primo.
  async function jobsDi({ owner, repo, id, finito }, { ora = Date.now() } = {}) {
    if (mem.jobs.has(id)) return mem.jobs.get(id)
    // La GitHub App è la stessa degli stati dei test del quadro: sotto la riserva i job si lasciano al
    // giro dopo, invece di togliere al quadro le richieste che gli servono.
    if (mem.resta != null && mem.resta < RISERVA_RICHIESTE) throw Object.assign(new Error(`github: restano ${mem.resta} richieste nell'ora, i job aspettano`), { riserva: true })
    const res = await gh('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs/${encodeURIComponent(id)}/jobs?per_page=100`, { auth: await token(owner, ora) })
    const jobs = (res.json?.jobs ?? []).map((j) => ({
      id: j.id ?? null,
      name: j.name,
      started_at: j.started_at,
      completed_at: j.completed_at,
      conclusion: j.conclusion ?? null,
      // Il passo rosso, per dire DOVE si è fermato il job (`Run tests`, non solo `validate`).
      passo: (j.steps ?? []).find((x) => FALLITI.has(x.conclusion))?.name ?? null,
    }))
    if (finito) {
      mem.jobs.set(id, jobs)
      if (mem.jobs.size > MAX_RUN_IN_MEMORIA) mem.jobs.delete(mem.jobs.keys().next().value)
    }
    return jobs
  }

  // Le righe d'errore del log di un job finito: non cambia più, quindi si chiede una volta sola.
  async function erroreDi({ owner, repo, id }, { ora = Date.now() } = {}) {
    if (mem.errori.has(id)) return mem.errori.get(id)
    if (mem.resta != null && mem.resta < RISERVA_RICHIESTE) return null
    const res = await gh('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/jobs/${encodeURIComponent(id)}/logs`, { auth: await token(owner, ora), testo: true })
    const righe = righeErrore(res.testo)
    mem.errori.set(id, righe)
    if (mem.errori.size > MAX_RUN_IN_MEMORIA) mem.errori.delete(mem.errori.keys().next().value)
    return righe
  }

  // I messaggi delle annotazioni di un job finito (il job è anche un check run): non cambiano più,
  // quindi si chiedono una volta sola. Sotto la riserva dell'ora non si leggono.
  async function annotazioniDi({ owner, repo, id }, { ora = Date.now() } = {}) {
    if (mem.annotazioni.has(id)) return mem.annotazioni.get(id)
    if (mem.resta != null && mem.resta < RISERVA_RICHIESTE) return null
    const res = await gh('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/check-runs/${encodeURIComponent(id)}/annotations?per_page=100`, { auth: await token(owner, ora) })
    const msgs = (res.json ?? []).map((a) => a.message ?? '')
    mem.annotazioni.set(id, msgs)
    if (mem.annotazioni.size > MAX_RUN_IN_MEMORIA) mem.annotazioni.delete(mem.annotazioni.keys().next().value)
    return msgs
  }

  // Su ogni stato ❌ i job rossi dei suoi run (`checks`). Un run finito non cambia, e `jobsDi` lo tiene
  // in memoria: una richiesta per run fallito, una volta sola. Se non si leggono (riserva dell'ora,
  // GitHub che non risponde) l'allarme resta col motivo generico: un nome in meno non ferma il quadro.
  async function nominaJobRossi(stati, ora) {
    for (const [k, s] of stati) {
      if (!s.runFalliti?.length) continue
      const [owner, repo] = k.slice(k.indexOf('|') + 1).split('/')
      try {
        const jobs = []
        for (const id of s.runFalliti) jobs.push(...(await jobsDi({ owner, repo, id, finito: true }, { ora })))
        // Annullato dalla coda di concorrenza: un altro run ha preso il suo posto, non c'è niente di
        // rosso da dire. Senza, un run di una pull request che toglie quello del ramo di rilascio
        // finiva nel canale come «deploy NOT started».
        const annullati = jobs.filter((j) => j.conclusion === 'cancelled' && j.id)
        if (annullati.length && annullati.length === jobs.filter((j) => FALLITI.has(j.conclusion)).length) {
          const annotazioni = []
          for (const j of annullati) annotazioni.push(await annotazioniDi({ owner, repo, id: j.id }, { ora }).catch(() => null))
          if (annotazioni.every(Boolean) && annullatoDallaCoda(annullati, annotazioni)) {
            stati.delete(k)
            continue
          }
        }
        const checks = jobsRossi(jobs)
        if (checks.length) s.checks = checks
        // Runner perso: l'allarme lo dice invece di «CI check failed». Un'annotazione non letta lascia
        // il motivo di sempre, che è quello prudente.
        // I gate configurati (`DADAGUARD_GITHUB_GATE`) restano fuori: cadono con i job da cui dipendono.
        const gate = cfg.gate?.get?.(repo.toLowerCase()) ?? []
        const rossi = jobs.filter((j) => FALLITI.has(j.conclusion) && !gate.includes(j.name))
        if (rossi.length && rossi.every((j) => j.conclusion === 'failure' && j.id)) {
          const annotazioni = []
          for (const j of rossi) annotazioni.push(await annotazioniDi({ owner, repo, id: j.id }, { ora }).catch(() => null))
          if (annotazioni.every(Boolean) && runnerPerso(annotazioni))
            s.runnerPerso = s.primoTentativo === false ? 'di_nuovo' : cfg.rilancio ? 'rilancia' : 'a_mano'
        }
        // Il PERCHÉ del primo job rosso, dal suo log: va nel thread dell'allarme. Senza, il canale
        // diceva solo il nome del job, e a ogni commit nuovo ancora rosso ripeteva la stessa riga.
        const rosso = jobs.find((j) => FALLITI.has(j.conclusion) && j.id)
        if (rosso) {
          const righe = await erroreDi({ owner, repo, id: rosso.id }, { ora }).catch((err) => (log.debug('quadro: log del job non letto', { err: err.message }), null))
          if (righe?.length) s.errore = { job: jobsRossi([rosso])[0] ?? null, passo: rosso.passo ?? null, righe, id: rosso.id }
        }
      } catch (err) {
        log.debug('quadro: job rossi non letti', { repo: `${owner}/${repo}`, err: err.message })
      }
    }
  }

  // `lettoAlle`: l'ultima lettura riuscita, per capire se un 🧪 arrivato dalla coda è già finito.
  // Le tre letture di «cosa aspetta la produzione» (server/attesa.js): il confronto fra due rami, la
  // punta di un ramo e le PR di un commit. Chiedono `Contents: read` (le prime due) e `Pull requests:
  // read` (la terza) all'App, che per i soli stati dei test bastava `Actions: read`: senza, GitHub
  // risponde 403 o 404, e l'errore sale com'è perché la riga del messaggio lo dica invece di tacere.
  const percorsoRepo = ({ owner, repo }) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

  // Le regole del resto del client valgono anche qui, perché il limite di richieste è uno solo per
  // l'installazione e lo dividono quadro, tempi e attesa: in pausa dopo un rate limit non si chiama, sotto
  // la riserva dell'ora nemmeno (gli stati dei test vengono prima di un messaggio del mattino), un rate
  // limit mette in pausa tutti, e un 401 butta il token perché al giro dopo se ne chieda un altro.
  async function leggiPerAttesa(owner, path, ora) {
    if (ora < mem.pausaFino) throw Object.assign(new LimiteGithub(`github: in pausa per rate limit fino alle ${new Date(mem.pausaFino).toISOString()}`), { fino: mem.pausaFino })
    if (mem.resta != null && mem.resta < RISERVA_RICHIESTE) throw Object.assign(new LimiteGithub(`github: restano ${mem.resta} richieste nell'ora, il confronto aspetta`), { fino: ora + 10 * 60_000 })
    try {
      return await gh('GET', path, { auth: await token(owner, ora) })
    } catch (err) {
      if (err instanceof LimiteGithub) mem.pausaFino = err.fino
      if (err.status === 401) mem.token.clear()
      throw err
    }
  }

  // I commit di `testa` che `base` non ha, dal più vecchio. Una pagina da 100 basta: oltre, il conto
  // vero resta in `total_commits`, e la riga dice il numero anche se i commit letti sono meno.
  async function confronto(r, base, testa, { ora = Date.now() } = {}) {
    const res = await leggiPerAttesa(r.owner, `${percorsoRepo(r)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(testa)}?per_page=100`, ora)
    return res.json
  }

  async function puntaRamo(r, ramo, { ora = Date.now() } = {}) {
    const res = await leggiPerAttesa(r.owner, `${percorsoRepo(r)}/branches/${encodeURIComponent(ramo)}`, ora)
    return { sha: res.json?.commit?.sha ?? null, quando: res.json?.commit?.commit?.committer?.date ?? null }
  }

  // Le PR che hanno portato un commit: il loro ramo porta il ticket, il titolo del commit non sempre, e
  // il loro `merged_at` è il momento in cui il lavoro è ARRIVATO nel ramo (la data del commit dice
  // quando è stato scritto). GitHub risponde con TUTTE le PR che contengono il commit, anche quelle
  // aperte su rami partiti dopo: con `base` si tengono le sole mergiate in quel ramo.
  async function prDelCommit(r, sha, { ora = Date.now(), base = null } = {}) {
    const res = await leggiPerAttesa(r.owner, `${percorsoRepo(r)}/commits/${encodeURIComponent(sha)}/pulls?per_page=10`, ora)
    return (res.json ?? [])
      .filter((p) => !base || (p.base?.ref === base && p.merged_at))
      .map((p) => ({ numero: p.number, ramo: p.head?.ref ?? null, titolo: p.title ?? null, mergiataAlle: p.merged_at ?? null }))
  }

  // La punta di staging che l'ultima promozione ha portato in produzione: la PR mergiata più recente
  // da `staging` verso `produzione`, e il suo `head.sha`. Serve quando la promozione è uno squash: il
  // ramo di produzione riceve un commit nuovo, e i commit di staging non ne diventano mai antenati, quindi
  // il compare fra i due rami li conta in attesa per sempre anche a contenuto identico.
  async function ultimaPromozione(r, staging, produzione, { ora = Date.now() } = {}) {
    const q = `state=closed&base=${encodeURIComponent(produzione)}&head=${encodeURIComponent(`${r.owner}:${staging}`)}&sort=updated&direction=desc&per_page=10`
    const res = await leggiPerAttesa(r.owner, `${percorsoRepo(r)}/pulls?${q}`, ora)
    const mergiate = (res.json ?? []).filter((p) => p.merged_at && p.head?.sha)
    mergiate.sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))
    return mergiate[0] ? { sha: mergiate[0].head.sha, numero: mergiate[0].number, mergiataAlle: mergiate[0].merged_at } : null
  }

  return { leggi, runDi, jobsDi, confronto, puntaRamo, prDelCommit, ultimaPromozione, mem, org: cfg.org, rami: cfg.rami, rilancio: Boolean(cfg.rilancio), lettoAlle: () => mem.letto, oggetti: () => mem.oggetti }
}
