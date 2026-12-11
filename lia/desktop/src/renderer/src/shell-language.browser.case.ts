import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { page } from 'vitest/browser'

import { LIA_AI_PROVIDER_CATALOG } from '../../../../core/src/providers/catalog'

import App from './App.vue'
import VoiceEngineCard from './components/VoiceEngineCard.vue'
import ConfigView from './views/ConfigView.vue'
import DiagnosticsView from './views/DiagnosticsView.vue'
import VoiceView from './views/VoiceView.vue'
import { writeFirstRunProgress } from './views/home-vm'

import './styles.css'
import './styles/lia-tokens.css'

type LiaEvent = { event: string, detail?: string }

function button(container: HTMLElement, label: string) {
  const found = [...container.querySelectorAll('button')].find((item) => {
    const title = item.getAttribute('aria-labelledby')
    return item.getAttribute('aria-label') === label || (title && document.getElementById(title)?.textContent === label) || item.textContent?.trim() === label
  })
  expect(found, label).toBeDefined()
  return found!
}

function fixture(language = 'pt-BR') {
  let savedLanguage = language
  const listeners = new Set<(payload: LiaEvent) => void>()
  function event(name: string, detail?: string) {
    for (const listener of listeners)
      listener({ event: name, detail })
  }
  const api = {
    homeStatus: vi.fn().mockResolvedValue({}),
    voiceProvisioningState: vi.fn().mockResolvedValue(undefined),
    productConfig: vi.fn(async () => ({ status: 'ok', filePath: 'profile.json', snapshot: { preferences: { language: savedLanguage }, setup: { completed: true } } })),
    onLiaEvent: vi.fn((callback: (payload: LiaEvent) => void) => {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    }),
    updateConfig: vi.fn(async (payload: { update: { preferences?: { language: string } } }) => {
      savedLanguage = payload.update.preferences?.language ?? savedLanguage
      event('lia-app.config-updated')
      return { status: 'ok' }
    }),
  }
  Object.assign(window, { liaApi: api })
  return { api, event }
}

async function chooseLanguage(container: HTMLElement, language: string) {
  const select = container.querySelector<HTMLSelectElement>('select[name=language]')!
  select.value = language
  select.dispatchEvent(new Event('change', { bubbles: true }))
  container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

afterEach(() => {
  delete (window as any).liaApi
  writeFirstRunProgress(window.localStorage)
})

describe('saved Launcher language in the real DOM', () => {
  it('can retry a failed catalog read and leaves the saved connection intact on a failed provider switch', async () => {
    const { api } = fixture()
    const providers = [
      { definitionId: 'one', label: 'Serviço de ensaio um', baseUrl: 'https://one.example.invalid/v1', availability: 'ready', description: '' },
      { definitionId: 'two', label: 'Serviço de ensaio dois', baseUrl: 'https://two.example.invalid/v1', availability: 'ready', description: '' },
    ]
    const current = { definitionId: 'one', modelId: 'saved-model', baseUrl: providers[0]!.baseUrl, connectionId: 'connection-one', selected: true, revision: 1 }
    const failedRead = Promise.withResolvers<never>()
    Object.assign(api, {
      aiProviders: vi.fn().mockRejectedValueOnce(new Error('PRIVATE_SENTINEL')).mockResolvedValue(providers),
      aiConnectionGet: vi.fn().mockResolvedValueOnce(current).mockResolvedValueOnce(current).mockReturnValueOnce(failedRead.promise),
    })
    const screen = await render(App)
    button(screen.container, 'IA & Recursos').click()
    const retry = () => screen.container.querySelector<HTMLButtonElement>('.ai-workspace .lia-button')
    await vi.waitFor(() => expect(retry()?.textContent).toContain('Recarregar serviços'))
    expect(screen.container.textContent).not.toContain('PRIVATE_SENTINEL')
    retry()!.click()
    await vi.waitFor(() => expect(screen.container.querySelector('.lia-ai-model')?.textContent).toBe('saved-model'))
    button(screen.container, 'Configurar').click()
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Modelo salvo: saved-model'))
    const other = () => [...screen.container.querySelectorAll<HTMLButtonElement>('.provider-card')].find(item => item.textContent?.includes('Serviço de ensaio dois'))
    other()!.click()
    await vi.waitFor(() => expect(other()?.disabled).toBe(true))
    expect(screen.container.querySelector('form.ai-form')).toBeNull()
    failedRead.reject(new Error('UNSAFE_PROVIDER_DETAILS'))
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Modelo salvo: saved-model'))
    expect(screen.container.querySelector<HTMLInputElement>('#ai-address')?.value).toBe(providers[0]!.baseUrl)
    expect(screen.container.textContent).not.toContain('UNSAFE_PROVIDER_DETAILS')
  })

  it('uses the app artwork and keeps the same titlebar states and heading structure across Launcher pages', async () => {
    const { api, event } = fixture()
    api.homeStatus.mockResolvedValue({ ai: { ready: true }, stage: { state: { phase: 'stopped' } } })
    api.voiceProvisioningState.mockResolvedValue({ state: 'disabled' })
    const screen = await render(App)
    const mark = screen.container.querySelector<HTMLImageElement>('img.brand-mark')
    expect(mark?.getAttribute('src')).toContain('IconAppToolBar')
    expect(mark?.alt).toBe('')
    const chips = () => [...screen.container.querySelectorAll('.lia-titlebar .lia-status-chip')].map(chip => chip.textContent?.trim())
    await vi.waitFor(() => expect(chips()).toEqual(['IA pronta', 'Voz: Desativada', 'Stage parado']))
    for (const [destination, heading] of [
      ['Início', 'Início'], ['IA & Recursos', 'IA & Recursos'], ['Voz', 'Voz da Lia'],
      ['Diagnósticos', 'Diagnósticos'], ['Configuração', 'Configuração'],
    ]) {
      const link = button(screen.container, destination!)
      link.click()
      await vi.waitFor(() => expect(screen.container.querySelector('.editorial-heading h2')?.textContent).toBe(heading))
      expect(screen.container.querySelector('.editorial-heading svg')?.getAttribute('aria-hidden')).toBe('true')
      expect(screen.container.querySelector('.editorial-heading p')?.textContent).toBeTruthy()
      expect(link.getAttribute('aria-current')).toBe('page')
      expect(chips()).toEqual(['IA pronta', 'Voz: Desativada', 'Stage parado'])
    }
    const pendingStatus = Promise.withResolvers<{ ai: { ready: boolean }, stage: { state: { phase: string } } }>()
    const calls = api.homeStatus.mock.calls.length
    api.homeStatus.mockReturnValueOnce(pendingStatus.promise)
    event('lia-app.stage-state', 'running')
    await vi.waitFor(() => expect(chips()).toEqual(['IA pronta', 'Voz: Desativada', 'Stage aberto']))
    expect(api.homeStatus).toHaveBeenCalledTimes(calls + 1)
    pendingStatus.resolve({ ai: { ready: true }, stage: { state: { phase: 'running' } } })
  })

  it('keeps the saved model visible while inspecting another connection', async () => {
    const { api } = fixture()
    const names = ['Primeiro serviço de ensaio', 'Segundo serviço de ensaio']
    const rows = names.map((label, index) => ({
      availability: 'ready',
      baseUrl: 'https://example.invalid/v1',
      definitionId: String(index),
      description: 'Serviço de teste',
      label,
    }))
    const saved = { ...rows[0], connectionId: 'one', hasKey: true, modelId: 'guardado', selected: true, revision: 1 }
    Object.assign(api, {
      aiProviders: vi.fn().mockResolvedValue(rows),
      aiConnectionGet: vi.fn(async id => id === '1' ? { ...rows[1], selected: false, revision: 1 } : saved),
    })
    const screen = await render(App)
    button(screen.container, 'IA & Recursos').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.lia-ai-model')?.textContent).toBe('guardado'))
    const group = (titleId: string) => screen.container.querySelector(`[role="group"][aria-labelledby="${titleId}"]`)
    expect(group('ov-capabilities-title')?.querySelector('p')?.textContent).toBe('O que o modelo faz')
    expect(group('ov-capabilities-title')?.querySelector('li')?.textContent).toBe('Conversa de texto')
    expect(group('ov-connection-title')?.querySelector('p')?.textContent).toBe('Conexão')
    expect(group('ov-connection-title')?.textContent).toContain('Chave protegida neste computador')
    button(screen.container, 'Configurar').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.provider-card')).not.toBeNull())
    const inspect = [...screen.container.querySelectorAll<HTMLButtonElement>('.provider-card')]
      .find(item => item.textContent?.includes(names[1]!))!
    inspect.click()
    await vi.waitFor(() => expect(inspect.getAttribute('aria-pressed')).toBe('true'))
    expect(screen.container.querySelector('.lia-ai-model')?.textContent).toBe('guardado')
    expect(inspect.textContent).not.toContain('Em uso pela Lia')
    expect(api.updateConfig).not.toHaveBeenCalled()
    button(screen.container, 'Voltar à visão geral').click()
    await vi.waitFor(() => expect(group('ov-connection-title')?.textContent).toContain('Chave protegida neste computador'))
    expect(group('ov-connection-title')?.textContent).toContain('Conexão salva')
  })

  it('expires address approval and keeps discovery tied to the saved connection', async () => {
    const { api } = fixture()
    const provider = {
      availability: 'ready',
      baseUrl: 'https://one.example.invalid/v1',
      definitionId: 'service',
      label: 'Serviço de ensaio',
      description: '',
    }
    Object.assign(api, {
      aiProviders: vi.fn().mockResolvedValue([provider]),
      aiConnectionGet: vi.fn().mockResolvedValue({ ...provider, connectionId: 'saved', selected: true, modelId: 'm', revision: 4 }),
    })
    const screen = await render(App)
    button(screen.container, 'IA & Recursos').click()
    const address = () => screen.container.querySelector<HTMLInputElement>('#ai-address')!
    const confirmation = () => screen.container.querySelector<HTMLInputElement>('.ai-form .key-option input')!
    await vi.waitFor(() => expect(screen.container.querySelector('.lia-ai-model')).not.toBeNull())
    button(screen.container, 'Configurar').click()
    await vi.waitFor(() => expect(address()?.value).toBe(provider.baseUrl))
    function editAddress(url: string) {
      address().value = url
      address().dispatchEvent(new Event('input', { bubbles: true }))
    }
    editAddress('https://two.example.invalid/v1')
    await vi.waitFor(() => expect(confirmation()?.checked).toBe(false))
    confirmation().click()
    await vi.waitFor(() => expect(button(screen.container, 'Salvar conexão').disabled).toBe(false))
    expect(button(screen.container, 'Buscar modelos disponíveis').disabled).toBe(true)
    editAddress('https://three.example.invalid/v1')
    await vi.waitFor(() => expect(button(screen.container, 'Salvar conexão').disabled).toBe(true))
    expect(confirmation()?.checked).toBe(false)
  })

  it('reads current readiness when returning from AI settings', async () => {
    const { api } = fixture()
    api.homeStatus.mockResolvedValueOnce({ ai: { ready: false } }).mockResolvedValue({ ai: { ready: true } })
    const screen = await render(App)
    await vi.waitFor(() => expect(button(screen.container, 'Configurar IA')).toBeDefined())
    button(screen.container, 'IA & Recursos').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.editorial-heading h2')?.textContent).toBe('IA & Recursos'))
    button(screen.container, 'Início').click()
    await vi.waitFor(() => expect(button(screen.container, 'Conversar com Lia').disabled).toBe(false))
    expect(api.homeStatus).toHaveBeenCalledTimes(2)
  })

  it('distinguishes a failed readiness read from setup and recovers through one explicit retry', async () => {
    const { api } = fixture()
    const retry = Promise.withResolvers<{ ai: { ready: boolean } }>()
    api.homeStatus.mockRejectedValueOnce(new Error('PRIVATE_SENTINEL')).mockReturnValueOnce(retry.promise)
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Não foi possível verificar a prontidão.'))
    expect(screen.container.textContent).not.toContain('PRIVATE_SENTINEL')
    expect(screen.container.textContent).not.toContain('IA a configurar')
    expect(button(screen.container, 'Conversar com Lia').disabled).toBe(true)
    button(screen.container, 'Tentar de novo').click()
    await vi.waitFor(() => expect(button(screen.container, 'Tentar de novo').disabled).toBe(true))
    expect(api.homeStatus).toHaveBeenCalledTimes(2)
    retry.resolve({ ai: { ready: true } })
    await vi.waitFor(() => expect(button(screen.container, 'Conversar com Lia').disabled).toBe(false))
    expect(screen.container.textContent).not.toContain('Não foi possível verificar a prontidão.')
  })

  it('shows a localized recovery path for a read failure reported by the Main', async () => {
    const { api } = fixture('en-US')
    api.homeStatus.mockResolvedValue({ ai: { ready: false }, config: { status: 'read-error' } })
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Could not check readiness.'))
    expect(button(screen.container, 'Talk to Lia').disabled).toBe(true)
    button(screen.container, 'Open Diagnostics').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.logbar')).not.toBeNull())
  })

  it('keeps the newer readiness when an older Launcher status response arrives late', async () => {
    const { api, event } = fixture()
    const older = Promise.withResolvers<{ ai: { ready: boolean } }>()
    api.homeStatus.mockReturnValueOnce(older.promise).mockResolvedValue({ ai: { ready: true } })
    const screen = await render(App)
    await vi.waitFor(() => expect(api.onLiaEvent).toHaveBeenCalled())
    event('lia-app.config-updated')
    await vi.waitFor(() => button(screen.container, 'Conversar com Lia'))
    older.resolve({ ai: { ready: false } })
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(button(screen.container, 'Conversar com Lia').disabled).toBe(false)
  })

  it('switches Portuguese to English and back after saving, without remounting the shell', async () => {
    const { api, event } = fixture()
    const screen = await render(App)
    await vi.waitFor(() => expect(api.onLiaEvent).toHaveBeenCalled())
    button(screen.container, 'Configuração').click()
    await vi.waitFor(() => expect(screen.container.querySelector<HTMLSelectElement>('select[name=language]')?.value).toBe('pt-BR'))
    await chooseLanguage(screen.container, 'en-US')
    await vi.waitFor(() => expect(screen.container.querySelector('.settings')?.textContent).toContain('Settings'))
    expect(screen.container.textContent).toContain('Home')
    expect(screen.container.textContent).toContain('AI & Resources')
    expect(screen.container.textContent).toContain('Diagnostics')
    expect(screen.container.querySelector('.lia-titlebar .lc-status')?.textContent).toContain('Voice:')
    expect(document.documentElement.lang).toBe('en-US')
    expect(screen.container.textContent).toContain('Configuration saved.')
    expect(screen.container.textContent).toContain('Product language')
    expect(screen.container.querySelector('input[type=password]')?.getAttribute('placeholder')).toBe('enter to replace; stored only in the vault')
    await page.screenshot({ path: '__screenshots__/shell-config-en.png' })
    const reads = api.productConfig.mock.calls.length
    event('lia-app.stage-log')
    await Promise.resolve()
    expect(api.productConfig).toHaveBeenCalledTimes(reads)
    await chooseLanguage(screen.container, 'pt-BR')
    await vi.waitFor(() => expect(screen.container.querySelector('.settings')?.textContent).toContain('Configuração'))
    expect(screen.container.textContent).toContain('Configuração salva.')
    expect(screen.container.querySelector('.lia-titlebar .lc-status')?.textContent).toContain('Voz:')
    expect(document.documentElement.lang).toBe('pt-BR')
    await page.screenshot({ path: '__screenshots__/shell-config-pt.png' })
  })

  it('keeps the saved English locale on failed save and presents a safe translated error', async () => {
    const { api } = fixture('en-US')
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.querySelector('.settings')?.textContent).toContain('Settings'))
    button(screen.container, 'Settings').click()
    await vi.waitFor(() => expect(screen.container.querySelector<HTMLSelectElement>('select[name=language]')?.value).toBe('en-US'))
    api.updateConfig.mockRejectedValueOnce(new Error('PRIVATE_SENTINEL'))
    await chooseLanguage(screen.container, 'pt-BR')
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Could not save the configuration. Try again.'))
    expect(screen.container.textContent).not.toContain('PRIVATE_SENTINEL')
    expect(screen.container.querySelector('.settings')?.textContent).toContain('Settings')
  })

  it('localizes loading, pending save and resolved save failures without exposing details', async () => {
    let finishLoad!: (value: any) => void
    let finishSave!: (value: any) => void
    const api = {
      productConfig: vi.fn(() => new Promise((resolve) => { finishLoad = resolve })),
      updateConfig: vi.fn(() => new Promise((resolve) => { finishSave = resolve })),
    }
    const screen = await render(ConfigView, { props: { api, status: {}, language: 'en-US' } })
    expect(screen.container.textContent).toContain('Loading configuration…')
    expect(screen.container.querySelector('form')).toBeNull()
    finishLoad({ status: 'ok', snapshot: { preferences: { language: 'en-US' } } })
    await vi.waitFor(() => expect(screen.container.querySelector<HTMLSelectElement>('select[name=language]')).not.toBeNull())
    await chooseLanguage(screen.container, 'pt-BR')
    await vi.waitFor(() => expect(button(screen.container, 'Saving…').disabled).toBe(true))
    finishSave({ status: 'failed', message: 'PRIVATE_SENTINEL' })
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Could not save the configuration. Try again.'))
    expect(screen.container.textContent).not.toContain('PRIVATE_SENTINEL')
    expect(button(screen.container, 'Save configuration').disabled).toBe(false)
  })

  it('uses Portuguese fallback and lets a failed configuration read retry', async () => {
    const api = { productConfig: vi.fn().mockRejectedValueOnce(new Error('PRIVATE_SENTINEL')).mockResolvedValue({ status: 'ok', snapshot: {} }) }
    const screen = await render(ConfigView, { props: { api, status: {}, language: 'es' } })
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Não foi possível carregar a configuração. Tente novamente.'))
    expect(screen.container.textContent).not.toContain('PRIVATE_SENTINEL')
    button(screen.container, 'Tentar novamente').click()
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Salvar configuração'))
  })

  it.each(['invalid', 'read-error', 'io-error'])('blocks resolved %s configuration reads until a successful retry', async (status) => {
    const api = {
      productConfig: vi.fn()
        .mockResolvedValueOnce({ status, filePath: 'PRIVATE_SENTINEL', error: 'PRIVATE_SENTINEL', snapshot: { preferences: { language: 'en-US' }, provider: { chat: { preferred: { providerId: 'PRIVATE_SENTINEL' } } } } })
        .mockResolvedValue({ status: 'ok', snapshot: { preferences: { language: 'en-US' } } }),
      updateConfig: vi.fn().mockResolvedValue({ status: 'ok' }),
    }
    const screen = await render(ConfigView, { props: { api, status: {}, language: 'en-US' } })
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Could not load the configuration. Try again.'))
    expect(screen.container.querySelector('form')).toBeNull()
    expect(screen.container.textContent).not.toContain('PRIVATE_SENTINEL')
    expect(screen.container.textContent).not.toContain('Configuration saved.')
    expect(api.updateConfig).not.toHaveBeenCalled()
    button(screen.container, 'Try again').click()
    await vi.waitFor(() => expect(screen.container.querySelector('form')).not.toBeNull())
    await chooseLanguage(screen.container, 'en-US')
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Configuration saved.'))
    expect(api.updateConfig).toHaveBeenCalledTimes(1)
  })

  it('lets a new profile explicitly create its missing configuration with Portuguese defaults', async () => {
    const api = {
      productConfig: vi.fn().mockResolvedValueOnce({ status: 'missing', filePath: 'new-profile.json' }).mockResolvedValue({ status: 'ok', snapshot: { preferences: { language: 'pt-BR' } } }),
      updateConfig: vi.fn().mockResolvedValue({ status: 'ok' }),
    }
    const screen = await render(ConfigView, { props: { api, status: {} } })
    await vi.waitFor(() => expect(screen.container.querySelector('form')).not.toBeNull())
    expect(api.updateConfig).not.toHaveBeenCalled()
    button(screen.container, 'Salvar configuração').click()
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Configuração salva.'))
    expect(api.updateConfig).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ preferences: { language: 'pt-BR' } }) }))
  })

  it('preserves the saved shell language when a later configuration read resolves invalid', async () => {
    const { api, event } = fixture('en-US')
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.querySelector('.settings')?.textContent).toContain('Settings'))
    const reads = api.productConfig.mock.calls.length
    api.productConfig.mockResolvedValueOnce({ status: 'invalid', filePath: 'profile.json', snapshot: { preferences: { language: 'pt-BR' }, setup: { completed: true } } })
    event('lia-app.config-updated')
    await vi.waitFor(() => expect(api.productConfig).toHaveBeenCalledTimes(reads + 1))
    expect(screen.container.querySelector('.settings')?.textContent).toContain('Settings')
  })
})

// Palavras que só existem em português; nomes próprios como Kokoro, Lia e Stage passam.
const portuguese = /[ãõçáéíóúâêôà]|\b(?:não|sim|voz|vozes|conexão|salvar|escolha|remover|testar|chave|servidor|ouvir|parar|instalar|atualizar|biblioteca|importar|pasta|estado|resumo|caminhos|dados|nenhum|nenhuma|configurar|selecionar|aguarde|carregando|entrar|sair|sua|seu|companhia|uma|conversa)\b/i

// Tudo o que a pessoa lê ou ouve de um leitor de tela, menos o nome dos idiomas no seletor.
function readable(container: HTMLElement) {
  const clone = container.cloneNode(true) as HTMLElement
  for (const option of clone.querySelectorAll('option[value="pt-BR"], style, script'))
    option.remove()
  const texts: string[] = []
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT)
  while (walker.nextNode())
    texts.push(walker.currentNode.textContent!.trim())
  for (const element of clone.querySelectorAll('*')) {
    for (const name of ['aria-label', 'placeholder', 'title', 'alt'])
      texts.push(element.getAttribute(name) ?? '')
  }
  return texts.filter(Boolean)
}

describe('English Launcher pages', () => {
  it.each(['Home', 'AI & Resources', 'Voice', 'Diagnostics', 'Settings'])('shows no Portuguese on %s', async (name) => {
    const { api } = fixture('en-US')
    // Os métodos que o caso não descreve respondem vazio, como um serviço ausente.
    const methods = new Map<string | symbol, unknown>(Object.entries(api))
    // O catálogo real: parte dos textos dele só existe em português.
    methods.set('aiProviders', vi.fn().mockResolvedValue(structuredClone(LIA_AI_PROVIDER_CATALOG)))
    Object.assign(window, {
      liaApi: new Proxy({}, {
        get: (_target, key) => {
          if (!methods.has(key))
            methods.set(key, vi.fn().mockResolvedValue(undefined))
          return methods.get(key)
        },
      }),
    })
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.querySelector('.settings')?.textContent).toContain('Settings'))
    button(screen.container, name).click()
    await new Promise(resolve => setTimeout(resolve, 300))
    if (name === 'AI & Resources') {
      expect(readable(screen.container)).toContain('How will Lia think?')
      expect(readable(screen.container)).not.toContain('OpenAI-compatible')
      button(screen.container, 'An online service').click()
      await vi.waitFor(() => expect(readable(screen.container)).toContain('OpenAI-compatible'))
    }
    const texts = readable(screen.container)
    expect(texts.length).toBeGreaterThan(8)
    expect(texts.filter(text => portuguese.test(text))).toEqual([])
    if (name === 'Voice') {
      // A biblioteca própria e o detalhe avançado ficam escondidos até serem abertos.
      screen.container.querySelector<HTMLInputElement>('input[value=custom]')!.closest('label')!.click()
      await new Promise(resolve => setTimeout(resolve, 200))
      screen.container.querySelector<HTMLButtonElement>('.advanced-toggle')!.click()
      await new Promise(resolve => setTimeout(resolve, 100))
      const custom = readable(screen.container)
      expect(custom).toContain('Import voice')
      expect(custom.filter(text => portuguese.test(text))).toEqual([])
    }
  })
})

describe('first-run choice language', () => {
  it.each([
    ['en-US', ['How will Lia think?', 'An online service', 'Set up later'], ['How would you like to hear Lia?', 'Text and voice', 'Text only', 'Conversation without voice. You can turn it on later.'], ['Shall we open the conversation?', 'Open conversation', 'Finish for now']],
    ['pt-BR', ['Como a Lia vai pensar?', 'Um serviço na internet', 'Configurar depois'], ['Como você quer ouvir a Lia?', 'Texto e voz', 'Somente texto', 'Conversa sem voz. Você pode ativá-la depois.'], ['Vamos abrir a conversa?', 'Abrir conversa', 'Deixar a conversa para depois']],
  ])('follows %s in all three steps', async (language, intelligence, voice, presence) => {
    const { api } = fixture(language)
    api.productConfig.mockResolvedValue({ status: 'ok', filePath: 'profile.json', snapshot: { preferences: { language }, setup: { completed: false } } })
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.querySelector('.home-first-run')).toBeTruthy())
    const check = (expected: string[]) => vi.waitFor(() => {
      const texts = readable(screen.container.querySelector('.home-first-run')!)
      for (const text of expected)
        expect(texts).toContain(text)
      if (language === 'en-US')
        expect(texts.filter(item => portuguese.test(item))).toEqual([])
    })
    await check(intelligence)
    api.homeStatus.mockResolvedValue({ ai: { ready: true } })
    button(screen.container, language === 'en-US' ? 'Voice' : 'Voz').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.voice-header')).toBeTruthy())
    button(screen.container, language === 'en-US' ? 'Home' : 'Início').click()
    await check(voice)
    button(screen.container, voice[2]!).click()
    await check(presence)
  })
})

describe('Launcher first-use setup', () => {
  const local = {
    availability: 'ready',
    baseUrl: 'http://127.0.0.1:9999/v1',
    definitionId: 'local-test',
    description: '',
    label: 'IA local',
    localOnly: true,
  }
  const online = {
    availability: 'ready',
    baseUrl: 'https://example.invalid/v1',
    definitionId: 'online-test',
    description: '',
    label: 'Serviço de ensaio',
  }

  it('keeps the fresh profile untouched through first-level choices and the online catalog', async () => {
    const { api } = fixture()
    api.productConfig.mockResolvedValue({ status: 'ok', filePath: 'profile.json', snapshot: { preferences: { language: 'pt-BR' }, setup: { completed: false } } })
    const aiConnectionSave = vi.fn()
    const aiConnectionGet = vi.fn().mockResolvedValue({ ...online, selected: false, connectionId: '', revision: 0 })
    Object.assign(api, { aiProviders: vi.fn().mockResolvedValue([online, local]), aiConnectionGet, aiConnectionSave })
    const screen = await render(App)
    await vi.waitFor(() => expect(screen.container.querySelector('.home-first-run')).toBeTruthy())
    expect(screen.container.querySelector('.provider-card, #ai-address')).toBeNull()
    button(screen.container, 'IA & Recursos').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.ai-first-run')).toBeTruthy())
    expect(button(screen.container, 'Neste computador').textContent).toContain('Recomendado')
    expect(screen.container.querySelector('.provider-card, #ai-address')).toBeNull()
    expect(screen.container.textContent).not.toContain(online.label)
    const metadataReads = aiConnectionGet.mock.calls.length
    button(screen.container, 'Um serviço na internet').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.provider-card')?.textContent).toContain(online.label))
    expect(screen.container.querySelector('.provider-card[aria-pressed=true], #ai-address')).toBeNull()
    expect(aiConnectionGet).toHaveBeenCalledTimes(metadataReads)
    screen.container.querySelector<HTMLButtonElement>('.provider-card')!.click()
    await vi.waitFor(() => expect(screen.container.querySelector<HTMLInputElement>('#ai-address')?.value).toBe(online.baseUrl))
    expect(aiConnectionSave).not.toHaveBeenCalled()
    expect(api.updateConfig).not.toHaveBeenCalled()
  })

  it('resumes the saved connection, then Voice and Presence across Launcher mounts', async () => {
    const { api } = fixture()
    let modelId: string | undefined
    let completed = false
    let connectionId = ''
    const state = () => ({ ...local, modelId, connectionId, selected: !!modelId, revision: 1 })
    const updateConfig = vi.fn(async ({ update }: { update: { setup?: { completed: boolean } } }) => {
      completed = update.setup?.completed ?? completed
      return { status: 'ok' }
    })
    const conversar = vi.fn().mockResolvedValue({ ok: true })
    Object.assign(api, {
      aiProviders: vi.fn().mockResolvedValue([online, local]),
      aiConnectionGet: vi.fn(async () => state()),
      aiConnectionSave: vi.fn(async (input: { modelId?: string }) => {
        modelId = input.modelId
        connectionId = 'test-connection'
        return { ok: true, state: state() }
      }),
      homeStatus: vi.fn(async () => ({ ai: { ready: !!modelId }, stage: { state: { phase: 'stopped' } } })),
      productConfig: vi.fn(async () => ({
        status: 'ok',
        snapshot: { setup: { completed }, provider: { chat: { preferred: modelId ? { modelId } : undefined } } },
      })),
      updateConfig,
      conversar,
    })
    let screen = await render(App)
    const click = (label: string) => button(screen.container, label).click()
    const finds = (selector: string) => vi.waitFor(() => expect(screen.container.querySelector(selector)).toBeTruthy())
    await finds('#home-ai-local')
    expect(screen.container.querySelector('.home-action, .home-status')).toBeNull()
    click('Configurar depois')
    await finds('.home-resume')
    expect(screen.container.querySelector('.home-action')).not.toBeNull()
    click('Continuar configuração')
    await finds('#home-ai-local')
    click('IA & Recursos')
    await finds('.ai-first-run')
    click('Início')
    await finds('#home-ai-local')
    expect(screen.container.querySelector('.home-resume, .provider-card, #ai-address')).toBeNull()
    click('Neste computador')
    await finds('#ai-address')
    click('Salvar conexão')
    await vi.waitFor(() => expect(screen.container.textContent).toContain('Endereço salvo. Escolha um modelo para conversar.'))
    click('Configurar depois')
    await finds('.home-resume')
    screen.unmount()
    screen = await render(App)
    await finds('.home-resume')
    click('Continuar de onde parou')
    await finds('#ai-address')
    expect(screen.container.querySelector<HTMLInputElement>('#ai-address')?.value).toBe(local.baseUrl)
    expect(screen.container.textContent).toContain('Endereço salvo. Escolha um modelo para conversar.')
    screen.container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
    await finds('input#ai-model')
    const input = screen.container.querySelector<HTMLInputElement>('#ai-model')!
    input.value = 'lia-ensaio'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    click('Salvar conexão')
    await vi.waitFor(() => expect(button(screen.container, 'Continuar para voz')).toBeTruthy())
    click('Continuar para voz')
    await vi.waitFor(() => expect(screen.container.querySelector('.home-first-run')?.textContent).toContain('Passo 2 de 3'))
    click('Pular por agora')
    await finds('.home-resume')
    click('Continuar de onde parou')
    await vi.waitFor(() => expect(button(screen.container, 'Somente texto')).toBeTruthy())
    click('Somente texto')
    await vi.waitFor(() => expect(screen.container.querySelector('.home-first-run')?.textContent).toContain('Passo 3 de 3'))
    expect(updateConfig).toHaveBeenCalledExactlyOnceWith({ update: { voice: { enabled: false } } })
    screen.unmount()
    screen = await render(App)
    await finds('.home-resume')
    click('Continuar de onde parou')
    await vi.waitFor(() => expect(button(screen.container, 'Abrir conversa').disabled).toBe(false))
    click('Abrir conversa')
    await vi.waitFor(() => expect(screen.container.querySelector('.home-first-run')).toBeNull())
    expect(conversar).toHaveBeenCalledTimes(1)
    expect(updateConfig).toHaveBeenLastCalledWith({ update: { setup: { completed: true } } })
  })
})

describe('voice import without an engine', () => {
  it.each([
    ['pt-BR', 'Importar voz', 'A importação de novas vozes está desativada nesta versão'],
    ['en-US', 'Import voice', 'Importing new voices is turned off in this version'],
  ])('disables the action and says why in %s', async (language, label, reason) => {
    const pickVoiceFiles = vi.fn().mockResolvedValue(['C:/vozes/minha.wav'])
    const api = new Map<string | symbol, unknown>([
      ['pickVoiceFiles', pickVoiceFiles],
      ['voiceImportAvailable', vi.fn().mockResolvedValue(false)],
      ['listVoices', vi.fn().mockResolvedValue([])],
      ['onLiaEvent', vi.fn(() => () => {})],
    ])
    const stub = new Proxy({}, {
      get: (_target, key) => {
        if (!api.has(key))
          api.set(key, vi.fn().mockResolvedValue(undefined))
        return api.get(key)
      },
    })
    Object.assign(window, { liaApi: stub })
    const screen = await render(VoiceView, { props: { api: stub, status: {}, language } })
    await new Promise(resolve => setTimeout(resolve, 200))
    screen.container.querySelector<HTMLInputElement>('input[value=custom]')!.closest('label')!.click()
    await vi.waitFor(() => expect(screen.container.textContent).toContain(reason))
    const action = button(screen.container, label)
    expect(action.disabled).toBe(true)
    expect(action.getAttribute('aria-describedby')).toBe('voice-import-unavailable')
    expect(screen.container.querySelector<HTMLInputElement>('.import-row input')!.disabled).toBe(true)
    action.click()
    expect(pickVoiceFiles).not.toHaveBeenCalled()
  })
})

describe('voice import notices', () => {
  async function importWith(language: string, result: unknown) {
    const api = new Map<string | symbol, unknown>([
      ['pickVoiceFiles', vi.fn().mockResolvedValue(['C:/vozes/minha.wav'])],
      ['importVoice', vi.fn().mockResolvedValue(result)],
      ['listVoices', vi.fn().mockResolvedValue([])],
      ['onLiaEvent', vi.fn(() => () => {})],
    ])
    const stub = new Proxy({}, {
      get: (_target, key) => {
        if (!api.has(key))
          api.set(key, vi.fn().mockResolvedValue(undefined))
        return api.get(key)
      },
    })
    Object.assign(window, { liaApi: stub })
    const screen = await render(VoiceView, { props: { api: stub, status: {}, language } })
    await new Promise(resolve => setTimeout(resolve, 200))
    screen.container.querySelector<HTMLInputElement>('input[value=custom]')!.closest('label')!.click()
    const label = language === 'en-US' ? 'Import voice' : 'Importar voz'
    await vi.waitFor(() => expect(screen.container.textContent).toContain(label))
    button(screen.container, label).click()
    return screen
  }

  it('keeps the success confirmation on screen after the list reloads', async () => {
    const screen = await importWith('pt-BR', { ok: true, value: { name: 'Aurora' } })
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(screen.container.textContent).toContain('Aurora')
  })

  it('translates a library refusal by its code in Portuguese and keeps the English detail', async () => {
    const refusal = { ok: false, error: 'duplicateName', message: 'A voice named "Aurora" already exists.' }
    const portugueseScreen = await importWith('pt-BR', refusal)
    await vi.waitFor(() => expect(portugueseScreen.container.textContent).toContain('Não foi possível importar: já existe uma voz com esse nome.'))
    portugueseScreen.unmount()
    const englishScreen = await importWith('en-US', refusal)
    await vi.waitFor(() => expect(englishScreen.container.textContent).toContain('Could not import: A voice named "Aurora" already exists.'))
  })
})

describe('product language choices', () => {
  const choices = (container: HTMLElement) => [...container.querySelector<HTMLSelectElement>('select[name=language]')!.options].map(item => item.value)

  async function settings(language: string) {
    const { api } = fixture(language)
    const screen = await render(ConfigView, { props: { api, status: {}, language } })
    await vi.waitFor(() => expect(screen.container.querySelector<HTMLSelectElement>('select[name=language]')).not.toBeNull())
    return { api, screen }
  }

  it('offers only the languages that have a translation', async () => {
    const { screen } = await settings('pt-BR')
    expect(choices(screen.container)).toEqual(['', 'pt-BR', 'en-US'])
  })

  it('keeps an untranslated saved language, explains it and does not change it on its own', async () => {
    const { api, screen } = await settings('es')
    expect(choices(screen.container)).toEqual(['', 'pt-BR', 'en-US', 'es'])
    expect(screen.container.querySelector<HTMLSelectElement>('select[name=language]')!.value).toBe('es')
    expect(screen.container.textContent).toContain('A Lia não tem tradução para este idioma')
    button(screen.container, 'Salvar configuração').click()
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalledTimes(1))
    expect(api.updateConfig.mock.calls[0]![0].update.preferences).toBeUndefined()
    await vi.waitFor(() => expect(button(screen.container, 'Salvar configuração').disabled).toBe(false))
    await chooseLanguage(screen.container, 'pt-BR')
    await vi.waitFor(() => expect(choices(screen.container)).toEqual(['', 'pt-BR', 'en-US']))
    expect(screen.container.textContent).not.toContain('não tem tradução')
  })
})

describe('active card choices', () => {
  const card = (container: HTMLElement) => container.querySelector<HTMLSelectElement>('select[name=activeCard]')!
  const imported = 'card-' + 'a'.repeat(64)

  async function settings(activeCardId: string) {
    const { api } = fixture()
    api.productConfig.mockResolvedValue({ status: 'ok', filePath: 'profile.json', snapshot: { preferences: { language: 'pt-BR' }, persona: { activeCardId } } })
    const screen = await render(ConfigView, { props: { api, status: {}, language: 'pt-BR' } })
    await vi.waitFor(() => expect(card(screen.container)).not.toBeNull())
    return { api, screen }
  }

  async function savedCard(api: { updateConfig: ReturnType<typeof vi.fn> }, container: HTMLElement) {
    button(container, 'Salvar configuração').click()
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalledTimes(1))
    return api.updateConfig.mock.calls[0]![0].update.persona
  }

  it.each(['', 'lia', 'lia-default'])('keeps the default card saved as "%s" without rewriting it', async (id) => {
    const { api, screen } = await settings(id)
    expect([...card(screen.container).options].map(item => item.value)).toEqual([id])
    expect(card(screen.container).selectedOptions[0]!.textContent!.trim()).toBe('Lia (padrão)')
    expect(await savedCard(api, screen.container)).toBeUndefined()
  })

  it('keeps an imported card and allows going back to the default', async () => {
    const { api, screen } = await settings(imported)
    expect([...card(screen.container).options].map(item => item.value)).toEqual(['lia-default', imported])
    expect(card(screen.container).selectedOptions[0]!.textContent).toContain('Cartão importado na conversa')
    card(screen.container).value = 'lia-default'
    card(screen.container).dispatchEvent(new Event('change', { bubbles: true }))
    expect(await savedCard(api, screen.container)).toEqual({ activeCardId: 'lia-default' })
    expect(api.updateConfig.mock.calls[0]![0].update.preferences).toBeUndefined()
  })

  it('explains a value that would stop every conversation without changing it on its own', async () => {
    const { api, screen } = await settings('aurora')
    expect(card(screen.container).value).toBe('aurora')
    expect(screen.container.textContent).toContain('Este valor não é um cartão, e a conversa não funciona com ele.')
    expect(await savedCard(api, screen.container)).toBeUndefined()
  })
})

describe('saving Settings and the voice selection', () => {
  const preferred = { providerId: 'openai-compatible-audio-speech', modelId: 'modelo-de-voz', voiceId: 'voz-um' }

  async function saveAfter(change: (container: HTMLElement) => void) {
    const { api } = fixture()
    api.productConfig.mockResolvedValue({ status: 'ok', filePath: 'profile.json', snapshot: { preferences: { language: 'pt-BR' }, voice: { tts: { preferred } } } })
    const screen = await render(ConfigView, { props: { api, status: {}, language: 'pt-BR' } })
    await vi.waitFor(() => expect(screen.container.querySelector('select[name=language]')).not.toBeNull())
    change(screen.container)
    button(screen.container, 'Salvar configuração').click()
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalledTimes(1))
    return (api.updateConfig.mock.calls[0]![0].update as { voice?: unknown }).voice
  }

  function type(container: HTMLElement, placeholder: string, value: string) {
    const input = container.querySelector<HTMLInputElement>('input[placeholder="' + placeholder + '"]')!
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  it('does not rewrite a voice that was not touched, which would drop its model', async () => {
    expect(await saveAfter((container) => {
      const language = container.querySelector<HTMLSelectElement>('select[name=language]')!
      language.value = 'en-US'
      language.dispatchEvent(new Event('change', { bubbles: true }))
    })).toBeUndefined()
  })

  it('saves the language without writing the legacy AI selection or credentials', async () => {
    const { api } = fixture()
    api.productConfig.mockResolvedValue({
      status: 'ok',
      filePath: 'profile.json',
      snapshot: {
        preferences: { language: 'pt-BR' },
        setup: { completed: true },
        provider: { chat: { preferred: { providerId: 'legacy-local', modelId: 'modelo-existente' } } },
      },
    } as Awaited<ReturnType<typeof api.productConfig>>)
    const screen = await render(ConfigView, { props: { api, status: {}, language: 'pt-BR' } })
    await vi.waitFor(() => expect(screen.container.querySelector('select[name=language]')).not.toBeNull())
    expect(screen.container.querySelector<HTMLDetailsElement>('.compatibility')?.open).toBe(false)
    await chooseLanguage(screen.container, 'en-US')
    await vi.waitFor(() => expect(api.updateConfig).toHaveBeenCalledWith({
      secrets: [],
      update: { preferences: { language: 'en-US' } },
    }))
  })

  it('keeps the model when only the voice of the same service changes', async () => {
    expect(await saveAfter(container => type(container, 'ex.: identificador da voz importada', 'voz-dois')))
      .toEqual({ tts: { preferred: { ...preferred, voiceId: 'voz-dois' } } })
  })

  it('does not carry the model over to another voice service', async () => {
    expect(await saveAfter(container => type(container, 'identificador do serviço de voz', 'kokoro')))
      .toEqual({ tts: { preferred: { providerId: 'kokoro', voiceId: 'voz-um' } } })
  })
})

describe('Diagnostics load states', () => {
  const marks = [{ ms: 12, name: 'janela pronta' }]

  it('says what failed instead of showing an empty result, and retries only that part', async () => {
    const api = {
      timings: vi.fn().mockRejectedValueOnce(new Error('ipc')).mockResolvedValue(marks),
      bridge: vi.fn().mockResolvedValue({ model: 'modelo-um' }),
    }
    const screen = await render(DiagnosticsView, { props: { api, status: {} } })
    await vi.waitFor(() => expect(screen.container.querySelector('[role=alert]')?.textContent).toContain('Não foi possível ler as marcas de inicialização.'))
    expect(screen.container.textContent).not.toContain('nenhuma marca registrada ainda')
    expect(screen.container.querySelector('pre')?.textContent).toContain('modelo-um')

    button(screen.container, 'Tentar de novo').click()
    await vi.waitFor(() => expect(screen.container.textContent).toContain('janela pronta'))
    expect(screen.container.querySelector('[role=alert]')).toBeNull()
    expect(api.bridge).toHaveBeenCalledTimes(1)
  })

  it('shows the loading state and translates the failure of the stage contract', async () => {
    const pending = Promise.withResolvers<never>()
    const api = { timings: vi.fn().mockResolvedValue([]), bridge: vi.fn(() => pending.promise) }
    const screen = await render(DiagnosticsView, { props: { api, status: {}, language: 'en-US' } })
    await vi.waitFor(() => expect(screen.container.querySelector('[role=status]')?.textContent).toContain('Loading…'))
    expect(screen.container.querySelector('pre')).toBeNull()
    pending.reject(new Error('ipc'))
    await vi.waitFor(() => expect(screen.container.querySelector('[role=alert]')?.textContent).toContain('Could not read the Stage contract.'))
    button(screen.container, 'Try again')
  })
})

describe('Diagnostics: Lia Agent Hub catalog', () => {
  const capabilities = [
    { name: 'Revisão de UI', type: 'agent-skill' },
    { name: 'Stitch', type: 'mcp-server' },
    { name: 'Evidência visual', type: 'agent-skill' },
  ]

  it('counts the published capabilities, groups them by type and says listing grants nothing', async () => {
    const api = { timings: vi.fn().mockResolvedValue([]), bridge: vi.fn().mockResolvedValue({}), hubCatalog: vi.fn().mockResolvedValue({ status: 'ready', capabilities, cliConfigured: true }) }
    const screen = await render(DiagnosticsView, { props: { api, status: {} } })
    await vi.waitFor(() => expect(screen.container.textContent).toContain('3 capacidades ativas publicadas'))
    const card = screen.container.querySelector('.hub')!
    expect(card.textContent).toContain('Habilidade de agente (2) · Servidor MCP (1)')
    expect(card.textContent).toContain('Revisão de UI')
    expect(card.textContent).toMatch(/CLI local do Hub para o Stage\s*sim/)
    expect(card.textContent).toContain('não dá permissão')
    expect(card.textContent).not.toContain('agent-skill')
  })

  it('tells a missing catalog apart from a failed reading, and reads again', async () => {
    const hubCatalog = vi.fn()
      .mockResolvedValueOnce({ status: 'unavailable', cliConfigured: true })
      .mockResolvedValueOnce({ status: 'missing', cliConfigured: false })
    const api = { timings: vi.fn().mockResolvedValue([]), bridge: vi.fn().mockResolvedValue({}), hubCatalog }
    const screen = await render(DiagnosticsView, { props: { api, status: {}, language: 'en-US' } })
    await vi.waitFor(() => expect(screen.container.querySelector('.hub [role=alert]')?.textContent).toContain('Could not read the Lia Agent Hub catalog.'))
    expect(screen.container.querySelector('.hub')?.textContent).toMatch(/Local Hub CLI for the Stage\s*yes/)
    button(screen.container, 'Read catalog again').click()
    await vi.waitFor(() => expect(screen.container.querySelector('.hub [role=status]')?.textContent).toContain('has not published a catalog for this profile'))
    expect(screen.container.querySelector('.hub')?.textContent).toMatch(/Local Hub CLI for the Stage\s*no/)
    expect(screen.container.querySelector('.hub [role=alert]')).toBeNull()
    expect(api.timings).toHaveBeenCalledTimes(1)
  })

  it('announces loading, then an empty published catalog in English', async () => {
    const catalog = Promise.withResolvers<{ status: 'ready', capabilities: [], cliConfigured: boolean }>()
    const api = { timings: vi.fn().mockResolvedValue([]), bridge: vi.fn().mockResolvedValue({}), hubCatalog: () => catalog.promise }
    const screen = await render(DiagnosticsView, { props: { api, status: {}, language: 'en-US' } })
    const card = screen.container.querySelector('.hub')!
    const status = card.querySelector('[role=status]')!
    expect(status.textContent).toContain('Loading…')
    catalog.resolve({ status: 'ready', capabilities: [], cliConfigured: false })
    await vi.waitFor(() => expect(status.textContent).toContain('The catalog has no active capability.'))
    expect(card.querySelector('details')).toBeNull()
    expect(card.querySelector('[role=alert]')).toBeNull()
  })

  it('stays hidden when the bridge does not offer the catalog', async () => {
    const screen = await render(DiagnosticsView, { props: { api: { timings: vi.fn().mockResolvedValue([]), bridge: vi.fn().mockResolvedValue({}) }, status: {} } })
    await vi.waitFor(() => expect(screen.container.querySelector('pre')).not.toBeNull())
    expect(screen.container.querySelector('.hub')).toBeNull()
  })
})

describe('voice install on a computer that lacks a component, in the real DOM', () => {
  const engines = [{ id: 'kokoro', installed: false, name: 'Kokoro', nameKey: 'lia.voice.engines.kokoro.name', selectable: false, selected: true }]
  const state = { engines, missingRequirement: 'Python 3.10–3.13', phase: 'error', selectedId: 'kokoro' }

  for (const [language, onCard, onDiagnostics] of [
    ['pt-BR', 'falta neste computador um componente', 'Falta para a voz local'],
    ['en-US', 'this computer lacks a component', 'Missing for the local voice'],
  ] as const) {
    it(`explains it on the card and names it only in Diagnostics (${language})`, async () => {
      const api = {
        productConfig: vi.fn().mockResolvedValue({ snapshot: { preferences: { language } } }),
        voiceEngineState: vi.fn().mockResolvedValue(state),
        voiceProvisioningState: vi.fn().mockResolvedValue({ retryable: true, state: 'error' }),
        onLiaEvent: vi.fn(() => () => {}),
      }
      const card = await render(VoiceEngineCard, { props: { api } })
      await vi.waitFor(() => {
        const alert = card.container.querySelector('[role=alert]')?.textContent
        expect(alert).toContain(onCard)
        expect(alert).not.toContain('Python')
      })
      const diagnostics = await render(DiagnosticsView, { props: { api: { voiceEngineState: api.voiceEngineState }, status: {}, language } })
      await vi.waitFor(() => {
        expect(diagnostics.container.textContent).toContain(onDiagnostics)
        expect(diagnostics.container.textContent).toContain('Python 3.10–3.13')
      })
    })
  }
})

describe('voice install on a full disk, in the real DOM', () => {
  const engines = [{ id: 'kokoro', installed: false, name: 'Kokoro', nameKey: 'lia.voice.engines.kokoro.name', selectable: false, selected: true }]
  const diskShortage = { freeBytes: 120 * 1_048_576, neededBytes: 500 * 1_048_576 }

  for (const [language, expected] of [['pt-BR', 'havia 120 MB livres e são necessários cerca de 500 MB'], ['en-US', '120 MB were free, about 500 MB needed']] as const) {
    it(`shows the numbers as an alert and keeps the install action (${language})`, async () => {
      const api = {
        productConfig: vi.fn().mockResolvedValue({ snapshot: { preferences: { language } } }),
        voiceEngineState: vi.fn().mockResolvedValue({ diskShortage, engines, phase: 'error', selectedId: 'kokoro' }),
        voiceProvisioningState: vi.fn().mockResolvedValue({ retryable: true, state: 'error' }),
        onLiaEvent: vi.fn(() => () => {}),
      }
      const screen = await render(VoiceEngineCard, { props: { api } })
      await vi.waitFor(() => {
        expect(screen.container.querySelector('[role=alert]')?.textContent).toContain(expected)
        // The button waits for the readiness answer, which arrives after the surface state.
        expect(screen.container.querySelector<HTMLButtonElement>('button.install')?.disabled).toBe(false)
      })
    })
  }
})
