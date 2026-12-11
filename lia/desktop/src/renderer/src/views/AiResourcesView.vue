<script setup lang="ts">
import type { AiSource, FirstRunProgress } from './home-vm'

import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'

import ConceptIcon from '../components/concept/ConceptIcon.vue'
import PageHeading from '../components/concept/PageHeading.vue'
import LiaButton from '../components/lia/LiaButton.vue'
import LiaPanel from '../components/lia/LiaPanel.vue'
import { pickVoiceEngineLocale } from '../voice-engine-strings'
import AiOverview from './ai/AiOverview.vue'
import { firstRunAiCopy, offersLocalAi } from './home-vm'

/**
 * AI Settings (PROMPT-39). The renderer is a VIEW: it lists the providers the
 * Main catalog exposes, forwards the user's choices and renders typed results.
 * It never validates an endpoint, never stores a key and never decides which
 * provider is available - Main owns all of that.
 */
const props = defineProps<{
  api: any
  status?: any
  language?: string
  statusPending?: boolean
  voiceState?: { label: string, ready: boolean }
  aiEntry?: Extract<FirstRunProgress, { step: 1 }>
  settingUpIntelligence?: boolean
}>()
const emit = defineEmits<{
  refresh: []
  openVoice: []
  'choose-ai-source': [source?: AiSource, providerId?: string]
  'defer-setup': []
  'continue-to-voice': []
}>()
const english = computed(() => pickVoiceEngineLocale(props.language) === 'en-US')
const aiCopy = computed(() => firstRunAiCopy(english.value))
const text = computed(() => english.value
  ? {
      title: 'AI & Resources',
      intro: 'Configure how Lia understands, perceives and speaks with you.',
      back: 'Back to overview',
      backToChoices: 'Back to AI options',
      step: 'Step 1 of 3 · Intelligence',
      chooseService: 'Choose a service',
      advancedOptions: 'Advanced options',
      continueToVoice: 'Continue to voice',
      noServices: 'No service is available for this option right now.',
      quoteTop: 'More than a model…\nIt is what lets me be here with you.',
      quoteSide: 'Always\nnearby ♡',
      quoteCard: 'The more you set me up, the better company I can be. ♡',
      activeIntelligence: 'Lia’s intelligence',
      manualSource: 'Manual connection',
      chosen: 'Model selected',
      readyForChat: 'Ready to chat',
      checkConnection: 'Check the connection',
      chatCapability: 'Text conversation',
      onePerProvider: 'One connection per service. To change the key or the model, edit it here.',
      loading: 'Loading providers…',
      retry: 'Reload services',
      readingConnection: 'Reading connection…',
      providers: 'Available services',
      unavailable: 'Unavailable in this version',
      unavailableReason: 'Lia’s conversation window does not support this service yet.',
      inUse: 'In use by Lia',
      ready: 'Ready to configure',
      localLabel: 'Local AI',
      localDescription: 'Text chat without an API key using an AI service on this computer. Tools are unavailable for this connection.',
      localPreparation: 'Start an OpenAI-compatible server on this computer and load a chat model. Save its address, then look for available models.',
      localAddressHelp: 'Use the server address with 127.0.0.1 or [::1], followed by its port and API path.',
      localSaved: 'Local connection saved. Find and select a model to continue.',
      localTesting: 'Checking text conversation…',
      localVerified: 'Text conversation verified: the local model returned a text reply.',
      localTestDetails: 'The test sends a sample message to the selected model and checks that it replies with text.',
      localOffline: 'Could not reach the local AI service. Start the server, load a model and check the address.',
      localProtocol: 'The local service did not return a usable response. Check the model and server settings.',
      localHttp: 'The local server rejected the request. Check the address and the loaded model.',
      localConfirm: 'Confirm the new local address before saving.',
      address: 'Service address',
      addressHelp: 'Use the address provided by the service, including the API path when needed.',
      advanced: 'Advanced connection options',
      key: 'API key',
      keySaved: '(already stored)',
      keyMissing: '(required to connect)',
      keyHelp: 'The key is stored with protection on this computer. The field clears after saving and is never shown again.',
      newKeyForHost: 'Changing the address requires a new key. A stored key is never sent to another host.',
      confirmHost: 'I confirm this address belongs to the service and trust it.',
      saving: 'Saving…',
      save: 'Save connection',
      finding: 'Finding models…',
      find: 'Find available models',
      model: 'Conversation model',
      choose: 'Find and choose a model',
      suggestions: 'Suggested models',
      discovered: 'Models offered by the service',
      manualToggle: 'Type the model ID manually',
      manualHelp: 'The ID is sent to the service exactly as typed. Use this when the model is not in the list.',
      selected: '(saved selection)',
      modelHelp: 'After choosing a model, save the connection to apply the selection.',
      testing: 'Checking conversation and tools…',
      test: 'Test connection',
      testHelp: 'This test uses a sample message without sending your conversations. It can take up to 30 seconds.',
      details: 'What the test checks',
      detailHelp: 'The service must offer model discovery and conversation with a test tool that has no access to the computer.',
      saved: 'Connection saved. Lia now uses this selection.',
      found: 'Choose a model and save the connection.',
      empty: 'The service offered no models. Type the model ID manually and try again.',
      verified: 'Connection verified: the model requested the tool, received its result and replied correctly.',
      fallback: 'Could not complete this action. Please try again.',
      stop: 'End conversation to configure',
      stopping: 'Ending conversation…',
      stopped: 'Conversation ended. You can save your settings now.',
      stopFailed: 'Could not end the conversation. Please try again.',
      current: 'Service being configured',
      savedModel: 'Saved model',
      noSavedModel: 'Address saved. Choose a conversation model.',
      notConfigured: 'No connection saved yet.',
      remove: 'Remove connection',
      removed: 'Connection removed.',
    }
  : {
      title: 'IA & Recursos',
      intro: 'Configure como a Lia entende, percebe e fala com você.',
      back: 'Voltar à visão geral',
      backToChoices: 'Voltar às opções de IA',
      step: 'Passo 1 de 3 · Inteligência',
      chooseService: 'Escolher serviço',
      advancedOptions: 'Opções avançadas',
      continueToVoice: 'Continuar para voz',
      noServices: 'Nenhum serviço está disponível para esta opção no momento.',
      quoteTop: 'Mais do que um modelo…\nÉ o que me permite estar aqui com você.',
      quoteSide: 'Sempre\npor perto ♡',
      quoteCard: 'Quanto mais você me configura, melhor companhia eu consigo ser. ♡',
      activeIntelligence: 'Inteligência da Lia',
      manualSource: 'Conexão manual',
      chosen: 'Modelo selecionado',
      readyForChat: 'Pronta para conversar',
      checkConnection: 'Confira a conexão',
      chatCapability: 'Conversa de texto',
      onePerProvider: 'Uma conexão por serviço. Para trocar a chave ou o modelo, edite aqui.',
      loading: 'Carregando provedores…',
      retry: 'Recarregar serviços',
      readingConnection: 'Lendo conexão…',
      providers: 'Serviços disponíveis',
      unavailable: 'Indisponível nesta versão',
      unavailableReason: 'A janela de conversa da Lia ainda não funciona com este serviço.',
      inUse: 'Em uso pela Lia',
      ready: 'Pronto para configurar',
      localLabel: 'IA local',
      localDescription: 'Converse por texto e sem chave com um serviço de IA neste computador. Esta conexão não oferece ferramentas.',
      localPreparation: 'Inicie um servidor compatível com OpenAI neste computador e carregue um modelo de conversa. Salve o endereço e busque os modelos disponíveis.',
      localAddressHelp: 'Use o endereço do servidor com 127.0.0.1 ou [::1], seguido da porta e do caminho da API.',
      localSaved: 'Conexão local salva. Busque e selecione um modelo para continuar.',
      localTesting: 'Verificando conversa de texto…',
      localVerified: 'Conversa de texto verificada. O modelo local retornou uma resposta.',
      localTestDetails: 'O teste envia uma mensagem de exemplo ao modelo selecionado e verifica se ele responde com texto.',
      localOffline: 'Não foi possível alcançar a IA local. Inicie o servidor, carregue um modelo e confira o endereço.',
      localProtocol: 'O serviço local não retornou uma resposta válida. Confira o modelo e a configuração do servidor.',
      localHttp: 'O servidor local recusou a solicitação. Confira o endereço e o modelo carregado.',
      localConfirm: 'Confirme o novo endereço local antes de salvar.',
      address: 'Endereço do serviço',
      addressHelp: 'Use o endereço fornecido pelo serviço, incluindo o caminho da API quando necessário.',
      advanced: 'Opções avançadas de conexão',
      key: 'Chave de API',
      keySaved: '(já guardada)',
      keyMissing: '(obrigatória para conectar)',
      keyHelp: 'A chave é guardada com proteção neste computador. O campo fica vazio depois de salvar e nunca é exibido novamente.',
      newKeyForHost: 'Trocar o endereço exige uma chave nova. Uma chave guardada nunca é enviada para outro servidor.',
      confirmHost: 'Confirmo que este endereço pertence ao serviço e que confio nele.',
      saving: 'Salvando…',
      save: 'Salvar conexão',
      finding: 'Buscando modelos…',
      find: 'Buscar modelos disponíveis',
      model: 'Modelo para conversar',
      choose: 'Busque e escolha um modelo',
      suggestions: 'Modelos sugeridos',
      discovered: 'Modelos oferecidos pelo serviço',
      manualToggle: 'Digitar o ID do modelo manualmente',
      manualHelp: 'O ID é enviado ao serviço exatamente como digitado. Use quando o modelo não aparecer na lista.',
      selected: '(seleção salva)',
      modelHelp: 'Depois de escolher, salve a conexão para aplicar a seleção.',
      testing: 'Verificando conversa e ferramentas…',
      test: 'Testar conexão',
      testHelp: 'O teste usa uma mensagem de exemplo, sem enviar suas conversas. Pode levar até 30 segundos.',
      details: 'O que o teste verifica',
      detailHelp: 'O serviço precisa oferecer descoberta de modelos e conversa com uma ferramenta de teste sem acesso ao computador.',
      saved: 'Conexão salva. A Lia já usa esta seleção.',
      found: 'Escolha um modelo e salve a conexão.',
      empty: 'O serviço não ofereceu modelos. Digite o ID do modelo manualmente e tente novamente.',
      verified: 'Conexão verificada: o modelo pediu a ferramenta, recebeu o resultado e respondeu corretamente.',
      fallback: 'Não foi possível concluir. Tente novamente.',
      stop: 'Encerrar conversa para configurar',
      stopping: 'Encerrando conversa…',
      stopped: 'Conversa encerrada. Você já pode salvar a configuração.',
      stopFailed: 'Não foi possível encerrar a conversa. Tente novamente.',
      current: 'Serviço em configuração',
      savedModel: 'Modelo salvo',
      noSavedModel: 'Endereço salvo. Escolha um modelo para conversar.',
      notConfigured: 'Nenhuma conexão salva ainda.',
      remove: 'Remover conexão',
      removed: 'Conexão removida.',
    })

interface ProviderCard {
  availability: 'ready' | 'unavailable'
  baseUrl: string
  definitionId: string
  description: string
  engineId?: string
  label: string
  localOnly?: true
  models: { id: string, label: string, recommended?: boolean }[]
  requiresApiKey: boolean
  stageProviderId?: string
  unavailableReason?: string
}

const providers = ref<ProviderCard[]>([])
const activeId = ref('')
interface SavedIntelligence {
  definitionId?: string
  modelId: string
  providerId?: string
  connectionSaved?: boolean
  keyStored?: boolean
}

const savedIntelligence = ref<SavedIntelligence>()
const overview = ref<InstanceType<typeof AiOverview>>()
const connectionDetails = ref<HTMLDetailsElement>()
const loading = ref(true)
const loadFailed = ref(false)
const busy = ref('')
const failed = ref(false)
/** A text key or an error code, never the sentence: it follows a language change. */
const notice = ref<{ key: keyof typeof text.value } | { code: string }>()
const stageRunning = ref(false)
const hasKey = ref(false)
const selected = ref(false)
const configuring = ref(false)
const source = ref<AiSource>()
const sourceTitle = ref<HTMLElement>()
const providerLegend = ref<HTMLElement>()
const connectionId = ref('')
const revision = ref(0)
const savedBaseUrl = ref('')
const savedModelId = ref('')
const form = reactive({ baseUrl: '', apiKey: '', modelId: '' })
const discovered = ref<{ id: string, label: string }[]>([])
const manual = ref(false)
const confirmHost = ref(false)
const addressInput = ref<HTMLInputElement>()
let active = true

// O catálogo do core traz alguns textos só em português.
const englishCatalog: Record<string, Partial<ProviderCard>> = {
  'groq': { description: 'Fast answers in the cloud, with conversation and tool use.' },
  'openai-compatible': {
    label: 'OpenAI-compatible',
    description: 'Any service compatible with the OpenAI chat API.',
  },
}
const shownProviders = computed(() => english.value
  ? providers.value.map(provider => ({
      ...provider,
      ...englishCatalog[provider.definitionId],
      models: provider.models?.map(model => ({ ...model, label: model.label.replace('(visão)', '(vision)') })),
    }))
  : providers.value)
const localAiAvailable = computed(() => offersLocalAi(shownProviders.value))
const listedProviders = computed(() => {
  const local = shownProviders.value.filter(provider => provider.localOnly)
  const internet = shownProviders.value.filter(provider => !provider.localOnly)
  if (source.value === 'local')
    return local
  if (source.value === 'internet')
    return internet
  return [...local, ...internet]
})
const activeProvider = computed(() => shownProviders.value.find(provider => provider.definitionId === activeId.value))
const manageable = computed(() => activeProvider.value?.availability === 'ready')
const localOnly = computed(() => activeProvider.value?.localOnly === true)
const intelligenceDefinition = computed(() => {
  const saved = savedIntelligence.value
  return shownProviders.value.find(provider => saved?.definitionId
    ? provider.definitionId === saved.definitionId
    : saved?.providerId && provider.stageProviderId === saved.providerId)
})
const intelligenceProvider = computed(() => intelligenceDefinition.value
  ? intelligenceDefinition.value.localOnly ? text.value.localLabel : aiCopy.value.internet
  : undefined)

const hearing = ref<boolean>()
async function readHearing() {
  try {
    const saved = await props.api.transcriptionConnection?.()
    if (active && saved)
      hearing.value = !!(saved.baseUrl && saved.modelId)
  }
  catch { /* Sem leitura, o cartão diz que não sabe. */ }
}
const showConfiguration = computed(() => configuring.value || loadFailed.value)

async function configureConnection() {
  configuring.value = true
  if (intelligenceDefinition.value?.availability === 'ready')
    await selectProvider(intelligenceDefinition.value)
  else
    void nextTick(() => providerLegend.value?.focus())
}

async function chooseSource(choice: AiSource, previousProviderId?: string) {
  source.value = choice
  configuring.value = true
  emit('choose-ai-source', choice, previousProviderId)
  const available = listedProviders.value.filter(provider => provider.availability === 'ready')
  const previous = available.find(provider => provider.definitionId === previousProviderId)
  const provider = previous ?? (choice === 'local' && available.length === 1 ? available[0] : undefined)
  if (provider)
    await selectProvider(provider)
  else {
    await nextTick()
    providerLegend.value?.focus()
  }
}

async function backFromConfiguration() {
  const hadSource = source.value !== undefined
  configuring.value = false
  source.value = undefined
  activeId.value = ''
  form.apiKey = ''
  resetFeedback()
  if (hadSource)
    emit('choose-ai-source')
  await nextTick()
  if (savedIntelligence.value)
    overview.value?.$el.querySelector('button')?.focus()
  else
    sourceTitle.value?.focus()
}
function hostOf(value: string) {
  try {
    return new URL(value).hostname
  }
  catch {
    return undefined
  }
}
const hostChanged = computed(() => {
  const host = hostOf(form.baseUrl.trim())
  if (!host)
    return false
  const canonical = activeProvider.value?.baseUrl ? hostOf(activeProvider.value.baseUrl) : undefined
  const saved = savedBaseUrl.value ? hostOf(savedBaseUrl.value) : undefined
  return (canonical !== undefined && host !== canonical) || (saved !== undefined && host !== saved)
})
const suggestions = computed(() => activeProvider.value?.models ?? [])
const modelOptions = computed(() => {
  const rows = [...discovered.value]
  for (const suggestion of suggestions.value) {
    if (!rows.some(row => row.id === suggestion.id))
      rows.push({ id: suggestion.id, label: suggestion.label })
  }
  return rows
})
const canDiscover = computed(() => !!savedBaseUrl.value && form.baseUrl.trim() === savedBaseUrl.value && !busy.value)
const canTest = computed(() => selected.value && !!savedModelId.value && form.modelId.trim() === savedModelId.value
  && form.baseUrl.trim() === savedBaseUrl.value && !busy.value && !loading.value)
const errors = computed<Record<string, string>>(() => english.value
  ? {
      'invalid': 'Check the address and fields before saving.',
      'conflict': 'Settings changed in another window. Reopen this page and try again.',
      'credentials': 'Enter the key again when changing the address. Check that it can be stored on this computer.',
      'timeout': 'The service took too long to respond. Please try again.',
      'protocol': localOnly.value ? text.value.localProtocol : 'The service did not complete the conversation with tools. Choose another model or check the service settings.',
      'http': localOnly.value ? text.value.localHttp : 'The service refused the connection. Check the address, key and model.',
      'network': localOnly.value ? text.value.localOffline : 'Could not reach the AI service. Check your connection and try again.',
      'unconfigured': 'Save the service and select a model first.',
      'read': 'Could not read the saved connection. Reload the services and try again.',
      'storage': 'Could not save the settings safely. Reopen this page and save the service address and key again.',
      'stage-running': 'End the conversation before changing the service or key.',
      'unconfirmed-host': localOnly.value ? text.value.localConfirm : 'Confirm the new address before saving. Changing the host also requires a new key.',
      'provider-unavailable': 'This service cannot be configured in this version.',
      'local-endpoint': 'Enter a local address using 127.0.0.1 or [::1].',
      'local-credential': 'This local connection does not accept an API key.',
    }
  : {
      'invalid': 'Confira o endereço e os campos antes de salvar.',
      'conflict': 'A configuração mudou em outra janela. Reabra esta página e tente novamente.',
      'credentials': 'Informe a chave novamente ao trocar o endereço. Confira se ela pode ser guardada neste computador.',
      'timeout': 'O serviço demorou para responder. Tente novamente.',
      'protocol': localOnly.value ? text.value.localProtocol : 'O serviço não completou a conversa com ferramentas. Escolha outro modelo ou confira as opções do serviço.',
      'http': localOnly.value ? text.value.localHttp : 'O serviço recusou a conexão. Confira o endereço, a chave e o modelo.',
      'network': localOnly.value ? text.value.localOffline : 'Não foi possível alcançar o serviço de IA. Confira a conexão e tente novamente.',
      'unconfigured': 'Salve o serviço e selecione um modelo primeiro.',
      'read': 'Não foi possível ler a conexão guardada. Recarregue os serviços e tente novamente.',
      'storage': 'Não foi possível guardar a configuração com segurança. Reabra esta página e salve novamente o endereço e a chave do serviço.',
      'stage-running': 'Encerre a conversa antes de alterar o serviço ou a chave.',
      'unconfirmed-host': localOnly.value ? text.value.localConfirm : 'Confirme o novo endereço antes de salvar. Trocar o servidor também exige uma chave nova.',
      'provider-unavailable': 'Este serviço não pode ser configurado nesta versão.',
      'local-endpoint': 'Informe um endereço local com 127.0.0.1 ou [::1].',
      'local-credential': 'A conexão local funciona sem chave.',
    })
const feedback = computed(() => {
  if (!notice.value)
    return ''
  return 'key' in notice.value ? text.value[notice.value.key] : errors.value[notice.value.code] ?? text.value.fallback
})

function showError(code?: string) {
  stageRunning.value = code === 'stage-running'
  failed.value = true
  notice.value = { code: code ?? '' }
}

function resetFeedback() {
  failed.value = false
  notice.value = undefined
}

function selectedIntelligence(state: any, definitionId: string): SavedIntelligence | undefined {
  if (state?.selected !== true || typeof state.modelId !== 'string' || !state.modelId)
    return undefined
  return {
    definitionId,
    modelId: state.modelId,
    connectionSaved: typeof state.connectionId === 'string' && state.connectionId.length > 0,
    keyStored: typeof state.hasKey === 'boolean' ? state.hasKey : undefined,
  }
}

function applyState(state: any, definitionId = activeId.value) {
  if (!state || state.ok === false || typeof state.baseUrl !== 'string'
    || (state.definitionId !== undefined && state.definitionId !== definitionId))
    throw new Error('state')
  activeId.value = definitionId
  form.baseUrl = state.baseUrl
  form.modelId = state.modelId ?? ''
  form.apiKey = ''
  revision.value = state.revision
  hasKey.value = state.hasKey === true
  selected.value = state.selected === true
  const saved = selectedIntelligence(state, definitionId)
  if (saved)
    savedIntelligence.value = saved
  connectionId.value = typeof state.connectionId === 'string' ? state.connectionId : ''
  savedBaseUrl.value = state.connectionId ? state.baseUrl : ''
  savedModelId.value = state.modelId ?? ''
  confirmHost.value = false
  manual.value = !!state.modelId && !suggestions.value.some(model => model.id === state.modelId)
  discovered.value = state.modelId ? [{ id: state.modelId, label: state.modelId }] : []
}

async function loadProvider(definitionId: string) {
  resetFeedback()
  try {
    const state = await props.api.aiConnectionGet(definitionId)
    if (active)
      applyState(state, definitionId)
  }
  catch {
    if (active)
      showError('read')
  }
}

async function selectProvider(provider: ProviderCard) {
  configuring.value = true
  if (provider.availability !== 'ready' || busy.value || provider.definitionId === activeId.value)
    return
  if (source.value)
    emit('choose-ai-source', source.value, provider.definitionId)
  busy.value = 'provider'
  form.apiKey = ''
  try {
    await loadProvider(provider.definitionId)
  }
  finally {
    if (active) {
      busy.value = ''
      await nextTick()
      const target = connectionDetails.value?.querySelector('summary') ?? providerLegend.value
      target?.focus()
    }
  }
}

async function readSavedIntelligence(state: any): Promise<SavedIntelligence | undefined> {
  const saved = typeof state?.definitionId === 'string' ? selectedIntelligence(state, state.definitionId) : undefined
  if (saved)
    return saved
  try {
    const product = await props.api.productConfig?.()
    const preferred = product?.snapshot?.provider?.chat?.preferred
    if (product?.status === 'ok' && typeof preferred?.providerId === 'string'
      && typeof preferred?.modelId === 'string' && preferred.modelId)
      return { providerId: preferred.providerId, modelId: preferred.modelId }
  }
  catch { /* The catalogue and its controls still work if the summary cannot be read. */ }
}

async function refreshSavedIntelligence(state?: any) {
  const saved = await readSavedIntelligence(state ?? await props.api.aiConnectionGet().catch(() => undefined))
  if (active)
    savedIntelligence.value = saved
}

async function load() {
  loading.value = true
  loadFailed.value = false
  resetFeedback()
  try {
    const catalog = await props.api.aiProviders()
    if (!active)
      return
    if (!Array.isArray(catalog))
      throw new Error('catalog')
    providers.value = catalog
    // The default read can include a catalog suggestion. Only a saved model
    // is used here. Opening this screen never opens a provider or a form.
    await refreshSavedIntelligence()
  }
  catch {
    if (active) {
      loadFailed.value = true
      showError('read')
    }
  }
  finally {
    if (active)
      loading.value = false
  }
  if (active && !loadFailed.value && !savedIntelligence.value && props.aiEntry?.source)
    await chooseSource(props.aiEntry.source, props.aiEntry.providerId)
}

function edited() {
  resetFeedback()
}

function addressEdited() {
  confirmHost.value = false
  edited()
}

async function save() {
  if (!manageable.value || busy.value)
    return
  busy.value = 'save'
  resetFeedback()
  const modelId = form.modelId.trim()
  // Keep the draft only for the duration of this explicit save action.
  const input = {
    providerId: activeId.value,
    baseUrl: form.baseUrl.trim(),
    revision: revision.value,
    ...(modelId ? { modelId } : {}),
    ...(!localOnly.value && form.apiKey ? { apiKey: form.apiKey } : {}),
    ...(hostChanged.value && confirmHost.value ? { confirmHostChange: true } : {}),
  }
  form.apiKey = ''
  try {
    const result = await props.api.aiConnectionSave(input)
    if (!active)
      return
    if (!result?.ok) {
      showError(result?.code)
      return
    }
    applyState(result.state)
    if (!selected.value && savedIntelligence.value?.definitionId === activeId.value)
      await refreshSavedIntelligence()
    if (!active)
      return
    notice.value = { key: localOnly.value && !result.state.selected ? 'localSaved' : 'saved' }
    emit('refresh')
  }
  catch {
    if (active)
      showError('storage')
  }
  finally {
    if (active)
      busy.value = ''
  }
}

async function removeConnection() {
  if (!connectionId.value || busy.value)
    return
  busy.value = 'remove'
  resetFeedback()
  let removed = false
  try {
    const result = await props.api.aiConnectionRemove(activeId.value, revision.value)
    if (!active)
      return
    if (result?.code === 'cancelled')
      return
    if (!result?.ok) {
      showError(result?.code)
      return
    }
    const removedSelected = savedIntelligence.value?.definitionId === activeId.value
    applyState(result.state)
    if (removedSelected)
      await refreshSavedIntelligence()
    if (!active)
      return
    removed = true
    notice.value = { key: 'removed' }
    emit('refresh')
  }
  catch {
    if (active)
      showError('storage')
  }
  finally {
    if (active) {
      busy.value = ''
      if (removed) {
        await nextTick()
        addressInput.value?.focus({ preventScroll: true })
      }
    }
  }
}

async function discover() {
  if (!manageable.value || !canDiscover.value)
    return
  busy.value = 'models'
  resetFeedback()
  try {
    const result = await props.api.aiConnectionModels(activeId.value)
    if (!active)
      return
    if (!result?.ok) {
      showError(result?.code)
      return
    }
    discovered.value = Array.isArray(result.models) ? result.models : []
    notice.value = { key: discovered.value.length ? 'found' : 'empty' }
  }
  catch {
    if (active)
      showError('network')
  }
  finally {
    if (active)
      busy.value = ''
  }
}

async function test() {
  if (!manageable.value || busy.value)
    return
  busy.value = 'test'
  resetFeedback()
  try {
    const result = await props.api.aiConnectionTest(activeId.value)
    if (!active)
      return
    if (!result?.ok) {
      showError(result?.code)
      return
    }
    notice.value = { key: localOnly.value ? 'localVerified' : 'verified' }
  }
  catch {
    if (active)
      showError('network')
  }
  finally {
    if (active)
      busy.value = ''
  }
}

async function stopConversation() {
  busy.value = 'stop'
  try {
    const result = await props.api.stopStage()
    if (!active)
      return
    if (result?.phase !== 'stopped') {
      notice.value = { key: 'stopFailed' }
      failed.value = true
      return
    }
    stageRunning.value = false
    resetFeedback()
    notice.value = { key: 'stopped' }
  }
  catch {
    if (active) {
      notice.value = { key: 'stopFailed' }
      failed.value = true
    }
  }
  finally {
    if (active)
      busy.value = ''
  }
}

onMounted(() => {
  void load()
  void readHearing()
})
onBeforeUnmount(() => {
  active = false
  form.apiKey = ''
})
</script>

<template>
  <section class="ai-resources" aria-labelledby="ai-resources-title" :aria-busy="loading || !!busy">
    <PageHeading icon="ai" :title="text.title" :subtitle="text.intro" title-id="ai-resources-title" show-portrait />
    <p v-if="savedIntelligence" class="lc-quote lc-quote--top" aria-hidden="true">“{{ text.quoteTop }}”<span>— Lia ♡</span></p>
    <p class="lc-quote lc-quote--side" aria-hidden="true">{{ text.quoteSide }}</p>
    <p v-if="savedIntelligence" class="lc-quote lc-quote--card" aria-hidden="true"><ConceptIcon name="spark" />“{{ text.quoteCard }}”</p>
    <p v-if="loading" role="status">
      {{ text.loading }}
    </p>
    <AiOverview
      v-else-if="!showConfiguration && savedIntelligence"
      ref="overview"
      :english="english"
      :brain="{
        model: savedIntelligence?.modelId,
        source: intelligenceProvider || text.manualSource,
        noKeyRequired: intelligenceDefinition?.localOnly === true || intelligenceDefinition?.requiresApiKey === false,
        connectionSaved: savedIntelligence?.connectionSaved,
        keyStored: savedIntelligence?.keyStored,
        readiness: statusPending ? undefined : status?.ai?.ready,
      }"
      :hearing="hearing"
      :voice="voiceState"
      :can-configure="shownProviders.length > 0"
      :busy="!!busy"
      @configure="configureConnection"
      @open-voice="emit('openVoice')"
    />
    <LiaPanel v-else-if="!showConfiguration" class="lc-panel ai-first-run" aria-labelledby="ai-source-title">
      <div class="lc-head">
        <ConceptIcon name="brain" class="lc-head__icon" />
        <div class="lc-head__text">
          <p v-if="aiEntry">{{ text.step }}</p>
          <h3 id="ai-source-title" ref="sourceTitle" tabindex="-1">{{ aiCopy.title }}</h3>
        </div>
      </div>
      <div class="lc-setup-choices">
        <button v-if="localAiAvailable" type="button" class="lc-card lc-setup-choice lc-setup-choice--recommended" aria-labelledby="ai-local" aria-describedby="ai-local-note ai-recommended" @click="chooseSource('local')">
          <ConceptIcon name="monitor" />
          <span class="lc-setup-choice__copy">
            <strong id="ai-local">{{ aiCopy.local }}</strong>
            <span id="ai-local-note" class="lc-setup-choice__note">{{ aiCopy.localNote }}</span>
          </span>
          <span id="ai-recommended" class="lc-pill">{{ aiCopy.recommended }}</span>
        </button>
        <button type="button" class="lc-card lc-setup-choice" aria-labelledby="ai-internet" aria-describedby="ai-internet-note" @click="chooseSource('internet')">
          <ConceptIcon name="globe" />
          <span class="lc-setup-choice__copy">
            <strong id="ai-internet">{{ aiCopy.internet }}</strong>
            <span id="ai-internet-note" class="lc-setup-choice__note">{{ aiCopy.internetNote }}</span>
          </span>
        </button>
      </div>
      <button type="button" class="lc-link lc-setup-later" @click="emit('defer-setup')">{{ aiCopy.later }}</button>
    </LiaPanel>
    <div v-if="!loading && showConfiguration && !loadFailed" class="lc-setup-actions">
      <button :disabled="!!busy" type="button" class="lc-button lc-button--small lc-back" @click="backFromConfiguration">
        <ConceptIcon name="back" />{{ savedIntelligence ? text.back : text.backToChoices }}
      </button>
      <button v-if="source || settingUpIntelligence" :disabled="!!busy" type="button" class="lc-link lc-setup-later" @click="emit('defer-setup')">
        {{ aiCopy.later }}
      </button>
      <LiaButton v-if="settingUpIntelligence && savedIntelligence" type="button" variant="primary" :disabled="!!busy" @click="emit('continue-to-voice')">
        {{ text.continueToVoice }}
      </LiaButton>
    </div>
    <p v-if="!loading && showConfiguration && !loadFailed && aiEntry" class="lc-current">{{ text.step }}</p>
    <!-- O modelo em uso continua visível enquanto outra conexão é examinada. -->
    <p v-if="!loading && showConfiguration && !loadFailed && savedIntelligence" class="lc-current">
      {{ text.inUse }}: <strong class="lia-ai-model">{{ savedIntelligence.modelId }}</strong>
    </p>
    <div v-if="!loading && showConfiguration" class="ai-workspace">
      <LiaPanel v-if="!loadFailed" class="provider-panel">
        <fieldset class="providers" :disabled="!!busy">
          <legend ref="providerLegend" tabindex="-1">{{ source === 'internet' ? text.chooseService : source === 'local' ? text.advancedOptions : text.providers }}</legend>
          <button
            v-for="provider in listedProviders"
            :key="provider.definitionId"
            type="button"
            class="provider-card"
            :class="{ active: provider.definitionId === activeId, unavailable: provider.availability !== 'ready' }"
            :aria-pressed="provider.definitionId === activeId"
            :disabled="provider.availability !== 'ready' || !!busy"
            @click="selectProvider(provider)"
          >
            <span class="provider-name">{{ provider.localOnly ? text.localLabel : provider.label }}</span>
            <span class="hint">{{ provider.localOnly ? text.localDescription : provider.description }}</span>
            <span v-if="provider.availability !== 'ready'" class="badge">
              {{ text.unavailable }}<template v-if="provider.unavailableReason"> · {{ text.unavailableReason }}</template>
            </span>
            <span v-else-if="provider.definitionId === savedIntelligence?.definitionId" class="badge badge-ok">{{ text.inUse }}</span>
            <span v-else class="badge">{{ text.ready }}</span>
          </button>
        </fieldset>
        <p v-if="!listedProviders.some(provider => provider.availability === 'ready')" class="hint">{{ text.noServices }}</p>
        <p v-else class="hint">
          {{ text.onePerProvider }}
        </p>
      </LiaPanel>

      <LiaPanel v-if="loadFailed">
        <p class="feedback" role="alert">{{ feedback }}</p>
        <LiaButton @click="load">
          {{ text.retry }}
        </LiaButton>
      </LiaPanel>
      <p v-else-if="busy === 'provider'" role="status">
        {{ text.readingConnection }}
      </p>
      <LiaPanel v-else-if="activeProvider && manageable" class="connection-panel">
        <details ref="connectionDetails" class="connection-settings" :open="configuring">
          <summary>{{ language?.startsWith('en') ? 'Connection settings' : 'Configurar conexão' }}</summary>
          <p v-if="localOnly" class="hint">
            {{ text.localPreparation }}
          </p>
          <form class="ai-form" @submit.prevent="save">
            <p class="current">
              <strong>{{ text.current }}:</strong> {{ localOnly ? text.localLabel : activeProvider.label }}
              <span class="hint">{{ savedModelId ? `${text.savedModel}: ${savedModelId}` : connectionId ? text.noSavedModel : text.notConfigured }}</span>
            </p>

            <label for="ai-address">{{ text.address }}</label>
            <input id="ai-address" ref="addressInput" v-model="form.baseUrl" type="url" required autocomplete="url" spellcheck="false" :disabled="!!busy" aria-describedby="ai-address-help" @input="addressEdited">
            <p id="ai-address-help" class="hint">
              {{ localOnly ? text.localAddressHelp : text.addressHelp }}
            </p>
            <label v-if="hostChanged" class="key-option">
              <input v-model="confirmHost" type="checkbox" :disabled="!!busy" @change="edited">
              {{ text.confirmHost }}
            </label>
            <p v-if="hostChanged && !localOnly" class="hint warning">
              {{ text.newKeyForHost }}
            </p>

            <template v-if="!localOnly">
              <label for="ai-key">{{ text.key }} <span class="hint">{{ hasKey ? text.keySaved : (activeProvider.requiresApiKey ? text.keyMissing : '') }}</span></label>
              <input id="ai-key" v-model.trim="form.apiKey" type="password" autocomplete="new-password" spellcheck="false" :disabled="!!busy" @input="edited">
              <p class="hint">
                {{ text.keyHelp }}
              </p>
            </template>

            <div class="actions">
              <LiaButton type="submit" variant="primary" :disabled="!!busy || !form.baseUrl || (hostChanged && !confirmHost)">
                {{ busy === 'save' ? text.saving : text.save }}
              </LiaButton>
              <LiaButton type="button" :disabled="!canDiscover" @click="discover">
                {{ busy === 'models' ? text.finding : text.find }}
              </LiaButton>
              <LiaButton v-if="connectionId" type="button" :disabled="!!busy || stageRunning" @click="removeConnection">
                {{ text.remove }}
              </LiaButton>
            </div>

            <p v-if="feedback" :role="failed ? 'alert' : 'status'" class="feedback">{{ feedback }}</p>
            <label for="ai-model">{{ text.model }}</label>
            <label class="key-option">
              <input v-model="manual" type="checkbox" :disabled="!!busy" @change="edited">
              {{ text.manualToggle }}
            </label>
            <input
              v-if="manual"
              id="ai-model"
              v-model="form.modelId"
              type="text"
              spellcheck="false"
              autocomplete="off"
              :placeholder="suggestions.find(model => model.recommended)?.id"
              :disabled="!!busy"
              aria-describedby="ai-model-help"
              @input="edited"
            >
            <select v-else id="ai-model" v-model="form.modelId" :disabled="!!busy || !modelOptions.length" @change="edited">
              <option value="" disabled>
                {{ text.choose }}
              </option>
              <option v-if="form.modelId && !modelOptions.some(row => row.id === form.modelId)" :value="form.modelId">
                {{ form.modelId }} {{ text.selected }}
              </option>
              <option v-for="model in modelOptions" :key="model.id" :value="model.id">
                {{ model.label }}
              </option>
            </select>
            <p id="ai-model-help" class="hint">
              {{ manual ? text.manualHelp : text.modelHelp }}
            </p>
            <p v-if="discovered.length > 1" class="hint">
              {{ text.discovered }}
            </p>
            <p v-else-if="!manual && suggestions.length" class="hint">
              {{ text.suggestions }}
            </p>

            <LiaButton type="button" :disabled="!canTest" @click="test">
              {{ busy === 'test' ? (localOnly ? text.localTesting : text.testing) : text.test }}
            </LiaButton>
          </form>
          <LiaButton v-if="stageRunning" type="button" :disabled="!!busy" @click="stopConversation">
            {{ busy === 'stop' ? text.stopping : text.stop }}
          </LiaButton>
          <p v-if="busy === 'test'" class="hint" role="status">
            {{ text.testHelp }}
          </p>
          <details class="advanced">
            <summary>{{ text.details }}</summary><p>{{ localOnly ? text.localTestDetails : text.detailHelp }}</p>
          </details>
        </details>
      </LiaPanel>
      <p v-else-if="feedback" :role="failed ? 'alert' : 'status'" class="feedback">
        {{ feedback }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.ai-resources { max-width: 840px; color: var(--lc-text, var(--lia-text-primary)); }
.hint, .advanced { color: var(--lia-text-secondary); }
.ai-first-run { display: grid; gap: var(--lia-space-3); max-inline-size: 38rem; }
.ai-workspace { container-type: inline-size; display: grid; gap: var(--lia-space-4); align-items: start; }
.provider-panel, .connection-panel { min-width: 0; }
@container (min-width: 760px) {
  .ai-workspace { grid-template-columns: minmax(230px, 1fr) minmax(0, 2fr); }
}
.providers { display: grid; gap: var(--lia-space-2); margin: 0 0 var(--lia-space-2); padding: 0; border: 0; }
.providers legend { font-weight: 600; margin-bottom: var(--lia-space-3); padding: 0; }
@container (430px <= width < 760px) {
  .providers { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .provider-card.unavailable { grid-column: 1 / -1; }
}
.provider-card { display: grid; gap: var(--lia-space-1); text-align: start; color: var(--lia-text-primary); background: var(--lia-foundation-input); border: 1px solid var(--lia-border-subtle); border-radius: var(--lia-radius-md); padding: var(--lia-space-3); font: inherit; cursor: pointer; }
.provider-card.active { border-color: var(--lia-border-accent); background: var(--lia-editorial-active); }
.provider-card:is(:hover, :focus-visible):not(:disabled) { border-color: var(--lia-accent-soft); }
.provider-card.unavailable { cursor: not-allowed; opacity: 0.7; }
.provider-name { font-weight: 600; }
.badge { font-size: var(--lia-text-sm); color: var(--lia-text-secondary); }
.badge-ok { color: var(--lia-accent-soft); font-weight: var(--lia-font-medium); }
.ai-form { display: grid; gap: var(--lia-space-3); }
.ai-form input, .ai-form select { width: 100%; box-sizing: border-box; color: var(--lia-text-primary); background: var(--lia-bg-surface-raised); border: 1px solid var(--lia-border-subtle); border-radius: var(--lia-radius-md); padding: var(--lia-space-3); font: inherit; }
.ai-form input:focus-visible, .ai-form select:focus-visible, summary:focus-visible { box-shadow: var(--lia-focus-ring); }
.hint { margin: 0; font-size: var(--lia-text-sm); }
.warning { color: var(--lia-accent); }
.key-option { display: flex; align-items: center; gap: var(--lia-space-2); }
.key-option input { width: auto; }
.actions { display: flex; flex-wrap: wrap; gap: var(--lia-space-3); margin-block: var(--lia-space-3); }
.feedback { padding-block: var(--lia-space-3); }
.advanced { margin-top: var(--lia-space-6); }
.current { display: grid; gap: var(--lia-space-1); margin: 0; overflow-wrap: anywhere; }
summary { cursor: pointer; }
.connection-settings > summary { padding-block: var(--lia-space-1) var(--lia-space-3); font-weight: var(--lia-font-medium); }
</style>
