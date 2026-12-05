import { setTimeout as delay } from 'node:timers/promises'

import { describe, expect, it, vi } from 'vitest'

import { withVaultWriteLock } from './vault-lock'

// O lock é um só para a máquina, e os arquivos de teste rodam em paralelo: segurá-lo por
// segundos derruba os outros por timeout. Por isso a espera longa é simulada no relógio.
async function waiterAfter(elapsedMs: number) {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const holder = withVaultWriteLock(async () => {
    entered.resolve()
    await release.promise
  })
  await entered.promise
  // O prazo da segunda gravação é calculado nesta chamada, antes de o relógio andar.
  const waiter = withVaultWriteLock(async () => 'written').catch((error: Error) => error.message)
  const now = performance.now.bind(performance)
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + elapsedMs)
  try {
    await delay(100)
    release.resolve()
    await holder
    return await waiter
  }
  finally {
    release.resolve()
    clock.mockRestore()
  }
}

describe('vault write lock waiting time', () => {
  it('still writes after a holder that used both PowerShell time limits', async () => {
    expect(await waiterAfter(30_000)).toBe('written')
  })

  it('gives up once the holder exceeds that time', async () => {
    expect(await waiterAfter(36_000)).toBe('Credential storage busy')
  })
})
