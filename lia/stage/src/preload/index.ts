import type { StageChatIntent, StageContextSelection, StageMemorySelection } from '../shared/chat-ipc.ts'
import type { ExpressionPhase } from '../shared/expression-phase.ts'

import type { LiaMemoryMutation } from '../../../core/src/memory/contracts.ts'
import type { LiaIntensityContextId, LiaPersonalityAttributes } from '../../../core/src/persona/default.ts'

import { contextBridge, ipcRenderer } from 'electron'

import { stageChatCancel, stageChatSend, stageChatSpeak, stageMarkdown, stageMemoryGet, stageMemoryMutate, stageMemoryOrphans, stageMemoryRemoveOrphan, stageMicrophoneArm, stagePresenceClose, stagePresenceCommand, stagePresenceOpen, stagePresenceRead, stagePresenceRendered, stageTranscribe, stageTranscriptionCancel } from '../shared/chat-ipc.ts'
import { stageConversationChange, stageHistoryChange, stageHistoryExport, stageHistoryGet, stageHistoryImport, stageHistoryRemoveMessage, stageLanguageGet, stagePresenceDisplays } from '../shared/chat-ipc.ts'
import { stageHistoryDraft } from '../shared/chat-ipc.ts'
import { stagePendingProjects, stagePendingProjectsRequested, stageProjectCancelQuery, stageProjectCancelSearch, stageProjectCancelSuggestion, stageProjectSearchNotes, stageProjectSuggest, stageProjectSuggestPlan, stageProjectSuggestQuery } from '../shared/chat-ipc.ts'
import { stageChatDismissClock } from '../shared/chat-ipc.ts'
import { stagePersonaChange, stagePersonaGet } from '../shared/chat-ipc.ts'
import { isPresenceAvatarBytes, stagePresenceAvatarChanged, stagePresenceClosed, stagePresenceOpenProjects, stagePresenceReadPackagedAvatar, stagePresenceReplace, stagePresenceReturnToChat, stagePresenceVisibility } from '../shared/chat-ipc.ts'
import { stageExpressionChanged, stageExpressionGet, stageExpressionSet, stageHubCatalogGet, stageHubSkillAudit, stageHubSkillCancel, stageHubSkillDiscard, stageHubSkillResume, stageHubSkillRun, stageHubSkillStart, stageHubSkillStatus, stageImageAudit, stageImageCopy, stageImageCopyCancel, stageImageInspect, stageMemoryExport } from '../shared/chat-ipc.ts'
import { stageChatAuthorizePlayback, stageChatStopSpeech, stageHubContextCancel, stageHubContextRead, stageVoiceAutoPlay } from '../shared/chat-ipc.ts'

import { isExpressionPhase } from '../shared/expression-phase.ts'

contextBridge.exposeInMainWorld('liaStageLanguage', {
  get: () => ipcRenderer.invoke(stageLanguageGet),
})

contextBridge.exposeInMainWorld('liaStageHub', {
  catalog: () => ipcRenderer.invoke(stageHubCatalogGet),
  readSkillContext: (member: string, maxBytes: number) => ipcRenderer.invoke(stageHubContextRead, member, maxBytes),
  cancelSkillContext: () => ipcRenderer.invoke(stageHubContextCancel),
  validateSkill: (text: string) => ipcRenderer.invoke(stageHubSkillRun, text),
  startSkill: () => ipcRenderer.invoke(stageHubSkillStart),
  resumeSkill: (text: string) => ipcRenderer.invoke(stageHubSkillResume, text),
  discardSkillReference: () => ipcRenderer.invoke(stageHubSkillDiscard),
  skillStatus: () => ipcRenderer.invoke(stageHubSkillStatus),
  cancelSkill: () => ipcRenderer.invoke(stageHubSkillCancel),
  skillAudit: () => ipcRenderer.invoke(stageHubSkillAudit),
})

contextBridge.exposeInMainWorld('liaStagePresence', {
  open: (bytes: Uint8Array) => isPresenceAvatarBytes(bytes) ? ipcRenderer.invoke(stagePresenceOpen, bytes) : Promise.resolve(false),
  replace: (bytes: Uint8Array) => isPresenceAvatarBytes(bytes) ? ipcRenderer.invoke(stagePresenceReplace, bytes) : Promise.resolve('failed'),
  readPackagedAvatar: (bytes: Uint8Array) => ipcRenderer.invoke(stagePresenceReadPackagedAvatar, bytes),
  close: () => ipcRenderer.invoke(stagePresenceClose),
  onClosed: (listener: () => void) => {
    const receive = () => listener()
    ipcRenderer.on(stagePresenceClosed, receive)
    return () => ipcRenderer.removeListener(stagePresenceClosed, receive)
  },
  command: (action: string | { monitor: number | null | 'all' }) => ipcRenderer.invoke(stagePresenceCommand, action),
  displays: () => ipcRenderer.invoke(stagePresenceDisplays),
  read: () => ipcRenderer.invoke(stagePresenceRead),
  returnToChat: () => ipcRenderer.invoke(stagePresenceReturnToChat),
  openProjects: () => ipcRenderer.invoke(stagePresenceOpenProjects),
  expression: () => ipcRenderer.invoke(stageExpressionGet),
  onExpression: (listener: (phase: ExpressionPhase) => void) => {
    const receive = (_event: unknown, phase: unknown) => {
      if (isExpressionPhase(phase))
        listener(phase)
    }
    ipcRenderer.on(stageExpressionChanged, receive)
    return () => ipcRenderer.removeListener(stageExpressionChanged, receive)
  },
  publishExpression: (phase: ExpressionPhase) => ipcRenderer.send(stageExpressionSet, phase),
  onVisibility: (listener: (visible: boolean) => void) => {
    const receive = (_event: unknown, visible: unknown) => {
      if (typeof visible === 'boolean')
        listener(visible)
    }
    ipcRenderer.on(stagePresenceVisibility, receive)
    return () => ipcRenderer.removeListener(stagePresenceVisibility, receive)
  },
  onAvatarChanged: (listener: (id: number, bytes: Uint8Array) => void) => {
    const receive = (_event: unknown, id: number, bytes: Uint8Array) => listener(id, bytes)
    ipcRenderer.on(stagePresenceAvatarChanged, receive)
    return () => ipcRenderer.removeListener(stagePresenceAvatarChanged, receive)
  },
  reportRender: (rendered: boolean, id?: number) => ipcRenderer.send(stagePresenceRendered, rendered, id),
})

contextBridge.exposeInMainWorld('liaStageImage', {
  inspect: (bytes: Uint8Array) => ipcRenderer.invoke(stageImageInspect, bytes),
  copy: (bytes: Uint8Array) => ipcRenderer.invoke(stageImageCopy, bytes),
  cancel: () => ipcRenderer.invoke(stageImageCopyCancel),
  audit: () => ipcRenderer.invoke(stageImageAudit),
})

contextBridge.exposeInMainWorld('liaStageMemory', {
  get: (conversationId?: string) => ipcRenderer.invoke(stageMemoryGet, conversationId),
  pendingProjects: () => ipcRenderer.invoke(stagePendingProjects),
  onPendingProjectsRequested: (listener: () => void) => {
    const receive = () => listener()
    ipcRenderer.on(stagePendingProjectsRequested, receive)
    return () => ipcRenderer.removeListener(stagePendingProjectsRequested, receive)
  },
  searchProjectNotes: (selection: StageMemorySelection, query: string) => ipcRenderer.invoke(stageProjectSearchNotes, selection, query),
  cancelProjectSearch: () => ipcRenderer.invoke(stageProjectCancelSearch),
  suggestProjectQuery: (selection: StageMemorySelection) => ipcRenderer.invoke(stageProjectSuggestQuery, selection),
  cancelProjectQuery: () => ipcRenderer.invoke(stageProjectCancelQuery),
  markdown: (action: 'status' | 'search' | 'connect' | 'disconnect' | 'review' | 'dismiss', query?: string, expectedConversation?: string) =>
    ipcRenderer.invoke(stageMarkdown, action, query, expectedConversation),
  exportNotes: () => ipcRenderer.invoke(stageMemoryExport),
  orphans: () => ipcRenderer.invoke(stageMemoryOrphans),
  removeOrphan: (id: string, updatedAt: string) => ipcRenderer.invoke(stageMemoryRemoveOrphan, id, updatedAt),
  mutate: (request: LiaMemoryMutation, scope: string | undefined, conversationId: string) =>
    ipcRenderer.invoke(stageMemoryMutate, request, scope, conversationId),
})

contextBridge.exposeInMainWorld('liaStageChat', {
  history: () => ipcRenderer.invoke(stageHistoryGet),
  suggestProjectStep: (selection: StageMemorySelection) => ipcRenderer.invoke(stageProjectSuggest, selection),
  suggestProjectPlan: (selection: StageMemorySelection) => ipcRenderer.invoke(stageProjectSuggestPlan, selection),
  cancelProjectSuggestion: () => ipcRenderer.invoke(stageProjectCancelSuggestion),
  readDraft: (id: string) => ipcRenderer.invoke(stageHistoryDraft, id),
  updateDraft: (id: string, text: string | null) => ipcRenderer.invoke(stageHistoryDraft, id, text),
  exportHistory: (id: string) => ipcRenderer.invoke(stageHistoryExport, id),
  removeSavedMessage: (id: string, revision: string, index: number, side: 'user' | 'assistant') =>
    ipcRenderer.invoke(stageHistoryRemoveMessage, id, revision, index, side),
  changePersona: (input: string | Uint8Array | null | { attributes: LiaPersonalityAttributes, contextId: LiaIntensityContextId }) =>
    ipcRenderer.invoke(stagePersonaChange, input),
  activePersona: () => ipcRenderer.invoke(stagePersonaGet),
  changeConversation: (action: 'create' | 'create-project' | 'select' | 'delete', id?: string) => ipcRenderer.invoke(stageConversationChange, action, id),
  importHistory: (file: string) => ipcRenderer.invoke(stageHistoryImport, file),
  changeHistory: (action: 'enable' | 'disable' | 'clear') => ipcRenderer.invoke(stageHistoryChange, action),
  send: (message: string, image?: Uint8Array, intent?: StageChatIntent, selection?: StageContextSelection) => ipcRenderer.invoke(stageChatSend, message, image, intent, selection),
  cancel: () => ipcRenderer.invoke(stageChatCancel),
  dismissClock: (id: string) => ipcRenderer.invoke(stageChatDismissClock, id),
  speak: (request?: true | string) => ipcRenderer.invoke(stageChatSpeak, request),
  authorizePlayback: (token: string) => ipcRenderer.invoke(stageChatAuthorizePlayback, token),
  stopSpeech: () => ipcRenderer.invoke(stageChatStopSpeech),
  autoPlay: (enabled?: boolean) => ipcRenderer.invoke(stageVoiceAutoPlay, enabled),
  transcribe: (bytes: Uint8Array, mimeType: string) => ipcRenderer.invoke(stageTranscribe, bytes, mimeType),
  cancelTranscription: () => ipcRenderer.invoke(stageTranscriptionCancel),
  armMicrophone: () => ipcRenderer.invoke(stageMicrophoneArm),
})
