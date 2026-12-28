// Quanto pesa aprire la dashboard. La home deve arrivare da sola: antd e la mappa pesano piu' di tutto il
// resto, e basta un import messo nel posto sbagliato perche' tornino a scaricarsi per tutti, senza che niente
// si rompa e quindi senza che nessuno se ne accorga.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'
import { ricaricaSeVecchia } from '../web/versione.js'

const radice = fileURLToPath(new URL('..', import.meta.url))

test('la prima schermata non scarica antd né la mappa, e sta sotto i 270 KB compressi', async () => {
  const { output } = await build({ root: radice, configFile: `${radice}/vite.config.js`, logLevel: 'silent', build: { write: false } })
  const pezzi = new Map(output.filter((o) => o.type === 'chunk').map((c) => [c.fileName, c]))
  const fogli = new Map(output.filter((o) => o.type === 'asset' && o.fileName.endsWith('.css')).map((a) => [a.fileName, a]))
  const subito = new Set()
  const css = new Set()
  const segui = (nome) => {
    if (subito.has(nome)) return
    subito.add(nome)
    for (const f of pezzi.get(nome)?.viteMetadata?.importedCss ?? []) css.add(f)
    for (const altro of pezzi.get(nome)?.imports ?? []) segui(altro)
  }
  segui([...pezzi.values()].find((c) => c.isEntry).fileName)

  const moduli = [...subito].flatMap((n) => pezzi.get(n)?.moduleIds ?? [])
  assert.ok(moduli.some((m) => m.endsWith('/web/pages/NowPage.jsx')), 'la home deve stare nel pacchetto che si scarica subito')
  for (const [cosa, re] of [
    ['antd', /node_modules\/(antd|rc-(?!util)[a-z-]+|@rc-component)\/(?!.*\.css)/],
    ['la mappa', /node_modules\/@(xyflow|dagrejs)\//],
    ['le altre pagine', /\/web\/pages\/(?!NowPage)[A-Z]\w+\.jsx$/],
  ]) {
    assert.deepEqual(moduli.filter((m) => re.test(m)).slice(0, 3), [], `la home si porta dietro ${cosa}`)
  }

  const kb = ([...subito].reduce((n, f) => n + gzipSync(pezzi.get(f).code).length, 0) + [...css].reduce((n, f) => n + gzipSync(fogli.get(f).source).length, 0)) / 1024
  assert.ok(kb < 270, `la prima schermata pesa ${Math.round(kb)} KB compressi`)
})

test('un pezzo della versione di prima fa ricaricare una volta sola', () => {
  const dati = new Map()
  const memoria = { getItem: (k) => dati.get(k) ?? null, setItem: (k, v) => dati.set(k, v) }
  let volte = 0
  const prova = (ora) => ricaricaSeVecchia({ ora, memoria, ricarica: () => volte++ })
  assert.equal(prova(1_000_000), true)
  assert.equal(prova(1_005_000), false, 'subito dopo si mostra la frase, non si ricarica in tondo')
  assert.equal(prova(1_100_000), true, 'al rilascio dopo si riprova')
  assert.equal(volte, 2)
})

test('senza memoria del browser non si ricarica: potrebbe non finire mai', () => {
  const memoria = {
    getItem() {
      throw new Error('bloccata')
    },
  }
  assert.equal(ricaricaSeVecchia({ memoria, ricarica: () => assert.fail('non deve ricaricare') }), false)
})
