import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { createLiaSecretVault } from '@lia/core/secrets/vault'
import { describe, expect, it, vi } from 'vitest'

import { createAiConnectionService } from '../../main/ai-connection-service'

/**
 * PROMPT-39 static guarantees for the AI Settings page. The launcher test
 * runner is node-only by design, so the renderer contract is proven the same
 * way the shell is: source shape plus the boundaries the page must respect.
 *
 * The page is a VIEW. Main resolves providers, validates endpoints, stores the
 * key and writes the selection - the source must not duplicate any of that.
 */

function source(): string {
  return readFileSync(fileURLToPath(new URL('./views/AiResourcesView.vue', import.meta.url)), 'utf-8')
}

describe('AI Settings renderer (PROMPT-39)', () => {
  it('leaves a new profile without a selected provider or stored connection after loading the catalog', async () => {
    const repository = {
      read: async () => ({ revision: 0, records: [] }),
      mutate: vi.fn(),
    }
    const saveSelection = vi.fn()
    const service = createAiConnectionService({
      repository,
      vault: createLiaSecretVault({ filePath: 'unused', cipher: { available: () => false, encrypt: vi.fn(), decrypt: vi.fn() } }),
      readSelection: async () => undefined,
      saveSelection,
    })
    const catalog = service.catalog()
    expect(catalog.some(provider => provider.availability === 'ready' && provider.localOnly)).toBe(true)
    expect(catalog.some(provider => provider.availability === 'ready' && !provider.localOnly)).toBe(true)
    for (const id of [undefined, ...catalog.filter(provider => provider.availability === 'ready').map(provider => provider.definitionId)])
      expect(await service.read(id)).toMatchObject({ selected: false, connectionId: '', hasKey: false })
    expect(await service.getStartReadiness()).toEqual({ ok: false, code: 'selection-missing' })
    expect(repository.mutate).not.toHaveBeenCalled()
    expect(saveSelection).not.toHaveBeenCalled()
    const view = source()
    const load = view.slice(view.indexOf('async function load()'), view.indexOf('function edited()'))
    expect(load).not.toMatch(/applyState|selectProvider|aiConnectionSave/)
    expect(load).toContain('props.aiEntry?.source')
  })

  it('a: lists providers from the Main catalog instead of hardcoding a service', () => {
    const view = source()
    expect(view).toContain('props.api.aiProviders()')
    expect(view).toContain('provider.definitionId')
    expect(view).toContain('provider.availability')
    // No provider literal drives the page: the id must come from the catalog.
    expect(view).not.toMatch(/definitionId:\s*'groq'/)
    expect(view).not.toContain('api.groq.com')
  })

  it('b: keeps unavailable providers visible but not configurable', () => {
    const view = source()
    expect(view).toContain('provider.availability !== \'ready\'')
    expect(view).toContain(':disabled="provider.availability !== \'ready\' || !!busy"')
    expect(view).toContain('provider.unavailableReason')
    // The form only renders for a manageable provider.
    expect(view).toContain('v-else-if="activeProvider && manageable"')
  })

  it('c: every Main call carries the provider definition id - never an implicit provider', () => {
    const view = source()
    expect(view).toContain('props.api.aiConnectionGet(definitionId)')
    expect(view).toContain('props.api.aiConnectionModels(activeId.value)')
    expect(view).toContain('props.api.aiConnectionTest(activeId.value)')
    expect(view).toContain('providerId: activeId.value')
  })

  it('d: saves the model id verbatim and offers a manual id when discovery is incomplete', () => {
    const view = source()
    // Manual entry shares the same field the save sends; only surrounding
    // whitespace is trimmed, the id is never rewritten.
    expect(view).toContain('const modelId = form.modelId.trim()')
    expect(view).toContain('...(modelId ? { modelId } : {})')
    expect(view).toContain('id="ai-model"')
    expect(view).toContain('text.manualToggle')
    expect(view).toContain('text.manualHelp')
    // Discovery results never discard the already chosen model.
    expect(view).toContain('modelOptions')
  })

  it('e: never persists or logs a secret in the renderer', () => {
    const view = source()
    expect(view).not.toContain('localStorage')
    expect(view).not.toContain('sessionStorage')
    expect(view).not.toContain('console.log')
    expect(view).not.toContain('console.debug')
    // The draft key is cleared after the explicit save and on unmount.
    expect(view.match(/form\.apiKey = ''/g)?.length).toBeGreaterThanOrEqual(3)
    // The key is write-only: it is never read back from state.
    expect(view).not.toMatch(/state\.apiKey/)
  })

  it('drops the spaces that come along with a pasted key', () => {
    // Main refuses a key with outer whitespace, and the masked field hides it.
    expect(source()).toContain('v-model.trim="form.apiKey"')
  })

  it('f: surfaces the Main-typed failure codes, including the approved host rule', () => {
    const view = source()
    for (const code of ['credentials', 'unconfirmed-host', 'provider-unavailable', 'stage-running', 'protocol', 'timeout'])
      expect(view, code).toContain(`'${code}'`)
    // Changing the host requires the explicit confirmation checkbox.
    expect(view).toMatch(/\.\.\.\(hostChanged\.value && confirmHost\.value \? \{ confirmHostChange: true \} : \{\}\)/)
    expect(view).toContain('text.confirmHost')
  })

  it('g: shows the persisted selection after reopening the launcher', () => {
    const view = source()
    expect(view).toContain('selected.value = state.selected === true')
    expect(view).toContain('text.inUse')
    expect(view).toContain('text.current')
  })

  it('gives capability and connection facts their own visible, accessible names in both languages', () => {
    const overview = readFileSync(new URL('./views/ai/AiOverview.vue', import.meta.url), 'utf-8')
    for (const [id, label, pt, en] of [
      ['ov-capabilities-title', 'capabilities', 'O que o modelo faz', 'What the model does'],
      ['ov-connection-title', 'connection', 'Conexão', 'Connection'],
    ]) {
      expect(overview).toContain(`role="group" aria-labelledby="${id}"`)
      expect(overview).toContain(`id="${id}" class="brain-group-title">{{ t.${label} }}`)
      expect(overview).toContain(`${label}: '${pt}'`)
      expect(overview).toContain(`${label}: '${en}'`)
    }
  })
})
