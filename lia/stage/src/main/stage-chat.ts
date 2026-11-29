import type { LiaProductConfigRead } from '@lia/core/product/config'

import type { TransportSnapshot } from '../../../core/src/transports/contracts.ts'
import type { LiaMemoryResult } from '../../../core/src/memory/contracts.ts'
import type { LiaSelectedMemory } from '../../../core/src/memory/store.ts'
import type { StageMemorySelection } from '../shared/chat-ipc.ts'
import type { CognitiveTurn } from './stage-cognition.ts'
import type { createStageHistory } from './stage-history.ts'

import { createHash } from 'node:crypto'

import { brainRequirementForChatTurn, createProductionBrainAutomaticPolicy, createProductionBrainCatalog, decideBrainRouteFromProductState } from '@lia/core'

import { credentialForDestination } from '../../../core/src/credentials/destination.ts'
import { LIA_MEMORY_LIMITS } from '../../../core/src/memory/contracts.ts'
import { findLiaAiProviderByStageProviderId, ProviderError, ProviderRegistry, ProviderRuntime } from '../../../core/src/providers/index.ts'
import { maxStageImageBytes } from '../shared/chat-image.ts'
import { chatWithLocalClock } from './stage-clock-tool.ts'
import { composeStageContext, decideStageTurn, defaultPersonality } from './stage-cognition.ts'

interface StageChatDependencies {
  fetch?: typeof globalThis.fetch
  storage?: ReturnType<typeof createStageHistory>
  recallMemory?: (query: string) => Promise<LiaMemoryResult<string>>
  recallSelectedMemory?: (selection: StageMemorySelection) => Promise<LiaMemoryResult<LiaSelectedMemory>>
  readCredential?: (providerId: string) => string | undefined
  readPersona?: (id: string) => Promise<string | undefined>
  readProduct: () => Promise<LiaProductConfigRead>
  readTransports: () => Promise<TransportSnapshot>
}

export type StageChatResult
  = | { ok: true, text: string, historyUnavailable?: true, localVoiceOnly?: true }
    | { ok: false, code: 'capability-suggested' | 'confirmation-required', capability: 'local-clock' }
    | { ok: false, code: 'invalid' | 'image-invalid' | 'image-unavailable' | 'configuration' | 'persona-unavailable' | 'memory-note-unavailable' | 'memory-note-local-only' | 'tool-unavailable' | 'unavailable' | 'cancelled' | 'busy' | 'credentials' | 'timeout' | 'rate-limit' }

const historyTurns = 6
const brainCatalog = createProductionBrainCatalog()
const automaticPolicy = createProductionBrainAutomaticPolicy()
const pngSignature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

function imageContent(input: unknown) {
  if (!(input instanceof Uint8Array) || input.byteLength < 8 || input.byteLength > maxStageImageBytes)
    return undefined
  const png = pngSignature.every((byte, index) => input[index] === byte)
  const jpeg = input[0] === 0xFF && input[1] === 0xD8 && input[2] === 0xFF
  if (!png && !jpeg)
    return undefined
  return `data:image/${png ? 'png' : 'jpeg'};base64,${Buffer.from(input).toString('base64')}`
}

function readMemorySelection(input: unknown): StageMemorySelection | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 3)
    return undefined
  if (!Object.hasOwn(input, 'id') || !Object.hasOwn(input, 'updatedAt') || !Object.hasOwn(input, 'conversationId'))
    return undefined
  const { id, updatedAt, conversationId } = input as Partial<StageMemorySelection>
  if (typeof id !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
    || typeof updatedAt !== 'string' || updatedAt.length > 40 || !Number.isFinite(Date.parse(updatedAt))
    || typeof conversationId !== 'string' || conversationId.length > 36 || !conversationId)
    return undefined
  return { id, updatedAt, conversationId }
}

export function createStageChat({ fetch, storage, recallMemory, recallSelectedMemory, readCredential, readPersona, readProduct, readTransports }: StageChatDependencies) {
  let history: { route: string, turns: CognitiveTurn[] } | undefined

  function unavailableConfiguration(): StageChatResult {
    history = undefined
    return { ok: false, code: 'configuration' }
  }

  async function resolveRoute(hasImage: boolean) {
    const product = await readProduct()
    const activeCard = product.status === 'ok' ? product.value.persona?.activeCardId : undefined
    const customCard = activeCard && activeCard !== 'lia' && activeCard !== 'lia-default' ? activeCard : undefined
    if (customCard && !/^card-[a-f0-9]{64}$/.test(customCard))
      return 'persona-unavailable'
    const preferred = product.status === 'ok' ? product.value.provider?.chat?.preferred : undefined
    if (!preferred?.modelId)
      return 'configuration'
    const { providerId, modelId } = preferred
    const definition = findLiaAiProviderByStageProviderId(providerId)
    if (!definition || definition.availability !== 'ready')
      return 'configuration'
    if (customCard && !definition.localOnly)
      return 'persona-unavailable'
    let requestModel = modelId
    if (hasImage && product.status === 'ok') {
      const decision = decideBrainRouteFromProductState({
        ...brainCatalog,
        snapshot: product.value,
        requirement: brainRequirementForChatTurn({ hasImageInput: true }),
        automaticPolicy,
      })
      const route = decision.status === 'automatic' && decision.selection.status === 'selected'
        ? decision.selection.route
        : decision.status === 'manual' && decision.readiness.status === 'ready' && decision.resolution.status === 'resolvedModel'
          ? decision.resolution
          : undefined
      if (!route || route.engine.id !== definition.engineId)
        return 'image-unavailable'
      requestModel = route.model.id
    }

    const transports = await readTransports()
    const records = transports.records.filter(record => record.providerId === providerId)
    const [record] = records
    if (records.length !== 1 || !record?.enabled || transports.tombstones.includes(record.id)
      || record.definitionId !== definition.definitionId || record.credentialRef.scope !== providerId
      || record.credentialRef.key !== 'apiKey'
      || record.protocol !== 'chat-completions' || !record.modelIds.includes(modelId))
      return 'configuration'

    const destination = new URL(record.baseUrl)
    if (definition.localOnly) {
      if (!['127.0.0.1', '[::1]'].includes(destination.hostname)
        || record.adapterOptions.localOnly !== true || record.adapterOptions.allowUnauthenticated !== true)
        return 'configuration'
    }
    else if (!definition.requiresApiKey || destination.protocol !== 'https:') {
      return 'configuration'
    }
    return { providerId, modelId, requestModel, definition, transportId: record.id, destination, customCard }
  }

  async function send(input: unknown, signal: AbortSignal, image?: unknown, intent?: unknown, confirmClock?: () => Promise<boolean>, selectedNote?: unknown): Promise<StageChatResult> {
    if (typeof input !== 'string' || input.length > 8_000 || !input.trim())
      return { ok: false, code: 'invalid' }
    const attachment = image === undefined ? undefined : imageContent(image)
    if (image !== undefined && !attachment)
      return { ok: false, code: 'image-invalid' }
    const selection = readMemorySelection(selectedNote)
    if (selectedNote !== undefined && !selection)
      return { ok: false, code: 'invalid' }
    const decision = decideStageTurn(intent)
    if (decision === 'invalid')
      return { ok: false, code: 'invalid' }
    let selectedNoteUnavailable = false
    try {
      signal.throwIfAborted()
      const initial = await resolveRoute(Boolean(attachment))
      if (typeof initial === 'string')
        return initial === 'configuration' ? unavailableConfiguration() : { ok: false, code: initial }
      const { providerId, modelId, requestModel, definition, destination, customCard } = initial
      if (selection && !definition.localOnly)
        return { ok: false, code: 'memory-note-local-only' }
      if (decision !== 'respond' && (!definition.localOnly || attachment))
        return { ok: false, code: 'tool-unavailable' }
      const sameRoute = async () => {
        const currentRoute = await resolveRoute(Boolean(attachment))
        return typeof currentRoute !== 'string' && currentRoute.transportId === initial.transportId
          && currentRoute.providerId === providerId && currentRoute.modelId === modelId
          && currentRoute.requestModel === requestModel && currentRoute.destination.href === destination.href
          && currentRoute.customCard === customCard
      }
      signal.throwIfAborted()
      if (decision === 'suggest')
        return { ok: false, code: 'capability-suggested', capability: 'local-clock' }
      if (decision === 'confirm') {
        if (!confirmClock)
          return { ok: false, code: 'confirmation-required', capability: 'local-clock' }
        if (!await confirmClock())
          return { ok: false, code: 'cancelled' }
        signal.throwIfAborted()
        const unchangedAfterConfirmation = await sameRoute()
        signal.throwIfAborted()
        if (!unchangedAfterConfirmation)
          return unavailableConfiguration()
      }
      const useClock = decision !== 'respond'
      const personality = customCard ? await readPersona?.(customCard) : defaultPersonality
      if (!personality)
        return { ok: false, code: 'persona-unavailable' }
      const scope = [providerId, modelId, destination.href]
      if (customCard)
        scope.push(customCard)
      const route = createHash('sha256').update(JSON.stringify(scope)).digest('hex')
      if (history?.route !== route) {
        const saved = await storage?.recall(route).catch(() => [])
        history = { route, turns: saved?.slice(-historyTurns) ?? [] }
      }
      const current = history
      const text = input.trim()
      const selected = selection ? await recallSelectedMemory?.(selection) : undefined
      const recalled = !selection && definition.localOnly
        ? await recallMemory?.(text.slice(0, LIA_MEMORY_LIMITS.query))
        : undefined
      signal.throwIfAborted()
      if (selection && !selected?.ok)
        return { ok: false, code: 'memory-note-unavailable' }
      // Preparation can yield while the Launcher edits the route. Ask the user to
      // retry a draft rather than silently sending it to another destination.
      const unchanged = await sameRoute()
      signal.throwIfAborted()
      if (!unchanged)
        return unavailableConfiguration()
      const credential = definition.localOnly ? undefined : credentialForDestination(readCredential?.(providerId), providerId, destination, 'chat')
      if (!definition.localOnly && !credential)
        return unavailableConfiguration()
      const context = selected?.ok ? selected.value.text : recalled?.ok ? recalled.value : ''
      const expiresAt = selected?.ok ? selected.value.expiresAt : undefined
      const fetchBeforeExpiry: typeof globalThis.fetch = (url, init) => {
        // The runtime can yield while preparing its request. Validate immediately before the network call.
        if (expiresAt !== undefined && expiresAt <= Date.now()) {
          selectedNoteUnavailable = true
          throw new ProviderError('configuration')
        }
        return (fetch ?? globalThis.fetch)(url, init)
      }

      const registry = new ProviderRegistry()
      registry.register({ id: providerId, protocol: 'chat-completions', credentialRequired: definition.requiresApiKey })
      const runtime = new ProviderRuntime(registry, {
        fetch: expiresAt === undefined ? fetch : fetchBeforeExpiry,
        resolveCredential: () => credential,
      })
      const config = { providerId, baseUrl: destination.href }
      const request: Parameters<typeof runtime.chat>[1] = {
        model: requestModel,
        messages: composeStageContext(personality, context, current.turns, text, attachment),
      }
      const response = useClock
        ? await chatWithLocalClock(runtime, config, request, signal, async () => {
          if (selection) {
            signal.throwIfAborted()
            const latest = await recallSelectedMemory?.(selection)
            selectedNoteUnavailable = !latest?.ok || latest.value.text !== context || latest.value.expiresAt !== expiresAt
          }
          return !selectedNoteUnavailable && await sameRoute()
        })
        : await runtime.chat(config, request, { signal })
      signal.throwIfAborted()
      if (credential && response.text.includes(credential))
        return { ok: false, code: 'unavailable' }
      if (!context && !attachment && !useClock)
        current.turns = [...current.turns, { user: text, assistant: response.text.slice(0, 8_000) }].slice(-historyTurns)
      const result = { ok: true as const, text: response.text, ...(selection ? { localVoiceOnly: true as const } : {}) }
      const turn = { route, user: text, assistant: response.text.slice(0, 8_000), reusable: !context && !useClock }
      if (storage && !attachment && (!credential || !text.includes(credential))) {
        try {
          await storage.append(turn)
        }
        catch {
          return { ...result, historyUnavailable: true }
        }
      }
      return result
    }
    catch (error) {
      if (signal.aborted)
        return { ok: false, code: 'cancelled' }
      if (selectedNoteUnavailable)
        return { ok: false, code: 'memory-note-unavailable' }
      if (error instanceof ProviderError) {
        if (error.code === 'configuration')
          return unavailableConfiguration()
        if (error.code === 'credentials' || error.code === 'timeout')
          return { ok: false, code: error.code }
        if (error.code === 'http' && error.status === 429)
          return { ok: false, code: 'rate-limit' }
      }
      return { ok: false, code: 'unavailable' }
    }
  }
  return Object.assign(send, { clearContext() { history = undefined } })
}
