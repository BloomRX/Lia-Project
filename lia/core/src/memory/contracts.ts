export const LIA_MEMORY_LIMITS = { entries: 100, text: 500, query: 4000, context: 2000, retrieved: 4, archivedSteps: 50, upcomingSteps: 5 } as const
export const LIA_MEMORY_KINDS = ['episodic', 'semantic', 'procedural', 'autobiographical', 'project', 'user'] as const
export const LIA_MEMORY_CLASSIFICATIONS = ['fact', 'inference', 'hypothesis'] as const
export type LiaMemoryKind = typeof LIA_MEMORY_KINDS[number]
export type LiaMemoryClassification = typeof LIA_MEMORY_CLASSIFICATIONS[number]
export interface LiaMemoryMetadataInput {
  kind: LiaMemoryKind
  classification: LiaMemoryClassification
  expiresAt?: string | null
}
export interface LiaMemoryMetadata {
  kind: LiaMemoryKind
  classification: LiaMemoryClassification
  provenance: 'user'
  createdAt: string
  expiresAt?: string
}
export type LiaMemoryScope
  = | { kind: 'global' }
    | { kind: 'project', projectId: string }
    | { kind: 'conversation', conversationId: string, projectId?: string }
export type LiaMemoryContext = { projectId?: string, conversationId?: string }
export interface LiaProjectSearchRecord { at: string, query: string, hits: number, limited: boolean }
export interface LiaProjectStepCompletion { at: string, result?: string }
export interface LiaArchivedProjectStep {
  id: string
  text: string
  completion: LiaProjectStepCompletion
  lastSearch?: LiaProjectSearchRecord
}
export interface LiaMemoryEntry {
  id: string
  text: string
  updatedAt: string
  metadata?: LiaMemoryMetadata
  scope?: LiaMemoryScope
  projectResume?: true
  nextStep?: string
  lastSearch?: LiaProjectSearchRecord
  completion?: LiaProjectStepCompletion
  archivedSteps?: LiaArchivedProjectStep[]
  upcomingSteps?: string[]
}
export interface LiaMemoryReference {
  kind: 'note' | 'project-resume'
  id: string
  updatedAt: string
  scope: LiaMemoryScope['kind']
}
export interface LiaMemoryRead {
  text: string
  references: LiaMemoryReference[]
}
export interface LiaMemoryState { schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, enabled: boolean, entries: LiaMemoryEntry[] }
export type LiaMemoryResult<T = LiaMemoryState> = { ok: true, value: T } | { ok: false, code: 'invalid' | 'unavailable' | 'limit' | 'missing' }
export type LiaMemoryMutation
  = | { action: 'enable', enabled: boolean }
    | { action: 'save', id?: string, text: string, metadata?: LiaMemoryMetadataInput }
    | { action: 'save-project-resume', text: string, nextStep?: string | null, upcomingSteps?: string[], revision?: { id: string, updatedAt: string } }
    | { action: 'complete-project-step', id: string, updatedAt: string, result?: string }
    | { action: 'reopen-project-step', id: string, updatedAt: string }
    | { action: 'advance-project-step', id: string, updatedAt: string, nextStep: string }
    | { action: 'advance-planned-step', id: string, updatedAt: string }
    | { action: 'remove-archived-step', id: string, updatedAt: string, archivedId: string }
    | { action: 'remove', id: string, updatedAt?: string }
    | { action: 'clear', confirmed: true }
