import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createStageHubRequestStore } from '../src/main/stage-hub-request.ts'

const filename = 'lia-hub-request.json'

async function sandbox(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), 'lia-hub-request-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, path: join(root, filename) }
}

test('restores only the authorized correlation ID after reopening the store', async (t) => {
  const { path, root } = await sandbox(t)
  const store = createStageHubRequestStore(path)
  assert.equal(await store.read(), null)
  const id = randomUUID()
  await store.replace(null, id)
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { version: 1, requestId: id })
  assert.equal(await createStageHubRequestStore(path).read(), id)
  assert.deepEqual(await readdir(root), [filename])
})

test('competing replacements of one previously read ID preserve the winning record', async (t) => {
  const { path } = await sandbox(t)
  const store = createStageHubRequestStore(path)
  const [initial, first, second, replacement] = Array.from({ length: 4 }, () => randomUUID())
  await store.replace(null, initial!)
  const results = await Promise.allSettled([store.replace(initial!, first!), store.replace(initial!, second!)])
  assert.deepEqual(results.map(item => item.status), ['fulfilled', 'rejected'])
  assert.equal(await store.read(), first)
  await store.replace(first!, replacement!)
  assert.equal(await store.read(), replacement)
})

test('rejects damaged, oversized, and extra fields without overwriting the file', async (t) => {
  const { path } = await sandbox(t)
  const store = createStageHubRequestStore(path)
  const valid = randomUUID()
  for (const content of [
    Buffer.from('{'), Buffer.from('x'.repeat(129)), Buffer.from([0xff]),
    Buffer.from(JSON.stringify({ version: 1, requestId: valid, text: 'fixture' })),
    Buffer.from(JSON.stringify({ version: 1, requestId: '../x' })),
  ]) {
    await writeFile(path, content)
    await assert.rejects(store.read, { message: 'hub-request-storage' })
    await assert.rejects(store.replace(null, valid), { message: 'hub-request-storage' })
    assert.deepEqual(await readFile(path), content)
  }
})

test('rejects a directory and a link used as the correlation file', async (t) => {
  const { root, path } = await sandbox(t)
  await mkdir(path)
  await assert.rejects(createStageHubRequestStore(path).read, { message: 'hub-request-storage' })
  const link = join(root, 'linked-profile')
  await symlink(path, link, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(createStageHubRequestStore(link).read, { message: 'hub-request-storage' })
})

test('rejects a hard link to a valid correlation record from another profile', async (t) => {
  const { root, path } = await sandbox(t)
  const original = join(root, 'other-profile.json')
  const id = randomUUID()
  const store = createStageHubRequestStore(original)
  await store.replace(null, id)
  await link(original, path)
  const linked = createStageHubRequestStore(path)
  await assert.rejects(linked.read, { message: 'hub-request-storage' })
  await assert.rejects(linked.replace(null, randomUUID()), { message: 'hub-request-storage' })
  assert.deepEqual(JSON.parse(await readFile(original, 'utf8')), { version: 1, requestId: id })
})
