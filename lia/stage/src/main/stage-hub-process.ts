import { Buffer } from 'node:buffer'
import { execFile, spawn } from 'node:child_process'
import { isAbsolute, join } from 'node:path'

const envelopeMaxBytes = 524_288
const callTimeoutMs = 40_000

function childEnvironment() {
  const allowed = new Set(['systemroot', 'windir', 'systemdrive', 'temp', 'tmp', 'path', 'pathext'])
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())))
}

export interface HubProcessResult {
  exitCode: number
  output: Buffer
}

export function invokeLocalHub(executable: string, args: readonly string[], input?: Buffer, signal?: AbortSignal): Promise<HubProcessResult | undefined> {
  if (signal?.aborted)
    return Promise.resolve(undefined)

  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      shell: false, windowsHide: true, stdio: 'pipe', env: childEnvironment(),
    })
    const chunks: Buffer[] = []
    let size = 0
    let invalid = false
    let stopping = false
    let escalation: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', stop)
    }
    const forceStop = () => {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL')
    }
    const stop = () => {
      if (stopping)
        return
      stopping = true
      invalid = true
      cleanup()
      child.stdin.destroy()
      child.stdout.destroy()
      child.stderr.destroy()
      if (child.exitCode !== null || child.signalCode !== null)
        return
      const systemRoot = process.env.SystemRoot
      if (process.platform === 'win32' && child.pid && systemRoot && isAbsolute(systemRoot)) {
        // The Windows onefile CLI runs the Python payload in a child of its bootloader.
        execFile(join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
          { windowsHide: true, env: childEnvironment(), timeout: 1500 }, (error) => {
            if (error)
              forceStop()
          })
        return
      }
      child.kill()
      escalation = setTimeout(forceStop, 250)
    }
    const timeout = setTimeout(stop, callTimeoutMs)
    signal?.addEventListener('abort', stop, { once: true })
    const receive = (chunk: Buffer, stdout: boolean) => {
      if (invalid)
        return
      size += chunk.byteLength
      if (size > envelopeMaxBytes) {
        stop()
        return
      }
      if (stdout)
        chunks.push(chunk)
    }
    child.stdout.on('data', chunk => receive(chunk, true))
    child.stderr.on('data', chunk => receive(chunk, false))
    child.on('error', () => { invalid = true })
    child.stdin.on('error', () => { invalid = true })
    child.on('close', (exitCode) => {
      cleanup()
      clearTimeout(escalation)
      resolve(invalid || exitCode === null ? undefined : { exitCode, output: Buffer.concat(chunks) })
    })
    child.stdin.end(input)
  })
}
