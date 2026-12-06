import type { createStageHubContextReader, StageHubContext } from './stage-hub-context.ts'

type ReadContext = ReturnType<typeof createStageHubContextReader>['read']
type Source = Pick<Parameters<ReadContext>[0], 'lock' | 'packagePath' | 'member'>
type Pin = Pick<StageHubContext, 'skillId' | 'revision' | 'treeSha256' | 'sha256' | 'bytes'>
export interface StageSkillTurn {
  prepare: (signal: AbortSignal) => Promise<{
    context: Pick<StageHubContext, 'skillId' | 'revision' | 'path' | 'text'>[]
    remaining: number
  }>
}
export const stageSkillTurnBudgetBytes = 8192
const maxSources = 8

type SkillContextCode = 'skill-context-unavailable' | 'skill-context-budget'
export class StageSkillContextError extends Error {
  readonly code: SkillContextCode

  constructor(code: SkillContextCode) {
    super(code)
    this.code = code
  }
}

export function createStageHubTurn(read: ReadContext, revocations: string | undefined, budget = stageSkillTurnBudgetBytes) {
  let scope: string | undefined
  let sources: { source: Source, pin: Pin }[] = []

  function clear() {
    scope = undefined
    sources = []
  }

  function select(conversation: string, source: Source, result: StageHubContext) {
    if (conversation !== scope) {
      clear()
      scope = conversation
    }
    const { skillId, revision, treeSha256, sha256, bytes } = result
    const remaining = budget - sources.reduce((sum, entry) => sum + entry.pin.bytes, 0)
    if (sources.some(entry => entry.pin.skillId === skillId && entry.source.member === source.member))
      return { status: 'duplicate', remaining }
    if (sources.length >= maxSources)
      return { status: 'count-limit', remaining }
    if (bytes > remaining)
      return { status: 'limit', remaining }
    sources.push({ source, pin: { skillId, revision, treeSha256, sha256, bytes } })
    return { status: 'selected', remaining: remaining - bytes }
  }

  function take(conversation: string): StageSkillTurn | undefined {
    if (scope !== conversation || !sources.length)
      return undefined
    // Claim before awaiting I/O. A second request cannot spend the same selection.
    const claimed = sources
    clear()
    return {
      async prepare(signal: AbortSignal) {
        let remaining = budget
        const context: { skillId: string, revision: number, path: string, text: string }[] = []
        for (const { source, pin } of claimed) {
          signal.throwIfAborted()
          if (pin.bytes > remaining)
            throw new StageSkillContextError('skill-context-budget')
          const result = await read({ ...source, revocations, maxBytes: remaining }, signal)
          signal.throwIfAborted()
          if (!result.ok || result.value.path !== source.member
            || result.value.skillId !== pin.skillId || result.value.revision !== pin.revision
            || result.value.treeSha256 !== pin.treeSha256 || result.value.sha256 !== pin.sha256
            || result.value.bytes !== pin.bytes || Buffer.byteLength(result.value.text) !== pin.bytes)
            throw new StageSkillContextError('skill-context-unavailable')
          remaining -= result.value.bytes
          const { skillId, revision, path, text } = result.value
          context.push({ skillId, revision, path, text })
        }
        return { context, remaining }
      },
    }
  }
  return { select, take, clear }
}
