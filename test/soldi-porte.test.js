import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nomeServizioAws, vociRecupero } from '../web/recupero.js'
import { contaFamiglie, vociPorte, zoneWaf } from '../web/porte.js'
import { rigaLeggibile } from '../web/servizi.js'

const efficienza = {
  accounts: { a1: { label: 'Alpha' }, b1: { label: 'Beta' } },
  leve: [
    { account: 'a1', tipo: 'taglia', risorsa: 'ecs', oggetto: 'api', usdMese: 20, dati: {} },
    { account: 'b1', tipo: 'taglia', risorsa: 'ecs', oggetto: 'web', usdMese: 80, dati: {} },
    { account: 'a1', tipo: 'taglia', risorsa: 'ecs', oggetto: 'briciole', usdMese: 0.2, dati: {} },
  ],
}

test('da recuperare: dal valore piu\' alto, senza le briciole, e il totale e\' la somma delle voci', () => {
  const r = vociRecupero({ efficienza })
  assert.deepEqual(r.voci.map((v) => [v.oggetto, v.usd]), [['web', 80], ['api', 20]])
  assert.equal(r.totale, 100)
  assert.deepEqual(vociRecupero({ efficienza, accountLabels: new Set(['Alpha']) }).voci.map((v) => v.oggetto), ['api'])
})

test('un account che non ha risposto non aggiunge voci e non rompe le altre', () => {
  const r = vociRecupero({ sprechi: { a1: { label: 'Alpha', error: 'AccessDenied' } }, efficienza })
  assert.equal(r.voci.length, 2)
})

test('i nomi di AWS si accorciano come si dicono a voce', () => {
  assert.equal(nomeServizioAws('Amazon Relational Database Service'), 'RDS')
  assert.equal(nomeServizioAws('AWS Lambda'), 'Lambda')
})

test('le porte: una coda sola per urgenza, e il traffico fermato e\' da sapere, non un guasto', () => {
  const findings = [
    { category: 'secret', severity: 'medium', account: 'a1', accountLabel: 'Alpha', resource: 'chiave', detail: 'vecchia' },
    { category: 'public', severity: 'high', account: 'a1', accountLabel: 'Alpha', resource: 'bucket', detail: 'aperto', link: { view: 'resource', account: 'a1', needle: 'bucket' } },
    { category: 'public', severity: 'high', account: 'b1', accountLabel: 'Beta', resource: 'altro', detail: 'aperto' },
  ]
  const waf = { hours: 24, zones: [{ zone: 'example.com', blocked: 12, rules: [{ blocking: true, action: 'block', paths: ['/api'] }] }, { zone: 'example.org', error: 'no' }] }
  const voci = vociPorte({ findings, waf, accountFilter: ['a1'] })
  assert.deepEqual(voci.map((v) => [v.nome, v.livello]), [['bucket', 'crit'], ['chiave', 'warn'], ['example.com', 'info']])
  assert.equal(voci[0].to, '/iam?view=resource&account=a1&needle=bucket')
  assert.deepEqual(contaFamiglie(voci), { internet: 1, chiavi: 1, persone: 0, traffico: 1 })
  // Senza una pagina che dica di piu', niente bottone.
  assert.equal(voci[1].to, null)
})

test('un accesso da sistemare porta alla sua voce, con la stessa finestra', () => {
  const [v] = vociPorte({ accessi: [{ id: 'ssh:mac-a', tipo: 'ssh', livello: 'warn', macchina: 'mac-a', chi: ['anna'], aperte: 1 }], ore: 24 })
  assert.equal(v.to, '/accessi?ore=24&voce=ssh%3Amac-a')
})

test('il firewall: osservate e fermate non si sommano, e una zona non letta non e\' una zona pulita', () => {
  const waf = {
    hours: 24,
    zones: [
      { zone: 'example.com', blocked: 5, logged: 40, hosts: [{ host: 'app.example.com', count: 5 }], rules: [{ ruleId: 'a1', blocking: true, action: 'block', sourceKind: 'custom', count: 5, paths: ['/api'] }, { ruleId: 'b2', blocking: false, action: 'log', sourceKind: 'managed', count: 40 }] },
      { zone: 'example.org', blocked: 0, logged: 0, rules: [] },
      { zone: 'example.net', error: 'timeout' },
      { zone: 'example.edu', noDataset: true },
    ],
  }
  const [v, ...altre] = vociPorte({ waf })
  assert.equal(altre.length, 0)
  assert.deepEqual(v.elenchi.map((e) => e.righe.length), [1, 1, 1, 1])
  assert.equal(v.elenchi[1].righe[0].meta, 'block · 5')
  assert.equal(v.elenchi[3].righe[0].meta, 'log · 40')
  assert.deepEqual(zoneWaf(waf), { errori: [{ zona: 'example.net', errore: 'timeout' }], pulite: 1, ignote: ['example.edu'] })
  assert.deepEqual(zoneWaf(null), { errori: [], pulite: 0, ignote: [] })
})

test('una riga di log in JSON si riduce a livello e messaggio; il resto passa com\'e\'', () => {
  assert.equal(rigaLeggibile('{"level":"error","msg":"card declined","id":"1"}'), 'ERROR card declined')
  assert.equal(rigaLeggibile('ERROR gia\' leggibile'), 'ERROR gia\' leggibile')
  assert.equal(rigaLeggibile('{rotto'), '{rotto')
  assert.equal(rigaLeggibile('{"durata":3}'), '{"durata":3}')
})

test('cosa fare: il consiglio e\' quello del controllo, e senza il suo quello della categoria', () => {
  const t = (k) => ({ 'porte.fare.userNoMfa': 'attiva MFA', 'porte.fare.iam': 'generico' })[k] ?? k
  const f = { category: 'iam', severity: 'medium', account: 'a1', accountLabel: 'Alpha', resource: 'x', detail: 'd' }
  const fare = (codice) => vociPorte({ findings: [{ ...f, codice }], t })[0].fare
  assert.equal(fare('userNoMfa'), 'attiva MFA')
  assert.equal(fare('nuovo'), 'generico')
  assert.equal(fare(undefined), 'generico')
})
