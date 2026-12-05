import type { LiaMemoryReference } from '../../../core/src/memory/contracts.ts'

export type StageMemorySource = LiaMemoryReference & { mode: 'selected' | 'recalled' }

export interface StageMarkdownSource {
  kind: 'markdown'
  path: string
  lineStart: number
  lineEnd: number
}

export type StageContextSource = StageMarkdownSource | StageMemorySource

export interface StageMemorySelection {
  id: string
  updatedAt: string
  conversationId: string
}

export interface StageMarkdownSelection {
  kind: 'markdown'
  id: string
  conversationId: string
}

export type StageContextSelection = StageMemorySelection | StageMarkdownSelection

export interface StageClockChoice {
  proposalId: string
  choice: 'consult' | 'without-clock'
}

export type StageChatIntent = boolean | { capability: 'local-clock', mode: 'suggest' | 'request' } | StageClockChoice

export const stageChatSend = 'lia:stage:chat:send'
export const stageChatCancel = 'lia:stage:chat:cancel'
export const stageProjectSuggest = 'lia:stage:project:suggest'
export const stageProjectSuggestPlan = 'lia:stage:project:suggest-plan'
export const stageProjectCancelSuggestion = 'lia:stage:project:cancel-suggestion'
export const stageProjectSearchNotes = 'lia:stage:project:search-notes'
export const stageProjectCancelSearch = 'lia:stage:project:cancel-search'
export const stageProjectSuggestQuery = 'lia:stage:project:suggest-query'
export const stageProjectCancelQuery = 'lia:stage:project:cancel-query'
export const stagePendingProjects = 'lia:stage:project:pending'
export const stagePendingProjectsRequested = 'lia:stage:project:pending-requested'
export interface StagePendingProject {
  name: string
  ordinal?: number
  conversationId: string
  current: boolean
}
export const maxProjectSuggestionChars = 500
export const stageChatDismissClock = 'lia:stage:chat:dismiss-clock'
export const stageChatSpeak = 'lia:stage:chat:speak'
export const stageChatStopSpeech = 'lia:stage:chat:stop-speech'
export const stageChatAuthorizePlayback = 'lia:stage:chat:authorize-playback'
export const stageVoiceAutoPlay = 'lia:stage:voice:autoplay'
export const stageHistoryGet = 'lia:stage:history:get'
export const stageHistoryDraft = 'lia:stage:history:draft'
export const stageHistoryChange = 'lia:stage:history:change'
export const stageHistoryExport = 'lia:stage:history:export'
export const stageHistoryImport = 'lia:stage:history:import'
export const stageHistoryRemoveMessage = 'lia:stage:history:remove-message'
export const stageConversationChange = 'lia:stage:conversation:change'
export const stagePersonaChange = 'lia:stage:persona:change'
export const stagePersonaGet = 'lia:stage:persona:get'
export const stageTranscribe = 'lia:stage:transcribe'
export const stageTranscriptionCancel = 'lia:stage:transcription:cancel'
export const stageMicrophoneArm = 'lia:stage:microphone:arm'
export const stageExpressionGet = 'lia:stage:expression:get'
export const stageExpressionSet = 'lia:stage:expression:set'
export const stageExpressionChanged = 'lia:stage:expression:changed'
export const stageImageInspect = 'lia:stage:image:inspect'
export const stageImageCopy = 'lia:stage:image:copy'
export const stageImageCopyCancel = 'lia:stage:image:copy-cancel'
export const stageImageAudit = 'lia:stage:image:audit'
export const stageMemoryExport = 'lia:stage:memory:export'
export const stageMarkdown = 'lia:stage:memory:markdown'
export const stageMemoryGet = 'lia:stage:memory:get'
export const stageMemoryMutate = 'lia:stage:memory:mutate'
export const stageMemoryOrphans = 'lia:stage:memory:orphans'
export const stageMemoryRemoveOrphan = 'lia:stage:memory:remove-orphan'
export const stagePresenceOpen = 'lia:stage:presence:open'
export const stagePresenceReplace = 'lia:stage:presence:replace'
export const stagePresenceAvatarChanged = 'lia:stage:presence:avatar-changed'
export const stagePresenceReadPackagedAvatar = 'lia:stage:presence:read-packaged-avatar'
export const stagePresenceClose = 'lia:stage:presence:close'
export const stagePresenceClosed = 'lia:stage:presence:closed'
export const stagePresenceRead = 'lia:stage:presence:read'
export const stagePresenceReturnToChat = 'lia:stage:presence:return-to-chat'
export const stagePresenceOpenProjects = 'lia:stage:presence:open-projects'
export const stagePresenceVisibility = 'lia:stage:presence:visibility'
export const stagePresenceRendered = 'lia:stage:presence:rendered'
export const stageLanguageGet = 'lia:stage:language:get'
export const stagePresenceCommand = 'lia:stage:presence:command'
export const stagePresenceDisplays = 'lia:stage:presence:displays'

export function isPresenceAvatarBytes(input: unknown): input is Uint8Array {
  return input instanceof Uint8Array
    && input.byteLength >= 20
    && input.byteLength <= 64 * 1024 * 1024
    && input.buffer instanceof ArrayBuffer
    && input.byteOffset === 0
    && input.buffer.byteLength === input.byteLength
}

export const stageHubSkillRun = 'lia:stage:hub:skill-run'
export const stageHubSkillStart = 'lia:stage:hub:skill-start'
export const stageHubSkillResume = 'lia:stage:hub:skill-resume'
export const stageHubSkillDiscard = 'lia:stage:hub:skill-discard'
export const stageHubSkillStatus = 'lia:stage:hub:skill-status'
export const stageHubSkillCancel = 'lia:stage:hub:skill-cancel'
export const stageHubSkillAudit = 'lia:stage:hub:skill-audit'
export const stageHubContextRead = 'lia:stage:hub:context-read'
export const stageHubContextCancel = 'lia:stage:hub:context-cancel'
export const stageHubCatalogGet = 'lia:stage:hub-catalog:get'
