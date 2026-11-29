import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { invokeLocalHub } from '../src/main/stage-hub-process.ts'

test('cancellation waits for the Hub process to exit and closes its Windows child', { timeout: 10_000 }, async () => {
  const controller = new AbortController()
  const deadline = AbortSignal.timeout(5_000)
  const server = createServer().listen(0, '127.0.0.1')
  const pids: number[] = []
  let running: ReturnType<typeof invokeLocalHub> | undefined
  try {
    await once(server, 'listening', { signal: deadline })
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const connected = once(server, 'connection', { signal: deadline })
    running = invokeLocalHub(process.execPath, ['-e', [
      'const { createConnection } = require("node:net")',
      'const announce = pids => createConnection(Number(process.argv[1]), "127.0.0.1", function () { this.end(JSON.stringify(pids)) })',
      'process.on("SIGTERM", () => {})',
      'setInterval(() => {}, 1000)',
      'if (process.platform === "win32") {',
      '  const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true })',
      '  child.once("spawn", () => announce([process.pid, child.pid]))',
      '} else {',
      '  announce([process.pid])',
      '}',
    ].join('\n'), String(address.port)], undefined, controller.signal)

    const [socket] = await connected
    let received = ''
    socket.setEncoding('utf8').on('data', (chunk: string) => { received += chunk })
    try { await once(socket, 'end', { signal: deadline }) }
    finally { socket.destroy() }
    const observed = JSON.parse(received) as number[]
    assert.equal(observed.length, process.platform === 'win32' ? 2 : 1)
    assert.ok(observed.every(pid => Number.isSafeInteger(pid) && pid > 0))
    pids.push(...observed)

    controller.abort()
    assert.equal(await running, undefined)
    for (const pid of pids)
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  }
  finally {
    controller.abort()
    for (const pid of pids.reverse()) {
      try { process.kill(pid, 'SIGKILL') }
      catch { /* Already exited. */ }
    }
    server.close()
    await running
  }
})

test('cancellation also settles when the direct process exited with inherited pipes still open', { timeout: 10_000 }, async () => {
  const controller = new AbortController()
  const deadline = AbortSignal.timeout(5_000)
  const server = createServer().listen(0, '127.0.0.1')
  let inheritedPid: number | undefined
  let running: ReturnType<typeof invokeLocalHub> | undefined
  try {
    await once(server, 'listening', { signal: deadline })
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const connected = once(server, 'connection', { signal: deadline })
    const announce = [
      'const socket = require("node:net").createConnection(Number(process.argv[1]), "127.0.0.1")',
      'socket.once("connect", () => socket.end(JSON.stringify([Number(process.argv[2]), process.pid])))',
      'setInterval(() => {}, 1000)',
    ].join('\n')
    running = invokeLocalHub(process.execPath, ['-e', [
      'const child = require("node:child_process").spawn(process.execPath, ["-e", process.argv[1], process.argv[2], String(process.pid)], { stdio: ["ignore", "inherit", "inherit"], windowsHide: true, detached: true })',
      'child.once("spawn", () => child.unref())',
    ].join('\n'), announce, String(address.port)], undefined, controller.signal)
    const [socket] = await connected
    let received = ''
    socket.setEncoding('utf8').on('data', (chunk: string) => { received += chunk })
    try { await once(socket, 'end', { signal: deadline }) }
    finally { socket.destroy() }
    const [direct, descendant] = JSON.parse(received) as number[]
    assert.ok(Number.isSafeInteger(direct) && direct > 0 && Number.isSafeInteger(descendant) && descendant > 0)
    inheritedPid = descendant
    const directExited = () => {
      try { process.kill(direct, 0) }
      catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH')
        return true
      }
      return false
    }
    while (!directExited())
      await delay(10, undefined, { signal: deadline })

    controller.abort()
    const stillPending = Symbol('pending')
    const terminated = await Promise.race([running, delay(1500, stillPending, { ref: false })])
    assert.equal(terminated, undefined)
  }
  finally {
    controller.abort()
    if (inheritedPid) {
      try { process.kill(inheritedPid, 'SIGKILL') }
      catch { /* Already exited. */ }
    }
    server.close()
    await running
  }
})
