import type { LiaArchivedProjectStep, LiaMemoryContext, LiaMemoryEntry, LiaMemoryMetadata, LiaMemoryMetadataInput, LiaMemoryMutation, LiaMemoryRead, LiaMemoryResult, LiaMemoryScope, LiaMemoryState, LiaProjectSearchRecord, LiaProjectStepCompletion } from './contracts.ts'

import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { buildMemoryContext, formatMemoryContext, memoryInContext, memoryIsCurrent, memoryIsUnreachable } from './context.ts'
import { LIA_MEMORY_CLASSIFICATIONS, LIA_MEMORY_KINDS, LIA_MEMORY_LIMITS } from './contracts.ts'
import { markdownLimits } from './markdown.ts'

const empty = (): LiaMemoryState => ({ schemaVersion: 1, enabled: false, entries: [] })
const fail = (code: 'invalid' | 'unavailable' | 'limit' | 'missing'): LiaMemoryResult<never> => ({ ok: false, code })
const queues = new Map<string, Promise<unknown>>()
const maxDocumentBytes = 400_000

export interface LiaSelectedMemory extends LiaMemoryRead {
  expiresAt?: number
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function validText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= LIA_MEMORY_LIMITS.text && !containsDisallowedControlCharacter(value)
}

function containsDisallowedControlCharacter(value: string): boolean {
  // Mesma intencao de [\u0000-\u0008\v\f\u000E-\u001F]: recusa caracteres de controle sem usar escapes \\u00XX na regex.
  for (let i = 0; i < value.length; i++) {
    const code = value.codePointAt(i)!
    if (code <= 0x08 || code === 0x0B || code === 0x0C || (code >= 0x0E && code <= 0x1F))
      return true
  }
  return false
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
}
function canonicalInstant(value: unknown): value is string {
  return typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value
}

function validSearchRecord(value: unknown): value is LiaProjectSearchRecord {
  return object(value) && Object.keys(value).length === 4 && canonicalInstant(value.at)
    && validText(value.query) && value.query.length <= markdownLimits.query
    && typeof value.hits === 'number' && Number.isInteger(value.hits) && value.hits >= 0 && value.hits <= markdownLimits.results
    && typeof value.limited === 'boolean'
}

function validCompletion(value: unknown): value is LiaProjectStepCompletion {
  return object(value) && canonicalInstant(value.at)
    && Object.keys(value).length === (value.result === undefined ? 1 : 2)
    && (value.result === undefined || validText(value.result))
}

function validArchivedSteps(value: unknown): value is LiaArchivedProjectStep[] {
  if (!Array.isArray(value) || !value.length || value.length > LIA_MEMORY_LIMITS.archivedSteps)
    return false
  return value.every(step => object(step) && validId(step.id) && validText(step.text) && validCompletion(step.completion)
    && Object.keys(step).every(key => ['id', 'text', 'completion', 'lastSearch'].includes(key))
    && (step.lastSearch === undefined || validSearchRecord(step.lastSearch)))
    && new Set(value.map(step => step.id)).size === value.length
}

function validUpcomingSteps(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= LIA_MEMORY_LIMITS.upcomingSteps
    && [...value].every(step => validText(step) && !/[\r\n]/.test(step))
}

function newRevision(previous: string, now: string) {
  const revision = new Date(Math.max(Date.parse(now), Date.parse(previous) + 1))
  return Number.isFinite(revision.getTime()) ? revision.toISOString() : now
}

function refreshMemoryVersion(state: LiaMemoryState) {
  // An older reader must never silently drop a saved project field on write.
  if (state.entries.some(entry => entry.upcomingSteps))
    state.schemaVersion = 8
  else if (state.entries.some(entry => entry.archivedSteps))
    state.schemaVersion = 7
  else if (state.entries.some(entry => entry.completion))
    state.schemaVersion = 6
  else if (state.entries.some(entry => entry.lastSearch))
    state.schemaVersion = 5
  else if (state.entries.some(entry => entry.nextStep !== undefined))
    state.schemaVersion = 4
  else if (state.entries.some(entry => entry.projectResume))
    state.schemaVersion = 3
  else if (state.schemaVersion >= 3)
    state.schemaVersion = 2
}

function validMetadataInput(value: unknown): value is LiaMemoryMetadataInput {
  return object(value) && LIA_MEMORY_KINDS.some(kind => kind === value.kind)
    && LIA_MEMORY_CLASSIFICATIONS.some(classification => classification === value.classification)
    && (value.expiresAt === undefined || value.expiresAt === null || canonicalInstant(value.expiresAt))
}

function parseMetadata(value: unknown): LiaMemoryMetadata {
  if (!object(value) || value.provenance !== 'user' || !canonicalInstant(value.createdAt) || !validMetadataInput(value)
    || value.expiresAt === null)
    throw new Error('invalid')
  const { kind, classification, createdAt, expiresAt } = value
  return { kind, classification, provenance: 'user', createdAt, ...(expiresAt === undefined ? {} : { expiresAt }) }
}

function validScope(value: unknown): value is LiaMemoryScope {
  if (!object(value))
    return false
  const keys = Object.keys(value)
  if (value.kind === 'global')
    return keys.length === 1
  if (value.kind === 'project')
    return keys.length === 2 && validId(value.projectId)
  return value.kind === 'conversation'
    && (value.conversationId === 'initial' || validId(value.conversationId))
    && (keys.length === 2 ? !Object.hasOwn(value, 'projectId') : keys.length === 3 && validId(value.projectId))
}

function parseState(value: unknown): LiaMemoryState {
  if (!object(value) || (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3
    && value.schemaVersion !== 4 && value.schemaVersion !== 5 && value.schemaVersion !== 6 && value.schemaVersion !== 7 && value.schemaVersion !== 8)
    || typeof value.enabled !== 'boolean' || !Array.isArray(value.entries) || value.entries.length > LIA_MEMORY_LIMITS.entries)
    throw new Error('invalid')
  const { schemaVersion } = value
  const points = new Set<string>()
  const entries = value.entries.map((entry): LiaMemoryEntry => {
    if (!object(entry) || !validId(entry.id) || !validText(entry.text) || typeof entry.updatedAt !== 'string' || entry.updatedAt.length > 40 || !Number.isFinite(Date.parse(entry.updatedAt)))
      throw new Error('invalid')
    const metadata = entry.metadata === undefined ? undefined : parseMetadata(entry.metadata)
    const scope = entry.scope
    if (scope !== undefined && (schemaVersion === 1 || !validScope(scope)))
      throw new Error('invalid')
    const { projectResume, nextStep, lastSearch, completion, archivedSteps, upcomingSteps } = entry
    if (projectResume !== undefined) {
      if (schemaVersion < 3 || projectResume !== true || scope?.kind !== 'project' || points.has(scope.projectId))
        throw new Error('invalid')
      points.add(scope.projectId)
    }
    if (nextStep !== undefined && (schemaVersion < 4 || !projectResume || !validText(nextStep)))
      throw new Error('invalid')
    if (lastSearch !== undefined && (schemaVersion < 5 || nextStep === undefined || !validSearchRecord(lastSearch)))
      throw new Error('invalid')
    if (completion !== undefined && (schemaVersion < 6 || nextStep === undefined || !validCompletion(completion)))
      throw new Error('invalid')
    if (archivedSteps !== undefined && (schemaVersion < 7 || !projectResume || !validArchivedSteps(archivedSteps)))
      throw new Error('invalid')
    if (upcomingSteps !== undefined && (schemaVersion < 8 || nextStep === undefined || !validUpcomingSteps(upcomingSteps) || !upcomingSteps.length))
      throw new Error('invalid')
    return { id: entry.id, text: entry.text, updatedAt: entry.updatedAt, ...(metadata ? { metadata } : {}),
      ...(scope ? { scope } : {}), ...(projectResume ? { projectResume } : {}), ...(nextStep === undefined ? {} : { nextStep }),
      ...(lastSearch === undefined ? {} : { lastSearch }), ...(completion === undefined ? {} : { completion }),
      ...(archivedSteps === undefined ? {} : { archivedSteps }), ...(upcomingSteps === undefined ? {} : { upcomingSteps }) }
  })
  if (new Set(entries.map(entry => entry.id)).size !== entries.length)
    throw new Error('invalid')
  return { schemaVersion, enabled: value.enabled, entries }
}

async function readDocument(path: string): Promise<LiaMemoryState | undefined> {
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxDocumentBytes)
      throw new Error('invalid')
    return parseState(JSON.parse(await readFile(path, 'utf8')))
  }
  catch (error) {
    if (object(error) && error.code === 'ENOENT')
      return undefined
    throw error
  }
}

/** One Main-owned instance, shared by every window. A failed write never replaces the old document. */
export function createLiaMemoryStore(params: { filePath: string }) {
  const { filePath } = params
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = (queues.get(filePath) ?? Promise.resolve()).then(run, run)
    queues.set(filePath, next)
    const cleanup = () => {
      if (queues.get(filePath) === next)
        queues.delete(filePath)
    }
    void next.then(cleanup, cleanup)
    return next
  }
  async function read(): Promise<LiaMemoryState> {
    return await readDocument(filePath) ?? empty()
  }
  const recallContext = (query: string, context: LiaMemoryContext = {}) => serial(async (): Promise<LiaMemoryResult<LiaMemoryRead>> => {
    if (typeof query !== 'string' || query.length > LIA_MEMORY_LIMITS.query)
      return fail('invalid')
    try {
      return { ok: true, value: buildMemoryContext(await read(), query, context) }
    }
    catch { return fail('unavailable') }
  })
  async function write(state: LiaMemoryState, publish = rename): Promise<boolean> {
    const document = JSON.stringify(state)
    if (Buffer.byteLength(document) > maxDocumentBytes)
      return false
    await mkdir(dirname(filePath), { recursive: true })
    const temp = `${filePath}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, document, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      await publish(temp, filePath)
      return true
    }
    finally {
      await unlink(temp).catch(() => {})
    }
  }
  return {
    importIfMissing: (source: string) => serial(async (): Promise<LiaMemoryResult<boolean>> => {
      try {
        const target = await lstat(filePath).catch((error: unknown) => {
          if (object(error) && error.code === 'ENOENT')
            return undefined
          throw error
        })
        if (target)
          return { ok: true, value: false }
        const state = await readDocument(source)
        if (!state)
          return { ok: true, value: false }
        // Publish the completed document only if the destination is still absent.
        return await write(state, link) ? { ok: true, value: true } : fail('limit')
      }
      catch (error) {
        if (object(error) && error.code === 'EEXIST')
          return { ok: true, value: false }
        return fail('unavailable')
      }
    }),
    get: (context?: LiaMemoryContext) => serial(async (): Promise<LiaMemoryResult> => {
      try {
        const state = await read()
        return { ok: true, value: context ? { ...state, entries: state.entries.filter(entry => memoryInContext(entry, context)) } : state }
      }
      catch { return fail('unavailable') }
    }),
    // `contexts` must list every conversation; an empty list classifies nothing.
    unreachable: (contexts: readonly LiaMemoryContext[]) => serial(async (): Promise<LiaMemoryResult> => {
      try {
        const state = await read()
        return { ok: true, value: { ...state, entries: state.entries.filter(entry => memoryIsUnreachable(entry, contexts)) } }
      }
      catch { return fail('unavailable') }
    }),
    removeUnreachable: (id: unknown, updatedAt: unknown, contexts: readonly LiaMemoryContext[]) => serial(async (): Promise<LiaMemoryResult> => {
      try {
        const state = await read()
        const entry = state.entries.find(note => note.id === id && note.updatedAt === updatedAt && memoryIsUnreachable(note, contexts))
        if (!entry)
          return fail('missing')
        state.entries = state.entries.filter(note => note !== entry)
        refreshMemoryVersion(state)
        if (!await write(state))
          return fail('limit')
        return { ok: true, value: { ...state, entries: state.entries.filter(note => memoryIsUnreachable(note, contexts)) } }
      }
      catch { return fail('unavailable') }
    }),
    mutate: (request: LiaMemoryMutation, context: LiaMemoryContext = {}, scope?: LiaMemoryScope) => serial(async (): Promise<LiaMemoryResult> => {
      try {
        if (!object(request) || Object.hasOwn(request, 'scope')
          || (scope !== undefined && (!validScope(scope) || !memoryInContext({ scope }, context))))
          return fail('invalid')
        const state = await read()
        if (request.action === 'enable' && typeof request.enabled === 'boolean') {
          state.enabled = request.enabled
        }
        else if ((request.action === 'save' || request.action === 'save-project-resume') && validText(request.text)) {
          const isResume = request.action === 'save-project-resume'
          const nextStep = isResume ? request.nextStep : undefined
          const proposedSteps = isResume ? request.upcomingSteps : undefined
          if (isResume && (scope !== undefined || !validId(context.projectId)
            || !Object.keys(request).every(key => ['action', 'text', 'revision', 'nextStep', 'upcomingSteps'].includes(key))
            || (nextStep !== undefined && nextStep !== null && !validText(nextStep))
            || (proposedSteps !== undefined && !validUpcomingSteps(proposedSteps))))
            return fail('invalid')
          if (!isResume && ['nextStep', 'lastSearch', 'completion', 'archivedSteps', 'upcomingSteps'].some(key => Object.hasOwn(request, key)))
            return fail('invalid')
          const id = isResume ? request.revision?.id : request.id
          if (id !== undefined && !validId(id))
            return fail('invalid')
          const existing = isResume
            ? state.entries.find(entry => entry.projectResume && entry.scope?.kind === 'project' && entry.scope.projectId === context.projectId)
            : state.entries.find(entry => entry.id === id)
          if (isResume && request.revision !== undefined) {
            if (!object(request.revision) || Object.keys(request.revision).length !== 2
              || !validId(id) || !canonicalInstant(request.revision.updatedAt))
              return fail('invalid')
            if (existing?.id !== id || existing.updatedAt !== request.revision.updatedAt)
              return fail('missing')
          }
          if ((isResume && request.revision === undefined && existing) || (id && (!existing || !memoryInContext(existing, context))))
            return fail('missing')
          if (existing?.projectResume && !isResume)
            return fail('invalid')
          const upcomingSteps = proposedSteps?.map(step => step.trim()) ?? existing?.upcomingSteps
          const currentStep = nextStep === undefined ? existing?.nextStep : nextStep?.trim()
          if (upcomingSteps?.length && !currentStep)
            return fail('invalid')
          const now = new Date().toISOString()
          let metadata = existing?.metadata
          if (request.action === 'save' && request.metadata !== undefined) {
            if (!validMetadataInput(request.metadata)
              || !Object.keys(request.metadata).every(key => ['kind', 'classification', 'expiresAt'].includes(key)))
              return fail('invalid')
            const { kind, classification } = request.metadata
            const expiresAt = request.metadata.expiresAt === undefined ? metadata?.expiresAt : request.metadata.expiresAt
            metadata = {
              kind, classification, provenance: 'user',
              createdAt: metadata?.createdAt ?? (existing ? new Date(existing.updatedAt).toISOString() : now),
              ...(expiresAt ? { expiresAt } : {}),
            }
          }
          if (existing) {
            if (nextStep !== undefined && nextStep?.trim() !== existing.nextStep) {
              if (existing.completion)
                return fail('invalid')
              delete existing.lastSearch
            }
            existing.text = request.text.trim()
            if (nextStep === null)
              delete existing.nextStep
            else if (nextStep !== undefined)
              existing.nextStep = nextStep.trim()
            if (upcomingSteps?.length)
              existing.upcomingSteps = upcomingSteps
            else
              delete existing.upcomingSteps
            // Preserve distinct revisions even when two edits share a clock tick.
            existing.updatedAt = newRevision(existing.updatedAt, now)
            if (metadata)
              existing.metadata = metadata
          }
          else {
            if (state.entries.length >= LIA_MEMORY_LIMITS.entries)
              return fail('limit')
            const entryScope: LiaMemoryScope | undefined = isResume ? { kind: 'project', projectId: context.projectId! } : scope
            if (state.schemaVersion === 1 && entryScope && entryScope.kind !== 'global')
              state.schemaVersion = 2
            state.entries.push({ id: randomUUID(), text: request.text.trim(), updatedAt: now, ...(metadata ? { metadata } : {}),
              ...(entryScope && entryScope.kind !== 'global' ? { scope: entryScope } : {}), ...(isResume ? { projectResume: true } : {}),
              ...(currentStep ? { nextStep: currentStep } : {}), ...(upcomingSteps?.length ? { upcomingSteps } : {}) })
          }
        }
        else if (request.action === 'complete-project-step' || request.action === 'reopen-project-step') {
          const complete = request.action === 'complete-project-step'
          const result = complete ? request.result : undefined
          if (scope !== undefined || !validId(context.projectId) || !validId(request.id) || !canonicalInstant(request.updatedAt)
            || !Object.keys(request).every(key => ['action', 'id', 'updatedAt'].includes(key) || (complete && key === 'result'))
            || (result !== undefined && !validText(result)))
            return fail('invalid')
          const point = state.entries.find(entry => entry.projectResume && entry.nextStep && entry.id === request.id
            && entry.updatedAt === request.updatedAt && memoryInContext(entry, context) && memoryIsCurrent(entry, Date.now()))
          if (!point || Boolean(point.completion) === complete)
            return fail('missing')
          const at = new Date().toISOString()
          if (complete)
            point.completion = { at, ...(result === undefined ? {} : { result: result.trim() }) }
          else
            delete point.completion
          point.updatedAt = newRevision(point.updatedAt, at)
        }
        else if (request.action === 'advance-project-step' || request.action === 'advance-planned-step' || request.action === 'remove-archived-step') {
          const field = request.action === 'advance-project-step' ? 'nextStep'
            : request.action === 'remove-archived-step' ? 'archivedId' : undefined
          if (scope !== undefined || !validId(context.projectId) || !validId(request.id) || !canonicalInstant(request.updatedAt)
            || !Object.keys(request).every(key => key === field || ['action', 'id', 'updatedAt'].includes(key))
            || (request.action === 'advance-project-step' && !validText(request.nextStep))
            || (request.action === 'remove-archived-step' && !validId(request.archivedId)))
            return fail('invalid')
          const point = state.entries.find(entry => entry.projectResume && entry.id === request.id
            && entry.updatedAt === request.updatedAt && memoryInContext(entry, context) && memoryIsCurrent(entry, Date.now()))
          if (!point)
            return fail('missing')
          if (request.action !== 'remove-archived-step') {
            const planned = request.action === 'advance-planned-step'
            const [first, ...remaining] = point.upcomingSteps ?? []
            const nextStep = planned ? first : request.nextStep.trim()
            if (!point.completion || !point.nextStep || !nextStep || (!planned && first !== undefined))
              return fail('missing')
            const archived = point.archivedSteps ?? []
            if (archived.length >= LIA_MEMORY_LIMITS.archivedSteps)
              return fail('limit')
            point.archivedSteps = [...archived, { id: randomUUID(), text: point.nextStep, completion: point.completion,
              ...(point.lastSearch ? { lastSearch: point.lastSearch } : {}) }]
            point.nextStep = nextStep
            if (remaining.length)
              point.upcomingSteps = remaining
            else
              delete point.upcomingSteps
            delete point.lastSearch
            delete point.completion
          }
          else {
            const archived = point.archivedSteps
            if (!archived?.some(step => step.id === request.archivedId))
              return fail('missing')
            const remaining = archived.filter(step => step.id !== request.archivedId)
            if (remaining.length)
              point.archivedSteps = remaining
            else
              delete point.archivedSteps
          }
          point.updatedAt = newRevision(point.updatedAt, new Date().toISOString())
        }
        else if (request.action === 'remove' && validId(request.id)) {
          const entry = state.entries.find(note => note.id === request.id && memoryInContext(note, context))
          if (!entry || (entry.projectResume && request.updatedAt !== entry.updatedAt))
            return fail('missing')
          state.entries = state.entries.filter(entry => entry.id !== request.id)
        }
        else if (request.action === 'clear' && request.confirmed === true) {
          state.entries = []
        }
        else {
          return fail('invalid')
        }
        refreshMemoryVersion(state)
        if (!await write(state))
          return fail('limit')
        return { ok: true, value: { ...state, entries: state.entries.filter(entry => memoryInContext(entry, context)) } }
      }
      catch { return fail('unavailable') }
    }),
    recordProjectSearch: (reference: { id: string, updatedAt: string }, record: LiaProjectSearchRecord, context: LiaMemoryContext,
      signal: AbortSignal): Promise<LiaMemoryResult<LiaProjectSearchRecord>> => serial(async () => {
      if (!validSearchRecord(record) || !validId(context.projectId))
        return fail('invalid')
      try {
        signal.throwIfAborted()
        const state = await read()
        const point = state.entries.find(entry => entry.projectResume && entry.nextStep && !entry.completion && entry.id === reference.id
          && entry.updatedAt === reference.updatedAt && memoryInContext(entry, context) && memoryIsCurrent(entry, Date.now()))
        if (!point)
          return fail('missing')
        point.lastSearch = record
        refreshMemoryVersion(state)
        const saved = await write(state, async (temp, target) => {
          signal.throwIfAborted()
          await rename(temp, target)
        })
        return saved ? { ok: true, value: record } : fail('limit')
      }
      catch { return fail('unavailable') }
    }),
    recallSelected: (id: unknown, updatedAt: unknown, context: LiaMemoryContext) => serial(async (): Promise<LiaMemoryResult<LiaSelectedMemory>> => {
      if (!validId(id) || typeof updatedAt !== 'string' || updatedAt.length > 40 || !Number.isFinite(Date.parse(updatedAt)))
        return fail('invalid')
      try {
        const state = await read()
        const entry = state.enabled ? state.entries.find(note => note.id === id && note.updatedAt === updatedAt
          && memoryInContext(note, context) && memoryIsCurrent(note, Date.now())) : undefined
        if (!entry)
          return fail('missing')
        const expiresAt = entry.metadata?.expiresAt
        return { ok: true, value: { ...formatMemoryContext([entry]), ...(expiresAt ? { expiresAt: Date.parse(expiresAt) } : {}) } }
      }
      catch { return fail('unavailable') }
    }),
    recallContext,
    async recall(query: string, context?: LiaMemoryContext): Promise<LiaMemoryResult<string>> {
      const result = await recallContext(query, context)
      return result.ok ? { ok: true, value: result.value.text } : result
    },
  }
}
