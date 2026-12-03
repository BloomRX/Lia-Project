import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSpeechEnd, SPEECH_END } from '../src/renderer/speech-end.ts'

// Alimenta o detector com leituras de 100 ms e devolve em que instante ele encerrou.
function endsAt(levels: number[], stepMs = 100) {
  const ended = createSpeechEnd()
  const index = levels.findIndex(level => ended(level, stepMs) === 'ended')
  return index < 0 ? null : (index + 1) * stepMs
}

const run = (level: number, milliseconds: number) => Array.from({ length: milliseconds / 100 }, () => level)

test('encerra depois da fala seguida de silêncio, não antes', () => {
  assert.equal(endsAt([...run(0.002, 500), ...run(0.2, 1_000), ...run(0.002, 5_000)]), 1_500 + SPEECH_END.silenceMs)
})

test('uma pausa curta no meio da frase não encerra', () => {
  assert.equal(
    endsAt([...run(0.2, 500), ...run(0.002, 1_500), ...run(0.2, 500), ...run(0.002, 3_000)]),
    2_500 + SPEECH_END.silenceMs,
  )
})

test('sem fala, nunca encerra', () => {
  assert.equal(endsAt(run(0, 60_000)), null)
  assert.equal(endsAt(run(0.002, 60_000)), null)
  // Um estalo de uma leitura só não é fala.
  assert.equal(endsAt([...run(0.002, 500), 0.5, ...run(0.002, 5_000)]), null)
})

test('ruído constante do ambiente não vira fala, mesmo começando sem dados do microfone', () => {
  assert.equal(endsAt([0, 0, ...run(0.018, 20_000)]), null)
  assert.equal(endsAt([0, 0, ...run(0.018, 1_000), ...run(0.2, 1_000), ...run(0.018, 4_000)]), 2_200 + SPEECH_END.silenceMs)
})

test('quem começa a falar no primeiro instante também é ouvido', () => {
  assert.equal(endsAt([...run(0.2, 1_000), ...run(0.002, 4_000)]), 1_000 + SPEECH_END.silenceMs)
})

test('diz que ainda não ouviu até a fala aparecer', () => {
  const speech = createSpeechEnd()
  assert.equal(speech(0, 100), 'silent')
  assert.equal(speech(0.002, 100), 'silent')
  assert.equal(speech(0.2, 100), 'silent')
  assert.equal(speech(0.2, 100), 'heard')
  assert.equal(speech(0.002, 100), 'heard')
})

test('leituras atrasadas pela janela escondida não encurtam o silêncio exigido', () => {
  const ended = createSpeechEnd()
  ended(0.2, 100)
  assert.equal(ended(0.2, 100), 'heard')
  const quietReadings = Math.ceil(SPEECH_END.silenceMs / SPEECH_END.maxStepMs)
  for (let reading = 1; reading < quietReadings; reading++)
    assert.equal(ended(0.002, 1_000), 'heard')
  assert.equal(ended(0.002, 1_000), 'ended')
})
