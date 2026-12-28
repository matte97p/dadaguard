import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avvisiUso, dentroIlDatabase, piuUsata, serieUso, vociUso } from '../web/uso.js'

const dati = {
  accounts: { x: { label: 'Alpha', avvisi: [{ cosa: 'prezzi', perche: 'no' }] }, y: { label: 'Beta', avvisi: [] } },
  servizi: [
    { nome: 'largo', account: 'x', usdMese: 100, cpuP95: 10, memP95: 20, cpu: 1024, memMb: 2048, proposta: { cpu: 512, memMb: 1024 } },
    { nome: 'largo-caro', account: 'x', usdMese: 90, cpuP95: 10, memP95: 20, proposta: { cpu: 512, memMb: 1024 } },
    { nome: 'pieno', account: 'x', usdMese: 50, cpuP95: 92, memP95: 40, proposta: null },
    { nome: 'giusto', account: 'y', usdMese: 10, cpuP95: 50, memP95: 60, proposta: null },
    { nome: 'muto', account: 'y', usdMese: 10, cpuP95: null, memP95: null, proposta: null },
  ],
  database: [{ id: 'db1', account: 'x', usdMese: 300, cpuP95: 30, memLiberaMin: 5, proposta: null }],
  leve: [
    { tipo: 'taglia', oggetto: 'largo', account: 'x', usdMese: 20 },
    { tipo: 'taglia', oggetto: 'largo-caro', account: 'x', usdMese: 40 },
    { tipo: 'taglia', oggetto: 'giusto', account: 'x', usdMese: 7 },
  ],
}

test('uso: prima chi e\' al limite, poi chi e\' troppo grande dal risparmio piu\' alto, e chi non ha misure in fondo', () => {
  assert.deepEqual(vociUso(dati).map((v) => [v.nome, v.gruppo, v.motivo]), [
    ['db1', 'limite', 'memDb'],
    ['pieno', 'limite', 'cpu'],
    ['largo-caro', 'grandi', null],
    ['largo', 'grandi', null],
    ['giusto', 'giuste', null],
    ['muto', 'senzaMisure', null],
  ])
})

test('uso: una leva resta attaccata alla risorsa del suo account, non a una omonima', () => {
  assert.equal(vociUso(dati).find((v) => v.nome === 'giusto').leve.length, 0)
  assert.deepEqual(vociUso(dati, ['y']).map((v) => v.nome), ['giusto', 'muto'])
})

test('uso: nei database la memoria e\' quella usata, come nei servizi', () => {
  const db = vociUso(dati).find((v) => v.nome === 'db1')
  assert.equal(db.mem, 95)
  assert.equal(db.valore, 5)
  assert.deepEqual(piuUsata(db), { k: 'mem', v: 95 })
  assert.equal(piuUsata({ cpu: null, mem: null }), null)
})

test('uso: una serie senza punti non si disegna, e un avviso porta il nome dell\'account', () => {
  assert.equal(serieUso(null), null)
  assert.equal(serieUso({ inizio: 0, passoMs: 1, cpu: [null, 4], mem: [] }), null)
  assert.deepEqual(serieUso({ inizio: 0, passoMs: 1, cpu: [1, null, 4], mem: null }), { inizio: 0, passoMs: 1, punti: 3, cpu: [1, null, 4], mem: null, copie: null })
  assert.deepEqual(avvisiUso(dati).map((a) => [a.conto, a.cosa]), [['Alpha', 'prezzi']])
  assert.deepEqual(avvisiUso(dati, ['y']), [])
})

test('uso: dentro un database, prima quello che occupa di piu\'; un errore resta un errore', () => {
  const r = dentroIlDatabase({
    db: { in_attesa: 2 },
    tabelle: [{ schema: 's', tabella: 'a', totale: 50, heap: 40, vive: 60, morte: 40, letture_intere: 9, segnali: ['morte', 'intere'] }, { schema: 's', tabella: 'b', totale: 900, heap: 900, segnali: [] }],
    indiciInutili: [{ schema: 's', tabella: 'a', indice: 'i', byte: 45 }],
  })
  assert.deepEqual(r.voci.map((v) => [v.tipo, v.nome, v.n]), [['morte', 's.a', 40], ['indice', 's.i', null], ['intere', 's.a', 9]])
  assert.equal(r.inAttesa, 2)
  assert.equal(r.tuttiINodi, false)
  assert.deepEqual(dentroIlDatabase({ errore: 'no' }), { errore: 'no', voci: [] })
  assert.equal(dentroIlDatabase(undefined), null)
})
