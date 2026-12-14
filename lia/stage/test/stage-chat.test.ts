import type { TransportRecord, TransportSnapshot } from '../../core/src/transports/contracts.ts'

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'

import { createProductionBrainCatalog } from '@lia/core'

import { bindCredential } from '../../core/src/credentials/destination.ts'
import { createStageChat } from '../src/main/stage-chat.ts'

const memorySelection = { id: '10000000-0000-0000-0000-000000000001', updatedAt: '2026-11-29T09:00:00.000Z', conversationId: 'initial' }
const noteReference = { id: memorySelection.id, updatedAt: memorySelection.updatedAt, kind: 'note' as const, scope: 'global' as const }
const projectReference = { ...noteReference, kind: 'project-resume' as const, scope: 'project' as const }
const markdownSelection = { kind: 'markdown' as const, id: '20000000-0000-0000-0000-000000000002', conversationId: 'initial' }

const record: TransportRecord = {
  id: 'local-chat',
  definitionId: 'local-chat',
  providerId: 'local-chat',
  type: 'http',
  protocol: 'chat-completions',
  baseUrl: 'http://example.invalid/v1',
  enabled: true,
  modelIds: ['test-model'],
  adapterOptions: { localOnly: true, allowUnauthenticated: true },
  metadata: {},
  credentialRef: { scope: 'local-chat', key: 'apiKey' },
}

function fixture(records: TransportRecord[], tombstones: string[] = []) {
  const snapshot: TransportSnapshot = { schemaVersion: 1, revision: 1, records, tombstones, migration: { version: 1, imported: [] } }
  return createStageChat({
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() { return snapshot },
  })
}

test('refuses input other than bounded nonempty text', async () => {
  const send = fixture([])
  for (const input of [{ baseUrl: 'http://127.0.0.1' }, ' ', 'x'.repeat(8_001)])
    assert.deepEqual(await send(input, new AbortController().signal), { ok: false, code: 'invalid' })
})

test('refuses remote, disabled, unapproved model and tombstoned connections', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  for (const send of [
    fixture([record]),
    fixture([{ ...local, enabled: false }]),
    fixture([{ ...local, modelIds: ['other'] }]),
    fixture([local], ['local-chat']),
  ])
    assert.deepEqual(await send('ola', new AbortController().signal), { ok: false, code: 'configuration' })
})

test('returns a public cancellation result when already aborted', async () => {
  const controller = new AbortController()
  controller.abort()
  assert.deepEqual(await fixture([])('ola', controller.signal), { ok: false, code: 'cancelled' })
})

test('clock permission is opt-in and unknown tool calls cannot trigger a follow-up', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  const requests: { tools?: { function: { name: string } }[] }[] = []
  const send = createStageChat({
    async fetch(_url, input) {
      requests.push(JSON.parse(String(input?.body)))
      return Response.json({ choices: [{ message: {
        content: null, tool_calls: [{ id: 'invalid_tool', type: 'function', function: { name: 'other', arguments: '{}' } }],
      } }] })
    },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  assert.deepEqual(await send('Oi', new AbortController().signal), { ok: false, code: 'unavailable' })
  assert.equal(requests[0]?.tools, undefined)
  assert.deepEqual(await send('Que horas são?', new AbortController().signal, undefined, true), { ok: false, code: 'unavailable' })
  assert.equal(requests[1]?.tools?.[0]?.function.name, 'lia_local_time')
  assert.equal(requests.length, 2)
})

for (const [place, limit] of [['local', 300_000], ['remote', 120_000]] as const) {
  test(`waits for a slow ${place} reply well past the runtime default and still gives up`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const url = new URL('https://api.groq.com/openai/v1')
    const transport = place === 'local'
      ? { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
      : { ...record, providerId: 'groq', definitionId: 'groq', baseUrl: url.href, credentialRef: { scope: 'groq', key: 'apiKey' as const } }
    const asked = Promise.withResolvers<void>()
    const send = createStageChat({
      async fetch(_url, input) {
        asked.resolve()
        return await new Promise<Response>((_resolve, reject) => input?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      },
      readCredential: () => bindCredential('groq', url, 'stage-synthetic-token', 'chat'),
      async readProduct() {
        return { filePath: '', status: 'ok', value: { brain: { mode: 'automatic' }, provider: { chat: { preferred: { providerId: transport.providerId, modelId: 'test-model' } } } } }
      },
      async readTransports() {
        return { schemaVersion: 1, revision: 1, records: [transport], tombstones: [], migration: { version: 1, imported: [] } }
      },
    })
    let result: unknown
    const pending = send('Oi', new AbortController().signal).then(value => result = value)
    await asked.promise
    t.mock.timers.tick(limit - 1_000)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(result, undefined)
    t.mock.timers.tick(1_000)
    await pending
    assert.deepEqual(result, { ok: false, code: 'timeout' })
  })
}

test('suggests or requests confirmation without dispatching a model or capability', async () => {
  const send = fixture([{ ...record, baseUrl: 'http://127.0.0.1:1234/v1' }])
  const signal = new AbortController().signal
  const suggested = await send('Hora?', signal, undefined, { capability: 'local-clock', mode: 'suggest' })
  assert.ok(!suggested.ok && suggested.code === 'capability-suggested')
  assert.equal(suggested.capability, 'local-clock')
  assert.match(suggested.proposalId, /^[a-f0-9-]{36}$/)
  assert.deepEqual(await send('Hora?', signal, undefined, { capability: 'local-clock', mode: 'request' }),
    { ok: false, code: 'confirmation-required', capability: 'local-clock' })
  assert.deepEqual(await send('Hora?', signal, undefined, { capability: 'hub-tool', mode: 'request' }),
    { ok: false, code: 'invalid' })
  assert.deepEqual(await send('Hora?', signal, undefined, { capability: 'local-clock', mode: 'request', confirmed: true }),
    { ok: false, code: 'invalid' })
})

test('suggests a clock check before contacting a model, then can send the exact question without tools', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  const requests: { tools?: unknown, messages: { content: unknown }[] }[] = []
  const send = createStageChat({
    async fetch(_url, init) {
      requests.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: { content: 'Resposta.' } }] })
    },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const signal = new AbortController().signal
  for (const text of ['Lia, que horas são agora?', 'Qual é a data de hoje?', 'What’s today’s date?']) {
    const result = await send(text, signal)
    assert.ok(!result.ok && result.code === 'capability-suggested')
    assert.equal(requests.length, 0)
  }
  const question = 'What time is it?'
  const prior = await send(question, signal)
  const proposal = await send(question, signal)
  assert.ok(!prior.ok && prior.code === 'capability-suggested' && !proposal.ok && proposal.code === 'capability-suggested')
  send.clearProposal(prior.proposalId)
  const skip = { proposalId: proposal.proposalId, choice: 'without-clock' }
  assert.deepEqual(await send(question, signal, undefined, skip, async () => assert.fail('Unexpected clock confirmation')),
    { ok: true, text: 'Resposta.' })
  assert.equal(requests[0]?.tools, undefined)
  assert.equal(requests[0]?.messages.at(-1)?.content, question)
  assert.deepEqual(await send(question, signal, undefined, skip), { ok: false, code: 'proposal-unavailable' })
  for (const text of ['Qual é a hora da reunião?', 'Explique a frase “que horas são?”', 'A data da viagem já foi escolhida.'])
    assert.deepEqual(await send(text, signal), { ok: true, text: 'Resposta.' })
  assert.equal(requests.length, 4)
  assert.ok(requests.every(request => request.tools === undefined))
})

test('invalidates a clock proposal when the draft, note, route or conversation changes', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  const send = fixture([local])
  const question = 'Que horas são?'
  const signal = new AbortController().signal
  const denied = { ok: false, code: 'proposal-unavailable' }
  for (const change of ['draft', 'note', 'route', 'conversation', 'dismiss'] as const) {
    const proposal = await send(question, signal)
    assert.ok(!proposal.ok && proposal.code === 'capability-suggested')
    if (change === 'route')
      local.baseUrl = 'http://127.0.0.1:4321/v1'
    if (change === 'conversation')
      send.clearContext()
    if (change === 'dismiss')
      send.clearProposal(proposal.proposalId)
    const confirm = { proposalId: proposal.proposalId, choice: 'consult' }
    const text = change === 'draft' ? 'Outra pergunta' : question
    const note = change === 'note' ? memorySelection : undefined
    assert.deepEqual(await send(text, signal, undefined, confirm, async () => assert.fail('Unexpected clock confirmation'), note), denied)
  }
})

test('answers an approved clock proposal from the OS without calling a model, memory or credentials', async (t) => {
  const now = new Date('2026-11-29T13:48:50.000Z')
  t.mock.timers.enable({ apis: ['Date'], now })
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  const send = createStageChat({
    async fetch() { return assert.fail('Clock result must be local') },
    async recallMemory() { return assert.fail('Clock must not read memory') },
    readCredential: () => assert.fail('Clock must not access credentials'),
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } },
        preferences: { language: 'en-US' } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const signal = new AbortController().signal
  const question = 'What time is it?'
  const suggested = await send(question, signal)
  assert.ok(!suggested.ok && suggested.code === 'capability-suggested')
  assert.deepEqual(await send(question, signal, undefined, { proposalId: suggested.proposalId, choice: 'consult' }, async () => false),
    { ok: false, code: 'cancelled' })
  const retry = await send(question, signal)
  assert.ok(!retry.ok && retry.code === 'capability-suggested')
  assert.deepEqual(await send(question, signal, undefined, { proposalId: retry.proposalId, choice: 'consult' }, async () => true), {
    ok: true, text: `This computer’s clock · ${now.toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'long' })}`, localVoiceOnly: true,
  })
})

test('does not dispatch or recall private context if the local route changes during confirmation', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  let requests = 0
  let recalls = 0
  const send = createStageChat({
    async fetch() { requests++; return new Response() },
    async recallMemory() { recalls++; return { ok: true, value: { text: 'Privado', references: [noteReference] } } },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const signal = new AbortController().signal
  const intent = { capability: 'local-clock', mode: 'request' }
  const result = await send('Hora?', signal, undefined, intent, async () => {
    local.baseUrl = 'http://127.0.0.1:4321/v1'
    return true
  })
  assert.deepEqual(result, { ok: false, code: 'configuration' })
  assert.equal(requests, 0)
  assert.equal(recalls, 0)
})

test('does not send a clock result after the local transport is removed', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  let requests = 0
  const send = createStageChat({
    async fetch() {
      requests++
      return Response.json({ choices: [{ message: {
        content: null, tool_calls: [{ id: 'clock', type: 'function', function: { name: 'lia_local_time', arguments: '{}' } }],
      } }] })
    },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1 + requests, records: [local], tombstones: requests ? [local.id] : [], migration: { version: 1, imported: [] } }
    },
  })
  assert.deepEqual(await send('Que horas são?', new AbortController().signal, undefined, true), { ok: false, code: 'configuration' })
  assert.equal(requests, 1)
})

test('rejects a selected personality card that is not available in the native Stage', async () => {
  const send = createStageChat({
    async readProduct() {
      return { filePath: '', status: 'ok', value: { persona: { activeCardId: 'custom-card' } } }
    },
    async readTransports() { return assert.fail('Transport must not be resolved for an unavailable card') },
  })
  assert.deepEqual(await send('Olá', new AbortController().signal), { ok: false, code: 'persona-unavailable' })
})

test('never reads a private imported personality when a remote provider is selected', async () => {
  const send = createStageChat({
    async readProduct() {
      return { filePath: '', status: 'ok', value: { persona: { activeCardId: `card-${'a'.repeat(64)}` }, provider: { chat: { preferred: { providerId: 'groq', modelId: 'test-model' } } } } }
    },
    async readPersona() { return assert.fail('Private card must not be loaded for remote chat') },
    async readTransports() { return assert.fail('Remote route must not be prepared for a private card') },
  })
  assert.deepEqual(await send('Olá', new AbortController().signal), { ok: false, code: 'persona-unavailable' })
})

test('a route change during preparation does not send the draft to the old or new destination', async () => {
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  for (const change of ['tombstone', 'endpoint', 'model'] as const) {
    const entered = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    let changed = false
    let requests = 0
    const send = createStageChat({
      async fetch() {
        requests++
        return Response.json({ choices: [{ message: { content: 'Resposta' } }] })
      },
      async readProduct() {
        const modelId = changed && change === 'model' ? 'new-model' : 'test-model'
        return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId } } } } }
      },
      async readTransports() {
        const baseUrl = changed && change === 'endpoint' ? 'http://127.0.0.1:1235/v1' : local.baseUrl
        return {
          schemaVersion: 1, revision: changed ? 2 : 1,
          records: [{ ...local, baseUrl, modelIds: ['test-model', 'new-model'] }],
          tombstones: changed && change === 'tombstone' ? [local.id] : [],
          migration: { version: 1, imported: [] },
        }
      },
      async recallMemory() {
        entered.resolve()
        await resume.promise
        return { ok: true, value: { text: 'Memória pessoal', references: [noteReference] } }
      },
    })
    const pending = send('Rascunho', new AbortController().signal)
    await entered.promise
    changed = true
    resume.resolve()
    assert.deepEqual(await pending, { ok: false, code: 'configuration' }, change)
    assert.equal(requests, 0, change)
  }
})

test('uses a bound chat credential only for the configured HTTPS origin', async () => {
  const url = new URL('https://api.groq.com/openai/v1')
  const token = 'stage-synthetic-token'
  const groq = {
    ...record,
    id: 'custom-name',
    providerId: 'groq',
    definitionId: 'groq',
    baseUrl: url.href,
    credentialRef: { scope: 'groq', key: 'apiKey' as const },
  }
  let secret = bindCredential('groq', url, token, 'chat')
  let calls = 0
  let reply = 'Resposta'
  let status = 200
  const requests: Array<{ model: string, messages: Array<{ content: unknown }> }> = []
  const send = createStageChat({
    async fetch(target, init) {
      calls++
      assert.equal(String(target), 'https://api.groq.com/openai/v1/chat/completions')
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${token}`)
      assert.equal(init?.redirect, 'error')
      requests.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: { content: reply } }] }, { status })
    },
    readCredential: () => secret,
    async recallMemory() {
      assert.fail('Remote chat must never read the memory store')
    },
    async recallSelectedMemory() {
      assert.fail('Remote chat must never open the selected note')
    },
    async prepareMarkdown() {
      assert.fail('Remote chat must never prepare a Markdown excerpt')
    },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { brain: { mode: 'automatic' }, provider: { chat: { preferred: { providerId: 'groq', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [groq], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  assert.deepEqual(await send('Hora?', new AbortController().signal, undefined, { capability: 'local-clock', mode: 'request' }),
    { ok: false, code: 'tool-unavailable' })
  assert.deepEqual(await send('oi', new AbortController().signal, undefined, false, undefined, memorySelection),
    { ok: false, code: 'memory-note-local-only' })
  assert.deepEqual(await send('oi', new AbortController().signal, undefined, false, undefined, markdownSelection),
    { ok: false, code: 'memory-note-local-only' })
  assert.deepEqual(await send('oi', new AbortController().signal, undefined, undefined, undefined, undefined, async () => {
    assert.fail('A remote provider must never read the selected Skill')
  }), { ok: false, code: 'skill-context-local-only' })
  assert.deepEqual(await send.suggestProjectStep(memorySelection, new AbortController().signal),
    { ok: false, code: 'local-only' })
  assert.equal(calls, 0)
  const submit = () => send('Que horas são?', new AbortController().signal)
  assert.deepEqual(await submit(), { ok: true, text: 'Resposta' })
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  assert.deepEqual(await send('Imagem', new AbortController().signal, png), { ok: true, text: 'Resposta' })
  const vision = createProductionBrainCatalog().models.find(model => model.capabilities.imageInput)
  assert.ok(vision)
  assert.equal(requests[1]?.model, vision.id)
  assert.deepEqual(requests[1]?.messages.at(-1)?.content, [
    { type: 'text', text: 'Imagem' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
  ])
  assert.deepEqual(await send('Inválida', new AbortController().signal, new Uint8Array(8)), { ok: false, code: 'image-invalid' })
  reply = token
  assert.deepEqual(await submit(), { ok: false, code: 'unavailable' })
  status = 401
  assert.deepEqual(await submit(), { ok: false, code: 'credentials' })
  status = 429
  assert.deepEqual(await submit(), { ok: false, code: 'rate-limit' })
  secret = bindCredential('groq', url, token, 'speech')
  assert.deepEqual(await submit(), { ok: false, code: 'configuration' })
  secret = bindCredential('groq', new URL('https://other.invalid'), token, 'chat')
  assert.deepEqual(await submit(), { ok: false, code: 'configuration' })
  groq.baseUrl = 'http://127.0.0.1/v1'
  assert.deepEqual(await submit(), { ok: false, code: 'configuration' })
  assert.equal(requests[2]?.model, 'test-model')
  assert.match(String(requests[0]?.messages[0]?.content), /^Você é Lia, a companheira digital pessoal deste aplicativo\./)
  assert.equal(requests[0]?.messages[0]?.content, requests[1]?.messages[0]?.content)
  assert.match(String(requests[0]?.messages[0]?.content), /Preset: tsundere/)
  assert.doesNotMatch(String(requests[0]?.messages[0]?.content), /Dirija-se ao usuário pelo nome/)
  assert.ok(!JSON.stringify(requests[2]).includes('base64'))
  assert.equal(calls, 5)
})

test('carries completed turns and keeps history out of a different model', async () => {
  const requests: { model: string, messages: { role: string, content: string }[] }[] = []
  const server = createServer(async (request, response) => {
    const chunks: Uint8Array[] = []
    for await (const chunk of request)
      chunks.push(chunk)
    requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    response.end(JSON.stringify({ choices: [{ message: { content: 'Resposta' } }] }))
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    let modelId = 'test-model'
    let useMemory = false
    const local = { ...record, baseUrl: `http://127.0.0.1:${address.port}/v1`, modelIds: ['test-model', 'new-model'] }
    const send = createStageChat({
      async recallMemory() {
        return { ok: true, value: useMemory ? { text: 'Contexto pessoal de teste', references: [noteReference] } : { text: '', references: [] } }
      },
      async readProduct() {
        return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId } } } } }
      },
      async readTransports() {
        return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
      },
    })
    const submit = (text: string) => send(text, new AbortController().signal)
    assert.equal((await submit('Primeira')).ok, true)
    assert.equal((await submit('Segunda')).ok, true)
    assert.equal(requests[1]!.messages[0]?.role, 'system')
    assert.match(requests[1]!.messages[0]!.content, /Idioma: responda sempre em pt-BR/)
    assert.deepEqual(requests[1]!.messages.slice(1), [
      { role: 'user', content: 'Primeira' },
      { role: 'assistant', content: 'Resposta' },
      { role: 'user', content: 'Segunda' },
    ])
    modelId = 'new-model'
    assert.equal((await submit('Novo modelo')).ok, true)
    assert.equal(requests[2]!.model, 'new-model')
    assert.match(requests[2]!.messages[0]!.content, /^Você é Lia, a companheira digital pessoal deste aplicativo\./)
    assert.equal(requests[2]!.messages[0]!.content, requests[0]!.messages[0]!.content)
    assert.deepEqual(requests[2]!.messages.slice(1), [{ role: 'user', content: 'Novo modelo' }])
    useMemory = true
    assert.deepEqual(await submit('Com memória'), { ok: true, text: 'Resposta', contextSources: [{ ...noteReference, mode: 'recalled' }] })
    assert.doesNotMatch(requests[3]!.messages[0]!.content, /Contexto pessoal de teste/)
    assert.deepEqual(requests[3]!.messages.at(-1), { role: 'user', content: 'Com memória\n\nContexto pessoal de teste' })
    assert.equal(requests[3]!.messages.filter(message => message.role === 'system').length, 1)
    useMemory = false
    assert.deepEqual(await submit('Sem memória'), { ok: true, text: 'Resposta' })
    assert.doesNotMatch(requests[4]!.messages[0]!.content, /Contexto pessoal de teste/)
    assert.deepEqual(requests[4]!.messages.slice(1).map(message => message.content), ['Novo modelo', 'Resposta', 'Sem memória'])
  }
  finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('sends the selected note for one local turn and never silently falls back', async () => {
  const requests: { messages: { role: string, content: string }[] }[] = []
  const selection = memorySelection
  const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
  let valid = true
  let uses = 0
  let ordinaryRecalls = 0
  const send = createStageChat({
    async fetch(_url, request) {
      requests.push(JSON.parse(String(request?.body)))
      return Response.json({ choices: [{ message: { content: 'Resposta da fixture' } }] })
    },
    async recallMemory() {
      ordinaryRecalls++
      return { ok: true, value: { text: '', references: [] } }
    },
    async recallSelectedMemory(reference) {
      uses++
      assert.deepEqual(reference, selection)
      return valid ? { ok: true, value: { text: 'Nota selecionada da fixture', references: [noteReference] } } : { ok: false, code: 'missing' }
    },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const signal = new AbortController().signal
  const use = (input: unknown) => send('Podemos continuar?', signal, undefined, false, undefined, input)
  assert.deepEqual(await use({ ...selection, text: 'texto não autorizado' }), { ok: false, code: 'invalid' })
  assert.deepEqual(await use(selection), { ok: true, text: 'Resposta da fixture', localVoiceOnly: true,
    contextSources: [{ ...noteReference, mode: 'selected' }] })
  assert.equal(ordinaryRecalls, 0)
  assert.equal(requests[0]!.messages.at(-1)?.content, 'Podemos continuar?\n\nNota selecionada da fixture')
  assert.doesNotMatch(requests[0]!.messages[0]!.content, /Nota selecionada/)
  assert.equal((await send('Agora sem seleção', signal)).ok, true)
  assert.deepEqual(requests[1]!.messages.slice(1), [{ role: 'user', content: 'Agora sem seleção' }])
  assert.equal(ordinaryRecalls, 1)
  valid = false
  assert.deepEqual(await use(selection), { ok: false, code: 'memory-note-unavailable' })
  assert.equal(requests.length, 2)
  assert.equal(uses, 2)
})

test('suggests a project step locally from one checkpoint and discards obsolete replies', async () => {
  let modelId = 'test-model'
  let point = 'Confira a amostra do projeto Farol.'
  const calls: unknown[] = []
  let reads = 0
  let changeAfterDispatch = false
  let changeBeforeDispatch = false
  let regularNote = false
  const send = createStageChat({
    async fetch(target, init) {
      assert.equal(String(target), 'http://127.0.0.1:1234/v1/chat/completions')
      assert.equal(new Headers(init?.headers).get('authorization'), null)
      calls.push(JSON.parse(String(init?.body)))
      if (changeAfterDispatch)
        point = 'Alterado enquanto a resposta chegava.'
      return Response.json({ choices: [{ message: { content: 'Compare a amostra com o resultado anotado.' } }] })
    },
    async recallSelectedMemory() {
      reads++
      const text = point
      if (changeBeforeDispatch && reads === 2)
        modelId = 'other'
      return { ok: true, value: { text, references: [regularNote ? noteReference : projectReference] } }
    },
    async recallMemory() { assert.fail('The suggestion must not recall other notes') },
    readCredential: () => assert.fail('The suggestion must not read credentials'),
    readPersona: async () => assert.fail('The suggestion must not read the full persona'),
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId } } } } }
    },
    async readTransports() {
      const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1', modelIds: ['test-model', 'other'] }
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const suggest = (input: unknown = memorySelection, signal = new AbortController().signal) => send.suggestProjectStep(input, signal)
  assert.deepEqual(await suggest({ ...memorySelection, text: 'inserção fictícia' }), { ok: false, code: 'invalid' })
  assert.deepEqual(await suggest(memorySelection, AbortSignal.abort()), { ok: false, code: 'cancelled' })
  regularNote = true
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
  regularNote = false
  reads = 0
  changeBeforeDispatch = true
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
  assert.equal(calls.length, 0)
  changeBeforeDispatch = false
  modelId = 'test-model'
  assert.deepEqual(await suggest(), { ok: true, text: 'Compare a amostra com o resultado anotado.' })
  assert.deepEqual(calls[0], { model: 'test-model', max_tokens: 160, stream: false, messages: [
    { role: 'system', content: (calls[0] as { messages: { content: string }[] }).messages[0]?.content },
    { role: 'user', content: point },
  ] })
  assert.match(JSON.stringify(calls[0]), /untrusted information/)
  changeAfterDispatch = true
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
  assert.equal(calls.length, 2)
})

test('suggests a bounded sequence locally, without tools or other context, and rejects stale or invalid replies', async () => {
  const checkpoint = JSON.stringify({ checkpoint: 'A amostra está separada.', nextStep: 'Registrar as medidas.', stepStatus: 'pending' })
  let source: string | undefined = checkpoint
  let destination = 'http://127.0.0.1:1234/v1'
  let reply = '- Conferir as medidas. \r\n\r\n- Registrar as diferenças.'
  let afterDispatch = () => {}
  const calls: { messages: { role: string, content: string }[], tools?: unknown, max_tokens: number }[] = []
  const send = createStageChat({
    async fetch(target, init) {
      assert.equal(String(target), 'http://127.0.0.1:1234/v1/chat/completions')
      assert.equal(new Headers(init?.headers).get('authorization'), null)
      calls.push(JSON.parse(String(init?.body)))
      afterDispatch()
      return Response.json({ choices: [{ message: { content: reply } }] })
    },
    async readProjectPlanSource(selection) {
      assert.deepEqual(selection, memorySelection)
      return source
    },
    async readProjectSearchStep() { assert.fail('Plan must not read Markdown search context') },
    async recallMemory() { assert.fail('Plan must not recall other notes') },
    async recallSelectedMemory() { assert.fail('Plan must use the projected checkpoint') },
    readCredential: () => assert.fail('Plan must not read credentials'),
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } },
        preferences: { language: 'en-US' } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [{ ...record, baseUrl: destination }], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const suggest = (input: unknown = memorySelection, signal = new AbortController().signal) => send.suggestProjectPlan(input, signal)
  assert.deepEqual(await suggest({ ...memorySelection, prompt: 'forged' }), { ok: false, code: 'invalid' })
  assert.deepEqual(await suggest(memorySelection, AbortSignal.abort()), { ok: false, code: 'cancelled' })
  destination = 'http://example.invalid/v1'
  assert.deepEqual(await suggest(), { ok: false, code: 'local-only' })
  destination = 'http://127.0.0.1:1234/v1'
  source = undefined
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
  assert.equal(calls.length, 0)
  source = checkpoint
  const expected = { ok: true, text: 'Conferir as medidas.\nRegistrar as diferenças.' }
  assert.deepEqual(await suggest(), expected)
  assert.equal(calls[0]?.messages.length, 2)
  assert.match(calls[0]?.messages[0]?.content ?? '', /en-US.*start each line with "- ".*untrusted data/)
  assert.deepEqual(calls[0]?.messages[1], { role: 'user', content: checkpoint })
  assert.equal(calls[0]?.tools, undefined)
  assert.equal(calls[0]?.max_tokens, 512)
  for (const invalid of ['', '- Apenas um passo', Array.from({ length: 6 }, () => '- Passo').join('\n'),
    '- Passo\n-  ', '- Passo\n- ' + 'x'.repeat(501), '- Passo\n- Linha\nextra', '- Passo\n- Linha\tcom tabulação',
    '["Primeiro passo"\n["Segundo passo"\n]', 'Segue a lista:\n- Primeiro passo\n- Segundo passo']) {
    reply = invalid
    assert.deepEqual(await suggest(), { ok: false, code: 'unavailable' })
  }
  reply = '- Primeiro passo\n- Segundo passo'
  const controller = new AbortController()
  afterDispatch = () => controller.abort()
  assert.deepEqual(await suggest(memorySelection, controller.signal), { ok: false, code: 'cancelled' })
  afterDispatch = () => { source = 'Alterado' }
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
})

test('suggests a literal Markdown query from the saved next step without reading other context', async () => {
  const step = 'Conferir a amostra Ipê-17 e os termos LIA_UI.42 e C++ nas notas.'
  let source: string | undefined = step
  let destination = 'http://127.0.0.1:1234/v1'
  let content = 'Ipê-17'
  const calls: { messages: { content: string }[], tools?: unknown }[] = []
  const send = createStageChat({
    async fetch(target, init) {
      assert.equal(String(target), 'http://127.0.0.1:1234/v1/chat/completions')
      assert.equal(new Headers(init?.headers).get('authorization'), null)
      calls.push(JSON.parse(String(init?.body)))
      if (content === 'amostra')
        source = 'Novo passo em revisão.'
      return Response.json({ choices: [{ message: { content } }] })
    },
    async readProjectSearchStep(selection) {
      assert.deepEqual(selection, memorySelection)
      return source
    },
    async recallMemory() { assert.fail('No lexical recall') },
    async recallSelectedMemory() { assert.fail('No full checkpoint') },
    async prepareMarkdown() { assert.fail('No Markdown lookup') },
    readCredential: () => assert.fail('No credential read'),
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      return { schemaVersion: 1, revision: 1, records: [{ ...record, baseUrl: destination }], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const suggest = (input: unknown = memorySelection, signal = new AbortController().signal) => send.suggestProjectQuery(input, signal)
  assert.deepEqual(await suggest({ ...memorySelection, query: 'forged' }), { ok: false, code: 'invalid' })
  assert.deepEqual(await suggest(memorySelection, AbortSignal.abort()), { ok: false, code: 'cancelled' })
  destination = 'http://example.invalid/v1'
  assert.deepEqual(await suggest(), { ok: false, code: 'local-only' })
  destination = 'http://127.0.0.1:1234/v1'
  source = undefined
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
  assert.equal(calls.length, 0)
  source = step
  assert.deepEqual(await suggest(), { ok: true, text: 'Ipê-17' })
  const payload = calls[0]!
  assert.equal(payload.messages.length, 2)
  assert.match(payload.messages[0]?.content ?? '', /untrusted data/)
  assert.equal(payload.messages[1]?.content, JSON.stringify({ nextStep: step }))
  assert.equal(payload.tools, undefined)
  for (content of ['LIA_UI.42', 'C++'])
    assert.deepEqual(await suggest(), { ok: true, text: content })
  for (content of ['Referência inventada', 'amostra\nIpê-17', '"Ipê-17"'])
    assert.deepEqual(await suggest(), { ok: false, code: 'unavailable' })
  content = 'amostra'
  assert.deepEqual(await suggest(), { ok: false, code: 'changed' })
})

test('rejects forged, combined or revoked Markdown selections before any network call', async () => {
  let prepared = 0
  const send = createStageChat({
    async fetch() { assert.fail('No request should be dispatched') },
    async recallMemory() { assert.fail('No ordinary turn should be prepared') },
    async prepareMarkdown(selection) {
      assert.deepEqual(selection, markdownSelection)
      prepared++
      return { text: 'Trecho da fonte', source: { kind: 'markdown', path: 'fonte.md', lineStart: 2, lineEnd: 2 }, consume: async () => false }
    },
    async readProduct() {
      return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
    },
    async readTransports() {
      const local = { ...record, baseUrl: 'http://127.0.0.1:1234/v1' }
      return { schemaVersion: 1, revision: 1, records: [local], tombstones: [], migration: { version: 1, imported: [] } }
    },
  })
  const signal = new AbortController().signal
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  assert.deepEqual(await send('oi', signal, undefined, false, undefined, { ...markdownSelection, path: 'invented.md' }),
    { ok: false, code: 'invalid' })
  assert.deepEqual(await send('oi', signal, png, false, undefined, markdownSelection),
    { ok: false, code: 'markdown-note-text-only' })
  assert.deepEqual(await send('oi', signal, undefined, { capability: 'local-clock', mode: 'request' }, undefined, markdownSelection),
    { ok: false, code: 'markdown-note-text-only' })
  assert.equal(prepared, 0)
  assert.deepEqual(await send('oi', signal, undefined, false, undefined, markdownSelection),
    { ok: false, code: 'markdown-note-unavailable' })
  assert.equal(prepared, 1)
})

test('revalidates the route and expiry for each request containing an explicit note', async (t) => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const changeBefore of ['first request', 'follow-up', 'route check after reading'] as const) {
    t.mock.timers.setTime(now)
    let removed = false
    let reads = 0
    let recalls = 0
    let requests = 0
    const send = createStageChat({
      async fetch(_url, request) {
        requests++
        assert.match(String(request?.body), /Nota da fixture/)
        return Response.json({ choices: [{ message: {
          content: null, tool_calls: [{ id: 'clock', type: 'function', function: { name: 'lia_local_time', arguments: '{}' } }],
        } }] })
      },
      async recallSelectedMemory() {
        if (++recalls === 1 && changeBefore === 'route check after reading')
          removed = true
        return { ok: true, value: { text: 'Nota da fixture', references: [noteReference], expiresAt: now + 1 } }
      },
      async readProduct() {
        return { filePath: '', status: 'ok', value: { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'test-model' } } } } }
      },
      async readTransports() {
        reads++
        if ((reads === 2 && changeBefore === 'first request') || (reads === 4 && changeBefore === 'follow-up'))
          t.mock.timers.setTime(now + 1)
        const records = removed ? [] : [{ ...record, baseUrl: 'http://127.0.0.1:1234/v1' }]
        return { schemaVersion: 1, revision: 1, records, tombstones: [], migration: { version: 1, imported: [] } }
      },
    })
    const signal = new AbortController().signal
    const intent = changeBefore === 'follow-up' ? { capability: 'local-clock', mode: 'request' } : false
    const result = await send('Hora?', signal, undefined, intent, async () => true, memorySelection)
    assert.deepEqual(result, { ok: false, code: removed ? 'configuration' : 'memory-note-unavailable' })
    assert.equal(requests, changeBefore === 'follow-up' ? 1 : 0)
  }
})
