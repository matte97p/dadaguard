import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import yaml from 'js-yaml'
import { isCloud } from './mode.js'
import { leggiPermessi } from './permessi.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const CONFIG_PATH = join(__dirname, '..', 'services.yaml')

// Riletto a ogni chiamata: fetch-on-load, zero stato.
// Ritorna { accounts, services }. Gli account definiscono profilo AWS + region +
// estetica (label, color); i servizi referenziano un account via `account`.
//
// Sorgente del config, secondo la modalità (vedi ./mode.js):
//  - local-first: file services.yaml (gitignored), editabile dalla dashboard.
//  - cloud: env DADAGUARD_CONFIG (YAML iniettato da SSM SecureString) → niente storage su
//    disco. In cloud il config si versiona in SSM/TF, non si edita dalla UI.
// Validazione leggera (pura/testabile): forma sbagliata = errore chiaro qui, non errori oscuri a
// valle. Permissiva: un config valido (anche minimale) non viene mai rifiutato.
export function validateConfig(doc) {
  const accounts = doc?.accounts ?? {}
  const services = doc?.services ?? []
  if (typeof accounts !== 'object' || Array.isArray(accounts)) {
    throw new Error("config non valido: 'accounts' deve essere un oggetto (mappa key → account)")
  }
  if (!Array.isArray(services)) {
    throw new Error("config non valido: 'services' deve essere una lista")
  }
  services.forEach((s, i) => {
    if (!s || typeof s !== 'object' || !s.name) {
      throw new Error(`config non valido: services[${i}] manca del campo 'name'`)
    }
  })
  return {
    accounts,
    services,
    org: doc?.org ?? null,
    // Auto-discovery LOCALE degli account dai profili SSO in `~/.aws/config` (vedi server/awsProfiles.js):
    // attiva di default in locale (spirito zero-config), opt-out con `discoverAccounts: false`. Può anche
    // essere un oggetto `{ exclude: [...] }` per saltare account per Id o Nome. Ignorata in cloud e con `org`.
    discoverAccounts: doc?.discoverAccounts ?? null,
    freeTierAccount: doc?.freeTierAccount ?? null,
    // URL pubblico con cui Dadaguard è esposto (dietro Cloudflare Access): il guardiano
    // anti-esposizione lo sonda per verificare di avere davvero il login davanti (vedi server/exposure.js).
    publicUrl: doc?.publicUrl ?? null,
    // Endpoint pubblici per NOME servizio: mappa `<nome>` (o `<account>/<nome>` per distinguere
    // staging da prod) → URL. Applicata dopo l'auto-discovery, precedenza massima sulla card. Utile
    // quando il servizio non ha un healthUrl e l'URL vero è un dominio Cloudflare (non il DNS grezzo dell'ALB).
    urls: doc?.urls ?? null,
    // Sonda HTTP per NOME servizio, stessa forma di `urls`: `<account>/<nome>` (o `<nome>` secco) →
    // URL intero, oppure path relativo (`/health`) risolto sull'URL della mappa `urls`. Serve ai
    // servizi SCOPERTI dall'auto-discovery, che non possono dichiarare `healthUrl` a mano.
    health: doc?.health ?? null,
    // `expectedHealthy: { <nome-servizio>: <n> }` per i load balancer scoperti in cui «tutti sani» non
    // e' lo stato normale (il writer di un Postgres in replica ne ha uno solo, per costruzione).
    expectedHealthy: doc?.expectedHealthy ?? null,
    // Alias delle persone: `<identità grezza>` → `<nome canonico>`. Serve perché la stessa persona può
    // committare con più identità git, e il pannello mostrava due nomi diversi per la stessa persona.
    // Esplicita di proposito: dedurlo dai nomi somiglianti, quando sbaglia, attribuisce un deploy in
    // produzione a qualcun altro.
    people: doc?.people ?? null,
    // Soglie dei check, per TIPO di risorsa: `soglie: { bedrock: { serr: { min: 30, rate: 0.2 } } }`.
    // Stanno in config e non solo nel codice perché tararle è una decisione di chi guarda il canale,
    // non un rilascio: in cloud la config arriva da `DADAGUARD_CONFIG` (SSM), quindi cambiare una
    // soglia è modificare un parametro e riavviare. Un servizio può sovrascriverle ancora più giù,
    // con `aws.soglie`, ed è l'unico modo per un singolo modello quando il resto è autoscoperto.
    // I valori assenti restano quelli di default del provider: una config parziale non spegne le
    // soglie che non nomina.
    // `soglie.perAccount.<account>.<tipo>` tara un SOLO ambiente, fondendosi per segnale su quelle
    // per tipo: lo stesso 4xx che in produzione è un cliente servito male, su staging è quasi sempre
    // il nostro codice a metà di una modifica, e senza questo livello zittire lo staging voleva dire
    // alzare la soglia anche in produzione.
    soglie: doc?.soglie ?? null,
    // Superficie "Accessi": dove stanno l'audit del cluster Teleport e l'heartbeat dei dev-env.
    // ⚠️ Senza questa sezione la superficie NON esiste (niente log group cablati nel codice: qui non
    // ci sono nomi di nessuno). Forma:
    //   teleport:
    //     audit:     { account: security,   logGroup: /ecs/teleport }
    //     heartbeat: { account: management, logGroup: /dev-env/heartbeat }
    //     webUrl: https://teleport.example.com    # per i link "vai ad agire"
    //     sshCommand: "mio-comando entra {macchina}"  # facoltativo: il comando con cui SI ENTRA in una
    //         macchina, mostrato copiabile nella tabella. `{macchina}` viene sostituito col nome del
    //         nodo. Senza, la colonna non c'e': meglio nessun comando che un comando che su questa
    //         installazione non esiste.
    //     auditUserUrl: https://teleport.example.com/web/audit?user={utente}   # facoltativo: il link
    //         per riga verso l'audit di UNA persona. Senza, il nome resta testo: la pagina dice che le
    //         sessioni sono riproducibili, e un link che non porta da nessuna parte e' peggio.
    //     auditNodeUrl: https://teleport.example.com/web/audit?node={macchina}  # facoltativo: lo stesso
    //         per una MACCHINA, cioe' «chi e' entrato qui, e rivediamo la sessione».
    //     heartbeat.immagineAttesa: sha256:…   # facoltativo: la versione dell'immagine che le macchine
    //         DOVREBBERO avere. Senza, «indietro» si calcola sulla piu' recente che qualcuno ha visto,
    //         che non sa vedere il caso in cui sono indietro tutti (nessuno ha ancora aggiornato).
    teleport: doc?.teleport ?? null,
    // Come chi legge arriva ad AWS dai comandi e dai link (vedi shared/accessoAws.js). Con Teleport
    // (`teleport.proxy`, o l'host di `teleport.webUrl`) e, per account, `teleportApp` + `teleportRole`,
    // il comando e' `tsh aws` e il link passa dal launcher di Teleport. Senza, `cliProfile` nel
    // comando e, con `sso: { startUrl }` e `ssoRole` per account, il link passa dal portale SSO.
    sso: doc?.sso?.startUrl ? { startUrl: String(doc.sso.startUrl) } : null,
    // Link «Apri altrove» verso i log di PostHog filtrati sul servizio: `posthog: { host, projectId }`,
    // piu' il tag `dadaguard:posthog` sulla risorsa col nome che il servizio usa nei log. Senza l'uno
    // o l'altro quel link non compare: un progetto o un nome indovinato apre la pagina sbagliata.
    posthog: doc?.posthog?.host && doc?.posthog?.projectId != null ? { host: doc.posthog.host, projectId: String(doc.posthog.projectId) } : null,
    // Componenti di una status page pubblica: `statusPage: { <id>: [<account>/<nome>, …] }`. Senza,
    // `GET /api/public-status` risponde 404. Cosa esce e cosa no: server/statoPubblico.js.
    statusPage: doc?.statusPage ?? null,
    // Chi vede Soldi e Accessi, per permesso AWS o per email: vedi server/permessi.js. Senza, tutti vedono tutto.
    permessi: leggiPermessi(doc?.permessi),
  }
}

export function loadConfig() {
  if (isCloud) return validateConfig(yaml.load(process.env.DADAGUARD_CONFIG) ?? {})
  let raw
  try {
    raw = readFileSync(CONFIG_PATH, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
    // Zero-config: nessun services.yaml. Sintetizza un account 'default' dalla catena di
    // credenziali AWS (env / SSO / role), region da AWS_REGION — placeholder che l'auto-discovery
    // degli account (server/awsProfiles.js, in resolveServices) SOSTITUISCE con i profili SSO di
    // ~/.aws/config, se presenti. I servizi li trova l'auto-discovery. services.yaml resta un OVERRIDE.
    const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || undefined
    return { accounts: { default: { region, label: 'AWS' } }, services: [], org: null, publicUrl: null }
  }
  return validateConfig(yaml.load(raw) ?? {})
}
