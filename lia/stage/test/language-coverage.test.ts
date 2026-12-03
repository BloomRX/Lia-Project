import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

import { stageText } from '../src/shared/locale.ts'

// Palavras iguais nos dois idiomas.
const same = new Set(['Global', 'Lia Agent Hub', 'Lia'])
const source = (folder: string) => new URL(`../src/${folder}/`, import.meta.url)

function missing(found: { file: string, text: string }[]) {
  return found.filter(({ text }) => !same.has(text) && stageText('en-US', text) === text)
}

test('todo texto traduzido pelo Stage tem inglês', () => {
  const found: { file: string, text: string }[] = []
  for (const folder of ['main', 'renderer']) {
    for (const file of readdirSync(source(folder)).filter(name => /\.(?:ts|js)$/.test(name))) {
      const code = readFileSync(new URL(file, source(folder)), 'utf8')
      // `t('…')` nas janelas e `stageText(locale, '…')` no processo principal.
      // \x5c é a barra invertida: aceita aspas e quebras de linha escapadas dentro do texto.
      for (const match of code.matchAll(/\b(?:stageText\([A-Za-z.]+,\s*|t\()'((?:[^'\x5c]|\x5c.)*)'/g))
        found.push({ file, text: match[1]!.replace(/\x5cn/g, '\n').replace(/\x5c'/g, '\'') })
    }
  }
  assert.ok(found.length > 150, `A varredura achou só ${found.length} textos.`)
  assert.deepEqual(missing(found), [])
})

test('todo texto marcado nas páginas do Stage tem inglês', () => {
  const found: { file: string, text: string }[] = []
  for (const file of readdirSync(source('renderer')).filter(name => name.endsWith('.html'))) {
    const page = readFileSync(new URL(file, source('renderer')), 'utf8')
    for (const match of page.matchAll(/data-translate[^>]*>([^<]+)</g))
      found.push({ file, text: match[1]! })
    for (const match of page.matchAll(/aria-label="([^"]+)"/g))
      found.push({ file, text: match[1]! })
    // A tradução das janelas só cobre `data-translate` e `aria-label`.
    assert.doesNotMatch(page, /\s(?:placeholder|title|alt)="/, `${file} tem um atributo que não é traduzido.`)
  }
  assert.ok(found.length > 80, `A varredura achou só ${found.length} textos.`)
  assert.deepEqual(missing(found), [])
})
