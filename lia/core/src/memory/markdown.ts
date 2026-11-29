import { createHash } from 'node:crypto'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, parse, relative, sep } from 'node:path'

export const markdownLimits = { entries: 4096, depth: 12, fileBytes: 400_000, totalBytes: 8_000_000, results: 12, excerpt: 240, query: 200 } as const
export interface MarkdownRoot { path: string, identity: string }
export interface MarkdownHit {
  path: string
  sha256: string
  size: number
  modifiedAt: string
  lineStart: number
  lineEnd: number
  excerpt: string
}

const internal = (name: string) => name.startsWith('.') || ['node_modules', '$recycle.bin', 'system volume information', 'windows', 'windowsapps'].includes(name.toLowerCase())
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const identityOf = (value: { dev: bigint, ino: bigint }) => `${value.dev}:${value.ino}`
const terms = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

async function canonical(path: string) {
  return samePath(await realpath(path), path)
}

export async function selectMarkdownRoot(path: string): Promise<MarkdownRoot | undefined> {
  if (!isAbsolute(path) || path.startsWith('\\\\'))
    return undefined
  const drive = parse(path).root
  const segments = relative(drive, path).split(sep)
  if (segments.some(segment => !segment || internal(segment) || segment.includes(':')))
    return undefined
  try {
    let location = drive
    for (const segment of segments) {
      location = join(location, segment)
      if (!(await lstat(location)).isDirectory())
        return undefined
    }
    const stat = await lstat(path, { bigint: true })
    if (!stat.isDirectory() || !await canonical(path))
      return undefined
    return { path, identity: identityOf(stat) }
  }
  catch { return undefined }
}

async function readMarkdownFile(path: string, reserve: (size: number) => boolean, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const stat = await lstat(path, { bigint: true })
  if (!stat.isFile() || stat.nlink !== 1n || !await canonical(path))
    return undefined
  const size = Number(stat.size)
  if (!reserve(size))
    return undefined
  signal?.throwIfAborted()
  const file = await open(path, 'r')
  try {
    const opened = await file.stat({ bigint: true })
    if (identityOf(opened) !== identityOf(stat) || opened.size !== stat.size || !await canonical(path))
      return undefined
    const data = Buffer.alloc(size + 1)
    let read = 0
    while (read < data.length) {
      signal?.throwIfAborted()
      const result = await file.read(data, read, data.length - read, read)
      if (!result.bytesRead)
        break
      read += result.bytesRead
    }
    signal?.throwIfAborted()
    const latest = await lstat(path, { bigint: true })
    if (read !== size || latest.mtimeNs !== stat.mtimeNs || latest.ctimeNs !== stat.ctimeNs
      || identityOf(latest) !== identityOf(stat) || latest.nlink !== 1n || !await canonical(path))
      return undefined
    return { buffer: data.subarray(0, size), size, modifiedAt: new Date(Number(stat.mtimeMs)).toISOString() }
  }
  finally { await file.close() }
}

export async function verifyMarkdownHit(root: MarkdownRoot, hit: MarkdownHit, signal: AbortSignal) {
  signal.throwIfAborted()
  if (isAbsolute(hit.path) || hit.path.split(/[\\/]/u).some(part => !part || internal(part) || part.includes(':'))
    || !hit.path.toLowerCase().endsWith('.md'))
    return false
  try {
    if ((await selectMarkdownRoot(root.path))?.identity !== root.identity)
      return false
    const document = await readMarkdownFile(join(root.path, hit.path),
      size => size === hit.size && size <= markdownLimits.fileBytes, signal)
    if (!document || createHash('sha256').update(document.buffer).digest('hex') !== hit.sha256)
      return false
    const verified = await selectMarkdownRoot(root.path)
    signal.throwIfAborted()
    return verified?.identity === root.identity
  }
  catch {
    signal.throwIfAborted()
    return false
  }
}

export async function searchMarkdown(root: MarkdownRoot, query: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const current = await selectMarkdownRoot(root.path)
  signal?.throwIfAborted()
  if (current?.identity !== root.identity)
    return undefined
  const needle = terms(query.trim())
  if (!needle || query.length > markdownLimits.query)
    return { hits: [], limited: false }
  const hits: MarkdownHit[] = []
  let visited = 0
  let bytes = 0
  let limited = false

  async function walk(directory: string, depth: number) {
    signal?.throwIfAborted()
    if (depth > markdownLimits.depth) { limited = true; return }
    if (!(await lstat(directory)).isDirectory() || !await canonical(directory))
      return
    signal?.throwIfAborted()
    for await (const entry of await opendir(directory)) {
      signal?.throwIfAborted()
      if (++visited > markdownLimits.entries || bytes >= markdownLimits.totalBytes) { limited = true; return }
      if (internal(entry.name) || entry.name.includes(':') || entry.isSymbolicLink())
        continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(path, depth + 1).catch(() => { signal?.throwIfAborted() })
        continue
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md'))
        continue
      try {
        const document = await readMarkdownFile(path, (size) => {
          if (size > markdownLimits.fileBytes || bytes + size + 1 > markdownLimits.totalBytes) {
            limited = true
            return false
          }
          bytes += size + 1
          return true
        }, signal)
        signal?.throwIfAborted()
        if (!document)
          continue
        const { buffer, size, modifiedAt } = document
        const lines = new TextDecoder('utf-8', { fatal: true }).decode(buffer).split(/\r?\n/)
        const line = lines.findIndex(value => terms(value).includes(needle))
        if (line < 0)
          continue
        if (hits.length >= markdownLimits.results) { limited = true; continue }
        hits.push({ path: relative(root.path, path), sha256: createHash('sha256').update(buffer).digest('hex'),
          size, modifiedAt, lineStart: line + 1, lineEnd: line + 1,
          excerpt: lines[line]!.slice(0, markdownLimits.excerpt) })
      }
      catch { signal?.throwIfAborted() }
    }
  }
  try {
    await walk(root.path, 0)
    signal?.throwIfAborted()
    const latest = await selectMarkdownRoot(root.path)
    signal?.throwIfAborted()
    if (latest?.identity === root.identity)
      return { hits, limited }
  }
  catch { signal?.throwIfAborted() }
}
