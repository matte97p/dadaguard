// Il filtro per tag dell'elenco dei cron (`?tag=<chiave>:<valore>`). I guasti che questi test tengono
// fuori: una chiave con lo spazio dei nomi tagliata al primo `:`, due filtri letti come OR invece di
// AND, un menu che dopo la scelta offre solo il valore scelto, e i tag grezzi di un job che arrivano
// al browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filtroTag, filtriTag, tagComeOggetto, tagCorrisponde, chiaviFiltro, conFiltriTag } from '../shared/tagFiltro.js'
import { filtriTagDaUrl, vistaIniziale } from '../web/rilasci.js'

test('filtroTag: chiave e valore si separano all ultimo due punti', () => {
  assert.deepEqual(filtroTag('team:data'), { chiave: 'team', valore: 'data' })
  assert.deepEqual(filtroTag('acme:team:ops'), { chiave: 'acme:team', valore: 'ops' })
  assert.deepEqual(filtroTag(' team : data '), { chiave: 'team', valore: 'data' })
  assert.equal(filtroTag('team'), null)
  assert.equal(filtroTag('team:'), null)
  assert.equal(filtroTag(':data'), null)
  assert.equal(filtroTag(''), null)
  assert.equal(filtroTag(undefined), null)
})

test('filtriTag: stringa o lista, senza doppioni e senza i non validi, al massimo dieci', () => {
  assert.deepEqual(filtriTag('team:data'), [{ chiave: 'team', valore: 'data' }])
  assert.deepEqual(filtriTag(['team:data', 'TEAM:Data', 'rotto', 'tier:batch']), [
    { chiave: 'team', valore: 'data' },
    { chiave: 'tier', valore: 'batch' },
  ])
  assert.deepEqual(filtriTag(undefined), [])
  assert.equal(filtriTag(Array.from({ length: 15 }, (_, i) => `k${i}:v`)).length, 10)
})

test('tagComeOggetto: forma ECS e forma Lambda', () => {
  assert.deepEqual(tagComeOggetto([{ key: 'team', value: 'data' }, { key: 'tier', value: 'batch' }]), { team: 'data', tier: 'batch' })
  assert.deepEqual(tagComeOggetto({ team: 'data' }), { team: 'data' })
  assert.deepEqual(tagComeOggetto(null), {})
})

test('tagCorrisponde: tutti i filtri insieme, senza badare alle maiuscole', () => {
  const tags = { Team: 'Data', tier: 'batch' }
  assert.equal(tagCorrisponde(tags, []), true)
  assert.equal(tagCorrisponde(tags, [{ chiave: 'team', valore: 'data' }]), true)
  assert.equal(tagCorrisponde(tags, [{ chiave: 'team', valore: 'data' }, { chiave: 'tier', valore: 'batch' }]), true)
  assert.equal(tagCorrisponde(tags, [{ chiave: 'team', valore: 'data' }, { chiave: 'tier', valore: 'web' }]), false)
  assert.equal(tagCorrisponde({}, [{ chiave: 'team', valore: 'data' }]), false)
})

test('chiaviFiltro: elenco separato da virgole, vuoto senza variabile', () => {
  assert.deepEqual(chiaviFiltro({ DADAGUARD_FILTER_TAGS: 'team, owner,,team' }), ['team', 'owner'])
  assert.deepEqual(chiaviFiltro({}), [])
})

const overview = {
  crons: [
    { key: 'a/uno', tags: { team: 'data', secret: 'x' } },
    { key: 'a/due', tags: { team: 'web' }, reaper: { key: 'a/due-reaper', tags: { team: 'web' } } },
    { key: 'a/tre', tags: {} },
  ],
  prefect: { flows: [] },
}

test('conFiltriTag: filtra, conta i valori dei menu su tutti i cron e toglie i tag grezzi', () => {
  const out = conFiltriTag(overview, { filtri: filtriTag('team:data'), chiavi: ['team'] })
  assert.deepEqual(out.crons.map((c) => c.key), ['a/uno'])
  assert.deepEqual(out.filtriTag, { team: ['data', 'web'] })
  assert.deepEqual(out.tagAttivi, ['team:data'])
  assert.equal(out.prefect, null)
  assert.equal('tags' in out.crons[0], false)
})

test('conFiltriTag: senza filtri restano tutti, senza tag e senza menu se nessuna chiave e scelta', () => {
  const out = conFiltriTag(overview)
  assert.equal(out.crons.length, 3)
  assert.deepEqual(out.filtriTag, {})
  assert.deepEqual(out.prefect, { flows: [] })
  for (const c of out.crons) assert.equal('tags' in c, false)
  assert.equal('tags' in out.crons[1].reaper, false)
})

test('filtriTagDaUrl: tag ripetuti, validi, nell ordine dell indirizzo', () => {
  assert.deepEqual(filtriTagDaUrl('?tag=team:data&tag=tier%3Abatch&tag=rotto'), ['team:data', 'tier:batch'])
  assert.deepEqual(filtriTagDaUrl(''), [])
})

test('vistaIniziale: un filtro per tag apre l elenco', () => {
  assert.equal(vistaIniziale('?tag=team:data', 'andamento'), 'elenco')
  assert.equal(vistaIniziale('?tag=rotto', 'andamento'), 'andamento')
})
