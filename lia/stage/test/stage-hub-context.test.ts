import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { createStageHubContextReader } from '../src/main/stage-hub-context.ts'

const paths = {
  lock: join(dirname(process.execPath), 'lock.json'),
  packagePath: join(dirname(process.execPath), 'teste.lia-capability'),
  revocations: join(dirname(process.execPath), 'revogacoes.json'),
}
const member = 'references/guia.md'
const text = 'Ação ✅'
const bytes = Buffer.byteLength(text)
const response = {
  skillId: 'urn:lia:cap:16ca2e1c-42f5-49de-b245-611052175ae9',
  revision: 1,
  treeSha256: 'a'.repeat(64),
  path: member,
  sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
  bytes,
  text,
}
const request = { ...paths, member, maxBytes: bytes }

test('reads the one selected member with the budget and no execution credential', async () => {
  const controller = new AbortController()
  const reader = createStageHubContextReader(process.execPath, async (executable, args, input, signal) => {
    assert.equal(executable, process.execPath)
    assert.deepEqual(args, [
      'skill', 'read-context', paths.lock, paths.packagePath,
      '--member', member, '--max-bytes', String(bytes), '--revocations', paths.revocations,
    ])
    assert.equal(input, undefined)
    assert.equal(signal, controller.signal)
    return { exitCode: 0, output: Buffer.from(JSON.stringify({ ...response, internal: 'QA-SENSITIVE-METADATA' })) }
  })
  assert.deepEqual(await reader.read(request, controller.signal), { ok: true, value: response })
})

test('refuses unrelated members, unsafe paths and invalid budgets before the CLI', async () => {
  const reader = createStageHubContextReader(process.execPath, async () => {
    assert.fail('Não deve iniciar um processo.')
  })
  for (const malformed of [
    { ...request, member: 'references/../guia.md' },
    { ...request, member: '--revocations' },
    { ...request, member: 'references/\\fora.txt' },
    { ...request, maxBytes: -1 },
    { ...request, maxBytes: 65_537 },
    { ...request, maxBytes: 2.5 },
    { ...request, packagePath: 'relativo.lia-capability' },
    { ...request, lock: paths.packagePath },
  ]) {
    assert.deepEqual(await reader.read(malformed), { ok: false, code: 'invalid' })
  }
})

test('discards wrong identity, altered content, oversized bytes and raw errors', async () => {
  for (const malformed of [
    { ...response, path: 'SKILL.md' },
    { ...response, bytes: text.length },
    { ...response, sha256: 'b'.repeat(64) },
    { ...response, text: 'instrução diferente' },
    { ...response, treeSha256: 'not-a-hash' },
  ]) {
    const reader = createStageHubContextReader(process.execPath, async () => ({
      exitCode: 0, output: Buffer.from(JSON.stringify(malformed)),
    }))
    assert.deepEqual(await reader.read(request), { ok: false, code: 'unavailable' })
  }
  const refused = createStageHubContextReader(process.execPath, async () => ({
    exitCode: 1, output: Buffer.from('QA-SENSITIVE-OUTPUT'),
  }))
  assert.deepEqual(await refused.read(request), { ok: false, code: 'refused' })
})

test('a result that arrives after cancellation does not publish the content', async () => {
  const controller = new AbortController()
  const reader = createStageHubContextReader(process.execPath, async () => {
    controller.abort()
    return { exitCode: 0, output: Buffer.from(JSON.stringify(response)) }
  })
  assert.deepEqual(await reader.read(request, controller.signal), { ok: false, code: 'cancelled' })
})
