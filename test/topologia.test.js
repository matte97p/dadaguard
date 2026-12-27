import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dipendentiConPercorso, provaDi, raggiungibili, adiacenze } from '../shared/topologia.js'
import * as web from '../web/topoImpact.js'

const arco = (source, target, ...vias) => ({ source, target, vias })

test('prova: la via più forte decide l’arco, una via sconosciuta non vale di più', () => {
  assert.equal(provaDi(['env', 'lb']), 'configured')
  assert.equal(provaDi(['env', 'declared']), 'declared')
  assert.equal(provaDi(['net']), 'inferred')
  assert.equal(provaDi(['qualcosa-di-nuovo']), 'inferred')
  assert.equal(provaDi([]), 'inferred')
})

test('percorso: il più corto; a parità di passi, quello con le prove migliori', () => {
  const edges = [arco('a', 'debole', 'env'), arco('debole', 'db', 'env'), arco('a', 'forte', 'lb'), arco('forte', 'db', 'event')]
  const a = dipendentiConPercorso('db', edges).get('a')
  assert.deepEqual([a.hops, a.evidence, a.path[0].from], [2, 'configured', 'forte'])
  // Un arco diretto ma dedotto vince comunque su una strada più lunga.
  assert.equal(dipendentiConPercorso('db', [...edges, arco('a', 'db', 'env')]).get('a').hops, 1)
})

test('percorso: i cicli finiscono, e il nodo di partenza non dipende da sé', () => {
  const d = dipendentiConPercorso('a', [arco('b', 'a', 'env'), arco('a', 'b', 'env'), arco('a', 'a', 'env')])
  assert.deepEqual([...d.keys()], ['b'])
})

test('percorso e mappa rispondono allo stesso modo a «chi ne soffre»', () => {
  const edges = [arco('b', 'a', 'env'), arco('c', 'b', 'lb'), arco('d', 'a', 'iam'), arco('e', 'c', 'iam', 'env'), arco('a', 'f', 'env')]
  assert.deepEqual(new Set(dipendentiConPercorso('a', edges).keys()), raggiungibili('a', adiacenze(edges).indietro))
  assert.equal(web.adiacenze, adiacenze, 'una sola visita del grafo, non due copie')
})
