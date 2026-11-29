import type { HubValidationTask } from './stage-hub-cli.ts'
import type { createStageHubRequestStore } from './stage-hub-request.ts'

import { randomUUID } from 'node:crypto'

import { createStageHubCli } from './stage-hub-cli.ts'

type Cli = ReturnType<typeof createStageHubCli>
type ReferenceStore = ReturnType<typeof createStageHubRequestStore>
type Confirm = (signal: AbortSignal, bytes: number) => Promise<boolean>
type LookupError = Extract<Awaited<ReturnType<Cli['lookupRequest']>>, { ok: false }>['code']
type Problem = LookupError | 'hub-request-storage'

const unavailable = { ok: false, code: 'unavailable' } as const
const busy = { ok: false, code: 'busy' } as const
const declined = { ok: false, code: 'declined' } as const
const storageFailure = { ok: false, code: 'hub-request-storage' } as const
const invalidRequest = { ok: false, code: 'invalid-request' } as const

function isLive(task: HubValidationTask | undefined) {
  return task?.state === 'queued' || task?.state === 'running'
}

function selectedText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.isWellFormed() && Buffer.byteLength(value) <= 65_536
}

/** Owns the local Hub session. The Renderer never chooses a task identity. */
export function createStageHubSkill(store: ReferenceStore, cli = createStageHubCli(), initialGrant = process.env.LIA_AGENTHUB_GRANT_ID) {
  let grant = initialGrant
  delete process.env.LIA_AGENTHUB_GRANT_ID
  delete process.env.LIA_AGENTHUB_CONSUMER_TOKEN
  let reference: string | null | undefined
  let readingReference: Promise<void> | undefined
  let problem: Problem | null = null
  let task: HubValidationTask | undefined
  let pending: AbortController | undefined
  let pendingWork: Promise<unknown> | undefined
  let cancellationEpoch = 0
  let lastCheck = 0
  let checking: Promise<void> | undefined
  let cancelling: { id: string, work: ReturnType<Cli['cancel']> } | undefined
  let auditing: { id: string, work: ReturnType<Cli['audit']> } | undefined

  function setTask(next: HubValidationTask | undefined) {
    if (next?.taskId !== task?.taskId)
      auditing = undefined
    task = next
    problem = null
  }

  async function loadReference() {
    if (reference !== undefined)
      return
    readingReference ??= store.read().then((value) => {
      reference = value
      problem = null
    }, () => { problem = 'hub-request-storage' }).finally(() => { readingReference = undefined })
    await readingReference
  }

  async function lookup(requestId: string) {
    const result = await cli.lookupRequest(requestId)
    if (reference !== requestId)
      return
    if (result.ok)
      setTask(result.value)
    else
      problem = result.code
  }

  async function refresh(force = false) {
    const epoch = cancellationEpoch
    await loadReference()
    if (epoch !== cancellationEpoch)
      return
    if (checking) {
      await checking
      return
    }
    if ((!force && Date.now() - lastCheck < 800) || (pending && !task))
      return
    const observed = task
    const requestId = reference
    if (observed && isLive(observed)) {
      checking = cli.status(observed.taskId).then((result) => {
        if (task !== observed)
          return
        if (result.ok)
          setTask(result.value)
        else
          problem = result.code
      }).finally(() => { checking = undefined })
    }
    else if (!observed && requestId) {
      checking = lookup(requestId).finally(() => { checking = undefined })
    }
    if (checking) {
      lastCheck = Date.now()
      await checking
    }
  }

  function withOperation<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | typeof unavailable | typeof declined> {
    const controller = new AbortController()
    pending = controller
    const result = Promise.resolve().then(async () => controller.signal.aborted ? declined : work(controller.signal)).catch(() => unavailable).finally(() => {
      pending = undefined
      pendingWork = undefined
    })
    pendingWork = result
    return result
  }

  function cancelKnown(id: string) {
    if (cancelling?.id === id)
      return cancelling.work
    const work = cli.cancel(id).then((result) => {
      if (result.ok && task?.taskId === id)
        setTask(result.value)
      return result
    }).finally(() => {
      if (cancelling?.work === work)
        cancelling = undefined
    })
    cancelling = { id, work }
    return work
  }

  async function restoreReference(id: string, previous: string | null, previousTask: HubValidationTask | undefined) {
    try {
      if (previous)
        await store.replace(id, previous)
      else
        await store.remove(id)
      reference = previous
      setTask(previousTask)
      return true
    }
    catch {
      reference = undefined
      setTask(undefined)
      problem = 'hub-request-storage'
      return false
    }
  }

  function currentResult() {
    return task ? { ok: true, value: task } as const : unavailable
  }

  return {
    async run(input: unknown, confirm: Confirm) {
      if (!selectedText(input))
        return invalidRequest
      if (pending)
        return busy
      const epoch = cancellationEpoch
      await refresh(true)
      if (cancellationEpoch !== epoch)
        return declined
      if (pending || isLive(task))
        return busy
      if (problem)
        return { ok: false, code: problem } as const
      if (!grant || !/^[0-9a-f]{32}$/.test(grant))
        return { ok: false, code: 'forbidden' } as const
      return withOperation(async (signal) => {
        if (!await confirm(signal, Buffer.byteLength(input)) || signal.aborted)
          return declined
        const discovery = await cli.discoverRecovery()
        if (signal.aborted)
          return declined
        if (!discovery.ok && (discovery.code !== 'invalid-request' || reference))
          return discovery
        const request = { requestId: randomUUID(), grantId: grant!, text: input }
        const previous = reference ?? null
        const previousTask = task
        if (discovery.ok) {
          try { await store.replace(previous, request.requestId) }
          catch { return storageFailure }
          if (signal.aborted)
            return await restoreReference(request.requestId, previous, previousTask) ? declined : storageFailure
          reference = request.requestId
        }
        setTask(undefined)
        grant = undefined
        let submitted = await cli.submit(request)
        if (!discovery.ok && !submitted.ok && submitted.code === 'unavailable' && !signal.aborted)
          submitted = await cli.submit(request)
        if (submitted.ok)
          setTask(submitted.value)
        else if (discovery.ok) {
          await lookup(request.requestId)
          if (submitted.code === 'unavailable') {
            if (task)
              submitted = { ok: true, value: task }
          }
          else if (!task && problem === 'not-found') {
            if (!await restoreReference(request.requestId, previous, previousTask))
              return storageFailure
          }
        }
        if (signal.aborted && task && isLive(task))
          return cancelKnown(task.taskId)
        return submitted
      })
    },
    async start() {
      if (pending)
        return busy
      const epoch = cancellationEpoch
      await refresh(true)
      if (cancellationEpoch !== epoch)
        return declined
      if (pending)
        return busy
      if (!task || problem)
        return unavailable
      if (task.state !== 'queued')
        return currentResult()
      const id = task.taskId
      return withOperation(async (signal) => {
        const result = reference ? await cli.startRecoverable(id) : await cli.start(id)
        if (signal.aborted) {
          if (cancelling?.id === id)
            await cancelling.work
          return currentResult()
        }
        if (result.ok && task?.taskId === id) {
          if (isLive(task))
            setTask(result.value)
          return currentResult()
        }
        return result
      })
    },
    async resume(input: unknown, confirm: Confirm) {
      if (!selectedText(input))
        return invalidRequest
      if (pending)
        return busy
      const epoch = cancellationEpoch
      await refresh(true)
      if (cancellationEpoch !== epoch)
        return declined
      if (pending)
        return busy
      if (!reference || task?.state !== 'running' || problem)
        return { ok: false, code: 'not-recoverable' } as const
      const id = task.taskId
      return withOperation(async (signal) => {
        if (!await confirm(signal, Buffer.byteLength(input)) || signal.aborted)
          return declined
        if (task?.taskId !== id || task.state !== 'running')
          return currentResult()
        const result = await cli.recover(id, input)
        if (signal.aborted) {
          if (cancelling?.id === id)
            await cancelling.work
          return currentResult()
        }
        if (result.ok && task?.taskId === id) {
          if (isLive(task))
            setTask(result.value)
          return currentResult()
        }
        return result
      })
    },
    async discard(confirm: (signal: AbortSignal) => Promise<boolean>) {
      if (pending)
        return busy
      const epoch = cancellationEpoch
      await refresh(true)
      if (cancellationEpoch !== epoch)
        return declined
      if (pending || task || !reference || problem !== 'not-found')
        return unavailable
      const id = reference
      return withOperation(async (signal) => {
        if (!await confirm(signal) || signal.aborted)
          return declined
        await lookup(id)
        if (signal.aborted)
          return declined
        if (task || reference !== id || problem !== 'not-found')
          return unavailable
        try { await store.remove(id) }
        catch { return storageFailure }
        reference = null
        setTask(undefined)
        return { ok: true } as const
      })
    },
    async status() {
      await refresh()
      return {
        task: task ?? null, pending: Boolean(pending), problem,
        canSubmit: !pending && !problem && !isLive(task),
        canStart: !pending && !problem && task?.state === 'queued',
        canRecover: !pending && !problem && Boolean(reference) && task?.state === 'running',
        canCancel: Boolean(pending) || isLive(task),
        canDiscard: !pending && !task && Boolean(reference) && problem === 'not-found',
      }
    },
    async cancel() {
      cancellationEpoch++
      pending?.abort()
      if (task && isLive(task))
        return cancelKnown(task.taskId)
      const settling = pendingWork ?? checking
      if (settling) {
        await settling
        if (task && isLive(task))
          return cancelKnown(task.taskId)
        if (problem && problem !== 'not-found')
          return { ok: false, code: problem } as const
      }
      return { ok: true } as const
    },
    async audit() {
      if (!task || isLive(task))
        return unavailable
      const id = task.taskId
      if (auditing?.id !== id) {
        auditing = { id, work: cli.audit(id).then((result) => {
          if (!result.ok && auditing?.id === id)
            auditing = undefined
          return result
        }) }
      }
      const result = await auditing.work
      return task?.taskId === id ? result : unavailable
    },
  }
}
