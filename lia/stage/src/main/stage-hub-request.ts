import type { Stats } from 'node:fs'

import { randomUUID } from 'node:crypto'
import { lstat, open, rename, unlink } from 'node:fs/promises'

const maxRecordBytes = 128
const requestPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function storageError() {
  return new Error('hub-request-storage')
}

function sameFile(before: Stats, after: Stats) {
  return after.isFile() && after.nlink === 1 && before.dev === after.dev && before.ino === after.ino
    && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs
}

function decodeRequest(buffer: Buffer) {
  const entry: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry) || Object.keys(entry).length !== 2
    || !('version' in entry) || entry.version !== 1 || !('requestId' in entry)
    || typeof entry.requestId !== 'string' || !requestPattern.test(entry.requestId))
    throw storageError()
  return entry.requestId
}

/** Correlation only. The Main holds application state and all Hub credentials. */
export function createStageHubRequestStore(path: string) {
  let queued = Promise.resolve()

  async function read(): Promise<string | null> {
    try {
      const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT')
          return null
        throw error
      })
      if (!entry)
        return null
      if (!entry.isFile() || entry.nlink !== 1 || entry.size > maxRecordBytes)
        throw storageError()
      const handle = await open(path, 'r')
      try {
        if (!sameFile(entry, await handle.stat()))
          throw storageError()
        const buffer = Buffer.alloc(entry.size + 1)
        let offset = 0
        while (offset < buffer.length) {
          const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
          if (!bytesRead)
            break
          offset += bytesRead
        }
        if (offset !== entry.size || !sameFile(entry, await lstat(path)))
          throw storageError()
        return decodeRequest(buffer.subarray(0, offset))
      }
      finally {
        await handle.close()
      }
    }
    catch {
      throw storageError()
    }
  }

  function serialize(write: () => Promise<void>): Promise<void> {
    const next = queued.then(write)
    queued = next.catch(() => {})
    return next
  }

  function replace(expected: string | null, requestId: string): Promise<void> {
    return serialize(async () => {
      if (typeof requestId !== 'string' || !requestPattern.test(requestId) || await read() !== expected)
        throw storageError()
      const temporary = `${path}.${randomUUID()}.tmp`
      let created = false
      try {
        const handle = await open(temporary, 'wx', 0o600)
        created = true
        try {
          await handle.writeFile(JSON.stringify({ version: 1, requestId }))
          await handle.sync()
        }
        finally {
          await handle.close()
        }
        await rename(temporary, path)
      }
      catch {
        if (created)
          await unlink(temporary).catch(() => {})
        throw storageError()
      }
    })
  }

  function remove(expected: string): Promise<void> {
    return serialize(async () => {
      if (await read() !== expected)
        throw storageError()
      try { await unlink(path) }
      catch { throw storageError() }
    })
  }

  return { read, replace, remove }
}
