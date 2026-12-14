import type { TransportSnapshot } from '../../core/src/transports/contracts.ts'
import type { StageHubContext } from '../src/main/stage-hub-context.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createStageHubTurn } from '../src/main/stage-hub-turn.ts'
import { createStageChat } from '../src/main/stage-chat.ts'

const fixture = (path: string, text = 'ã'.repeat(190) + 'ok!'): StageHubContext => ({
  skillId: 'urn:lia:cap:16ca2e1c-42f5-49de-b245-611052175ae9', revision: 1, treeSha256: 'a'.repeat(64),
  path, text, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'),
})
const source = (member: string) => ({ lock: 'pin.json', packagePath: 'skill.lia-capability', member })
const one = fixture('references/one.md')
const two = fixture('references/two.md')
const third = fixture('references/third.md')
const signal = () => new AbortController().signal

test('keeps a per-conversation balance, claims once and uses each remaining allowance', async () => {
  assert.equal(one.bytes, 383)
  const reads: number[] = []
  const hub = createStageHubTurn(async ({ member, maxBytes, revocations }) => {
    assert.equal(revocations, 'revocations.json')
    reads.push(maxBytes)
    return { ok: true, value: fixture(member) }
  }, 'revocations.json', 1024)
  assert.deepEqual(hub.select('a', source(one.path), one), { status: 'selected', remaining: 641 })
  assert.deepEqual(hub.select('a', source(one.path), one), { status: 'duplicate', remaining: 641 })
  assert.deepEqual(hub.select('a', source(two.path), two), { status: 'selected', remaining: 258 })
  assert.deepEqual(hub.select('a', source(third.path), third), { status: 'limit', remaining: 258 })
  assert.equal(hub.take('b'), undefined)
  const turn = hub.take('a')!
  assert.equal(hub.take('a'), undefined)
  const result = await turn.prepare(signal())
  assert.deepEqual(reads, [1024, 641])
  assert.equal(result.remaining, 258)
  assert.deepEqual(result.context.map(item => item.path), [one.path, two.path])
  hub.select('a', source(one.path), one)
  hub.clear()
  assert.equal(hub.take('a'), undefined)
})

test('refuses altered pins, revocation and late success after cancellation', async () => {
  for (const why of ['hash', 'revoked', 'abort']) {
    const controller = new AbortController()
    const hub = createStageHubTurn(async () => {
      if (why === 'hash') return { ok: true, value: { ...one, sha256: 'b'.repeat(64) } }
      if (why === 'revoked') return { ok: false, code: 'refused' }
      controller.abort()
      return { ok: true, value: one }
    }, undefined)
    hub.select('a', source(one.path), one)
    await assert.rejects(hub.take('a')!.prepare(controller.signal),
      why === 'abort' ? { name: 'AbortError' } : { message: 'skill-context-unavailable' })
  }
})

test('forwards complete reference text to the actual loopback chat request after rechecking it', async () => {
  const requests: string[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push(Buffer.concat(chunks).toString('utf8'))
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: 'Entendido.' } }],
      usage: { prompt_tokens: 113, completion_tokens: 3, total_tokens: 116 } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const transport: TransportSnapshot = {
      schemaVersion: 1, revision: 1, tombstones: [], migration: { version: 1, imported: [] }, records: [{
        id: 'local-chat', definitionId: 'local-chat', providerId: 'local-chat',
        type: 'http', protocol: 'chat-completions', enabled: true, baseUrl: `http://127.0.0.1:${address.port}/v1`,
        modelIds: ['fixture'], adapterOptions: { localOnly: true, allowUnauthenticated: true }, metadata: {},
        credentialRef: { scope: 'local-chat', key: 'apiKey' },
      }],
    }
    const chat = createStageChat({
      async readTransports() { return transport },
      async readProduct() { return { filePath: '', status: 'ok', value: {
        provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'fixture' } } },
      } } },
    })
    let reads = 0
    const hub = createStageHubTurn(async ({ member }) => {
      reads++
      return reads === 8 ? { ok: false, code: 'refused' } : { ok: true, value: fixture(member) }
    }, undefined, 1024)
    const trySend = () => {
      hub.select('a', source(one.path), one)
      hub.select('a', source(two.path), two)
      return chat('Use as referências.', signal(), undefined, undefined, undefined, undefined, hub.take('a')!.prepare)
    }
    assert.deepEqual(await trySend(), { ok: true, text: 'Entendido.', sessionOnly: true, localVoiceOnly: true })
    assert.equal(reads, 4)
    const payload = JSON.parse(requests[0])
    assert.match(payload.messages[0].content, /não confiável/u)
    assert.ok(payload.messages.at(-1).content.includes(JSON.stringify(one.text)))
    assert.ok(payload.messages.at(-1).content.includes(two.path))
    assert.ok(!requests[0].includes('pin.json'))
    assert.deepEqual(await trySend(), { ok: false, code: 'skill-context-unavailable' })
    assert.equal(requests.length, 1)
  } finally {
    server.close()
    await once(server, 'close')
  }
})
