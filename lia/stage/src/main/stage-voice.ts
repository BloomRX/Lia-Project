import type { LiaProductConfigRead, LiaProductConfigSnapshot, LiaProductVoiceConfig } from '@lia/core/product/config'
import type { LiaVoiceEngine } from '@lia/core/voice/engines/types'

import { randomUUID } from 'node:crypto'
import { readVoiceEnabledConfig, readVoiceEngineConfig, readVoiceFallbackConfig } from '@lia/core/voice/config'
import { resolveVoiceEngineSelection } from '@lia/core/voice/engines/registry'
import { createLiaVoiceService } from '@lia/core/voice/voice-service'

import { allTalkSpeechProvider } from '../../../core/src/providers/alltalk-speech.ts'
import { allTalkLocalOrigin, createLocalAllTalk } from '../../../core/src/providers/local-alltalk.ts'
import { speakableText } from './speakable-text.ts'
import { supportsStageSpeech } from './stage-remote-speech.ts'
import type { createStageRemoteSpeech } from './stage-remote-speech.ts'

interface VoiceJob {
  cancelled: boolean
  synthesizing: boolean
  stopping?: Promise<void>
  controller: AbortController
  settled: Promise<void>
}

interface SpeechContinuation {
  token: string
  chunks: string[]
  voiceKey: string
}

type StageSpeechResult =
  | { ok: true, audio: ArrayBuffer, continuation?: string, playbackToken?: string }
  | { ok: false, code: 'unavailable' | 'cancelled' | 'disabled' | 'local-only' }

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })

function splitReply(text: string) {
  if (text.length < 140)
    return [text]
  const boundaries: number[] = []
  const middle = text.length / 2
  let boundary = 0
  for (const { segment, index } of sentenceSegmenter.segment(text)) {
    const end = index + segment.length
    if (end > text.length * 0.73)
      break
    if (!/[.!?…]["'”’)\]]*$/u.test(segment.trim()))
      continue
    boundaries.push(end)
    if (end >= text.length * 0.35 && end <= text.length * 0.65
      && Math.abs(end - middle) < Math.abs(boundary - middle))
      boundary = end
  }
  // Prefer three similarly sized chunks only when the first starts sooner than
  // the half split. Uneven boundaries leave too much speech to prepare during playback.
  const first = boundaries.findLast(end => end >= text.length * 0.27 && end <= text.length * 0.36 && end < boundary)
  const second = first === undefined ? undefined : boundaries.find(end =>
    end >= text.length * 0.60 && end - first >= text.length * 0.27 && end - first <= text.length * 0.40)
  if (text.length >= 180 && first !== undefined && second !== undefined)
    return [text.slice(0, first), text.slice(first, second), text.slice(second)].map(chunk => chunk.trim())
  return boundary ? [text.slice(0, boundary).trim(), text.slice(boundary).trim()] : [text]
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
  let continuation: SpeechContinuation | undefined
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

  async function speak(text: string | undefined, localOnly = false, progressive = false,
    next?: Pick<SpeechContinuation, 'voiceKey' | 'chunks'>): Promise<StageSpeechResult> {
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
      // Os trechos seguintes (`next`) já saíram do texto preparado.
      const input = (next ? text : speakableText(text.slice(0, 16_000))).slice(0, 8_000)
      const voiceKey = voiceConfigKey(config.value)
      if (next && next.voiceKey !== voiceKey)
        return { ok: false, code: 'unavailable' }
      if (target) {
        if (target.providerId === allTalkSpeechProvider) {
          if (!target.voiceId)
            return { ok: false, code: 'unavailable' } as const
          const response = await allTalk({
            text: input, voice: target.voiceId, language: config.value.preferences?.language,
          }, job.controller.signal)
          return job.cancelled ? { ok: false, code: 'cancelled' } as const : response
        }
        if (supportsStageSpeech(target.providerId)) {
          if (localOnly)
            return { ok: false, code: 'local-only' } as const
          const response = await remoteSpeech?.(target, input, job.controller.signal)
          if (job.cancelled)
            return { ok: false, code: 'cancelled' } as const
          return response ?? { ok: false, code: 'unavailable' } as const
        }
        if (target.providerId !== engine.id)
          return { ok: false, code: 'unavailable' } as const
      }
      job.synthesizing = true
      const [first, ...remaining] = progressive ? splitReply(input) : [input, ...(next?.chunks ?? [])]
      const { audio } = await service.synthesize({ text: first, voiceId: target?.voiceId })
      if (job.cancelled)
        return { ok: false, code: 'cancelled' }
      if (disposed || audio.byteLength > 32 * 1024 * 1024)
        return { ok: false, code: 'unavailable' }
      if (next)
        prepared = { token: randomUUID(), voiceKey }
      if (remaining.length)
        continuation = { token: randomUUID(), chunks: remaining, voiceKey }
      return { ok: true, audio, ...(prepared && { playbackToken: prepared.token }), ...(continuation && { continuation: continuation.token }) }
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
      if (pending || prepared || continuation?.token !== token)
        return { ok: false, code: 'unavailable' }
      const next = continuation
      const [text, ...chunks] = next.chunks
      return speak(text, true, false, { chunks, voiceKey: next.voiceKey })
    },
    async authorizePlayback(token: string) {
      const current = prepared
      if (!current || current.token !== token)
        return false
      const config = await readProduct().catch(() => undefined)
      if (prepared !== current)
        return false
      prepared = undefined
      const allowed = config?.status === 'ok' && readVoiceEnabledConfig(config.value.voice) && voiceConfigKey(config.value) === current.voiceKey
      if (!allowed)
        continuation = undefined
      return allowed
    },
    cancel,
    async cancelAndWait() {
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
