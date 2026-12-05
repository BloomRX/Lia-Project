import type { LiaVoiceEngine } from '@lia/core/voice/engines/types'

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createStageVoice } from '../src/main/stage-voice.ts'

const config = { status: 'ok', filePath: '', value: {} } as const
const audio = new ArrayBuffer(4)

function engineFixture(synthesize: LiaVoiceEngine['synthesize'], stop: LiaVoiceEngine['stop']): LiaVoiceEngine {
  return {
    id: 'kokoro',
    capabilities: () => ({ clonesVoice: false, runsLocally: true, requiresNetwork: false, streams: false }),
    health: async () => ({ ok: true, state: 'ready' }),
    async start() {},
    synthesize,
    stop,
  }
}

test('cancels before synthesis if the product read is pending', async () => {
  const product = Promise.withResolvers<typeof config>()
  const engine = engineFixture(async () => assert.fail('synthesis should not start'), async () => assert.fail('engine was not started'))
  const voice = createStageVoice(engine, () => product.promise)
  const result = voice.speak('Olá')
  await voice.cancel()
  product.resolve(config)
  assert.deepEqual(await result, { ok: false, code: 'cancelled' })
})

test('stops once during synthesis, discards late audio and accepts a later retry', async () => {
  const started = Promise.withResolvers<void>()
  const late = Promise.withResolvers<{ audio: ArrayBuffer, engine: string }>()
  const stopped = Promise.withResolvers<void>()
  let stoppingCalls = 0
  let synthesisCalls = 0
  const engine = engineFixture(async () => {
    if (++synthesisCalls === 1) {
      started.resolve()
      return late.promise
    }
    return { audio, engine: 'kokoro' }
  }, () => {
    stoppingCalls++
    return stopped.promise
  })
  const voice = createStageVoice(engine, async () => config)
  const result = voice.speak('Olá')
  await started.promise
  const cancellation = Promise.all([voice.cancel(), voice.cancel()])
  late.resolve({ audio, engine: 'kokoro' })
  assert.equal(stoppingCalls, 1)
  assert.deepEqual(await voice.speak('Ainda ocupado'), { ok: false, code: 'unavailable' })
  stopped.resolve()
  await cancellation
  assert.deepEqual(await result, { ok: false, code: 'cancelled' })
  assert.deepEqual(await voice.speak('De novo'), { ok: true, audio })
})

test('opt-out and an unavailable selection never reach the voice engine', async () => {
  let enabled = false
  let preferred = 'kokoro'
  let synthesized = 0
  let stopped = 0
  const voice = createStageVoice({
    id: 'kokoro',
    capabilities: () => ({ clonesVoice: false, requiresNetwork: false, runsLocally: true, streams: false }),
    async health() { return { ok: true, state: 'ready' } },
    async start() {},
    async stop() { stopped++ },
    async synthesize() {
      synthesized++
      return { audio: new ArrayBuffer(2), engine: 'kokoro' }
    },
  }, async () => ({ filePath: '', status: 'ok', value: { voice: { enabled, engine: { preferred } } } }))

  assert.deepEqual(await voice.speak('Olá'), { ok: false, code: 'disabled' })
  enabled = true
  preferred = 'unregistered'
  assert.deepEqual(await voice.speak('Olá'), { ok: false, code: 'unavailable' })
  assert.equal(synthesized, 0)
  preferred = 'kokoro'
  assert.equal((await voice.speak('Olá')).ok, true)
  assert.equal(synthesized, 1)
  await voice.stop()
  assert.equal(stopped, 1)
  assert.deepEqual(await voice.speak('Olá'), { ok: false, code: 'unavailable' })
})

test('an explicitly selected legacy or unsupported provider never plays the local default', async () => {
  let providerId = 'custom-local-voice'
  let calls = 0
  const engine = engineFixture(async () => {
    calls++
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '', value: { voice: { tts: { preferred: { providerId } } } },
  }))
  assert.deepEqual(await voice.speak('Olá'), { ok: false, code: 'unavailable' })
  providerId = 'unknown-speech'
  assert.deepEqual(await voice.speak('Olá'), { ok: false, code: 'unavailable' })
  assert.equal(calls, 0)
  providerId = 'kokoro'
  assert.deepEqual(await voice.speak('Olá'), { ok: true, audio })
  assert.equal(calls, 1)
})

test('passes the stock voice from the canonical TTS selection to the engine', async () => {
  const engine = engineFixture(async (input) => {
    assert.equal(input.voiceId, 'pm_alex')
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '', value: { voice: { tts: { preferred: { providerId: 'kokoro', voiceId: 'pm_alex' } } } },
  }))
  assert.deepEqual(await voice.speak('Olá'), { ok: true, audio })
})

test('discards remote audio that arrives after cancellation or shutdown', async () => {
  for (const action of ['cancel', 'stop'] as const) {
    const started = Promise.withResolvers<AbortSignal>()
    const late = Promise.withResolvers<{ ok: true, audio: ArrayBuffer }>()
    const engine = engineFixture(async () => assert.fail('local synthesis should not run'), async () => {})
    const voice = createStageVoice(engine, async () => ({
      status: 'ok', filePath: '', value: { voice: { tts: { preferred: { providerId: 'openai-audio-speech' } } } },
    }), async (_target, _text, signal) => {
      started.resolve(signal)
      return late.promise
    })
    const result = voice.speak('Olá')
    const signal = await started.promise
    await voice[action]()
    assert.equal(signal.aborted, true)
    late.resolve({ ok: true, audio })
    assert.deepEqual(await result, { ok: false, code: 'cancelled' })
  }
})

test('uses AllTalk only for the explicitly selected local voice file', async () => {
  let providerId = 'custom-local-voice'
  let calls = 0
  const engine = engineFixture(async () => assert.fail('local default should not be used'), async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '',
    value: { preferences: { language: 'pt-BR' }, voice: { tts: { preferred: { providerId, voiceId: 'fixture.wav' } } } },
  }), undefined, async (input) => {
    calls++
    assert.deepEqual(input, { text: 'Olá', voice: 'fixture.wav', language: 'pt-BR' })
    return { ok: true, audio }
  })
  assert.deepEqual(await voice.speak('Olá'), { ok: false, code: 'unavailable' })
  assert.equal(calls, 0)
  providerId = 'alltalk-local-speech'
  assert.deepEqual(await voice.speak('Olá'), { ok: true, audio })
  assert.equal(calls, 1)
})

test('keeps explicit memory replies local even when remote speech is selected', async () => {
  let providerId = 'openai-audio-speech'
  let remote = 0
  let local = 0
  const engine = engineFixture(async () => {
    local++
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '', value: { voice: { tts: { preferred: { providerId } } } },
  }), async () => {
    remote++
    return { ok: true, audio }
  })
  assert.deepEqual(await voice.speak('Resposta com nota', true), { ok: false, code: 'local-only' })
  assert.equal(remote, 0)
  assert.deepEqual(await voice.speak('Resposta normal'), { ok: true, audio })
  assert.equal(remote, 1)
  providerId = 'kokoro'
  assert.deepEqual(await voice.speak('Resposta com nota', true), { ok: true, audio })
  assert.equal(local, 1)
})

const opening = 'A reunião continua na terça-feira. Leve as coordenadas do farol e a versão revisada do mapa.'
const rest = 'Antes de sair, confirme se a pasta do projeto contém as duas imagens de referência.'
const reply = opening + ' ' + rest

test('starts on a balanced sentence boundary and consumes each continuation once', async () => {
  const requests: string[] = []
  const engine = engineFixture(async ({ text }) => {
    requests.push(text)
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => config)
  const first = await voice.speak(reply, true, true)
  assert.ok(first.ok && first.continuation)
  assert.deepEqual(requests, [opening])
  assert.deepEqual(await voice.continueSpeech('00000000-0000-0000-0000-000000000000'), { ok: false, code: 'unavailable' })
  const next = await voice.continueSpeech(first.continuation)
  assert.ok(next.ok && next.playbackToken)
  assert.equal(await voice.authorizePlayback(next.playbackToken), true)
  assert.equal(await voice.authorizePlayback(next.playbackToken), false)
  assert.deepEqual(requests, [opening, rest])
  assert.deepEqual(await voice.continueSpeech(first.continuation), { ok: false, code: 'unavailable' })
  assert.deepEqual(await voice.speak(opening, true, true), { ok: true, audio })
  assert.deepEqual(await voice.speak(reply), { ok: true, audio })
  assert.deepEqual(requests, [opening, rest, opening, reply])
})

test('starts earlier with three balanced parts and authorizes each following part', async () => {
  const parts = [
    'A revisão do projeto continua na terça-feira, depois do almoço.',
    'Leve as coordenadas do farol. Confirme também se a pasta tem as duas imagens aprovadas.',
    'Na chegada, compare os arquivos com a versão revisada e guarde todas as anotações.',
  ]
  let enabled = true
  const requests: string[] = []
  const engine = engineFixture(async ({ text }) => {
    requests.push(text)
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '', value: { voice: { enabled } },
  }))
  const first = await voice.speak(parts.join(' '), true, true)
  assert.ok(first.ok && first.continuation)
  assert.deepEqual(requests, parts.slice(0, 1))
  const second = await voice.continueSpeech(first.continuation)
  assert.ok(second.ok && second.playbackToken && second.continuation)
  assert.deepEqual(await voice.continueSpeech(second.continuation), { ok: false, code: 'unavailable' })
  assert.equal(await voice.authorizePlayback(second.playbackToken), true)
  const third = await voice.continueSpeech(second.continuation)
  assert.ok(third.ok && third.playbackToken)
  assert.equal(third.continuation, undefined)
  assert.equal(await voice.authorizePlayback(third.playbackToken), true)
  assert.deepEqual(requests, parts)

  const resumed = await voice.speak(parts.join(' '), true, true)
  assert.ok(resumed.ok && resumed.continuation)
  const next = await voice.continueSpeech(resumed.continuation)
  assert.ok(next.ok && next.playbackToken && next.continuation)
  enabled = false
  assert.equal(await voice.authorizePlayback(next.playbackToken), false)
  enabled = true
  assert.deepEqual(await voice.continueSpeech(next.continuation), { ok: false, code: 'unavailable' })
  assert.deepEqual(requests, [...parts, ...parts.slice(0, 2)])
})

test('cancellation and a provider change discard the queued local text', async () => {
  let providerId = 'kokoro'
  const local: string[] = []
  const engine = engineFixture(async ({ text }) => {
    local.push(text)
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '', value: { voice: { tts: { preferred: { providerId } } } },
  }), async (_target, text) => {
    assert.equal(text, reply)
    return { ok: true, audio }
  })
  const cancelled = await voice.speak(reply, true, true)
  assert.ok(cancelled.ok && cancelled.continuation)
  await voice.cancel()
  assert.deepEqual(await voice.continueSpeech(cancelled.continuation), { ok: false, code: 'unavailable' })
  const changed = await voice.speak(reply, false, true)
  assert.ok(changed.ok && changed.continuation)
  providerId = 'openai-audio-speech'
  assert.deepEqual(await voice.continueSpeech(changed.continuation), { ok: false, code: 'unavailable' })
  assert.deepEqual(await voice.speak(reply, false, true), { ok: true, audio })
  assert.deepEqual(local, [opening, opening])
})

test('a voice opt-out or cancellation after preparing the remainder prevents its playback', async () => {
  let enabled = true
  const engine = engineFixture(async () => ({ audio, engine: 'kokoro' }), async () => {})
  const voice = createStageVoice(engine, async () => ({
    status: 'ok', filePath: '', value: { voice: { enabled } },
  }))
  for (const stop of ['opt-out', 'cancel'] as const) {
    enabled = true
    const start = await voice.speak(reply, true, true)
    assert.ok(start.ok && start.continuation)
    const next = await voice.continueSpeech(start.continuation)
    assert.ok(next.ok && next.playbackToken)
    if (stop === 'opt-out')
      enabled = false
    else
      await voice.cancel()
    assert.equal(await voice.authorizePlayback(next.playbackToken), false)
  }
})

test('an interruption aborts immediately and waits for synthesis to discard its result', async () => {
  const started = Promise.withResolvers<void>()
  const late = Promise.withResolvers<{ audio: ArrayBuffer, engine: string }>()
  let calls = 0
  let stopped = false
  let drained = false
  const engine = engineFixture(async () => {
    if (++calls === 1) {
      started.resolve()
      return late.promise
    }
    return { audio, engine: 'kokoro' }
  }, async () => { stopped = true })
  const voice = createStageVoice(engine, async () => config)
  const first = voice.speak('Voz anterior')
  await started.promise
  const interruption = voice.cancelAndWait().then(() => { drained = true })
  assert.equal(stopped, true)
  assert.deepEqual(await voice.speak('Ainda encerrando'), { ok: false, code: 'unavailable' })
  assert.equal(drained, false)
  late.resolve({ audio, engine: 'kokoro' })
  await interruption
  assert.deepEqual(await first, { ok: false, code: 'cancelled' })
  assert.deepEqual(await voice.speak('Nova leitura'), { ok: true, audio })
})

test('sends the reply to the engine without its markup', async () => {
  const sent: string[] = []
  const engine = engineFixture(async ({ text }) => {
    sent.push(text)
    return { audio, engine: 'kokoro' }
  }, async () => {})
  const voice = createStageVoice(engine, async () => config)
  assert.deepEqual(await voice.speak('**Claro!** Veja `x` no [guia](https://exemplo.test).'), { ok: true, audio })
  assert.deepEqual(sent, ['Claro! Veja x no guia.'])
})
