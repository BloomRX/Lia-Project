import assert from 'node:assert/strict'
import test from 'node:test'

import { languageNotice } from '../src/shared/locale.ts'

test('sem mudança de idioma não há aviso', () => {
  assert.equal(languageNotice('pt-BR', 'pt-BR'), undefined)
  assert.equal(languageNotice('en-US', 'en-US'), undefined)
  // Preferência ausente ou desconhecida vale pt-BR, como na abertura da janela.
  assert.equal(languageNotice('pt-BR', undefined), undefined)
  assert.equal(languageNotice('pt-BR', 'fr-FR'), undefined)
})

test('o aviso sai no idioma novo e diz que o não salvo se perde', () => {
  const english = languageNotice('pt-BR', 'en-US')
  assert.equal(english?.lang, 'en-US')
  assert.match(english?.text ?? '', /Close the chat and open it again.*not saved is lost/)
  const portuguese = languageNotice('en-US', 'pt-BR')
  assert.equal(portuguese?.lang, 'pt-BR')
  assert.match(portuguese?.text ?? '', /Feche e abra a conversa de novo.*não foi salvo se perde/)
})
