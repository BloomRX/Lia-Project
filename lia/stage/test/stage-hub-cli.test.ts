import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createStageHubCli } from '../src/main/stage-hub-cli.ts'

const id = '1'.repeat(32)
const token = '2'.repeat(43)
const options = { executable: join(tmpdir(), 'lia-test-hub.exe'), home: tmpdir(), token }
const fixture = {
  taskId: id, requestId: 'request-1', capability: 'skill.validate', state: 'queued',
  progress: 0, result: null, error: null,
}
const result = (value: unknown) => ({ exitCode: 0, output: Buffer.from(JSON.stringify({ schemaVersion: 1, ok: true, result: value })) })
const recovery = { leaseSeconds: 5, maxAttempts: 2, actions: ['lookupRequest', 'startRecoverable', 'recover'] }
const rejection = (code: string) => ({
  exitCode: 1,
  output: Buffer.from(JSON.stringify({ schemaVersion: 1, ok: false, error: { code, message: token } })),
})

test('scopes submission to skill.validate and projects response to public fields only', async () => {
  const hub = createStageHubCli(options, async (executable, home, input) => {
    assert.equal(executable, options.executable)
    assert.equal(home, options.home)
    assert.deepEqual(JSON.parse(input.toString('utf8')), {
      schemaVersion: 1, token, action: 'submit', requestId: 'request-1', grantId: id,
      capability: 'skill.validate', context: { text: 'synthetic Skill' },
    })
    return result({ ...fixture, text: 'private', token })
  })
  assert.deepEqual(await hub.submit({ requestId: 'request-1', grantId: id, text: 'synthetic Skill' }), {
    ok: true, value: { taskId: id, state: 'queued', progress: 0, error: null, counts: null },
  })
})

test('refuses mismatched task identity, impossible states, invalid UTF-8 and oversized text', async () => {
  const badResponses = [
    result({ ...fixture, taskId: '3'.repeat(32) }),
    result({ ...fixture, state: 'queued', progress: 100 }),
    { exitCode: 0, output: Buffer.from([0x80]) },
  ]
  for (const response of badResponses) {
    const hub = createStageHubCli(options, async () => response)
    assert.deepEqual(await hub.start(id), { ok: false, code: 'unavailable' })
  }
  const hub = createStageHubCli(options, async () => assert.fail('Must not invoke the CLI'))
  assert.deepEqual(await hub.submit({ requestId: 'request-1', grantId: id, text: 'é'.repeat(32769) }), {
    ok: false, code: 'invalid-request',
  })
})

test('passes only recognized failure codes and projects ordered audit metadata', async () => {
  const event = { sequence: 1, state: 'queued', at: 100, code: null }
  const hub = createStageHubCli(options, async (_executable, _home, input) => {
    if (JSON.parse(input.toString('utf8')).action === 'audit')
      return result({ taskId: id, events: [{ ...event, token, text: 'private' }] })
    return {
      exitCode: 1,
      output: Buffer.from(JSON.stringify({ schemaVersion: 1, ok: false, error: { code: 'forbidden', message: token } })),
    }
  })
  assert.deepEqual(await hub.start(id), { ok: false, code: 'forbidden' })
  assert.deepEqual(await hub.audit(id), { ok: true, value: [event] })
})

test('handles an unavailable executable without returning internal diagnostics', async () => {
  const hub = createStageHubCli({ ...options, executable: join(tmpdir(), 'lia-hub-absent', 'agent.exe') })
  assert.deepEqual(await hub.discover(), { ok: false, code: 'unavailable' })
})

test('requires the fixed recovery discovery contract', async () => {
  const hub = createStageHubCli(options, async (_executable, _home, input) => {
    assert.deepEqual(JSON.parse(input.toString('utf8')), { schemaVersion: 1, token, action: 'discoverRecovery' })
    return result(recovery)
  })
  assert.deepEqual(await hub.discoverRecovery(), { ok: true, value: recovery })

  for (const malformed of [
    { ...recovery, leaseSeconds: 4 },
    { ...recovery, maxAttempts: 3 },
    { ...recovery, actions: ['lookupRequest', 'recover', 'startRecoverable'] },
    { ...recovery, actions: ['lookupRequest', 'startRecoverable', 'recover', 'another'] },
    { ...recovery, token },
  ]) {
    const incompatible = createStageHubCli(options, async () => result(malformed))
    assert.deepEqual(await incompatible.discoverRecovery(), { ok: false, code: 'unavailable' })
  }
  const legacy = createStageHubCli(options, async () => rejection('invalid-request'))
  assert.deepEqual(await legacy.discoverRecovery(), { ok: false, code: 'invalid-request' })
})

test('binds recovery calls to the requested identity and projects the public task', async () => {
  const counts = { error: 0, warning: 1, info: 2, review: 3 }
  const text = `${'é'.repeat(32766)}🚀`
  const requests: unknown[] = []
  const hub = createStageHubCli(options, async (_executable, _home, input) => {
    requests.push(JSON.parse(input.toString('utf8')))
    return result({
      ...fixture, state: 'completed', progress: 100, token, context: { text },
      result: { counts: { ...counts, token }, text },
    })
  })
  const publicResult = { ok: true, value: { taskId: id, state: 'completed', progress: 100, counts, error: null } }
  assert.deepEqual(await hub.lookupRequest('request-1'), publicResult)
  assert.deepEqual(await hub.startRecoverable(id), publicResult)
  assert.deepEqual(await hub.recover(id, text), publicResult)
  assert.deepEqual(requests, [
    { schemaVersion: 1, token, action: 'lookupRequest', requestId: 'request-1' },
    { schemaVersion: 1, token, action: 'startRecoverable', taskId: id },
    { schemaVersion: 1, token, action: 'recover', taskId: id, context: { text } },
  ])
})

test('refuses malformed recovery inputs before invoking the CLI', async () => {
  let calls = 0
  const hub = createStageHubCli(options, async () => { calls++; return undefined })
  const invalid = { ok: false, code: 'invalid-request' }
  for (const requestId of ['', 'request-1\n', 'á', '1'.repeat(65), token, { token } as unknown as string])
    assert.deepEqual(await hub.lookupRequest(requestId), invalid)
  for (const taskId of ['', `${id}\n`, 'A'.repeat(32), token]) {
    assert.deepEqual(await hub.startRecoverable(taskId), invalid)
    assert.deepEqual(await hub.recover(taskId, 'valid'), invalid)
  }
  for (const text of ['', '\uD800', 'é'.repeat(32769), `text ${token}`, { text: 'synthetic' } as unknown as string])
    assert.deepEqual(await hub.recover(id, text), invalid)
  assert.equal(calls, 0)
})

test('refuses cross-task responses and an oversized recovery envelope', async () => {
  const wrongRequest = createStageHubCli(options, async () => result({ ...fixture, requestId: 'another' }))
  const wrongTask = createStageHubCli(options, async () => result({ ...fixture, taskId: '3'.repeat(32) }))
  const oversized = createStageHubCli(options, async () => result({ ...fixture, text: 'a'.repeat(524288) }))
  const unavailable = { ok: false, code: 'unavailable' }
  assert.deepEqual(await wrongRequest.lookupRequest('request-1'), unavailable)
  assert.deepEqual(await wrongTask.startRecoverable(id), unavailable)
  assert.deepEqual(await wrongTask.recover(id, 'test'), unavailable)
  assert.deepEqual(await oversized.lookupRequest('request-1'), unavailable)
})

test('exposes only fixed recovery error codes on recovery methods and never retries', async () => {
  for (const code of ['not-recoverable', 'lease-active', 'recovery-exhausted']) {
    const hub = createStageHubCli(options, async () => rejection(code))
    assert.deepEqual(await hub.recover(id, 'test'), { ok: false, code })
    assert.deepEqual(await hub.start(id), { ok: false, code: 'unavailable' })
    assert.deepEqual(await hub.discover(), { ok: false, code: 'unavailable' })
  }
  let calls = 0
  const interrupted = createStageHubCli(options, async () => { calls++; return undefined })
  assert.deepEqual(await interrupted.recover(id, 'test'), { ok: false, code: 'unavailable' })
  assert.equal(calls, 1)
})
