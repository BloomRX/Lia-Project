import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler) },
}))

const { registerLiaIpc } = await import('./ipc')

/** `lia:hub:catalog` lê o índice publicado pelo Hub para Diagnósticos. */
describe('lia:hub:catalog', () => {
  let home: string
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'lia-hub-catalog-'))
    vi.stubEnv('LIA_AGENTHUB_HOME', home)
    vi.stubEnv('LIA_AGENTHUB_CLI', undefined)
    handlers.clear()
    registerLiaIpc({} as never, { marks: () => [] } as never)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(home, { force: true, recursive: true })
  })

  const read = () => handlers.get('lia:hub:catalog')!() as Promise<Record<string, unknown>>

  it('says the catalog is missing when the Hub has not published one', async () => {
    expect(await read()).toEqual({ status: 'missing', cliConfigured: false })
  })

  it('returns the active capabilities and only a yes/no about the CLI', async () => {
    await mkdir(join(home, 'Comum', 'Capacidades'), { recursive: true })
    await writeFile(join(home, 'Comum', 'Capacidades', 'index.json'), JSON.stringify({
      schemaVersion: 1,
      scope: 'active',
      capabilities: [
        { id: 'skill-a', name: 'Revisão de UI', type: 'agent-skill', lifecycle: 'active', path: join(home, 'package.lia-capability') },
        { id: 'old', name: 'Antiga', type: 'agent-skill', lifecycle: 'retired' },
      ],
    }))
    const cli = join(home, 'hub.exe')
    await writeFile(cli, '')
    vi.stubEnv('LIA_AGENTHUB_CLI', cli)
    const result = await read()
    expect(result).toEqual({ status: 'ready', capabilities: [{ name: 'Revisão de UI', type: 'agent-skill' }], cliConfigured: true })
  })

  it('does not count a relative CLI path as configured', async () => {
    vi.stubEnv('LIA_AGENTHUB_CLI', 'hub.exe')
    expect((await read()).cliConfigured).toBe(false)
  })

  it('does not count a missing file or a directory as the CLI', async () => {
    const cli = join(home, 'hub.exe')
    vi.stubEnv('LIA_AGENTHUB_CLI', cli)
    expect((await read()).cliConfigured).toBe(false)
    await mkdir(cli)
    expect((await read()).cliConfigured).toBe(false)
  })

  it.skipIf(process.platform !== 'win32')('does not count a non-exe file as the CLI on Windows', async () => {
    const cli = join(home, 'hub.txt')
    await writeFile(cli, '')
    vi.stubEnv('LIA_AGENTHUB_CLI', cli)
    expect((await read()).cliConfigured).toBe(false)
  })
})
