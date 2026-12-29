// I cinque posti dell'interfaccia e le viste dentro ognuno. Puro: lo leggono App, la palette e i test.
//
// Dodici pagine in fila in un menu chiedono «in quale pagina sta?» prima ancora di guardare. Un posto
// risponde a una domanda sola, e le pagine di prima sono le sue viste:
//   Adesso   cosa c'e' da sistemare?          Mappa   cosa ho, e chi dipende da chi?
//   Tempo    cosa e' successo, e quando?      Soldi   quanto costa, e cosa si recupera?
//   Accessi  quali porte sono aperte, e chi ci passa?
//
// Gli indirizzi delle pagine non cambiano: i link salvati e quelli mandati in Slack funzionano. Ogni
// vista dichiara `surfaces`, le superfici lato server che servono per mostrarla. Vuoto = sempre
// visibile; piu' di una = basta che UNA sia concessa, con le schede negate nascoste (`tabs`).
// L'ambiente scelto in alto c'e' in ogni vista: dove filtra si cambia, e dove i dati non si dividono per ambiente
// (`tuttiAmbienti`) resta scritto «Tutti gli ambienti», spento. Nasconderlo faceva leggere i numeri di un ambiente
// solo come se fossero il totale.

export const POSTI = [
  {
    key: 'now',
    viste: [{ to: '/', key: 'now', surfaces: [] }],
  },
  {
    key: 'mappa',
    viste: [
      // Nessun filtro sulla mappa: tipo, stato o nome nasconderebbero membri di un gruppo senza dirlo,
      // e il conteggio del box diventerebbe una mezza verita'.
      { to: '/topologia', key: 'topology', surfaces: ['topology'] },
      { to: '/servizi', key: 'services', surfaces: ['dashboard'] },
    ],
  },
  {
    key: 'tempo',
    viste: [
      { to: '/tempo', key: 'tempo', surfaces: [] },
      { to: '/deploy', key: 'deploys', surfaces: ['deploys'] },
      { to: '/cron', key: 'cron', surfaces: [] },
    ],
  },
  {
    key: 'soldi',
    viste: [
      { to: '/soldi', key: 'soldi', surfaces: ['costs', 'waste', 'efficiency', 'quotas', 'freetier'] },
      { to: '/spesa', key: 'spend', surfaces: ['costs'] },
      { to: '/efficienza', key: 'efficiency', surfaces: ['efficiency'] },
      { to: '/limiti', key: 'limits', surfaces: ['costs', 'quotas', 'freetier'] },
    ],
  },
  {
    key: 'accessi',
    viste: [
      { to: '/porte', key: 'porte', surfaces: [] },
      // Sempre visibili: la pagina dice da se' se manca la sezione `teleport:` della config, e
      // nascondere la voce farebbe sembrare che non esista.
      { to: '/accessi', key: 'login', tuttiAmbienti: true, surfaces: [] },
      { to: '/iam', key: 'iam', surfaces: ['iam'] },
      { to: '/flotta', key: 'flotta', tuttiAmbienti: true, surfaces: [] },
    ],
  },
]

export const VISTE = POSTI.flatMap((p) => p.viste.map((v) => ({ ...v, posto: p.key })))

// La vista aperta, dall'indirizzo e non da uno stato da tenere in sincrono: e' cosi' che un menu
// finisce a evidenziare la pagina sbagliata.
// La pagina di un servizio (`/servizio/<ambiente>/<nome>`) sta dentro l'elenco dei servizi.
export const vistaAttiva = (pathname) => VISTE.find((v) => v.to === (pathname.startsWith('/servizio/') ? '/servizi' : pathname)) ?? VISTE[0]

// Dove porta una voce del menu. Fra le viste di «Tempo» periodo, ordine e ricerca sono gli stessi, e restano: chi guarda
// sette giorni di tutto e passa ai cron vuole sette giorni di cron.
const RESTANO = ['ore', 'ordine', 'q']
export function indirizzoVista(vista, { posto = null, search = '' } = {}) {
  if (vistaAttiva(vista.to).posto !== 'tempo' || posto !== 'tempo') return vista.to
  const da = new URLSearchParams(search)
  const p = new URLSearchParams(RESTANO.filter((k) => da.get(k)).map((k) => [k, da.get(k)]))
  return p.size ? `${vista.to}?${p}` : vista.to
}

// I posti che chi guarda vede: senza le viste che il ruolo AWS di Dadaguard non puo' leggere (`concessa`) e
// senza le aree che il server non apre a questo login (`aree`, da /api/me). Qui si toglie la voce; i dati li
// rifiuta il server (server/permessi.js).
export function postiVisibili({ concessa = () => true, aree = {} } = {}) {
  return POSTI.filter((p) => aree[p.key] !== false)
    .map((p) => ({ ...p, viste: p.viste.filter((v) => concessa(v.surfaces)) }))
    .filter((p) => p.viste.length > 0)
}
