// «Chi puo' entrare» e «Chi e' entrato»: le righe che le pagine disegnano. Tutto inventato.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { azioniPerServizio, chiArriva, perAccount, personeEGruppi, soloDegliAccount } from '../web/chiPuo.js'
import { cercaNeiGruppi, gruppiAccessi, voceDaAprire } from '../web/vociAccessi.js'
import { daSistemare } from '../web/accessi.js'

const sso = {
  available: true,
  permissionSets: [
    { name: 'AdministratorAccess', assignments: [{ account: 'Beta', type: 'group', name: 'capi', members: ['anna'] }] },
    {
      name: 'SolaLettura',
      assignments: [
        { account: 'Alpha', type: 'group', name: 'tutti', members: ['anna', 'bruno'] },
        { account: 'Alpha', type: 'group', name: 'vuoto', members: [] },
        { account: 'Alpha', type: 'group', name: 'chiuso' },
        { account: 'Beta', type: 'user', name: 'carla' },
      ],
    },
  ],
}

test('senza Teleport le persone vengono dal portale, coi loro account e chi puo\' fare tutto', () => {
  const { persone, gruppi, team } = personeEGruppi({ mappa: { configurato: false }, sso })
  assert.deepEqual(persone.map((p) => [p.nome, p.admin]), [['anna', ['Beta']], ['bruno', []], ['carla', []]])
  assert.deepEqual(perAccount(persone[0].permessi), [{ account: 'Alpha', nomi: ['SolaLettura'] }, { account: 'Beta', nomi: ['AdministratorAccess'] }])
  // Un gruppo di cui non si leggono i membri resta visibile; uno vuoto non fa entrare nessuno.
  assert.deepEqual(gruppi.map((g) => g.nome), ['chiuso'])
  assert.deepEqual(team, [])
})

test('con Teleport vale la mappa del server, coi team e i ruoli', () => {
  const mappa = { configurato: true, persone: [{ persona: 'dario', teams: ['x'], ruoli: ['db-ro'], permessi: [{ account: 'Alpha', permissionSet: 'AdministratorAccess' }] }], teams: [{ team: 'x', ruoli: ['db-ro'], membri: ['dario'] }] }
  const r = personeEGruppi({ mappa, sso })
  assert.deepEqual(r.persone.map((p) => [p.nome, p.ruoli, p.admin]), [['dario', ['db-ro'], ['Alpha']]])
  assert.equal(r.team.length, 1)
  assert.deepEqual(personeEGruppi(), { persone: [], gruppi: [], team: [] })
})

test('con un ambiente scelto esce solo chi di sicuro non ci entra', () => {
  const p = (nome, permessi, ruoli = []) => ({ nome, permessi, ruoli })
  const chi = {
    persone: [p('solo-beta', [{ account: 'Beta', accountKey: 'beta' }]), p('tutti-e-due', [{ account: 'Beta', accountKey: 'beta' }, { account: 'Alpha', accountKey: 'alpha' }]), p('non-si-sa', [{ account: 'Fuori' }]), p('teleport', [{ account: 'Beta', accountKey: 'beta' }], ['db-ro'])],
    gruppi: [p('gruppo-beta', [{ account: 'Beta', accountKey: 'beta' }])],
    team: [{ team: 'x' }],
  }
  const r = soloDegliAccount(chi, ['alpha'])
  assert.deepEqual(r.persone.map((x) => x.nome), ['tutti-e-due', 'non-si-sa', 'teleport'])
  assert.deepEqual([r.gruppi.length, r.team.length], [0, 1])
  assert.equal(soloDegliAccount(chi, []), chi)
})

test('chi arriva a una risorsa: una riga per persona, col permesso che la fa entrare', () => {
  const r = chiArriva({
    matches: [{ policy: 'legge-db', actions: ['rds-db:connect'], entities: { roles: ['worker'], users: ['robot'], groups: [] } }],
    ssoMatches: [
      { permissionSet: 'SolaLettura', actions: ['rds:Describe*'], assignments: [{ account: 'Alpha', type: 'group', name: 'tutti', members: ['anna', 'bruno'] }] },
      { permissionSet: 'AdministratorAccess', broad: true, actions: ['*'], assignments: [{ account: 'Alpha', type: 'user', name: 'anna' }, { account: 'Beta', type: 'user', name: 'anna' }, { account: 'Beta', type: 'group', name: 'chiuso' }] },
    ],
  })
  assert.deepEqual(r.persone.map((p) => [p.nome, p.via.map((v) => v.nome), p.ampio]), [['anna', ['SolaLettura', 'AdministratorAccess'], true], ['bruno', ['SolaLettura'], false]])
  assert.deepEqual([r.ruoli[0].nome, r.utenti[0].nome, r.gruppi[0].nome], ['worker', 'robot', 'chiuso'])
  assert.equal(r.permessi[0].nome, 'AdministratorAccess')
})

test('le azioni si raccolgono per servizio, e una senza servizio non si perde', () => {
  assert.deepEqual(azioniPerServizio(['s3:GetObject', '*', 's3:PutObject']), [{ servizio: 's3', azioni: 'GetObject, PutObject' }, { servizio: '*', azioni: '*' }])
})

const audit = {
  persone: [
    { utente: 'anna', loginOk: 2, query: 7, db: [{ nome: 'ordini', query: 7 }], ultima: 50 },
    { utente: 'bruno', loginOk: 0, loginFallite: 3, motivo: 'password', ultimaFallita: 90 },
  ],
  database: [{ servizio: 'ordini-db', nome: 'ordini', ambiente: 'prod', query: 7, scritture: 0, chi: ['anna'] }],
  ssh: [{ macchina: 'mac-a', chi: ['anna'], sessioni: 1, aperte: 0, ultima: 40 }],
}

test('chi e\' entrato: prima quello da sistemare, poi persone, database e macchine', () => {
  const voci = daSistemare(audit)
  const g = gruppiAccessi({ audit, voci, link: { auditUserUrl: 'https://tp.example.com/audit?u={utente}', webUrl: 'https://tp.example.com' } })
  assert.deepEqual(g.map((x) => [x.key, x.voci.map((v) => v.nome)]).slice(1), [['persone', ['anna']], ['database', ['ordini']], ['macchine', ['mac-a']]])
  assert.equal(g[0].voci.length, 1)
  assert.equal(g[0].voci[0].link.href, 'https://tp.example.com/audit?u=bruno')
  // Senza un modello per le macchine si apre Teleport, non un indirizzo inventato.
  assert.equal(g[3].voci[0].link.href, 'https://tp.example.com')
  assert.equal(gruppiAccessi({ audit, voci })[1].voci[0].link, null)
})

test('la ricerca guarda la riga e la scheda, e un link vecchio apre la prima voce del suo tipo', () => {
  const voci = daSistemare(audit)
  const g = gruppiAccessi({ audit, voci })
  const conta = (q) => cercaNeiGruppi(g, q).map((x) => x.voci.length)
  assert.deepEqual(conta('ANNA'), [0, 1, 1, 1])
  assert.deepEqual(conta('  '), [1, 1, 1, 1])
  assert.equal(voceDaAprire(voci, { ancora: 'login' }), voci[0].id)
  assert.equal(voceDaAprire(voci, { ancora: 'ssh' }), null)
  assert.equal(voceDaAprire(voci, { voce: 'persona:anna', ancora: 'login' }), 'persona:anna')
})
