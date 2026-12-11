import { test } from 'node:test'
import assert from 'node:assert/strict'
import { riassumiSalute } from '../server/teleport.js'
import { configMessaggiPersonali, daMandare, giroMessaggiPersonali, TESTI, OOM_FINESTRA_MS, SWAP_DURATA_MS } from '../server/notify/messaggiPersonali.js'
import { giroAccessi } from '../server/notify/watch.js'

// Il messaggio DIRETTO alla persona del Mac senza memoria. Le prove difendono quello che non si ritira:
// niente a chi non e' nella mappa, niente con la regola spenta, uno al giorno per persona e regola,
// niente al primo giro dopo un rilascio.

const ORA = 60 * 60_000
const ADESSO = 100 * 24 * ORA
const CFG = configMessaggiPersonali({ messaggiPersonali: { acceso: true, slack: { 'rossi-dev': 'U0ROSSI', 'mac-di-bianchi': 'U0BIANCHI' } } })
const PRIMA = { swapDa: {}, inviati: {} }

const mac = (dentro) => ({ macchina: 'mac-di-rossi', utente: 'rossi-dev', oomSalite: [], swapSopraRamDa: null, swapMacMb: 2048, ramMacGb: 16, ...dentro })

test('config: spenta senza `acceso: true`, senza mappa o con soli id non validi', () => {
  assert.equal(configMessaggiPersonali({}), null)
  assert.equal(configMessaggiPersonali({ messaggiPersonali: { slack: { a: 'U0A' } } }), null)
  assert.equal(configMessaggiPersonali({ messaggiPersonali: { acceso: 'si', slack: { a: 'U0A' } } }), null)
  assert.equal(configMessaggiPersonali({ messaggiPersonali: { acceso: true, slack: { a: '@rossi' } } }), null)
  const c = configMessaggiPersonali({ messaggiPersonali: { acceso: true, slack: { Rossi: 'U0A', b: 'nome' } } })
  assert.equal(c.slack.get('rossi'), 'U0A')
  assert.equal(c.slack.size, 1)
  assert.equal(c.oomMinimo, 2)
  assert.equal(c.testi.oom, TESTI.oom)
})

test('config: testi e soglia dalla config', () => {
  const c = configMessaggiPersonali({ messaggiPersonali: { acceso: true, slack: { a: 'U0A' }, oomMinimo: 5, testi: { oom: 'ciao {n}' } } })
  assert.equal(c.oomMinimo, 5)
  assert.equal(c.testi.oom, 'ciao {n}')
  assert.equal(c.testi.swap, TESTI.swap)
})

test('riassumiSalute: le salite di oom_kill col loro istante, e da quando lo swap supera la RAM', () => {
  const r = (quando, oom, swap) => ({ timestamp: quando, message: JSON.stringify({ macchina: 'm', utente: 'u', salute: { vm: { oom_kill: oom }, mac: { swap_usata_mb: swap, ram_gb: 16 } } }) })
  const [m] = riassumiSalute([r(1, 0, 20000), r(2, 3, 1000), r(3, 3, 17000), r(4, 4, 18000)])
  assert.deepEqual(m.oomSalite, [{ quando: 2, quante: 3 }, { quando: 4, quante: 1 }])
  assert.equal(m.swapSopraRamDa, 3)
  const [sotto] = riassumiSalute([r(1, 0, 20000), r(2, 0, 1000)])
  assert.equal(sotto.swapSopraRamDa, null)
})

test('OOM: due processi chiusi nell ultima ora → un messaggio alla persona, col numero', () => {
  const m = mac({ oomSalite: [{ quando: ADESSO - 10 * 60_000, quante: 1 }, { quando: ADESSO - 5 * 60_000, quante: 2 }] })
  const { messaggi } = daMandare([m], PRIMA, { adesso: ADESSO, cfg: CFG })
  assert.equal(messaggi.length, 1)
  assert.equal(messaggi[0].id, 'U0ROSSI')
  assert.equal(messaggi[0].regola, 'oom')
  assert.match(messaggi[0].testo, /ha chiuso 3 processi/)
})

test('OOM: uno solo, o fuori dall ora, non basta', () => {
  const uno = mac({ oomSalite: [{ quando: ADESSO - 60_000, quante: 1 }] })
  const vecchi = mac({ oomSalite: [{ quando: ADESSO - OOM_FINESTRA_MS - 60_000, quante: 9 }] })
  assert.deepEqual(daMandare([uno, vecchi], PRIMA, { adesso: ADESSO, cfg: CFG }).messaggi, [])
})

test('nessuno nella mappa → nessun messaggio, a nessuno', () => {
  const m = mac({ macchina: 'mac-di-verdi', utente: 'verdi', oomSalite: [{ quando: ADESSO, quante: 5 }] })
  const { messaggi, stato } = daMandare([m], PRIMA, { adesso: ADESSO, cfg: CFG })
  assert.deepEqual(messaggi, [])
  assert.deepEqual(stato.inviati, {})
})

test('la mappa trova anche il nome canonico di `people` e il nome della macchina', () => {
  const alias = mac({ utente: 'rossi.d', oomSalite: [{ quando: ADESSO, quante: 2 }] })
  assert.equal(daMandare([alias], PRIMA, { adesso: ADESSO, cfg: CFG, persone: { 'rossi.d': 'rossi-dev' } }).messaggi[0].id, 'U0ROSSI')
  const perMacchina = mac({ macchina: 'mac-di-bianchi', utente: 'ignoto', oomSalite: [{ quando: ADESSO, quante: 2 }] })
  assert.equal(daMandare([perMacchina], PRIMA, { adesso: ADESSO, cfg: CFG }).messaggi[0].id, 'U0BIANCHI')
})

test('uno al giorno per persona e regola, anche con due Mac e anche il giro dopo', () => {
  const oom = { oomSalite: [{ quando: ADESSO, quante: 4 }] }
  const due = [mac(oom), mac({ ...oom, macchina: 'mac2-di-rossi' })]
  const primo = daMandare(due, PRIMA, { adesso: ADESSO, cfg: CFG })
  assert.equal(primo.messaggi.length, 1)
  const dopo = daMandare(due, primo.stato, { adesso: ADESSO + 5 * 60_000, cfg: CFG })
  assert.deepEqual(dopo.messaggi, [])
  const domani = daMandare([mac({ oomSalite: [{ quando: ADESSO + 25 * ORA, quante: 4 }] })], dopo.stato, { adesso: ADESSO + 25 * ORA, cfg: CFG })
  assert.equal(domani.messaggi.length, 1)
})

test('primo giro: prende nota e non manda, e il giro dopo non riscrive lo stesso giorno', () => {
  const m = mac({ oomSalite: [{ quando: ADESSO, quante: 4 }] })
  const primo = daMandare([m], null, { adesso: ADESSO, cfg: CFG })
  assert.deepEqual(primo.messaggi, [])
  assert.deepEqual(daMandare([m], primo.stato, { adesso: ADESSO + 5 * 60_000, cfg: CFG }).messaggi, [])
})

test('swap sopra la RAM: niente prima di un giorno, un messaggio dopo, coi GB', () => {
  const sopra = (da) => mac({ swapSopraRamDa: da, swapMacMb: 20480, ramMacGb: 16 })
  assert.deepEqual(daMandare([sopra(ADESSO - 20 * ORA)], PRIMA, { adesso: ADESSO, cfg: CFG }).messaggi, [])
  const { messaggi } = daMandare([sopra(ADESSO - SWAP_DURATA_MS)], PRIMA, { adesso: ADESSO, cfg: CFG })
  assert.equal(messaggi.length, 1)
  assert.equal(messaggi[0].regola, 'swap')
  assert.match(messaggi[0].testo, /\(20 GB\) che RAM \(16 GB\)/)
})

test('swap: l inizio si ricorda fra i giri, una riga «sotto» lo cancella, un Mac assente lo tiene', () => {
  const s1 = daMandare([mac({ swapSopraRamDa: ADESSO - 30 * ORA })], PRIMA, { adesso: ADESSO - 10 * ORA, cfg: CFG }).stato
  assert.equal(s1.swapDa['mac-di-rossi'], ADESSO - 30 * ORA)
  // La fila nella finestra ricomincia piu' tardi (notte a Mac chiuso), ma l'inizio vero e' quello di prima.
  const s2 = daMandare([], s1, { adesso: ADESSO - 5 * ORA, cfg: CFG }).stato
  assert.equal(s2.swapDa['mac-di-rossi'], ADESSO - 30 * ORA)
  const giro = daMandare([mac({ swapSopraRamDa: ADESSO - ORA, swapMacMb: 20480 })], s2, { adesso: ADESSO, cfg: CFG })
  assert.equal(giro.messaggi.length, 1)
  const sotto = daMandare([mac({ swapSopraRamDa: null, swapMacMb: 1024, ramMacGb: 16 })], giro.stato, { adesso: ADESSO + ORA, cfg: CFG })
  assert.equal(sotto.stato.swapDa['mac-di-rossi'], undefined)
})

test('giro: un invio fallito si riprova al giro dopo', async () => {
  const m = mac({ oomSalite: [{ quando: ADESSO, quante: 3 }] })
  const fallito = await giroMessaggiPersonali([m], PRIMA, { cfg: CFG, adesso: ADESSO, manda: async () => false })
  assert.deepEqual(fallito.stato.inviati, {})
  const mandati = []
  await giroMessaggiPersonali([m], fallito.stato, { cfg: CFG, adesso: ADESSO + 60_000, manda: async (id, p) => (mandati.push([id, p.text]), true) })
  assert.equal(mandati.length, 1)
  assert.equal(mandati[0][0], 'U0ROSSI')
})

test('giroAccessi: senza token del bot i messaggi personali restano spenti e AWS non si legge', async () => {
  let letture = 0
  const out = await giroAccessi(
    { publicUrl: null },
    {
      loadConfig: () => ({ teleport: { messaggiPersonali: { acceso: true, slack: { 'rossi-dev': 'U0ROSSI' } } } }),
      statoAccessi: async () => ((letture += 1), {}),
    },
  )
  assert.equal(out.spento, true)
  assert.equal(letture, 0)
})

test('giroAccessi: col bot e senza webhook manda il messaggio personale e ne salva lo stato', async () => {
  const salute = { macchine: [mac({ oomSalite: [{ quando: Date.now(), quante: 3 }] })] }
  const mandati = []
  const out = await giroAccessi(
    { publicUrl: null, botToken: 'xoxb-finto' },
    {
      loadConfig: () => ({ teleport: { messaggiPersonali: { acceso: true, slack: { 'rossi-dev': 'U0ROSSI' } } } }),
      statoAccessi: async () => ({ configurato: true, salute }),
      postBot: async (canale, p) => (mandati.push([canale, p.text]), true),
    },
    { personali: PRIMA },
  )
  assert.equal(out.spento, false)
  assert.deepEqual(mandati.map((x) => x[0]), ['U0ROSSI'])
  assert.ok(out.personali.inviati['U0ROSSI/oom'])
})

// La salute si legge sulle ultime 24 ore: la riga piu' vecchia della finestra ha sempre meno di un giorno.
// Il giorno intero lo fa lo stato fra i giri, che tiene l'inizio piu' vecchio mentre la finestra scorre,
// anche subito dopo un rilascio (stato assente).
test('swap dopo un rilascio: la finestra scorre, l inizio resta, e il messaggio parte al giro giusto', () => {
  const finestra = (adesso) => mac({ swapSopraRamDa: adesso - SWAP_DURATA_MS + 15 * 60_000, swapMacMb: 20480 })
  const primo = daMandare([finestra(ADESSO)], null, { adesso: ADESSO, cfg: CFG })
  assert.deepEqual(primo.messaggi, [])
  const dopo = ADESSO + 20 * 60_000
  const { messaggi } = daMandare([finestra(dopo)], primo.stato, { adesso: dopo, cfg: CFG })
  assert.deepEqual(messaggi.map((m) => m.regola), ['swap'])
})
