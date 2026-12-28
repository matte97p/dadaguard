// I cinque posti dell'interfaccia e le viste dentro ognuno. Puro: lo leggono App, la palette e i test.
//
// Dodici pagine in fila in un menu chiedono «in quale pagina sta?» prima ancora di guardare. Un posto
// risponde a una domanda sola, e le pagine di prima sono le sue viste:
//   Adesso   cosa c'e' da sistemare?          Mappa   cosa ho, e chi dipende da chi?
//   Tempo    cosa e' successo, e quando?      Soldi   quanto costa, e cosa si recupera?
//   Accessi  quali porte sono aperte?
//
// Gli indirizzi delle pagine non cambiano: i link salvati e quelli mandati in Slack funzionano. Ogni
// vista dichiara `surfaces`, le superfici lato server che servono per mostrarla. Vuoto = sempre
// visibile; piu' di una = basta che UNA sia concessa, con le schede negate nascoste (`tabs`).

export const POSTI = [
  {
    key: 'now',
    viste: [
      { to: '/', key: 'muro', vista: 'muro', surfaces: [] },
      { to: '/', key: 'lista', vista: 'lista', surfaces: [] },
    ],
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
    ops: true,
    viste: [
      { to: '/soldi', key: 'soldi', surfaces: ['costs', 'waste', 'efficiency'] },
      { to: '/spesa', key: 'spend', surfaces: ['costs', 'waste'], tabs: { costs: 'costs', waste: 'waste' } },
      { to: '/efficienza', key: 'efficiency', surfaces: ['efficiency'] },
      { to: '/limiti', key: 'limits', surfaces: ['quotas', 'freetier'], tabs: { quotas: 'quotas', freetier: 'freetier' } },
    ],
  },
  {
    key: 'accessi',
    ops: true,
    viste: [
      { to: '/porte', key: 'porte', surfaces: [] },
      { to: '/sicurezza', key: 'security', surfaces: ['security'] },
      // Sempre visibili: la pagina dice da se' se manca la sezione `teleport:` della config, e
      // nascondere la voce farebbe sembrare che non esista.
      { to: '/accessi', key: 'login', surfaces: [] },
      { to: '/iam', key: 'iam', surfaces: ['iam'] },
      { to: '/flotta', key: 'flotta', surfaces: [] },
    ],
  },
]

export const VISTE = POSTI.flatMap((p) => p.viste.map((v) => ({ ...v, posto: p.key, ops: Boolean(p.ops) })))
export const vistaDi = (key) => VISTE.find((v) => v.key === key)

// La vista aperta, dall'indirizzo e non da uno stato da tenere in sincrono: e' cosi' che un menu
// finisce a evidenziare la pagina sbagliata. `vista` conta solo dove due viste hanno lo stesso
// indirizzo (la home).
export function vistaAttiva(pathname, vista = null) {
  const qui = VISTE.filter((v) => v.to === pathname)
  return qui.find((v) => v.vista && v.vista === vista) ?? qui[0] ?? VISTE[0]
}

// I posti che chi guarda vede: senza le viste negate dal server, e senza i posti di DevOps per chi ha
// scelto Sviluppo. Non e' un permesso (gli indirizzi restano raggiungibili): e' togliere dal campo
// visivo quello che a chi sviluppa non serve. Il posto APERTO resta sempre, anche se e' di DevOps: chi
// ci arriva da un link deve sapere dov'e'.
export function postiVisibili({ ruolo = 'dev', concessa = () => true, aperto = null } = {}) {
  return POSTI.filter((p) => !p.ops || ruolo === 'ops' || p.key === aperto)
    .map((p) => ({ ...p, viste: p.viste.filter((v) => concessa(v.surfaces)) }))
    .filter((p) => p.viste.length > 0)
}
