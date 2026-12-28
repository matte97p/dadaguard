import { test } from 'node:test'
import assert from 'node:assert/strict'
import { andamentoCron, ordinaAndamento, percento } from '../web/andamentoTempo.js'

const r = (nome, x = {}) => ({ k: nome, nome, n: 10, ko: 0, saltate: 0, conEsito: 10, p50: 1000, lento: null, ...x })
const nomi = (l) => l.map((x) => x.nome)

test('di norma prima chi fallisce, poi chi rallenta, poi chi dura di piu\'', () => {
  const righe = [r('breve'), r('lungo', { p50: 9000 }), r('rallenta', { lento: { prima: 1, dopo: 2 } }), r('rotto', { ko: 2 })]
  assert.deepEqual(nomi(ordinaAndamento(righe)), ['rotto', 'rallenta', 'lungo', 'breve'])
})

test('una colonna scelta vince, e chi non ha il numero resta in fondo nei due versi', () => {
  const righe = [r('senza', { p50: null }), r('uno', { p50: 1 }), r('due', { p50: 2 })]
  assert.deepEqual(nomi(ordinaAndamento(righe, { colonna: 'p50', verso: 'giu' })), ['due', 'uno', 'senza'])
  assert.deepEqual(nomi(ordinaAndamento(righe, { colonna: 'p50', verso: 'su' })), ['uno', 'due', 'senza'])
  const quote = [r('tanti', { ko: 5, conEsito: 1000 }), r('pochi', { ko: 1, conEsito: 2 })]
  assert.deepEqual(nomi(ordinaAndamento(quote, { colonna: 'ko', verso: 'giu' })), ['pochi', 'tanti'], 'i falliti si ordinano per quota')
})

test('la percentuale non arrotonda via un fallimento', () => {
  assert.deepEqual([percento(1, 1000), percento(999, 1000), percento(5, 5), percento(0, 5), percento(1, 0), percento(null, 5)], ['<1%', '99%', '100%', '0%', null, null])
})

test('i cron: si filtrano per ambiente e ricerca, e un errore di lettura non diventa zero', () => {
  const c = (nome, account, x = {}) => ({ k: `${account}/${nome}`, nome, account, tipo: 'lambda', acceso: true, esitoLetto: true, corse: [1, 1], fallite: [0, 0], saltate: [0, 0], p50: [1000, 1000], p90: [2000, 2000], finestra: { p50: 1000, p90: 2000 }, ...x })
  const dati = { inizio: 0, passoMs: 3_600_000, punti: 2, account: { prod: { label: 'Production' } }, crons: [c('uno', 'prod'), c('due', 'stg'), c('tre', 'prod', { errore: 'negato' })] }
  assert.deepEqual(nomi(andamentoCron(dati, { conti: ['prod'] }).righe).sort(), ['tre', 'uno'])
  const solo = andamentoCron(dati, { q: 'UNO' })
  assert.deepEqual([solo.righe.length, solo.righe[0].conto, solo.uno?.nome], [1, 'Production', 'uno'])
  assert.equal(andamentoCron(dati, { q: 'tre' }).righe[0].n, null)
  assert.deepEqual(andamentoCron(null).righe, [])
})
