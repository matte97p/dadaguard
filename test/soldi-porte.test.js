import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doveVanno, nomeServizioAws, viciniAlTetto, vociRecupero } from '../web/recupero.js'
import { contaFamiglie, vociPorte } from '../web/porte.js'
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

test('dove vanno i soldi: stesso servizio sommato fra i conti, il resto in una voce sola', () => {
  const costi = {
    a: { label: 'Alpha', items: [{ service: 'X', amount: 5 }, { service: 'Y', amount: 3 }] },
    b: { label: 'Beta', items: [{ service: 'X', amount: 5 }, { service: 'Z', amount: 1 }] },
    c: { label: 'Gamma', error: 'no' },
  }
  const d = doveVanno(costi, { quanti: 1 })
  assert.deepEqual(d.primi, [{ nome: 'X', usd: 10 }])
  assert.deepEqual(d.altri, { quanti: 2, usd: 4 })
  assert.equal(d.totale, 14)
})

test('i nomi di AWS si accorciano come si dicono a voce', () => {
  assert.equal(nomeServizioAws('Amazon Relational Database Service'), 'RDS')
  assert.equal(nomeServizioAws('AWS Lambda'), 'Lambda')
})

test('vicino al tetto: solo oltre la soglia, dalla percentuale piu\' alta', () => {
  const quote = { accounts: [{ label: 'Alpha', quotas: [{ name: 'q1', used: 85, limit: 100, pct: 85 }, { name: 'q2', used: 10, limit: 100, pct: 10 }] }] }
  const freetier = { items: [{ service: 'S', usageType: 'u', used: 95, limit: 100, pct: 95 }] }
  assert.deepEqual(viciniAlTetto({ quote, freetier }).map((x) => x.nome), ['S', 'q1'])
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
})

test('una riga di log in JSON si riduce a livello e messaggio; il resto passa com\'e\'', () => {
  assert.equal(rigaLeggibile('{"level":"error","msg":"card declined","id":"1"}'), 'ERROR card declined')
  assert.equal(rigaLeggibile('ERROR gia\' leggibile'), 'ERROR gia\' leggibile')
  assert.equal(rigaLeggibile('{rotto'), '{rotto')
  assert.equal(rigaLeggibile('{"durata":3}'), '{"durata":3}')
})

test('un\'offerta gratuita finita e\' un conto da pagare, mai un guasto', () => {
  const [x] = viciniAlTetto({ freetier: { items: [{ service: 'S', usageType: 'u', used: 200, limit: 100, pct: 200 }] } })
  assert.equal(x.livello, 'warn')
})
