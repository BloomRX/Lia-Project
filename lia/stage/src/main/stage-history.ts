import type { StageMemorySource } from '../shared/chat-ipc.ts'

import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile, rename, unlink, writeFile } from 'node:fs/promises'

import { LIA_MEMORY_LIMITS } from '../../../core/src/memory/contracts.ts'
import { maxConversations } from '../shared/conversation-refusal.ts'

const maxTurns = 24
const maxText = 8_000
// O começo da resposta fica em `assistant`, que volta ao modelo como contexto e que
// versões anteriores leem. O restante vai num campo que elas ignoram.
const maxReplyText = 32_000
const maxLegacyExport = 4 * 1024 * 1024
const initialId = 'initial'

interface Turn {
  route: string
  user: string
  assistant: string
  assistantRest?: string
  reusable: boolean
  contextSources?: StageMemorySource[]
}
interface Conversation {
  id: string
  enabled: boolean
  project?: { id: string, name: string }
  turns: Turn[]
  draft?: string
  openedAt?: number
}
interface History {
  version: 2
  activeId: string
  conversations: Conversation[]
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function legacyTurns(input: unknown, limit: number): Turn[] {
  if (typeof input !== 'string' || Buffer.byteLength(input) > maxLegacyExport)
    throw new Error('history-import')
  const payload: unknown = JSON.parse(input)
  if (!object(payload) || payload.format !== 'chat-sessions-index:v1' || !object(payload.sessions))
    throw new Error('history-import')
  let latest: { updatedAt: number, messages: unknown[] } | undefined
  for (const record of Object.values(payload.sessions)) {
    if (!object(record) || !object(record.meta) || typeof record.meta.updatedAt !== 'number'
      || !Number.isFinite(record.meta.updatedAt) || !Array.isArray(record.messages))
      continue
    if (!latest || record.meta.updatedAt > latest.updatedAt)
      latest = { updatedAt: record.meta.updatedAt, messages: record.messages }
  }
  const turns: Turn[] = []
  const messages = latest?.messages ?? []
  for (let i = messages.length - 1; i > 0 && turns.length < limit; i--) {
    const assistant = messages[i]
    const user = messages[i - 1]
    if (!object(assistant) || assistant.role !== 'assistant' || typeof assistant.content !== 'string' || !assistant.content.trim()
      || !object(user) || user.role !== 'user' || typeof user.content !== 'string' || !user.content.trim())
      continue
    turns.unshift({ route: '0'.repeat(64), user: user.content.slice(0, maxText), assistant: assistant.content.slice(0, maxText), reusable: false })
    i--
  }
  return turns
}

function validTurn(value: unknown): value is Turn {
  return !!value && typeof value === 'object' && 'route' in value && typeof value.route === 'string'
    && /^[a-f0-9]{64}$/.test(value.route) && 'reusable' in value && typeof value.reusable === 'boolean'
    && 'user' in value && typeof value.user === 'string' && value.user.length <= maxText
    && 'assistant' in value && typeof value.assistant === 'string' && value.assistant.length <= maxText
    && (!('assistantRest' in value) || (typeof value.assistantRest === 'string' && value.assistantRest.length <= maxReplyText - maxText))
}

function storedSources(input: unknown): StageMemorySource[] | undefined {
  if (!Array.isArray(input) || !input.length || input.length > LIA_MEMORY_LIMITS.retrieved)
    return undefined
  const sources: StageMemorySource[] = []
  for (const value of input) {
    if (!object(value) || Object.keys(value).length !== 5)
      return undefined
    const { id, updatedAt, kind, mode, scope } = value
    if (typeof id !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
      || typeof updatedAt !== 'string' || updatedAt.length > 40 || !Number.isFinite(Date.parse(updatedAt))
      || (kind !== 'note' && kind !== 'project-resume') || (mode !== 'selected' && mode !== 'recalled')
      || (scope !== 'global' && scope !== 'project' && scope !== 'conversation')
      || (kind === 'project-resume' && (scope !== 'project' || mode !== 'selected')))
      return undefined
    sources.push({ id, updatedAt, kind, mode, scope })
  }
  return sources
}

export function isStageDraftText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= maxText && Boolean(value.trim())
}

export function createStageHistory(path: string) {
  function conversation(id: string): Conversation {
    return { id, enabled: false, turns: [] }
  }

  function validProject(value: unknown) {
    return object(value) && typeof value.id === 'string'
      && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.id)
      && validProjectName(value.name)
  }

  function validProjectName(value: unknown): value is string {
    return typeof value === 'string' && Boolean(value.trim()) && value.length <= 60
      && !/[\r\n\t]/.test(value)
  }

  function validConversation(value: unknown): value is Conversation {
    return object(value) && typeof value.id === 'string'
      && (value.id === initialId || /^[a-f0-9-]{36}$/.test(value.id))
      && (value.project === undefined || validProject(value.project))
      && typeof value.enabled === 'boolean' && Array.isArray(value.turns)
      && value.turns.length <= maxTurns && value.turns.every(validTurn)
      && (value.enabled || value.turns.length === 0)
      && (value.draft === undefined || isStageDraftText(value.draft))
      && (value.openedAt === undefined || (typeof value.openedAt === 'number' && Number.isSafeInteger(value.openedAt) && value.openedAt >= 0))
  }

  async function read(): Promise<History> {
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT')
        return undefined
      throw error
    })
    if (!stat)
      return { version: 2, activeId: initialId, conversations: [conversation(initialId)] }
    if (!stat.isFile() || stat.size > maxConversations * 6_000_000)
      throw new Error('history-storage')
    const state: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!object(state))
      throw new Error('history-storage')
    if (state.version === 1) {
      const previous = { id: initialId, enabled: state.enabled, turns: state.turns }
      if (validConversation(previous))
        return { version: 2, activeId: initialId, conversations: [previous] }
    }
    const conversations: unknown[] = Array.isArray(state.conversations) ? state.conversations : []
    const { activeId } = state
    if (state.version !== 2 || typeof activeId !== 'string'
      || conversations.length > maxConversations || !conversations.every(validConversation)
      || new Set(conversations.map(item => item.id)).size !== conversations.length
      || !conversations.some(item => item.id === activeId))
      throw new Error('history-storage')
    // Uma versão anterior apaga só o começo; a sobra não pode reaparecer.
    for (const turn of conversations.flatMap(item => item.turns)) {
      if (!turn.assistant)
        delete turn.assistantRest
    }
    return { version: 2, activeId, conversations }
  }
  function current(state: History): Conversation {
    return state.conversations.find(item => item.id === state.activeId)!
  }
  function revisionOf({ id, enabled, project, turns }: Conversation): string {
    return createHash('sha256').update(JSON.stringify({ id, enabled, project, turns })).digest('hex')
  }
  function view(state: History) {
    const { enabled, turns, draft } = current(state)
    return {
      enabled,
      hasDraft: draft !== undefined,
      revision: revisionOf(current(state)),
      turns: turns.map(({ user, assistant, assistantRest = '', contextSources }) => {
        const sources = assistant && storedSources(contextSources)
        return { user, assistant: assistant + assistantRest, ...(sources ? { contextSources: sources } : {}) }
      }),
      activeId: state.activeId,
      projectName: current(state).project?.name,
      conversations: state.conversations.map(({ id, turns, project }) => ({
        ...(project ? { projectName: project.name } : {}),
        id,
        title: turns.find(turn => turn.user.trim())?.user.trim().slice(0, 50) ?? '',
      })),
    }
  }
  async function write(state: History) {
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
      await rename(temporary, path)
    }
    finally {
      await unlink(temporary).catch(() => {})
    }
  }
  return {
    async get() {
      return view(await read())
    },
    async readDraft(id: string) {
      const state = await read()
      return id === state.activeId ? current(state).draft : undefined
    },
    async updateDraft(id: string, draft: string | null) {
      if (draft !== null && !isStageDraftText(draft))
        return false
      const state = await read()
      if (id !== state.activeId)
        return false
      const active = current(state)
      if (active.draft !== (draft ?? undefined)) {
        if (draft === null)
          delete active.draft
        else
          active.draft = draft
        await write(state)
      }
      return true
    },
    async memoryContext() {
      const state = await read()
      return { conversationId: state.activeId, projectId: current(state).project?.id }
    },
    async memoryContexts() {
      const state = await read()
      return state.conversations.map(({ id, project }) => ({ conversationId: id, projectId: project?.id }))
    },
    /** Só o texto guardado da conversa pedida: sem conexão, rascunho ou identificadores. */
    async savedMessages(id: string) {
      const state = await read()
      if (id !== state.activeId)
        return undefined
      return current(state).turns.flatMap(({ user, assistant, assistantRest = '' }) => [
        ...(user ? [{ speaker: 'user' as const, text: user }] : []),
        ...(assistant ? [{ speaker: 'assistant' as const, text: assistant + assistantRest }] : []),
      ])
    },
    async projectConversations() {
      const state = await read()
      const targets = new Map<string, { name: string, conversationId: string, current: boolean, openedAt: number }>()
      for (const item of state.conversations) {
        if (!item.project)
          continue
        const existing = targets.get(item.project.id)
        const current = item.id === state.activeId
        const openedAt = item.openedAt ?? 0
        if (current || (!existing?.current && (!existing || openedAt >= existing.openedAt)))
          targets.set(item.project.id, { name: item.project.name, conversationId: item.id, current, openedAt })
      }
      return Array.from(targets, ([projectId, { name, conversationId, current }]) => ({ projectId, name, conversationId, current }))
    },
    async changeConversation(action: 'create' | 'create-project' | 'select' | 'delete', id?: string) {
      const state = await read()
      if (action === 'create' || action === 'create-project') {
        const currentProject = current(state).project
        if (action === 'create-project' && !validProjectName(id))
          return undefined
        const project = action === 'create-project' ? { id: randomUUID(), name: id!.trim() } : currentProject
        if (state.conversations.length >= maxConversations)
          return undefined
        state.activeId = randomUUID()
        state.conversations.push({ ...conversation(state.activeId), ...(project ? { project } : {}) })
      }
      else if (action === 'delete') {
        state.conversations = state.conversations.filter(item => item.id !== state.activeId)
        if (!state.conversations.length)
          state.conversations.push(conversation(randomUUID()))
        state.activeId = state.conversations[0]!.id
      }
      else {
        if (!id || !state.conversations.some(item => item.id === id))
          return undefined
        state.activeId = id
      }
      const selected = current(state)
      if (selected.project)
        selected.openedAt = Math.max(Date.now(), ...state.conversations.filter(item => item.project?.id === selected.project?.id)
          .map(item => (item.openedAt ?? 0) + 1).filter(Number.isSafeInteger))
      await write(state)
      return view(state)
    },
    async setEnabled(enabled: boolean) {
      const state = await read()
      const active = current(state)
      if (active.enabled !== enabled) {
        active.enabled = enabled
        active.turns = []
        await write(state)
      }
    },
    async clear() {
      const state = await read()
      current(state).turns = []
      await write(state)
    },
    async removeMessage(id: string, revision: string, index: number, side: 'user' | 'assistant') {
      const state = await read()
      const active = current(state)
      if (active.id !== id || revisionOf(active) !== revision || !Number.isSafeInteger(index) || index < 0)
        return undefined
      const turn = active.turns[index]
      if (!turn || (side !== 'user' && side !== 'assistant') || !turn[side])
        return undefined
      turn[side] = ''
      turn.reusable = false
      if (side === 'assistant') {
        delete turn.assistantRest
        delete turn.contextSources
      }
      if (!turn.user && !turn.assistant)
        active.turns.splice(index, 1)
      await write(state)
      return view(state)
    },
    async importLegacy(input: unknown) {
      const state = await read()
      const active = current(state)
      const room = maxTurns - active.turns.length
      if (!active.enabled || room <= 0)
        return []
      const imported = legacyTurns(input, maxTurns).filter(turn =>
        !active.turns.some(previous => !previous.reusable && previous.user === turn.user && previous.assistant === turn.assistant))
        .slice(-room)
      if (imported.length > 0) {
        active.turns = [...imported, ...active.turns]
        await write(state)
      }
      return imported.map(({ user, assistant }) => ({ user, assistant }))
    },
    async recall(route: string) {
      return current(await read()).turns.filter(turn => turn.route === route && turn.reusable)
        .map(({ user, assistant }) => ({ user, assistant }))
    },
    async append(turn: Turn) {
      const state = await read()
      const active = current(state)
      const { route, user, reusable } = turn
      const assistant = turn.assistant.slice(0, maxText)
      const assistantRest = turn.assistant.slice(maxText, maxReplyText)
      const stored: Turn = { route, user, assistant, reusable, ...(assistantRest ? { assistantRest } : {}) }
      if (active.enabled && validTurn(stored)) {
        const sources = assistant && storedSources(turn.contextSources)
        active.turns = [...active.turns, { ...stored, ...(sources ? { contextSources: sources } : {}) }].slice(-maxTurns)
        await write(state)
      }
    },
  }
}
