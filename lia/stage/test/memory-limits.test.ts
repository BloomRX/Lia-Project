import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { LIA_MEMORY_LIMITS } from '../../core/src/memory/contracts.ts'
import { memoryFailureText, memoryNoteCounter } from '../src/renderer/memory-limits.ts'
import { stageText } from '../src/shared/locale.ts'

const english = (text: string) => stageText('en-US', text)

test('o limite do armazenamento é dito como limite, e as outras falhas mantêm a mensagem de sempre', () => {
  const generic = 'Não foi possível salvar a nota. Tente novamente.'
  const limit = memoryFailureText('limit', generic, text => text)
  assert.notEqual(limit, generic)
  assert.match(limit, /limite de notas/)
  for (const code of ['unavailable', 'invalid', 'missing', undefined])
    assert.equal(memoryFailureText(code, generic, text => text), generic)
  assert.match(memoryFailureText('limit', generic, english), /note limit/)
  assert.equal(memoryFailureText('unavailable', generic, english), english(generic))
})

test('a contagem de caracteres usa o limite do contrato e o idioma da janela', () => {
  assert.equal(memoryNoteCounter(0, text => text), `Caracteres: 0/${LIA_MEMORY_LIMITS.text}`)
  assert.equal(memoryNoteCounter(42, english), `Characters: 42/${LIA_MEMORY_LIMITS.text}`)
})

test('o texto fixo dos limites na página confere com o contrato', () => {
  const page = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8')
  const shown = /id="memory-limits"[^>]*>([^<]+)</.exec(page)?.[1]
  assert.ok(shown)
  assert.deepEqual(shown.match(/\d+/g), [String(LIA_MEMORY_LIMITS.entries), String(LIA_MEMORY_LIMITS.text)])
  assert.deepEqual(english(shown).match(/\d+/g), [String(LIA_MEMORY_LIMITS.entries), String(LIA_MEMORY_LIMITS.text)])
  assert.match(page, /id="memory-note"[^>]*maxlength="500"/)
  assert.equal(LIA_MEMORY_LIMITS.text, 500)
})
