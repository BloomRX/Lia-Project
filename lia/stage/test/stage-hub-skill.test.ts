import type { createStageHubCli, HubValidationTask } from '../src/main/stage-hub-cli.ts'

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createStageHubSkill } from '../src/main/stage-hub-skill.ts'

type Cli = ReturnType<typeof createStageHubCli>

const originalRequest = 'da1a6030-322b-4968-b5af-66f2a1cbe2ef'
const taskId = 'e'.repeat(32)
const grantId = 'd'.repeat(32)
const text = 'Trecho autorizado para o teste de recuperação.'
const counts = { error: 0, warning: 0, info: 0, review: 0 }
const queued = { taskId, state: 'queued', progress: 0, counts: null, error: null } as const satisfies HubValidationTask
const running = { ...queued, state: 'running' } as const satisfies HubValidationTask
const completed = { taskId, state: 'completed', progress: 100, counts, error: null } as const satisfies HubValidationTask
const cancelled = { taskId, state: 'cancelled', progress: 100, counts: null, error: 'cancelled' } as const satisfies HubValidationTask
const accept = async () => true
const decline = async () => false
const success = <T>(value: T) => ({ ok: true, value } as const)
const refusal = <T extends string>(code: T) => ({ ok: false, code } as const)

function unexpected(): never {
  throw new Error('unexpected operation')
}

function fixture(initial: string | null = null) {
  let recorded = initial
  const store = {
    read: async () => recorded,
    async replace(expected: string | null, next: string) {
      assert.equal(recorded, expected)
      recorded = next
    },
    async remove(expected: string) {
      assert.equal(recorded, expected)
      recorded = null
    },
  }
  const cli: Cli = {
    discover: unexpected,
    discoverRecovery: async () => success({ leaseSeconds: 5 as const, maxAttempts: 2 as const,
      actions: ['lookupRequest', 'startRecoverable', 'recover'] }),
    submit: unexpected,
    start: unexpected,
    status: unexpected,
    cancel: unexpected,
    events: unexpected,
    audit: unexpected,
    lookupRequest: unexpected,
    startRecoverable: unexpected,
    recover: unexpected,
  }
  return { cli, store }
}

test('records identity before sending and reconciles a lost acknowledgment without resending text', async () => {
  const { cli, store } = fixture()
  let submissions = 0
  let generatedId: string | undefined
  cli.submit = async (request) => {
    submissions++
    generatedId = request.requestId
    assert.equal(await store.read(), request.requestId)
    assert.equal(request.grantId, grantId)
    assert.equal(request.text, text)
    return refusal('unavailable')
  }
  cli.lookupRequest = async (requestId) => {
    assert.equal(requestId, generatedId)
    return success(queued)
  }
  cli.status = async () => success(queued)
  const stage = createStageHubSkill(store, cli, grantId)
  assert.deepEqual(await stage.run(text, accept), success(queued))
  assert.equal(submissions, 1)
  const state = await stage.status()
  assert.equal(state.canStart, true)
  assert.equal(state.canSubmit, false)
  assert.equal(state.canRecover, false)
  assert.equal(JSON.stringify(state).includes(generatedId!), false)
})

test('restores pending work by lookup and starts it only after an explicit action', async () => {
  const { cli, store } = fixture(originalRequest)
  let lookups = 0
  let starts = 0
  cli.lookupRequest = async (requestId) => {
    assert.equal(requestId, originalRequest)
    lookups++
    return success(queued)
  }
  cli.status = async () => success(queued)
  cli.startRecoverable = async (id) => {
    assert.equal(id, taskId)
    starts++
    return success(completed)
  }
  const stage = createStageHubSkill(store, cli)
  assert.deepEqual(await stage.cancel(), { ok: true })
  assert.equal(lookups, 0, 'The lifecycle callback before opening must not inspect old work')
  assert.equal((await stage.status()).canStart, true)
  assert.equal(starts, 0)
  assert.deepEqual(await stage.start(), success(completed))
  assert.equal(starts, 1)
  assert.deepEqual(await stage.start(), success(completed))
  assert.equal(starts, 1)
})

test('requires fresh consent for each recovery and uses the restored identity', async () => {
  const { cli, store } = fixture(originalRequest)
  let invocations = 0
  cli.lookupRequest = async () => success(running)
  cli.status = async () => success(running)
  cli.recover = async (id, selected) => {
    assert.equal(id, taskId)
    assert.equal(selected, text)
    invocations++
    return invocations === 1 ? refusal('lease-active') : success(completed)
  }
  const stage = createStageHubSkill(store, cli)
  assert.equal((await stage.status()).canRecover, true)
  assert.deepEqual(await stage.resume(text, decline), refusal('declined'))
  assert.equal(invocations, 0)
  assert.deepEqual(await stage.resume(text, accept), refusal('lease-active'))
  assert.equal(invocations, 1)
  assert.deepEqual(await stage.resume(text, accept), success(completed))
  assert.equal(invocations, 2)
  assert.equal((await stage.status()).canRecover, false)
})

test('cancels one task that materializes after the submit acknowledgment was delayed', async () => {
  const { cli, store } = fixture()
  const entered = Promise.withResolvers<void>()
  const submitted = Promise.withResolvers<Awaited<ReturnType<Cli['submit']>>>()
  let cancels = 0
  cli.submit = async () => {
    entered.resolve()
    return submitted.promise
  }
  cli.cancel = async (id) => {
    assert.equal(id, taskId)
    cancels++
    return success(cancelled)
  }
  const stage = createStageHubSkill(store, cli, grantId)
  const inProgress = stage.run(text, accept)
  await entered.promise
  const cancel = stage.cancel()
  submitted.resolve(success(queued))
  assert.deepEqual(await inProgress, success(cancelled))
  assert.equal((await cancel).ok, true)
  assert.equal(cancels, 1)
  assert.deepEqual(await stage.start(), success(cancelled))
})

test('a lifecycle cancellation while restoring the reference blocks a late start', async () => {
  const { cli, store } = fixture(originalRequest)
  const entered = Promise.withResolvers<void>()
  const restored = Promise.withResolvers<Awaited<ReturnType<Cli['lookupRequest']>>>()
  cli.lookupRequest = async () => {
    entered.resolve()
    return restored.promise
  }
  const stage = createStageHubSkill(store, cli)
  const start = stage.start()
  await entered.promise
  let cancels = 0
  cli.cancel = async () => {
    cancels++
    return success(cancelled)
  }
  const cancelling = stage.cancel()
  restored.resolve(success(queued))
  assert.deepEqual(await start, refusal('declined'))
  assert.deepEqual(await cancelling, success(cancelled))
  assert.equal(cancels, 1)
})

test('fails closed on unavailable discovery and retains the legacy route for a proven old CLI', async () => {
  const { cli, store } = fixture()
  const stage = createStageHubSkill(store, cli, grantId)
  cli.discoverRecovery = async () => refusal('unavailable')
  assert.deepEqual(await stage.run(text, accept), refusal('unavailable'))
  assert.equal(await store.read(), null)
  cli.discoverRecovery = async () => refusal('invalid-request')
  cli.submit = async () => success(queued)
  cli.start = async () => success(completed)
  cli.status = async () => success(queued)
  assert.deepEqual(await stage.run(text, accept), success(queued))
  assert.deepEqual(await stage.start(), success(completed))
  assert.equal(await store.read(), null)
})

test('keeps an unresolved reference until confirmed missing and rechecks before unlinking', async () => {
  const { cli, store } = fixture(originalRequest)
  cli.lookupRequest = async () => refusal('not-found')
  const stage = createStageHubSkill(store, cli, grantId)
  const state = await stage.status()
  assert.equal(state.canDiscard, true)
  assert.equal(state.canSubmit, false)
  assert.deepEqual(await stage.run(text, accept), refusal('not-found'))
  assert.deepEqual(await stage.discard(decline), refusal('declined'))
  assert.equal(await store.read(), originalRequest)
  assert.deepEqual(await stage.discard(accept), { ok: true })
  assert.equal(await store.read(), null)
  assert.equal((await stage.status()).canSubmit, true)
})

test('keeps the reference when a task appears while confirming unlink', async () => {
  const { cli, store } = fixture(originalRequest)
  cli.lookupRequest = async () => refusal('not-found')
  const stage = createStageHubSkill(store, cli)
  const result = await stage.discard(async () => {
    cli.lookupRequest = async () => success(queued)
    return true
  })
  assert.deepEqual(result, refusal('unavailable'))
  assert.equal(await store.read(), originalRequest)
})

for (const original of [null, originalRequest]) {
  test(`undoes an unsubmitted reference after cancellation ${original ? 'with' : 'without'} a prior task`, async () => {
    const { cli, store } = fixture(original)
    if (original)
      cli.lookupRequest = async () => success(completed)
    const entered = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const write = store.replace
    let written = false
    store.replace = async (expected, next) => {
      await write(expected, next)
      if (!written) {
        written = true
        entered.resolve()
        await proceed.promise
      }
    }
    const stage = createStageHubSkill(store, cli, grantId)
    const submission = stage.run(text, accept)
    await entered.promise
    const stopping = stage.cancel()
    proceed.resolve()
    assert.deepEqual(await submission, refusal('declined'))
    assert.deepEqual(await stopping, { ok: true })
    assert.equal(await store.read(), original)
    assert.deepEqual((await stage.status()).task, original ? completed : null)
  })
}

for (const code of ['forbidden', 'unavailable'] as const) {
  test(`preserves the appropriate correlation when submission returns ${code}`, async () => {
    const { cli, store } = fixture(originalRequest)
    let generated: string | undefined
    cli.submit = async (request) => {
      generated = request.requestId
      return refusal(code)
    }
    cli.lookupRequest = async requestId => requestId === originalRequest ? success(completed) : refusal('not-found')
    const stage = createStageHubSkill(store, cli, grantId)
    assert.deepEqual(await stage.run(text, accept), refusal(code))
    assert.notEqual(generated, undefined)
    assert.equal(await store.read(), code === 'forbidden' ? originalRequest : generated)
    const refreshed = await stage.status()
    assert.deepEqual(refreshed.task, code === 'forbidden' ? completed : null)
  })
}
