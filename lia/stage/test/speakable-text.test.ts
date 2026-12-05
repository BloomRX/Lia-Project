import assert from 'node:assert/strict'
import { test } from 'node:test'

import { speakableText } from '../src/main/speakable-text.ts'

test('removes markup and keeps every word', () => {
  assert.equal(speakableText([
    '## Plano de *hoje*',
    '',
    '> Não que eu me **importe**.',
    '',
    '- [x] abrir __o projeto__',
    '* ~~esperar~~ revisar',
    '1. salvar com `Ctrl + S`',
    '',
    '---',
    'Veja o [guia](https://exemplo.test/a_(b) "Guia") e _volte_.',
  ].join('\r\n')), [
    'Plano de hoje',
    '',
    'Não que eu me importe.',
    '',
    'abrir o projeto',
    'esperar revisar',
    '1. salvar com Ctrl + S',
    '',
    'Veja o guia e volte.',
  ].join('\n'))
})

test('reads code and table content without the fences and pipes', () => {
  assert.equal(speakableText('Rode:\n```bash\n# comentário\necho **a**\n```\nPronto.'), 'Rode:\n# comentário\necho **a**\n\nPronto.')
  assert.equal(speakableText('Sem fechar:\n```\nfim'), 'Sem fechar:\nfim')
  assert.equal(speakableText('| Item | Total |\n|---|---:|\n| Pão | 2 |'), 'Item, Total\nPão, 2')
})

test('leaves arithmetic, identifiers and ordinary punctuation alone', () => {
  for (const text of [
    '2 * 3 * 4 = 24 e 2*3*4 também.',
    'O arquivo nome_de_arquivo_final.txt está em C:\\pasta\\_novo.',
    'Custa R$ 5 - 10, #1 da lista, a > b.',
    'Hmph... não é como se eu tivesse esperado! (╯°□°)╯',
  ])
    assert.equal(speakableText(text), text)
})

test('keeps a reply made only of markup and stays fast on unmatched markers', () => {
  assert.equal(speakableText('---'), '---')
  assert.equal(speakableText('*suspira* Tá bom.'), 'suspira Tá bom.')
  const started = performance.now()
  speakableText('**a '.repeat(4_000))
  speakableText('[a]('.repeat(4_000))
  speakableText('_a '.repeat(5_000))
  assert.ok(performance.now() - started < 3_000)
})

test('removes emojis and keeps the words, numbers and symbols around them', () => {
  assert.equal(speakableText('Tudo bem 😊. Gostei ❤️ muito ❤ ✨'), 'Tudo bem. Gostei muito')
  assert.equal(speakableText('🎉🎉 Pronto 👍🏽 e 👨‍👩‍👧 juntos 🇧🇷'), 'Pronto e juntos')
  assert.equal(speakableText('1️⃣ abrir → salvar © 2026, 3 + 4'), '1 abrir → salvar © 2026, 3 + 4')
  assert.equal(speakableText('👍'), '👍')
})

test('keeps text that only looks like markup', () => {
  for (const text of [
    'Em Python, 2**10 = 1024 e 3**2 = 9, e 4**2**3 também.',
    'Use __init__.py e __name__ == "__main__".',
    '|x| + |y| >= |x + y|',
    '- 5 graus hoje',
    '+ 3 pontos para você',
    'A♠ e K♥ na mesa, ♀ e ♂, ☎ 1234 ★',
    'O vetor a[0](x) e f[i](n).',
  ])
    assert.equal(speakableText(text), text)
})

test('handles tight emojis, double backticks, short table rules and long spacing', () => {
  assert.equal(speakableText('Oi 😊tudo bem? Gostei 👍muito'), 'Oi tudo bem? Gostei muito')
  assert.equal(speakableText('😊 Oi 👍\nTchau 😊 !'), 'Oi\nTchau !')
  assert.equal(speakableText('Veja ``x`` e ``a`b`` aqui'), 'Veja x e a`b aqui')
  assert.equal(speakableText('| a | b |\n| - | - |\n| 1 | 2 |\nfim'), 'a, b\n1, 2\nfim')
  assert.equal(speakableText('um __trecho forte__ aqui'), 'um trecho forte aqui')
  const started = performance.now()
  speakableText(`a${' '.repeat(16_000)}b`)
  speakableText('['.repeat(16_000))
  speakableText('`a``b'.repeat(3_000))
  speakableText('__a '.repeat(4_000))
  assert.ok(performance.now() - started < 3_000)
})
