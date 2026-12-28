// Ogni foglio di stile vale per tutta la pagina: se due componenti chiamano `.x-riga` due cose diverse, vince
// l'ultimo caricato e l'altro si rompe senza un errore. E' successo: i segni di «Tempo» sono finiti tutti a
// sinistra, uno sopra l'altro, perche' i grafici del servizio usavano le stesse classi.
//
// Le classi `ui-` sono del design system (web/ui/ui.css): una pagina le puo' ritoccare nel suo contesto. Le altre
// hanno un padrone solo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const radice = new URL('../web/', import.meta.url).pathname
const fogli = readdirSync(radice, { recursive: true }).filter((f) => f.endsWith('.css'))

// Le classi definite DA SOLE (`.x-riga {`, `.x-riga, .y {`): sono quelle che un secondo foglio schiaccia ovunque.
function definite(css) {
  const pulito = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const classi = new Set()
  for (const [, selettori] of pulito.matchAll(/([^{}]+)\{/g))
    for (const s of selettori.split(',')) {
      const sola = s.trim().match(/^\.([a-zA-Z][\w-]*)$/)?.[1]
      if (sola && !sola.startsWith('ui-')) classi.add(sola)
    }
  return classi
}

test('una classe ha un padrone solo: due fogli non definiscono lo stesso nome', () => {
  assert.ok(fogli.length > 5, 'i fogli si trovano')
  const padroni = new Map()
  for (const f of fogli) for (const c of definite(readFileSync(join(radice, f), 'utf8'))) padroni.set(c, [...(padroni.get(c) ?? []), f])
  assert.deepEqual([...padroni].filter(([, f]) => f.length > 1), [])
})

test('il controllo vede uno scontro e lascia stare il contesto', () => {
  assert.deepEqual([...definite('.a { } .b .a { } .c, .d:hover { } /* .e { } */ .ui-row { }')], ['a', 'c'])
})
