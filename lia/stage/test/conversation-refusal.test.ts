import assert from 'node:assert/strict'
import test from 'node:test'

import { conversationRefusal, maxConversations } from '../src/shared/conversation-refusal.ts'
import { stageText } from '../src/shared/locale.ts'

test('só criar conversa no limite é recusa por limite', () => {
  assert.equal(maxConversations, 12)
  assert.equal(conversationRefusal('create', 12), 'limit')
  assert.equal(conversationRefusal('create-project', 12), 'limit')
  assert.equal(conversationRefusal('create', 11), 'busy')
  assert.equal(conversationRefusal('create-project', 1), 'busy')
})

test('trocar ou excluir conversa nunca culpa o limite', () => {
  for (const count of [1, 11, 12]) {
    assert.equal(conversationRefusal('select', count), 'busy')
    assert.equal(conversationRefusal('delete', count), 'busy')
  }
})

test('as duas mensagens de recusa existem em pt-BR e en-US', () => {
  const limit = 'Não foi possível criar a conversa. O limite é de 12 conversas. Exclua uma para abrir outra.'
  const busy = 'A conversa não pôde ser alterada agora. Aguarde a operação em andamento e tente de novo.'
  for (const text of [limit, busy]) {
    assert.equal(stageText('pt-BR', text), text)
    assert.notEqual(stageText('en-US', text), text)
  }
  assert.match(stageText('en-US', limit), /limit is 12/)
  assert.match(stageText('en-US', busy), /right now/)
})
