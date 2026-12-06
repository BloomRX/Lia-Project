<script setup lang="ts">
import ConceptIcon from '../components/concept/ConceptIcon.vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import LiaButton from '../components/lia/LiaButton.vue'
import LiaGlyph from '../components/lia/LiaGlyph.vue'
import LiaPanel from '../components/lia/LiaPanel.vue'
import VoiceEngineCard from '../components/VoiceEngineCard.vue'
import { pickVoiceEngineLocale } from '../voice-engine-strings'

/**
 * Voice page (migrated to the Lia design system in 8.0A-4, over the Phase
 * 7.1 behavior): ready-made voice vs. own voice, the local voice system's
 * location, import via the OS picker, and the ACTIVE profile - all reusing
 * the Lia Core voice behaviors. Zero storage duplication: the library
 * registry stays the single source of truth.
 *
 * Phase 7.9G: the Voice Engine card (install state, one install action,
 * selection) sits ABOVE the kind choice - the selected engine is a
 * product-level surface, independent from the ready/custom kind below.
 * Same 7.9F model, rendered engine-neutral.
 *
 * 8.0A-4 is visual only: same actions and state sources, now on LiaPanel /
 * LiaButton + semantic tokens. Implementation detail (raw phase names,
 * folder paths) stays OUT of the normal surface; the one technical
 * leftover (library location) remains collapsed behind the Advanced
 * disclosure, exactly as before.
 */
const props = defineProps<{ api: any, status: any, language?: string }>()
const emit = defineEmits<{ (e: 'refresh'): void }>()

const copy = computed(() => pickVoiceEngineLocale(props.language) === 'en-US'
  ? {
      title: 'Lia’s voice',
      intro: 'Choose how Lia speaks and how your voice is transcribed.',
      quoteTop: 'My voice is part of who I am…\nPick what suits me best. ♡',
      quoteSide: 'Your voice also\nbrings me closer\nto you. ♡',
      selectedVoice: 'Selected voice',
      noVoiceSelected: 'No voice selected',
      selectionUnavailable: 'Could not read the selected voice',
      selectionLoading: 'Checking the selected voice…',
      unspecifiedVoice: 'Voice chosen by the service',
      voiceNavigation: 'Voice settings sections',
      voiceChoices: 'Choose what to configure',
      adjustSpeech: 'Speech',
      adjustListening: 'Recognition',
      jumpPreview: 'Voice preview',
      synthesisHeading: 'How Lia speaks',
      recognitionHeading: 'How Lia listens',
      recognitionHint: 'Choose where to transcribe. Start recording and select the microphone in the conversation window.',
      stageSynthesis: 'Voice for conversation',
      stageSynthesisChoice: 'Local voice or connected service',
      ownVoice: 'Voice library',
      ownVoiceChoice: 'library of imported profiles',
      voiceSystem: 'Voice system',
      customLocation: 'custom location',
      defaultLocation: 'Lia default location',
      changeLocation: 'Change location',
      useDefaultLocation: 'Use the default',
      locationNote: 'The location applies to the whole voice system (program, environment and models — several GB). Changing the location does not move an existing installation.',
      importedVoices: 'Your imported voices',
      noImportedVoices: 'No imported voices yet.',
      unknownEngine: 'unknown',
      fileCount: 'file(s)',
      removeVoice: 'Remove voice',
      removeVoiceLabel: (name: string) => `Remove voice ${name}`,
      newVoiceName: 'Name for the new voice (optional)',
      defaultVoiceName: 'My voice',
      wait: 'Please wait…',
      importVoice: 'Import voice',
      importNote: 'The files are copied into Lia’s canonical library — nothing is duplicated into another folder. The current Stage does not yet use imported profiles to synthesize replies.',
      importUnavailable: 'Importing new voices is turned off in this version: none of its voice engines accepts voice files. Voices you already imported stay listed and can be removed; the current Stage does not yet use them to synthesize replies.',
      advanced: 'Advanced',
      stageSynthesisHint: 'Use the installed local engine or configure an HTTPS service in the synthesis section.',
      localVoice: 'Local voice',
      localVoiceChoice: 'Apply this voice to use it in conversations.',
      localSynthesisActive: 'Local synthesis selected.',
      selectLocalEngine: 'Select local engine',
      compatibleSynthesis: 'OpenAI-compatible synthesis',
      apiAddress: 'API address',
      apiAddressExample: 'https://example.com/v1',
      model: 'Model',
      voice: 'Voice',
      apiKey: 'API key',
      saveAndUse: 'Save and use',
      backToLocalEngine: 'Return to the local engine',
      customVoiceSection: 'Custom voice on a local server',
      customVoiceHint: (service: string) => `Use a WAV voice you have permission to use. The ${service} server must be running on this computer, on port 7851, with the file in its library.`,
      wavName: 'WAV file name',
      wavExample: 'my-voice.wav',
      listVoices: 'Check available voices',
      useCustomVoice: 'Select custom voice',
      stopPreview: 'Stop preview',
      playPreview: 'Play preview',
      customVoiceActive: 'Custom voice selected for conversation.',
      compatibleTranscription: 'OpenAI-compatible speech recognition',
      transcribeWhere: 'Where to transcribe',
      remoteService: 'Remote service (HTTPS)',
      localServer: 'Server on this computer',
      transcriptionAddress: 'Transcription API address',
      transcriptionModel: 'Transcription model',
      transcriptionKey: 'Transcription key',
      saveTranscription: 'Save recognition',
      messages: {
        previewPreparing: 'Preparing the preview…',
        previewDisabled: 'Voice is turned off in Lia’s preferences.',
        previewPlaying: 'Playing the preview.',
        previewFailed: 'Could not play the preview. Check the local server and the WAV name.',
        previewStopped: 'Preview stopped.',
        previewFinished: 'Preview finished.',
        catalogAvailable: 'Local library available.',
        catalogEmpty: 'The server replied but reported no WAV voices.',
        catalogFailed: 'Could not look up the voices on the local server.',
        customSaved: 'Custom voice selected.',
        customSaveFailed: 'Could not save the voice. Check the WAV file name.',
        localOptionsFailed: 'Could not load the local voices.',
        transcriptionSaved: 'Speech recognition selected.',
        transcriptionLoadFailed: 'Could not read this transcription connection. Choose the service again or check its address before saving.',
        transcriptionSaveFailed: 'Could not save speech recognition. Check the fields and end the conversation before trying again.',
        speechSaved: 'Compatible synthesis selected.',
        speechSaveFailed: 'Could not save synthesis. Check the fields and end the conversation before trying again.',
        localSelected: 'Local engine selected.',
        localSelectFailed: 'Could not select the local engine.',
        locationChanged: 'New location set. If the voice system was already installed in another folder, the new location will apply to a future installation — nothing was moved.',
        // O processo principal responde em português; o inglês sai pelo código da recusa.
        locationRejected: (_detail?: string, code?: string) => ({
          'empty': 'Choose a folder for the voice system.',
          'not-absolute': 'Choose a valid folder on this computer (for example D:\\Lia\\VoiceRuntime).',
          'filesystem-root': 'The voice system cannot be installed at the root of a drive. Choose a folder.',
          'system-root': 'Choose a folder outside the system folders (Windows, Program Files).',
          'too-long': 'That path is too long. Choose a folder closer to the drive.',
          'exists-as-file': 'That path is a file, not a folder. Choose a folder.',
        } as Record<string, string>)[code ?? ''] ?? 'That location could not be used.',
        locationReset: 'Default location restored.',
        voiceRemoved: 'Voice removed from the library.',
        voiceRemoveBlocked: 'Could not remove the voice. End the conversation and try again.',
        voiceRemoveFailed: 'Could not remove the voice.',
        noFileChosen: 'No file chosen.',
        voiceImported: (name?: string) => `"${name}" imported into the library.`,
        voiceImportFailed: (detail?: string) => `Could not import: ${detail ?? 'unknown error'}`,
      },
    }
  : {
      title: 'Voz da Lia',
      intro: 'Escolha como a Lia fala e como sua voz é transcrita.',
      quoteTop: 'Minha voz é parte de quem eu sou…\nEscolha o que mais combina comigo. ♡',
      quoteSide: 'Sua voz também\nme aproxima\nde você. ♡',
      selectedVoice: 'Voz selecionada',
      noVoiceSelected: 'Nenhuma voz selecionada',
      selectionUnavailable: 'Não foi possível ler a voz selecionada',
      selectionLoading: 'Conferindo a voz selecionada…',
      unspecifiedVoice: 'Voz definida pelo serviço',
      voiceNavigation: 'Seções de configuração de voz',
      voiceChoices: 'Escolha o que configurar',
      adjustSpeech: 'Fala',
      adjustListening: 'Escuta',
      jumpPreview: 'Prévia de voz',
      synthesisHeading: 'Como a Lia fala',
      recognitionHeading: 'Como a Lia ouve',
      recognitionHint: 'Escolha onde transcrever. Inicie a gravação e selecione o microfone na janela da conversa.',
      stageSynthesis: 'Voz para a conversa',
      stageSynthesisChoice: 'Voz local ou serviço conectado',
      ownVoice: 'Biblioteca de vozes',
      ownVoiceChoice: 'Biblioteca de perfis importados',
      voiceSystem: 'Sistema de voz',
      customLocation: 'local personalizado',
      defaultLocation: 'local padrão da Lia',
      changeLocation: 'Alterar local',
      useDefaultLocation: 'Usar o padrão',
      locationNote: 'O local vale para o sistema de voz inteiro (programa, ambiente e modelos — vários GB). Alterar o local não move uma instalação existente.',
      importedVoices: 'Suas vozes importadas',
      noImportedVoices: 'Nenhuma voz importada ainda.',
      unknownEngine: 'desconhecido',
      fileCount: 'arquivo(s)',
      removeVoice: 'Remover voz',
      removeVoiceLabel: (name: string) => `Remover voz ${name}`,
      newVoiceName: 'Nome da nova voz (opcional)',
      defaultVoiceName: 'Minha voz',
      wait: 'Aguarde…',
      importVoice: 'Importar voz',
      importNote: 'Os arquivos são copiados para a biblioteca canônica da Lia — nada é duplicado em outra pasta. O Stage atual ainda não usa perfis importados para sintetizar respostas.',
      importUnavailable: 'A importação de novas vozes está desativada nesta versão: nenhum motor de voz dela aceita arquivos de voz. As vozes já importadas continuam na lista e podem ser removidas; o Stage atual ainda não as usa para sintetizar respostas.',
      advanced: 'Avançado',
      stageSynthesisHint: 'Use o motor local instalado ou configure um serviço HTTPS na seção de síntese.',
      localVoice: 'Voz local',
      localVoiceChoice: 'Aplique esta escolha para usar a voz nas conversas.',
      localSynthesisActive: 'Síntese local selecionada.',
      selectLocalEngine: 'Selecionar motor local',
      compatibleSynthesis: 'Síntese compatível com OpenAI',
      apiAddress: 'Endereço da API',
      apiAddressExample: 'https://exemplo.com/v1',
      model: 'Modelo',
      voice: 'Voz',
      apiKey: 'Chave da API',
      saveAndUse: 'Salvar e usar',
      backToLocalEngine: 'Voltar ao motor local',
      customVoiceSection: 'Voz personalizada em servidor local',
      customVoiceHint: (service: string) => `Use uma voz WAV de que você tem permissão de uso. O servidor ${service} deve estar em execução neste computador, na porta 7851, com o arquivo na biblioteca dele.`,
      wavName: 'Nome do arquivo WAV',
      wavExample: 'minha-voz.wav',
      listVoices: 'Consultar vozes disponíveis',
      useCustomVoice: 'Selecionar voz personalizada',
      stopPreview: 'Parar prévia',
      playPreview: 'Ouvir prévia',
      customVoiceActive: 'Voz personalizada selecionada para a conversa.',
      compatibleTranscription: 'Reconhecimento de fala compatível com OpenAI',
      transcribeWhere: 'Onde transcrever',
      remoteService: 'Serviço remoto (HTTPS)',
      localServer: 'Servidor neste computador',
      transcriptionAddress: 'Endereço da API de transcrição',
      transcriptionModel: 'Modelo de transcrição',
      transcriptionKey: 'Chave de transcrição',
      saveTranscription: 'Salvar reconhecimento',
      messages: {
        previewPreparing: 'Preparando a prévia…',
        previewDisabled: 'A voz está desativada nas preferências da Lia.',
        previewPlaying: 'Reproduzindo a prévia.',
        previewFailed: 'Não foi possível ouvir a prévia. Confira o servidor local e o nome do WAV.',
        previewStopped: 'Prévia interrompida.',
        previewFinished: 'Prévia concluída.',
        catalogAvailable: 'Biblioteca local disponível.',
        catalogEmpty: 'O servidor respondeu, mas não informou vozes WAV.',
        catalogFailed: 'Não foi possível consultar as vozes do servidor local.',
        customSaved: 'Voz personalizada selecionada.',
        customSaveFailed: 'Não foi possível salvar a voz. Confira o nome do arquivo WAV.',
        localOptionsFailed: 'Não foi possível carregar as vozes locais.',
        transcriptionSaved: 'Reconhecimento de fala selecionado.',
        transcriptionLoadFailed: 'Não foi possível ler esta conexão de transcrição. Escolha o serviço novamente ou confira o endereço antes de salvar.',
        transcriptionSaveFailed: 'Não foi possível salvar o reconhecimento de fala. Confira os campos e encerre a conversa antes de tentar novamente.',
        speechSaved: 'Síntese compatível selecionada.',
        speechSaveFailed: 'Não foi possível salvar a síntese. Confira os campos e encerre a conversa antes de tentar novamente.',
        localSelected: 'Motor local selecionado.',
        localSelectFailed: 'Não foi possível selecionar o motor local.',
        locationChanged: 'Novo local definido. Se o sistema de voz já estava instalado em outra pasta, o novo local valerá para uma futura instalação — nada foi movido.',
        locationRejected: (detail?: string) => detail ?? 'Esse local não pôde ser usado.',
        locationReset: 'Local padrão restaurado.',
        voiceRemoved: 'Voz removida da biblioteca.',
        voiceRemoveBlocked: 'Não foi possível remover a voz. Encerre a conversa e tente novamente.',
        voiceRemoveFailed: 'Não foi possível remover a voz.',
        noFileChosen: 'Nenhum arquivo escolhido.',
        voiceImported: (name?: string) => `"${name}" importada para a biblioteca.`,
        // A biblioteca de vozes responde em inglês; o português sai pelo código do erro.
        voiceImportFailed: (detail?: string, code?: string) => `Não foi possível importar: ${({
          cancelled: 'a importação foi cancelada.',
          duplicateId: 'dois arquivos receberam o mesmo papel.',
          duplicateName: 'já existe uma voz com esse nome.',
          emptyName: 'dê um nome para a voz.',
          engineUnknown: 'nenhum motor de voz que aceite esta importação está disponível.',
          fileMissing: 'um arquivo escolhido não pôde ser lido ou está vazio.',
          invalidExtension: 'um arquivo tem um formato que este motor de voz não usa.',
          notFound: 'a voz não foi encontrada.',
          pathTraversal: 'um arquivo tem um nome ou caminho que não pode ser usado.',
          tooLarge: 'um arquivo passa do tamanho máximo.',
        } as Record<string, string>)[code ?? ''] ?? detail ?? 'erro desconhecido'}`,
      },
    })

/** Notices keep a key (plus raw detail) so they follow a language change. */
type Notice = { key: keyof typeof copy.value.messages, detail?: string, code?: string } | undefined

function noticeText(notice: Notice) {
  if (!notice)
    return ''
  const message = copy.value.messages[notice.key]
  return typeof message === 'function' ? message(notice.detail, notice.code) : message
}

const profiles = ref<any[]>([])
const kind = ref<'custom' | 'ready'>('ready')
const busy = ref(false)
const feedback = ref<Notice>()
const importName = ref('')
const importAvailable = ref(true)
const runtimeLocation = ref<any>(undefined)
const speech = ref({ baseUrl: '', modelId: '', voiceId: '', apiKey: '', hasKey: false })
const speechBusy = ref(false)
const customSpeech = ref({ active: false, voiceId: '' })
const customFeedback = ref<Notice>()
const customSpeechServiceName = 'AllTalk V2'
const previewAudio = ref<HTMLAudioElement>()
const previewState = ref<'' | 'loading' | 'playing'>('')
let previewRequest: object | undefined
let previewUrl: string | undefined

function clearPreview() {
  previewRequest = undefined
  previewState.value = ''
  previewAudio.value?.pause()
  previewAudio.value?.removeAttribute('src')
  if (previewUrl)
    URL.revokeObjectURL(previewUrl)
  previewUrl = undefined
}

function cancelPreview() {
  if (previewState.value === 'loading')
    void props.api?.cancelCustomSpeechPreview?.().catch(() => {})
  clearPreview()
}

function stopPreview() {
  cancelPreview()
  customFeedback.value = { key: 'previewStopped' }
}

async function playCustomPreview() {
  const player = previewAudio.value
  if (previewState.value || !player || !customSpeech.value.voiceId)
    return
  const active = {}
  previewRequest = active
  previewState.value = 'loading'
  customFeedback.value = { key: 'previewPreparing' }
  try {
    const result = await props.api?.customSpeechPreview?.(customSpeech.value.voiceId)
    if (previewRequest !== active)
      return
    if (result?.code === 'disabled') {
      clearPreview()
      customFeedback.value = { key: 'previewDisabled' }
      return
    }
    if (!result?.ok || !(result.audio instanceof ArrayBuffer))
      throw new Error('preview-unavailable')
    previewUrl = URL.createObjectURL(new Blob([result.audio], { type: 'audio/wav' }))
    player.src = previewUrl
    await player.play()
    if (previewRequest === active) {
      previewState.value = 'playing'
      customFeedback.value = { key: 'previewPlaying' }
    }
  }
  catch {
    if (previewRequest === active) {
      clearPreview()
      customFeedback.value = { key: 'previewFailed' }
    }
  }
}

onBeforeUnmount(cancelPreview)


async function loadCustomSpeech() {
  const options = await props.api?.customSpeechOptions?.()
  if (options)
    customSpeech.value = options
}

const customVoices = ref<string[]>([])
async function checkCustomSpeech() {
  speechBusy.value = true
  customVoices.value = []
  try {
    const result = await props.api?.customSpeechCatalog?.()
    if (!result?.ok)
      throw new Error('custom-speech-catalog')
    customVoices.value = result.voices
    customFeedback.value = { key: customVoices.value.length ? 'catalogAvailable' : 'catalogEmpty' }
  }
  catch {
    customFeedback.value = { key: 'catalogFailed' }
  }
  finally {
    speechBusy.value = false
  }
}

async function saveCustomSpeech() {
  speechBusy.value = true
  try {
    if (!await props.api?.useCustomSpeech?.(customSpeech.value.voiceId))
      throw new Error('custom-speech-save')
    await Promise.all([loadCustomSpeech(), loadLocalSpeech(), loadPreferredVoice()])
    customFeedback.value = { key: 'customSaved' }
  }
  catch {
    customFeedback.value = { key: 'customSaveFailed' }
  }
  finally {
    speechBusy.value = false
  }
}
const speechFeedback = ref<Notice>()
const localSpeech = ref<{ voices: string[], active: boolean, voiceId: string }>({ voices: [], active: false, voiceId: '' })
const voiceLabels: Record<string, string> = { pf_dora: 'Dora', pm_alex: 'Alex', pm_santa: 'Santa' }
const preferredVoice = ref<{ providerId: string, voiceId?: string } | null>()
const selectionFailed = ref(false)

function voiceName(voiceId: string) {
  return Object.hasOwn(voiceLabels, voiceId) ? voiceLabels[voiceId] : voiceId
}

const selectedVoice = computed(() => {
  if (selectionFailed.value)
    return copy.value.selectionUnavailable
  if (preferredVoice.value === undefined)
    return copy.value.selectionLoading
  if (!preferredVoice.value)
    return copy.value.noVoiceSelected
  return preferredVoice.value.voiceId ? voiceName(preferredVoice.value.voiceId) : copy.value.unspecifiedVoice
})

async function loadPreferredVoice() {
  try {
    const config = await props.api?.productConfig?.()
    if (!config || (config.status && config.status !== 'ok' && config.status !== 'missing'))
      throw new Error('voice-selection-unavailable')
    const target = config.snapshot?.voice?.tts?.preferred
    preferredVoice.value = typeof target?.providerId === 'string' && target.providerId
      ? { providerId: target.providerId, voiceId: typeof target.voiceId === 'string' ? target.voiceId : undefined }
      : null
    selectionFailed.value = false
  }
  catch {
    selectionFailed.value = true
  }
}

async function loadLocalSpeech() {
  try {
    const options = await props.api?.localSpeechOptions?.()
    if (!options)
      throw new Error('local-speech-options')
    localSpeech.value = options
  }
  catch {
    feedback.value = { key: 'localOptionsFailed' }
  }
}

const transcription = ref({ baseUrl: '', modelId: '', apiKey: '', hasKey: false, local: false })
const transcriptionBusy = ref(false)
const transcriptionFeedback = ref<Notice>()

async function loadTranscription(local?: boolean) {
  const connection = await props.api?.transcriptionConnection?.(local)
  if (connection)
    transcription.value = { ...connection, apiKey: '' }
}

async function changeTranscriptionMode() {
  transcriptionBusy.value = true
  transcriptionFeedback.value = undefined
  const { local } = transcription.value
  transcription.value = { local, baseUrl: '', modelId: '', apiKey: '', hasKey: false }
  try {
    await loadTranscription(local)
  }
  catch {
    transcriptionFeedback.value = { key: 'transcriptionLoadFailed' }
  }
  finally {
    transcriptionBusy.value = false
  }
}

async function saveTranscription() {
  transcriptionBusy.value = true
  transcriptionFeedback.value = undefined
  try {
    const { baseUrl, modelId, apiKey, local } = transcription.value
    const saved = await props.api?.transcriptionConnectionSave?.({ baseUrl, modelId, local, ...(!local && apiKey ? { apiKey } : {}) })
    if (!saved)
      throw new Error('transcription-save')
    await loadTranscription()
    transcriptionFeedback.value = { key: 'transcriptionSaved' }
  }
  catch {
    transcriptionFeedback.value = { key: 'transcriptionSaveFailed' }
  }
  finally {
    transcription.value.apiKey = ''
    transcriptionBusy.value = false
  }
}

async function loadSpeech() {
  const connection = await props.api?.speechConnection?.()
  if (connection)
    speech.value = { ...connection, apiKey: '' }
}

async function saveSpeech() {
  speechBusy.value = true
  speechFeedback.value = undefined
  try {
    const { baseUrl, modelId, voiceId, apiKey } = speech.value
    if (!await props.api?.speechConnectionSave?.({ baseUrl, modelId, voiceId, ...(apiKey ? { apiKey } : {}) }))
      throw new Error('speech-save')
    await Promise.all([loadSpeech(), loadLocalSpeech(), loadCustomSpeech(), loadPreferredVoice()])
    speechFeedback.value = { key: 'speechSaved' }
  }
  catch {
    speechFeedback.value = { key: 'speechSaveFailed' }
  }
  finally {
    speech.value.apiKey = ''
    speechBusy.value = false
  }
}

async function useLocalSpeech(fromSettings = false) {
  const notice = fromSettings ? speechFeedback : feedback
  speechBusy.value = true
  try {
    const saved = await props.api?.useLocalSpeech?.(localSpeech.value.voiceId || undefined)
    if (saved)
      await Promise.all([loadLocalSpeech(), loadCustomSpeech(), loadPreferredVoice()])
    notice.value = { key: saved ? 'localSelected' : 'localSelectFailed' }
  }
  catch {
    notice.value = { key: 'localSelectFailed' }
  }
  finally {
    speechBusy.value = false
  }
}

async function reload() {
  profiles.value = await props.api?.listVoices?.() ?? []
  // Sem motor que aceite arquivos, o botão fica desativado em vez de abrir o seletor para recusar depois.
  importAvailable.value = await props.api?.voiceImportAvailable?.() ?? true
  feedback.value = undefined
}

async function reloadLocation() {
  runtimeLocation.value = await props.api?.runtimeLocation?.() ?? undefined
}

onMounted(async () => {
  await Promise.all([loadSpeech(), loadTranscription(), loadCustomSpeech(), loadPreferredVoice()])
  await reload()
  await loadLocalSpeech()
  await reloadLocation()
  if (preferredVoice.value?.providerId === 'custom-local-voice')
    kind.value = 'custom'
})

async function changeLocation() {
  busy.value = true
  feedback.value = undefined
  try {
    const result = await props.api.pickRuntimeLocation()
    if (result?.status === 'ok') {
      feedback.value = { key: 'locationChanged' }
      await reloadLocation()
    }
    else if (result?.status === 'rejected') {
      feedback.value = { key: 'locationRejected', detail: result.message, code: result.reason }
    }
    // 'canceled' is a normal outcome: nothing changes.
  }
  finally {
    busy.value = false
  }
}

async function resetLocation() {
  busy.value = true
  feedback.value = undefined
  try {
    await props.api.clearRuntimeLocation()
    await reloadLocation()
    feedback.value = { key: 'locationReset' }
  }
  finally {
    busy.value = false
  }
}

async function removeVoice(id: string) {
  if (busy.value)
    return
  busy.value = true
  feedback.value = undefined
  try {
    const result = await props.api.removeVoice(id)
    if (result === 'removed') {
      await reload()
      feedback.value = { key: 'voiceRemoved' }
    }
    else if (result !== 'cancelled') {
      feedback.value = { key: 'voiceRemoveBlocked' }
    }
  }
  catch {
    feedback.value = { key: 'voiceRemoveFailed' }
  }
  finally {
    busy.value = false
  }
}

async function importVoice() {
  busy.value = true
  feedback.value = undefined
  try {
    const paths = await props.api.pickVoiceFiles()
    if (!paths?.length) {
      feedback.value = { key: 'noFileChosen' }
      return
    }
    const name = importName.value.trim() || copy.value.defaultVoiceName
    const result = await props.api.importVoice({
      // No engine id: the core defers the import cleanly until a modular
      // voice engine is hosted here.
      name,
      // Cloning-style import: the file IS the reference audio.
      sources: paths.map((path: string) => ({ path, role: 'referenceAudio' })),
    })
    if (result?.ok) {
      importName.value = ''
      // `reload` limpa o aviso, então a confirmação vem depois dele.
      await reload()
      feedback.value = { key: 'voiceImported', detail: result.value.name }
    }
    else {
      feedback.value = { key: 'voiceImportFailed', detail: result?.message ?? result?.error, code: result?.error }
    }
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="voice">
    <!-- 8.0A-4 page header: product words, no implementation jargon. -->
    <header class="voice-header editorial-heading">
      <LiaGlyph name="voice" />
      <div><h2>{{ copy.title }}</h2><p class="voice-intro">{{ copy.intro }}</p></div>
    </header>
    <p class="lc-quote lc-quote--top" aria-hidden="true">{{ copy.quoteTop }}</p>
    <p class="lc-quote lc-quote--card" aria-hidden="true">{{ copy.quoteSide }}</p>

    <LiaPanel class="voice-selection" aria-labelledby="voice-selected-title">
      <div>
        <h3 id="voice-selected-title">{{ copy.selectedVoice }}</h3>
        <p class="selected-voice" role="status">{{ selectedVoice }}</p>
      </div>
      <nav class="voice-sections" :aria-label="copy.voiceNavigation">
        <a href="#voice-synthesis-title">{{ copy.adjustSpeech }}</a>
        <a href="#voice-recognition-title">{{ copy.adjustListening }}</a>
        <a v-if="customSpeech.active" href="#voice-preview-title">{{ copy.jumpPreview }}</a>
      </nav>
    </LiaPanel>

    <div class="voice-workspace">
      <section class="voice-stack" aria-labelledby="voice-synthesis-title">
        <h3 id="voice-synthesis-title" class="voice-stack-title" tabindex="-1">{{ copy.synthesisHeading }}</h3>
        <!--
          Phase 7.9G finalize: the Voice Engine card IS the product's selected
          voice-engine surface - independent from the ready/custom voice-kind
          choice below. It appears ALWAYS, exactly once, before every
          kind-specific section.
        -->
        <VoiceEngineCard v-if="props.api" :api="props.api" @changed="emit('refresh')" />

        <fieldset class="choices">
          <legend>{{ copy.voiceChoices }}</legend>
          <label class="choice" :class="{ active: kind === 'ready' }">
            <input v-model="kind" name="voice-kind" type="radio" value="ready">
            <ConceptIcon name="wave" />
            <strong>{{ copy.stageSynthesis }}</strong>
            <span class="dim">{{ copy.stageSynthesisChoice }}</span>
          </label>
          <label class="choice" :class="{ active: kind === 'custom' }">
            <input v-model="kind" name="voice-kind" type="radio" value="custom">
            <ConceptIcon name="mic" />
            <strong>{{ copy.ownVoice }}</strong>
            <span class="dim">{{ copy.ownVoiceChoice }}</span>
          </label>
        </fieldset>

        <template v-if="kind === 'custom'">
          <LiaPanel>
            <h3>{{ copy.importedVoices }}</h3>
            <p v-if="!profiles.length" class="dim">
              {{ copy.noImportedVoices }}
            </p>
            <ul v-else class="profile-list">
              <li v-for="p in profiles" :key="p.id" class="profile-row">
                <span class="profile-name">{{ p.name }}</span>
                <span class="dim profile-meta">({{ p.engine || copy.unknownEngine }}, {{ p.files?.length ?? 0 }} {{ copy.fileCount }})</span>
                <LiaButton :disabled="busy" :aria-label="copy.removeVoiceLabel(p.name)" @click="removeVoice(p.id)">
                  {{ copy.removeVoice }}
                </LiaButton>
              </li>
            </ul>
            <div class="import-row">
              <label class="import-name" for="voice-import-name">
                {{ copy.newVoiceName }}
                <input id="voice-import-name" v-model="importName" class="name" :disabled="!importAvailable">
              </label>
              <LiaButton variant="primary" :disabled="busy || !importAvailable" :aria-describedby="importAvailable ? undefined : 'voice-import-unavailable'" @click="importVoice">
                {{ busy ? copy.wait : copy.importVoice }}
              </LiaButton>
            </div>
            <p v-if="importAvailable" class="dim field-note">
              {{ copy.importNote }}
            </p>
            <p v-else id="voice-import-unavailable" class="dim field-note">
              {{ copy.importUnavailable }}
            </p>
          </LiaPanel>

        </template>

        <LiaPanel v-else>
          <h3>{{ copy.stageSynthesis }}</h3>
          <p class="dim">
            {{ copy.stageSynthesisHint }}
          </p>
          <div class="local-speech-controls">
            <div class="local-speech-field">
              <label for="local-speech-voice">{{ copy.localVoice }}</label>
              <select id="local-speech-voice" v-model="localSpeech.voiceId" aria-describedby="local-voice-choice" :disabled="speechBusy || !localSpeech.voices.length">
                <option v-for="voiceId in localSpeech.voices" :key="voiceId" :value="voiceId">
                  {{ voiceName(voiceId) }}
                </option>
              </select>
            </div>
            <LiaButton variant="primary" :disabled="busy || speechBusy || !localSpeech.voices.includes(localSpeech.voiceId)" @click="useLocalSpeech()">
              {{ copy.selectLocalEngine }}
            </LiaButton>
          </div>
          <p id="local-voice-choice" class="field-note dim">{{ copy.localVoiceChoice }}</p>
          <p v-if="localSpeech.active" class="dim">{{ copy.localSynthesisActive }}</p>
        </LiaPanel>

        <p v-if="feedback" class="feedback" role="status">
          {{ noticeText(feedback) }}
        </p>
        <details class="speech-settings">
          <summary class="advanced-toggle">{{ copy.advanced }} · {{ copy.voiceSystem }}</summary>
          <div class="location-row">
            <span v-if="runtimeLocation?.customActive" class="badge">{{ copy.customLocation }}</span>
            <span v-else class="dim">{{ copy.defaultLocation }}</span>
            <div class="location-actions">
              <LiaButton :disabled="busy" @click="changeLocation">{{ copy.changeLocation }}</LiaButton>
              <LiaButton v-if="runtimeLocation?.customActive" :disabled="busy" @click="resetLocation">{{ copy.useDefaultLocation }}</LiaButton>
            </div>
          </div>
          <p class="dim field-note">{{ copy.locationNote }}</p>
          <p v-if="status?.paths?.voicesRoot" class="dim advanced-body">
            {{ copy.ownVoice }} <code>{{ status.paths.voicesRoot }}</code>
          </p>
        </details>
        <details class="speech-settings">
          <summary>{{ copy.compatibleSynthesis }}</summary>
          <form @submit.prevent="saveSpeech">
            <fieldset :disabled="speechBusy">
              <label>{{ copy.apiAddress }} <input v-model.trim="speech.baseUrl" required type="url" maxlength="4096" :placeholder="copy.apiAddressExample"></label>
              <label>{{ copy.model }} <input v-model.trim="speech.modelId" required maxlength="256"></label>
              <label>{{ copy.voice }} <input v-model.trim="speech.voiceId" required maxlength="256"></label>
              <label>{{ copy.apiKey }} <input v-model.trim="speech.apiKey" :required="!speech.hasKey" type="password" maxlength="2048" autocomplete="new-password"></label>
              <div class="speech-actions">
                <LiaButton variant="primary" type="submit">{{ copy.saveAndUse }}</LiaButton>
                <LiaButton type="button" @click="useLocalSpeech(true)">{{ copy.backToLocalEngine }}</LiaButton>
              </div>
            </fieldset>
          </form>
          <p class="feedback" role="status">{{ noticeText(speechFeedback) }}</p>
        </details>
        <details class="speech-settings" :open="customSpeech.active">
          <summary id="voice-preview-title">{{ copy.customVoiceSection }}</summary>
          <p v-if="customSpeech.active" class="dim">{{ copy.customVoiceActive }}</p>
          <div class="speech-actions">
            <LiaButton type="button" :variant="previewState ? 'secondary' : 'primary'" :disabled="!previewState && (speechBusy || !customSpeech.voiceId)" @click="previewState ? stopPreview() : playCustomPreview()">
              {{ previewState ? copy.stopPreview : copy.playPreview }}
            </LiaButton>
          </div>
          <audio id="custom-preview-audio" ref="previewAudio" hidden @ended="clearPreview(); customFeedback = { key: 'previewFinished' }"></audio>
          <p class="feedback" role="status">{{ noticeText(customFeedback) }}</p>
          <p class="dim">{{ copy.customVoiceHint(customSpeechServiceName) }}</p>
          <form @submit.prevent="saveCustomSpeech">
            <fieldset :disabled="speechBusy">
              <label>{{ copy.wavName }} <input v-model.trim="customSpeech.voiceId" required list="custom-voice-catalog" maxlength="124" :placeholder="copy.wavExample"></label>
              <datalist id="custom-voice-catalog">
                <option v-for="name in customVoices" :key="name" :value="name"></option>
              </datalist>
              <div class="speech-actions">
                <LiaButton type="button" @click="checkCustomSpeech">{{ copy.listVoices }}</LiaButton>
                <LiaButton variant="primary" type="submit">{{ copy.useCustomVoice }}</LiaButton>
              </div>
            </fieldset>
          </form>
        </details>
      </section>

      <section aria-labelledby="voice-recognition-title">
        <LiaPanel class="recognition-panel">
          <h3 id="voice-recognition-title" tabindex="-1">{{ copy.recognitionHeading }}</h3>
          <p class="dim">{{ copy.recognitionHint }}</p>
            <details class="speech-settings">
              <summary>{{ copy.compatibleTranscription }}</summary>
              <form @submit.prevent="saveTranscription">
                <fieldset :disabled="transcriptionBusy">
                  <label>
                    {{ copy.transcribeWhere }}
                    <select v-model="transcription.local" @change="changeTranscriptionMode">
                      <option :value="false">{{ copy.remoteService }}</option>
                      <option :value="true">{{ copy.localServer }}</option>
                    </select>
                  </label>
                  <label>{{ copy.transcriptionAddress }} <input v-model.trim="transcription.baseUrl" required type="url" maxlength="4096" :placeholder="transcription.local ? 'http://127.0.0.1:8080/v1' : copy.apiAddressExample"></label>
                  <label>{{ copy.transcriptionModel }} <input v-model.trim="transcription.modelId" required maxlength="256"></label>
                  <label v-if="!transcription.local">{{ copy.transcriptionKey }} <input v-model.trim="transcription.apiKey" :required="!transcription.hasKey" type="password" maxlength="2048" autocomplete="new-password"></label>
                  <LiaButton type="submit" variant="primary">{{ copy.saveTranscription }}</LiaButton>
                </fieldset>
              </form>
              <p class="feedback" role="status">{{ noticeText(transcriptionFeedback) }}</p>
            </details>
        </LiaPanel>
      </section>
    </div>
  </section>
</template>

<style scoped>
/* 8.0A-4: semantic tokens only - no raw colors. Spacious, product-facing,
   never diagnostic. */
.voice {
  display: flex;
  flex-direction: column;
  gap: var(--lia-space-6);
  max-width: 1120px;
  container-type: inline-size;
}

.voice-header h2 { margin: 0; }
.voice-intro {
  color: var(--lia-text-secondary);
  margin: var(--lia-space-2) 0 0;
}

h3 { margin: 0 0 var(--lia-space-3); }

.voice-selection {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--lia-space-3);
  background: var(--lia-editorial-panel);
}
.voice-selection h3 { margin: 0; color: var(--lia-text-secondary); font-size: var(--lia-text-sm); }
.selected-voice { margin: var(--lia-space-1) 0 0; font-size: var(--lia-text-xl); overflow-wrap: anywhere; }
.voice-sections { display: flex; gap: var(--lia-space-2); flex-wrap: wrap; }
.voice-sections a {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  border: 1px solid var(--lia-border-subtle);
  border-radius: var(--lia-radius-md);
  color: var(--lia-text-primary);
  padding-inline: var(--lia-space-4);
}
.voice-sections a:hover { border-color: var(--lia-border-accent); }
.voice-sections a:focus-visible, .speech-settings summary:focus-visible { outline: 2px solid var(--lia-accent); outline-offset: 2px; }

.voice-workspace, .voice-stack {
  display: grid;
  gap: var(--lia-space-4);
  min-width: 0;
}

.voice-stack-title { margin: 0; }

@container (min-width: 800px) {
  .voice-workspace {
    grid-template-columns: minmax(0, 1.3fr) minmax(280px, 1fr);
    align-items: start;
  }
}
.dim { color: var(--lia-text-secondary); font-size: var(--lia-text-sm); }

/* Kind choice: selectable cards on tokens (no hardcoded palette usage). */
.choices {
  border: 0;
  display: grid;
  gap: var(--lia-space-3);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 198px), 1fr));
  margin: 0;
  min-inline-size: 0;
  padding: 0;
}
.choices legend { color: var(--lia-text-secondary); font-size: var(--lia-text-sm); margin-bottom: var(--lia-space-2); }
.choice {
  align-items: flex-start;
  background: var(--lia-bg-surface);
  border: 1px solid var(--lia-border-subtle);
  border-radius: var(--lia-radius-lg);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: var(--lia-space-1);
  padding: var(--lia-space-4);
  transition: border-color var(--lia-transition-fast) ease;
}
.choice:hover { border-color: var(--lia-border-accent); }
.choice.active { border-color: var(--lia-accent); }
.choice:has(input:focus-visible) { box-shadow: var(--lia-focus-ring); }

/* Location preference row wraps cleanly on narrow stages. */
.location-row {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: var(--lia-space-3);
  margin-block: var(--lia-space-3);
}
.location-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--lia-space-2);
  margin-left: auto;
}
.badge {
  background: var(--lia-accent);
  border-radius: var(--lia-radius-pill);
  color: var(--lia-accent-contrast);
  font-size: var(--lia-text-xs);
  padding: var(--lia-space-1) var(--lia-space-3);
}
.field-note { font-size: var(--lia-text-xs); margin: 0; }

/* Imported voices. */
.profile-list {
  display: flex;
  flex-direction: column;
  gap: var(--lia-space-2);
  list-style: none;
  margin: 0 0 var(--lia-space-3);
  padding: 0;
}
.profile-row {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: var(--lia-space-3);
}
.profile-name { font-weight: var(--lia-font-medium); }

.import-row {
  align-items: end;
  display: flex;
  flex-wrap: wrap;
  gap: var(--lia-space-3);
  margin-bottom: var(--lia-space-3);
}
.import-name { display: grid; gap: var(--lia-space-1); flex: 1 1 12rem; min-width: 0; }
.name {
  background: var(--lia-bg-app);
  border: 1px solid var(--lia-border-subtle);
  border-radius: var(--lia-radius-md);
  color: var(--lia-text-primary);
  font-family: var(--lia-font-family);
  min-width: 0;
  padding: var(--lia-space-2) var(--lia-space-3);
}
.name:focus-visible {
  box-shadow: var(--lia-focus-ring);
  outline: none;
}

.advanced-body { margin: var(--lia-space-2) 0 0; }
.advanced-body code {
  color: var(--lia-accent);
  font-size: var(--lia-text-xs);
  word-break: break-all;
}

.local-speech-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--lia-space-2) var(--lia-space-3);
  margin-bottom: var(--lia-space-2);
}
.local-speech-field { display: grid; flex: 1 1 10rem; gap: var(--lia-space-1); min-width: 0; max-width: 18rem; }
.ready-actions { margin-top: var(--lia-space-2); }
.feedback { font-size: var(--lia-text-sm); margin: 0; }
.speech-settings {
  background: var(--lia-bg-panel);
  border: 1px solid var(--lia-border-subtle);
  border-radius: var(--lia-radius-md);
  padding: var(--lia-space-4);
}
.speech-settings summary { cursor: pointer; font-weight: var(--lia-font-medium); }
.speech-settings summary + .speech-actions { margin-top: var(--lia-space-3); }
.speech-settings fieldset {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
  gap: var(--lia-space-3);
  border: 0;
  padding: 0;
  margin: var(--lia-space-3) 0;
}
.speech-settings label { display: grid; gap: var(--lia-space-1); }
.speech-settings input,
.local-speech-field select {
  background: var(--lia-bg-app);
  border: 1px solid var(--lia-border-subtle);
  border-radius: var(--lia-radius-md);
  color: var(--lia-text-primary);
  font: inherit;
  min-width: 0;
  padding: var(--lia-space-2);
}
.speech-actions { display: flex; gap: var(--lia-space-2); flex-wrap: wrap; grid-column: 1 / -1; }
</style>
