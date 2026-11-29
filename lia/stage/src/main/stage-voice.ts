import type { LiaProductConfigRead, LiaProductConfigSnapshot, LiaProductVoiceConfig } from '@lia/core/product/config'
import type { LiaVoiceEngine } from '@lia/core/voice/engines/types'

import { randomUUID } from 'node:crypto'
import { readVoiceEnabledConfig, readVoiceEngineConfig, readVoiceFallbackConfig } from '@lia/core/voice/config'
import { resolveVoiceEngineSelection } from '@lia/core/voice/engines/registry'
import { createLiaVoiceService } from '@lia/core/voice/voice-service'

import { allTalkSpeechProvider } from '../../../core/src/providers/alltalk-speech.ts'
import { allTalkLocalOrigin, createLocalAllTalk } from '../../../core/src/providers/local-alltalk.ts'
import { supportsStageSpeech } from './stage-remote-speech.ts'
import type { createStageRemoteSpeech } from './stage-remote-speech.ts'

interface VoiceJob {
  cancelled: boolean
  synthesizing: boolean
  stopping?: Promise<void>
  controller: AbortController
  settled: Promise<void>
}

type StageSpeechResult =
  | { ok: true, audio: ArrayBuffer, continuation?: string, playbackToken?: string }
  | { ok: false, code: 'unavailable' | 'cancelled' | 'disabled' | 'local-only' }

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })

function splitReply(text: string) {
  if (text.length < 140)
    return { first: text }
  const middle = text.length / 2
  let boundary = 0
  for (const { segment, index } of sentenceSegmenter.segment(text)) {
    const end = index + segment.length
    if (end > text.length * 0.65)
      break
    if (end >= text.length * 0.35 && /[.!?…]["'”’)\]]*$/u.test(segment.trim())
      && Math.abs(end - middle) < Math.abs(boundary - middle))
      boundary = end
    if (end >= middle && boundary)
      break
  }
  return boundary ? { first: text.slice(0, boundary).trim(), remaining: text.slice(boundary).trim() } : { first: text }
}

function voiceConfigKey(config: LiaProductConfigSnapshot) {
  const { voice, preferences } = config
  return JSON.stringify([voice?.tts?.preferred, voice?.engine, voice?.runtime?.installDir, preferences?.language])
}

export function createStageVoice(
  engine: LiaVoiceEngine,
  readProduct: () => Promise<LiaProductConfigRead>,
  remoteSpeech?: ReturnType<typeof createStageRemoteSpeech>,
  allTalk = createLocalAllTalk(new URL(allTalkLocalOrigin)),
) {
  let voice: LiaProductVoiceConfig | undefined
  let pending: VoiceJob | undefined
  let continuation: { token: string, text: string, voiceKey: string } | undefined
  let prepared: { token: string, voiceKey: string } | undefined
  let disposed = false
  const selection = () => resolveVoiceEngineSelection({
    availableEngineIds: [engine.id],
    preferred: readVoiceEngineConfig(voice).preferred,
  })
  const service = createLiaVoiceService({
    engines: [engine],
    fallback: () => readVoiceFallbackConfig(voice),
    preferredEngineId: () => selection().engineId,
    selection,
  })

  async function cancel() {
    continuation = undefined
    prepared = undefined
    const job = pending
    if (!job)
      return
    job.cancelled = true
    job.controller.abort()
    if (job.synthesizing)
      await (job.stopping ??= engine.stop())
  }

  async function speak(text: string | undefined, localOnly = false, progressive = false, expectedVoice?: string): Promise<StageSpeechResult> {
    if (pending || disposed || !text?.trim())
      return { ok: false, code: 'unavailable' } as const
    continuation = undefined
    prepared = undefined
    const settled = Promise.withResolvers<void>()
    const job: VoiceJob = { cancelled: false, synthesizing: false, controller: new AbortController(), settled: settled.promise }
    pending = job
    try {
      const config = await readProduct()
      if (job.cancelled)
        return { ok: false, code: 'cancelled' } as const
      if (disposed || config.status !== 'ok')
        return { ok: false, code: 'unavailable' } as const
      voice = config.value.voice
      if (!readVoiceEnabledConfig(voice))
        return { ok: false, code: 'disabled' } as const
      const target = voice?.tts?.preferred
      const voiceKey = voiceConfigKey(config.value)
      if (expectedVoice !== undefined && expectedVoice !== voiceKey)
        return { ok: false, code: 'unavailable' }
      if (target) {
        if (target.providerId === allTalkSpeechProvider) {
          if (!target.voiceId)
            return { ok: false, code: 'unavailable' } as const
          const response = await allTalk({
            text: text.slice(0, 8_000), voice: target.voiceId, language: config.value.preferences?.language,
          }, job.controller.signal)
          return job.cancelled ? { ok: false, code: 'cancelled' } as const : response
        }
        if (supportsStageSpeech(target.providerId)) {
          if (localOnly)
            return { ok: false, code: 'local-only' } as const
          const response = await remoteSpeech?.(target, text.slice(0, 8_000), job.controller.signal)
          if (job.cancelled)
            return { ok: false, code: 'cancelled' } as const
          return response ?? { ok: false, code: 'unavailable' } as const
        }
        if (target.providerId !== engine.id)
          return { ok: false, code: 'unavailable' } as const
      }
      job.synthesizing = true
      const input = text.slice(0, 8_000)
      const { first, remaining } = progressive ? splitReply(input) : { first: input }
      const { audio } = await service.synthesize({ text: first, voiceId: target?.voiceId })
      if (job.cancelled)
        return { ok: false, code: 'cancelled' }
      if (disposed || audio.byteLength > 32 * 1024 * 1024)
        return { ok: false, code: 'unavailable' }
      if (expectedVoice !== undefined) {
        const token = randomUUID()
        prepared = { token, voiceKey }
        return { ok: true, audio, playbackToken: token }
      }
      if (!remaining)
        return { ok: true, audio }
      const token = randomUUID()
      continuation = { token, text: remaining, voiceKey }
      return { ok: true, audio, continuation: token }
    }
    catch {
      return { ok: false, code: job.cancelled ? 'cancelled' : 'unavailable' } as const
    }
    finally {
      await job.stopping?.catch(() => {})
      pending = undefined
      settled.resolve()
    }
  }

  return {
    speak,
    async continueSpeech(token: string): Promise<StageSpeechResult> {
      if (pending || continuation?.token !== token)
        return { ok: false, code: 'unavailable' }
      const next = continuation
      return speak(next.text, true, false, next.voiceKey)
    },
    async authorizePlayback(token: string) {
      const current = prepared
      if (!current || current.token !== token)
        return false
      const config = await readProduct().catch(() => undefined)
      if (prepared !== current)
        return false
      prepared = undefined
      return config?.status === 'ok' && readVoiceEnabledConfig(config.value.voice) && voiceConfigKey(config.value) === current.voiceKey
    },
    cancel,
    async interruptForRecording() {
      const job = pending
      await Promise.allSettled([cancel(), job?.settled])
    },
    async stop() {
      disposed = true
      const localSynthesis = pending?.synthesizing
      await cancel()
      if (!localSynthesis)
        await engine.stop()
    },
  }
}
