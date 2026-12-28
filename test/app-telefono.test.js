// La dashboard aperta dalla schermata Home del telefono. Se manca uno di questi pezzi non si rompe niente:
// l'icona diventa una foto della pagina, o l'app si apre dentro Safari, e nessuno se ne accorge dal computer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { sessioneScaduta } from '../web/sessione.js'

const leggi = (f) => readFileSync(new URL(`../${f}`, import.meta.url))
const html = leggi('index.html').toString()
const manifest = JSON.parse(leggi('public/manifest.webmanifest'))
const png = (f) => {
  const b = leggi(f)
  assert.equal(b.subarray(1, 4).toString(), 'PNG', f)
  return { lato: b.readUInt32BE(16), alto: b.readUInt32BE(20), trasparente: b[25] >= 4 || b.includes('tRNS') }
}

test('ogni icona del manifest esiste ed è grande quanto dice', () => {
  assert.equal(manifest.display, 'standalone')
  for (const i of manifest.icons) {
    const { lato, alto } = png(`public${i.src}`)
    assert.equal(`${lato}x${alto}`, i.sizes, i.src)
  }
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'))
})

test('la pagina dichiara icona, schermo intero e bordi del notch', () => {
  const icona = html.match(/rel="apple-touch-icon" href="\/([^"]+)"/)?.[1]
  assert.ok(existsSync(new URL(`../public/${icona}`, import.meta.url)))
  const { lato, trasparente } = png(`public/${icona}`)
  assert.equal(lato, 180)
  assert.equal(trasparente, false, "iOS riempie di nero la trasparenza dell'icona")
  assert.match(html, /viewport-fit=cover/)
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/)
  // Senza cookie, dietro un login, il manifest sarebbe la pagina di accesso.
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials"/)
})

test('un rinvio al login è una sessione scaduta; rete assente e server rotto no', async () => {
  const con = (r) => sessioneScaduta({ chiedi: async () => r })
  assert.equal(await con({ type: 'opaqueredirect', status: 0 }), true)
  assert.equal(await con({ type: 'basic', status: 401 }), true)
  assert.equal(await con({ type: 'basic', status: 200 }), false)
  assert.equal(await con({ type: 'basic', status: 503 }), false)
  assert.equal(await sessioneScaduta({ chiedi: async () => { throw new TypeError('Failed to fetch') } }), false)
})
