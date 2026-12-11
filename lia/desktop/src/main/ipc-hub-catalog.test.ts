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
  const saved = { home: process.env.LIA_AGENTHUB_HOME, cli: process.env.LIA_AGENTHUB_CLI }

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'lia-hub-catalog-'))
    process.env.LIA_AGENTHUB_HOME = home
    delete process.env.LIA_AGENTHUB_CLI
    handlers.clear()
    registerLiaIpc({} as never, { marks: () => [] } as never)
  })

  afterEach(async () => {
    for (const [key, value] of [['LIA_AGENTHUB_HOME', saved.home], ['LIA_AGENTHUB_CLI', saved.cli]] as const) {
      if (value === undefined)
        delete process.env[key]
      else
        process.env[key] = value
    }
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
        { id: 'skill-a', name: 'Revisão de UI', type: 'agent-skill', lifecycle: 'active' },
        { id: 'old', name: 'Antiga', type: 'agent-skill', lifecycle: 'retired' },
      ],
    }))
    process.env.LIA_AGENTHUB_CLI = join(home, 'hub.exe')
    const result = await read()
    expect(result).toEqual({ status: 'ready', capabilities: [{ id: 'skill-a', name: 'Revisão de UI', type: 'agent-skill' }], cliConfigured: true })
    expect(JSON.stringify(result)).not.toContain('hub.exe')
  })

  it('does not count a relative CLI path as configured', async () => {
    process.env.LIA_AGENTHUB_CLI = 'hub.exe'
    expect((await read()).cliConfigured).toBe(false)
  })
})
