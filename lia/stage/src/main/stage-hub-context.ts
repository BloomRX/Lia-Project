import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'

import { invokeLocalHub } from './stage-hub-process.ts'

export const stageHubContextMaxBytes = 65_536
const digestPattern = /^[a-f0-9]{64}$/
const skillIdPattern = /^urn:lia:cap:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

interface HubContextRequest {
  lock: string
  packagePath: string
  member: string
  maxBytes: number
  revocations?: string
}

export interface StageHubContext {
  skillId: string
  revision: number
  treeSha256: string
  path: string
  sha256: string
  bytes: number
  text: string
}

type HubContextResult
  = | { ok: true, value: StageHubContext }
    | { ok: false, code: 'unavailable' | 'invalid' | 'cancelled' | 'refused' }

export function isStageHubContextMember(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 256 || /[\\:*?<>|"]/.test(value)
    || Array.from(value).some(character => character.charCodeAt(0) < 32))
    return false
  const parts = value.split('/')
  return value === 'SKILL.md' || (parts.length > 1 && parts[0] === 'references'
    && parts.every(part => part && part !== '.' && part !== '..')
    && /\.(md|txt)$/i.test(parts.at(-1) ?? ''))
}

function isLocalFilePath(value: unknown, extension: RegExp): value is string {
  return typeof value === 'string' && isAbsolute(value) && !/[\r\n\0]/.test(value) && extension.test(value)
    && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(value))
}

function parseContext(output: Buffer, request: HubContextRequest): StageHubContext | undefined {
  // A read of the budget in ASCII control characters can use six JSON bytes per UTF-8 byte.
  if (output.length > request.maxBytes * 6 + 2048)
    return
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(output))
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return
  const { skillId, revision, treeSha256, path, sha256, bytes, text } = value as Record<string, unknown>
  if (typeof skillId !== 'string' || !skillIdPattern.test(skillId)
    || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
    || typeof treeSha256 !== 'string' || !digestPattern.test(treeSha256)
    || path !== request.member || typeof sha256 !== 'string' || !digestPattern.test(sha256)
    || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > request.maxBytes
    || typeof text !== 'string' || Buffer.byteLength(text) !== bytes
    || createHash('sha256').update(text, 'utf8').digest('hex') !== sha256)
    return
  return { skillId, revision, treeSha256, path, sha256, bytes, text }
}

export function createStageHubContextReader(executable = process.env.LIA_AGENTHUB_CLI, invoke = invokeLocalHub) {
  const available = isLocalFilePath(executable, process.platform === 'win32' ? /\.exe$/i : /./)

  async function read(request: HubContextRequest, signal?: AbortSignal): Promise<HubContextResult> {
    if (signal?.aborted)
      return { ok: false, code: 'cancelled' }
    if (!available)
      return { ok: false, code: 'unavailable' }
    if (!isStageHubContextMember(request.member) || !Number.isSafeInteger(request.maxBytes)
      || request.maxBytes < 0 || request.maxBytes > stageHubContextMaxBytes
      || !isLocalFilePath(request.lock, /\.json$/i) || !isLocalFilePath(request.packagePath, /\.lia-capability$/i)
      || (request.revocations !== undefined && !isLocalFilePath(request.revocations, /\.json$/i)))
      return { ok: false, code: 'invalid' }

    const args = ['skill', 'read-context', request.lock, request.packagePath, '--member', request.member, '--max-bytes', String(request.maxBytes)]
    if (request.revocations)
      args.push('--revocations', request.revocations)
    try {
      const result = await invoke(executable, args, undefined, signal)
      if (signal?.aborted)
        return { ok: false, code: 'cancelled' }
      if (result?.exitCode === 0) {
        const value = parseContext(result.output, request)
        if (value)
          return { ok: true, value }
      }
      else if (result?.exitCode === 1) {
        return { ok: false, code: 'refused' }
      }
    }
    catch { /* Ignore raw child errors and output. */ }
    return { ok: false, code: 'unavailable' }
  }

  return { available, read }
}
