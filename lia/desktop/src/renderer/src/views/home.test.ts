import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  firstRunChoicePayload,
  firstRunFromSavedConnections,
  firstRunPanelVisible,
  firstRunStep,
  homeAiChipVm,
  homeBlockerHintVm,
  homeConversationLabelVm,
  homeConversationStartingVm,
  readFirstRunProgress,
  writeFirstRunProgress,
} from './home-vm'

/**
 * Phase 8.0A-3: the migrated Lia Home, proven the launcher way - node-only
 * (the launcher test runner is node-only by design). Pure VM facts are
 * executed directly; the view's guarantees are structural: what Home
 * consumes (tokens/primitives, the EXISTING launch path and status
 * sources) and what it can never contain (AIRI branding, jargon, raw
 * colors, product logic).
 */

function readSource(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf-8')
}

const HOME_VUE = () => readSource('./HomeView.vue')
const HOME_VM = () => readSource('./home-vm.ts')

describe('home uses the 8.0A foundation (A)', () => {
  it('a: Home is built on the Lia primitives and semantic tokens', () => {
    const source = HOME_VUE()
    for (const primitive of ['LiaPanel', 'LiaButton', 'LiaStatusChip']) {
      expect(source, primitive).toContain(`import ${primitive} from '../components/lia/${primitive}.vue'`)
      expect(source, `${primitive} used`).toContain(`<${primitive}`)
    }
    const styleBlock = source.slice(source.indexOf('<style scoped>'))
    for (const token of [
      '--lia-space-3',
      '--lia-space-6',
      '--lia-space-8',
      '--lia-text-md',
      '--lia-text-xl',
      '--lia-text-secondary',
      '--lia-accent',
      '--lia-font-bold',
      '--lia-status-error',
      '--lia-status-warning',
    ]) {
      expect(styleBlock, token).toContain(`var(${token})`)
    }
  })
})

describe('the primary action keeps the existing launch path (B, F)', () => {
  it('b: "Conversar com Lia" still invokes api.conversar() exactly, with busy guard and refresh', () => {
    const source = HOME_VUE()
    expect(source).toContain('await props.api.conversar()')
    expect(source).toContain('result?.ok === false')
    expect(source).toContain('service is not ready')
    expect(source).toContain('serviço de IA não está pronto')
    expect(source).toContain('emit(\'refresh\')')
    expect(source).toContain(':disabled="busy || conversationStarting || conversationStopping || !readinessKnown || statusFailed"')
    expect(source).toContain('{{ statusFailed ? readinessCopy.talk : conversationLabel }}')
    expect(source).toContain("emit('open-ai')")
    expect(homeConversationLabelVm({ ai: { ready: false } })).toBe('Configurar IA')
  })

  it('f: the pure VM keeps the EXISTING status-source semantics (labels, phases, blocker)', () => {
    // Label follows the Stage phase contract, verbatim.
    expect(homeConversationLabelVm(undefined)).toBe('Verificando prontidão…')
    expect(homeConversationLabelVm({ ai: { ready: true } })).toBe('Conversar com Lia')
    expect(homeConversationLabelVm({ stage: { state: { phase: 'starting' } } })).toBe('Abrindo o palco…')
    expect(homeConversationLabelVm({ stage: { state: { phase: 'running' } } })).toBe('Conversando…')
    expect(homeConversationStartingVm({ stage: { state: { phase: 'starting' } } })).toBe(true)
    expect(homeConversationStartingVm({ stage: { state: { phase: 'running' } } })).toBe(false)

    // IA readiness derives from the SAME home-status fact.
    expect(homeAiChipVm({ ai: { ready: true } })).toEqual({ label: 'IA pronta', variant: 'ready' })
    expect(homeAiChipVm({ ai: { ready: false } })).toEqual({ label: 'IA a configurar', variant: 'warning' })
    expect(homeAiChipVm(undefined)).toEqual({ label: 'IA a configurar', variant: 'warning' })
    expect(homeAiChipVm({ ai: { ready: true } }, 'en-US')).toEqual({ label: 'AI ready', variant: 'ready' })
    expect(homeAiChipVm({ ai: { ready: false } }, 'en-US')).toEqual({ label: 'AI needs setup', variant: 'warning' })

    // The honest blocker appears only while IA is unconfigured.
    expect(homeBlockerHintVm({ ai: { ready: false } })).toContain('IA & Recursos')
    expect(homeBlockerHintVm({ ai: { ready: true } })).toBeUndefined()
    expect(homeBlockerHintVm(undefined)).toBeUndefined()
  })

  it('f2: voice readiness arrives as a shell prop - Home never opens its own state source', () => {
    const source = HOME_VUE()
    expect(source).toContain('readiness?: any')
    expect(source).toContain('voiceStatusChipVm(props.readiness, props.language)')
    // No direct IPC/provisioning calls from the view.
    expect(source).not.toContain('voiceProvisioningState')
    expect(source).not.toContain('window as any')
  })
})

describe('home stays product-clean (C, D, E)', () => {
  it('c: no AIRI branding anywhere in Home or its VM', () => {
    expect(HOME_VUE()).not.toMatch(/\bAIRI\b/i)
    expect(HOME_VM()).not.toMatch(/\bAIRI\b/i)
  })

  it('d: no backend/runtime jargon reaches the normal Home surface', () => {
    const forbidden = /kokoro|python|onnx|\bpip\b|venv|directml|alltalk|xtts|runtime home|runtimeHome|installDir|install dir|backend|huggingface/i
    expect(HOME_VUE()).not.toMatch(forbidden)
    expect(HOME_VM()).not.toMatch(forbidden)
  })

  it('e: no raw new hex/rgb colors in the Home styles', () => {
    const styleBlock = HOME_VUE().slice(HOME_VUE().indexOf('<style scoped>'))
    expect(styleBlock).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(styleBlock).not.toMatch(/\brgb\(|\brgba\(|\bhsl\(/i)
  })
})

describe('legacy ConfigView selection errors remain actionable', () => {
  it('sends the expected selection and presents managed/stale errors as accessible localized feedback', () => {
    const source = readSource('./ConfigView.vue')
    expect(source).toMatch(/\.\.\.\(providerTouched \|\| secretTouched \? \{ expectedPreferred \} : \{\}\)/)
    expect(source).toContain("result?.status === 'selection-owned-by-launcher'")
    expect(source).toContain("result?.status === 'stale-selection'")
    expect(source).toContain("result?.status === 'selection-read-failed'")
    expect(source).toContain('This AI service is managed by AI Settings.')
    expect(source).toContain('Este serviço de IA é gerenciado pelas Configurações de IA.')
    expect(source).toContain(":role=\"feedback === 'saved' ? 'status' : 'alert'\"")
    expect(source).toContain('{{ text[feedback] }}')
  })
})

describe('logic stays out of the view (G)', () => {
  it('g: no product/provisioning/business logic moved into the renderer view', () => {
    const source = HOME_VUE()
    // The view consumes the pure VM and existing state only.
    expect(source).toContain('from \'./home-vm\'')
    expect(source).not.toMatch(/inspect|provisioning|ensureKokoro|voiceRuntimeInstalled|spawn|child_process/i)
    // No config writes from Home EXCEPT the single canonical first-run
    // choice (8.0A-5): payload built by the pure VM, one seam call.
    expect((source.match(/updateConfig/g) ?? []).length).toBe(1)
    expect(source).toContain('await props.api?.updateConfig(payload)')
    // The VM itself is metadata-only: no IPC, no fs, no engine ids.
    const vm = HOME_VM()
    expect(vm).not.toMatch(/ipcRenderer|invoke|fetch\(|kokoro|engine/i)
  })
})

describe('home fits the shell (H)', () => {
  it('h: the page renders safely inside the shell structure - bounded width, scroll-friendly, no overflow traps', () => {
    const source = HOME_VUE()
    expect(source).toMatch(/<template>\s*<section class="home"[^>]*aria-labelledby="home-page-title">/)
    expect(source).toContain('title-id="home-page-title"')
    const styleBlock = source.slice(source.indexOf('<style scoped>'))
    // Bounded + centered inside the stage; never forces a width.
    expect(styleBlock).toContain('container-type: inline-size')
    expect(styleBlock).toContain('min-block-size: 100%')
    expect(styleBlock).toContain('@container (min-width: 550px)')
    expect(styleBlock).toContain('@container (min-width: 900px)')
    expect(source).toContain('<div class="home-hero-visual" aria-hidden="true">')
    expect(source).not.toContain('<LiaPanel class="home-hero">')
    expect(styleBlock).toContain('min-width: 0')
    // Wrapping chips never create a horizontal overflow line.
    expect(styleBlock).toContain('flex-wrap: wrap')
    // The shell still mounts Home as its default view.
    const app = readSource('../App.vue')
    expect(app).toContain('default: return HomeView')
    expect(app).toContain('import HomeView from \'./views/HomeView.vue\'')
  })
})

describe('Launcher first-use progress', () => {
  it('a: setup.completed=true hides the first-run panel', () => {
    expect(firstRunPanelVisible({ completed: true })).toBe(false)
    const source = HOME_VUE()
    expect(source).toContain('v-if="firstRunVisible"')
    expect(source).toContain('firstRunPanelVisible(props.setup)')
    expect(source).toContain('setupIncomplete.value && props.firstRunOpen !== false')
  })

  it('b: missing or false marker shows the panel (honest first-run)', () => {
    expect(firstRunPanelVisible(undefined)).toBe(true)
    expect(firstRunPanelVisible({})).toBe(true)
    expect(firstRunPanelVisible({ completed: false })).toBe(true)
    // The marker arrives through the shell's existing product-config seam.
    expect(HOME_VUE()).toContain('setup?: { completed?: boolean }')
    const app = readSource('../App.vue')
    expect(app).toContain('setup.value = config?.snapshot?.setup')
    expect(app).toContain('{ readiness, setup, setupPending, statusFailed, statusPending, step, firstRunOpen, progress')
  })

  it('c: "Texto e voz" enables voice while Presence is still pending', () => {
    expect(firstRunChoicePayload('complete')).toEqual({
      update: { voice: { enabled: true } },
    })
  })

  it('d: "Somente texto" disables voice while Presence is still pending', () => {
    expect(firstRunChoicePayload('textOnly')).toEqual({
      update: { voice: { enabled: false } },
    })
  })

  it('e: exactly ONE config update per selection, on the canonical seam', () => {
    const source = HOME_VUE()
    const calls = source.match(/updateConfig\(payload\)/g) ?? []
    expect(calls.length).toBe(1)
    expect(source).toContain('completing ? { update: { setup: { completed: true } } } : firstRunChoicePayload(choice)')
  })

  it('f: Home never calls the voice preparation machinery itself', () => {
    const source = HOME_VUE()
    // No direct installer/retry/state call and no raw channel names - the
    // voice-on choice simply lets the launcher's existing automatic flow
    // happen on its own.
    expect(source).not.toMatch(/installVoiceEngine|retryVoiceProvisioning|voiceEngineState|voiceProvisioningState/)
    expect(source).not.toContain('\'lia:')
  })

  it('g: the first-run marker never blocks Conversar (no modal, no gate)', () => {
    const source = HOME_VUE()
    // Conversar follows only conversation lifecycle, never the setup marker...
    expect(source).toContain(':disabled="busy || conversationStarting || conversationStopping || !readinessKnown || statusFailed"')
    // ...the first-run flag gates the panel and NOTHING else...
    expect((source.match(/v-if="firstRunVisible"/g) ?? []).length).toBe(1)
    expect(source).not.toMatch(/firstRun(Visible|Done|Busy).*conversar|conversar.*firstRun/i)
    // ...and there is no modal/forced-surface machinery anywhere on the page.
    expect(source).not.toMatch(/modal|overlay|backdrop/i)
  })

  it('h: the first-run surface is jargon-free product copy', () => {
    const source = HOME_VUE()
    expect(HOME_VM()).toContain('Como a Lia vai pensar?')
    expect(source).toContain('A Lia pode preparar a voz local automaticamente.')
    expect(source).toContain('Conversa sem voz. Você pode ativá-la depois.')
    // Same sweep as the normal Home surface: no implementation words.
    const forbidden = /python|onnx|\bpip\b|venv|directml|alltalk|xtts|backend|huggingface|installdir|install dir|runtimehome|runtime home|\bhash\b/i
    expect(source.slice(source.indexOf('<template>'), source.indexOf('</template>'))).not.toMatch(forbidden)
  })

  it('i: no raw new hex/rgb colors - the new panel rides semantic tokens', () => {
    const styleBlock = HOME_VUE().slice(HOME_VUE().indexOf('<style scoped>'))
    expect(styleBlock).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(styleBlock).not.toMatch(/rgba?\(/i)
    for (const variable of [...styleBlock.matchAll(/var\(([^)]+)\)/g)].map(match => match[1].trim()))
      expect(variable).toMatch(/^--lia-/)
  })

  it('restores the current step after a pause, partial connection save, or completed voice choice', () => {
    const entries = new Map<string, string>()
    const profile = {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    }
    const reopen = () => readFirstRunProgress(profile)
    expect(reopen()).toBeUndefined()
    expect(firstRunStep(reopen(), false)).toBe(1)
    expect(entries.size).toBe(0)
    writeFirstRunProgress(profile, { step: 1 })
    expect(firstRunStep(reopen(), false)).toBe(1)
    writeFirstRunProgress(profile, { step: 1, source: 'internet', providerId: 'ensaiado' })
    expect(reopen()).toEqual({ step: 1, source: 'internet', providerId: 'ensaiado' })
    expect(firstRunStep(reopen(), false)).toBe(1)
    expect(firstRunStep(reopen(), true)).toBe(2)
    writeFirstRunProgress(profile, { step: 2 })
    expect(firstRunStep(reopen(), true)).toBe(2)
    writeFirstRunProgress(profile, { step: 3 })
    expect(firstRunStep(reopen(), true)).toBe(3)
    writeFirstRunProgress(profile)
    expect(reopen()).toBeUndefined()
    expect(firstRunFromSavedConnections([])).toBeUndefined()
    expect(firstRunFromSavedConnections([{ definitionId: 'local', localOnly: true }])).toEqual({ step: 1, source: 'local', providerId: 'local' })
    expect(firstRunFromSavedConnections([{ definitionId: 'local', localOnly: true }, { definitionId: 'internet' }])).toEqual({ step: 1, hasSavedConnection: true })
  })
})
