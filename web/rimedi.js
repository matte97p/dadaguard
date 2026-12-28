// Cosa fare per ogni problema: la meta' della home che conta, insieme alla frase che dice cosa succede.
//
// Un rimedio e' tre cose: l'azione breve, che sta gia' nella riga dell'elenco (`azione.<chiave>`), una frase
// in piu' per il dettaglio quando serve (`passi.<chiave>`) e UN bottone, che porta dove si comincia. Il
// rimedio segue il problema e non il servizio: «manca un secret» non si risolve leggendo i log.
//
// Puro, fuori dai .jsx: i test controllano che ogni frase abbia la sua azione in tutte e due le lingue.
import { FRASI } from './casi.js'

// I problemi che si capiscono dai log del servizio.
const NEI_LOG = new Set(['nonRisponde', 'rispondeMale', 'nonFunziona', 'funzionaMale', 'funzionaErrori', 'copieMancanti', 'webErrori', 'cronFallito'])
// Quelli che nel dettaglio hanno una frase in piu'. Gli altri no: ripetere l'azione con altre parole e' rumore.
export const CON_PASSI = new Set(['nonRisponde', 'nonFunziona', 'funzionaErrori', 'versione', 'segreto', 'terraform', 'sicurezza', 'allarme', 'backupNessuno', 'backupVecchio', 'certScade', 'certScaduto', 'bucketAperto', 'codaPiena', 'deployFallito', 'cronFallito', 'waf'])
// Senza log da leggere (un database, un load balancer) si parte dalla pagina della risorsa.
export const SU_AWS = 'guardaAws'
// Un Worker non sta su AWS: la sua pagina e' quella di Cloudflare.
export const SU_CLOUDFLARE = 'guardaCloudflare'
export const AZIONI = [...FRASI, SU_AWS, SU_CLOUDFLARE]

const PAGINA = { deploy: 'deploy', 'slow-build': 'slow-build', restart: 'restart', cron: 'cron' }

export function rimedioDi(voce, { haLog = false, altrove = [], nome = null, tipo = null } = {}) {
  if (!voce) return null
  const { frase, kind, to, link } = voce
  // La corsa di un cron ha la sua pagina: li' c'e' quella fallita, non gli ultimi log di tutte.
  const nellaPagina = Boolean(PAGINA[kind] && to)
  const cloudflare = tipo === 'cloudflare-worker'
  const chiave = NEI_LOG.has(frase) && !haLog && !nellaPagina ? (cloudflare ? SU_CLOUDFLARE : SU_AWS) : frase
  let bottone = null
  if (link) bottone = { tipo: 'link', href: link, testo: kind === 'alarm' ? 'fare.apri.allarme' : 'fare.apri.build' }
  else if (nellaPagina) bottone = { tipo: 'pagina', to, testo: `fare.apri.${PAGINA[kind]}` }
  else if (chiave === frase && NEI_LOG.has(frase)) bottone = { tipo: 'log', testo: 'fare.apri.log' }
  else if (frase === 'versione' && nome) bottone = { tipo: 'pagina', to: `/deploy?service=${encodeURIComponent(nome)}`, testo: 'fare.apri.rilasci' }
  else if (to && to !== '/servizi') bottone = { tipo: 'pagina', to, testo: 'home.apriPagina' }
  else if (altrove[0]?.href) bottone = { tipo: 'link', href: altrove[0].href, testo: cloudflare ? 'fare.apri.cloudflare' : 'fare.apri.aws' }
  return { chiave, passi: CON_PASSI.has(chiave) ? `passi.${chiave}` : null, azione: `azione.${chiave}`, bottone }
}
