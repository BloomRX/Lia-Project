import { maxStageImageBytes } from '../shared/chat-image.ts'
import { conversationRefusal } from '../shared/conversation-refusal.ts'

import { createExpressionState } from './expression-state.ts'
import { t } from './locale.js'
import { openMarkdownSearch } from './markdown-notes.js'
import { clearSelectedMemory, revealProjectResume, reviewNoteFromMessage, selectedMemory, setMemoryContext, showReferencedMemory } from './memory.js'
import { bindPendingProjects } from './pending-projects.js'

const form = document.querySelector('form')
const message = document.querySelector('#message')
const draftSave = document.querySelector('#draft-save')
const draftRestore = document.querySelector('#draft-restore')
const draftDelete = document.querySelector('#draft-delete')
const draftStatus = document.querySelector('#draft-status')
const savedDraftActions = document.querySelector('#saved-draft-actions')
const allowClock = document.querySelector('#allow-clock')
const suggestClock = document.querySelector('#suggest-clock')
const clockProposalPanel = document.querySelector('#clock-proposal')
const clockConsult = document.querySelector('#clock-consult')
const clockWithout = document.querySelector('#clock-without')
const markdownProposalPanel = document.querySelector('#markdown-proposal')
const markdownProposalText = document.querySelector('#markdown-proposal-text')
const markdownReview = document.querySelector('#markdown-review')
const markdownCancel = document.querySelector('#markdown-cancel')
const send = document.querySelector('button[type="submit"]')
const cancel = document.querySelector('#cancel')
const messages = document.querySelector('#messages')
const status = document.querySelector('#status')
const voice = document.querySelector('#voice')
const speak = document.querySelector('#speak')
const speakStop = document.querySelector('#speak-stop')
const audio = document.querySelector('audio')
const voiceStatus = document.querySelector('#voice-status')
const expressionStatus = document.querySelector('#expression-status')
const expressionLabels = {
  idle: 'Em repouso',
  thinking: 'Em foco',
  responded: 'Resposta pronta',
  speaking: 'Reproduzindo resposta',
}
const renderExpression = ({ phase }) => {
  window.liaStagePresence.publishExpression(phase)
  expressionStatus.dataset.phase = phase
  expressionStatus.textContent = t(expressionLabels[phase])
}
const expression = createExpressionState({ onChange: renderExpression })
renderExpression(expression.snapshot())
audio.addEventListener('playing', () => expression.setPlayback(!audio.paused && Boolean(audio.src)))
for (const event of ['pause', 'ended', 'emptied'])
  audio.addEventListener(event, () => expression.setPlayback(!audio.paused && !audio.ended && Boolean(audio.src)))
window.addEventListener('pagehide', () => expression.dispose(), { once: true })
const voiceAutoPlay = document.querySelector('#voice-autoplay')
const voiceAutoPlayStatus = document.querySelector('#voice-autoplay-status')
const historyEnabled = document.querySelector('#history-enabled')
const historyClear = document.querySelector('#history-clear')
const historyExport = document.querySelector('#history-export')
const historyStatus = document.querySelector('#history-status')
const historyImport = document.querySelector('#history-import')
const historyImportFile = document.querySelector('#history-import-file')
const conversation = document.querySelector('#conversation')
const projectName = document.querySelector('#conversation-project-name')
const newProject = document.querySelector('#conversation-project')
const newConversation = document.querySelector('#conversation-add')
const deleteConversation = document.querySelector('#conversation-delete')
const record = document.querySelector('#record')
const recordCancel = document.querySelector('#record-cancel')
const imagePick = document.querySelector('#image-pick')
const imageCopy = document.querySelector('#image-copy')
const imageCopyCancel = document.querySelector('#image-copy-cancel')
const imageCopyAudit = document.querySelector('#image-copy-audit')
const imageInfo = document.querySelector('#image-info')
const imageRemove = document.querySelector('#image-remove')
const imageFile = document.querySelector('#image-file')
const imageStatus = document.querySelector('#image-status')
let audioUrl
let nextSpeech
let speechHeldForRecording = false
let answerVersion = 0
let copyingImage = false
let imageCopyCancelled = false
let attachment
let cancelRequested = false
let activeConversation
let unsavedMessages = false
let hasDraft = false
let savedDraftText
let draftBusy = false
let clockProposal
let markdownProposal

async function loadVoiceAutoPlay() {
  try {
    const value = await window.liaStageChat.autoPlay()
    if (typeof value !== 'boolean')
      throw new Error('autoplay')
    voiceAutoPlay.checked = value
    voiceAutoPlay.disabled = false
  }
  catch {
    voiceAutoPlayStatus.textContent = t('Não foi possível carregar a leitura automática.')
  }
}

voiceAutoPlay.addEventListener('change', async () => {
  const requested = voiceAutoPlay.checked
  voiceAutoPlay.checked = !requested
  voiceAutoPlay.disabled = true
  try {
    if (await window.liaStageChat.autoPlay(requested) !== requested)
      throw new Error('autoplay')
    voiceAutoPlay.checked = requested
    voiceAutoPlayStatus.textContent = t('Preferência de leitura salva.')
  }
  catch {
    voiceAutoPlayStatus.textContent = t('Não foi possível salvar a leitura automática.')
  }
  finally {
    voiceAutoPlay.disabled = false
  }
})
void loadVoiceAutoPlay()

function clearAttachment() {
  attachment = undefined
  discardClockProposal()
  clearMarkdownProposal()
  imageFile.value = ''
  imageRemove.hidden = true
  imageCopy.hidden = true
  imageInfo.textContent = ''
  imageStatus.textContent = ''
}

imagePick.addEventListener('click', () => imageFile.click())
imageRemove.addEventListener('click', clearAttachment)
imageFile.addEventListener('change', async () => {
  const image = imageFile.files[0]
  if (!image)
    return
  clearAttachment()
  if (!['image/png', 'image/jpeg'].includes(image.type) || !image.size || image.size > maxStageImageBytes) {
    imageStatus.textContent = t('Escolha uma imagem PNG ou JPEG de até 3 MB.')
    return
  }
  attachment = image
  imageRemove.hidden = false
  imageStatus.textContent = t('Imagem anexada. Será enviada com a mensagem.')
  const metadata = await image.arrayBuffer().then(bytes => window.liaStageImage.inspect(new Uint8Array(bytes))).catch(() => undefined)
  if (attachment !== image || !metadata)
    return
  imageInfo.textContent = `${metadata.format.toUpperCase()} · ${metadata.width} × ${metadata.height} px`
  imageCopy.hidden = false
})

const copyMessages = {
  saved: 'Cópia verificada e salva.',
  cancelled: 'Cópia cancelada.',
  exists: 'O arquivo já existe. Escolha outro nome.',
  invalid: 'Não foi possível salvar a cópia.',
  unavailable: 'Não foi possível salvar a cópia.',
}
imageCopy.addEventListener('click', async () => {
  const image = attachment
  if (!image || copyingImage || send.disabled)
    return
  copyingImage = true
  imageCopyCancelled = false
  imageCopy.disabled = true
  imagePick.disabled = true
  imageRemove.disabled = true
  imageCopyCancel.hidden = false
  try {
    const bytes = new Uint8Array(await image.arrayBuffer())
    const result = imageCopyCancelled ? { ok: false, code: 'cancelled' } : await window.liaStageImage.copy(bytes)
    imageStatus.textContent = t(copyMessages[result.ok ? 'saved' : result.code] ?? copyMessages.unavailable)
    const audit = await window.liaStageImage.audit()
    imageCopyAudit.replaceChildren(...audit.map(({ at, outcome }) => {
      const row = document.createElement('li')
      row.textContent = `${new Date(at).toLocaleTimeString()} · ${t(copyMessages[outcome] ?? copyMessages.unavailable)}`
      return row
    }))
  }
  catch {
    imageStatus.textContent = t(copyMessages.unavailable)
  }
  finally {
    copyingImage = false
    imageCopy.disabled = false
    imagePick.disabled = false
    imageRemove.disabled = false
    imageCopyCancel.hidden = true
    imageCopy.focus()
  }
})
imageCopyCancel.addEventListener('click', () => {
  imageCopyCancelled = true
  void window.liaStageImage.cancel().catch(() => {})
})

function clearAudio() {
  nextSpeech = undefined
  speak.disabled = speechHeldForRecording
  speakStop.disabled = true
  audio.pause()
  audio.removeAttribute('src')
  audio.hidden = true
  if (audioUrl)
    URL.revokeObjectURL(audioUrl)
  audioUrl = undefined
}

record.addEventListener('lia:recording-audio-hold', (event) => {
  updateDraftActions()
  if (event.detail === speechHeldForRecording)
    return
  speechHeldForRecording = event.detail
  if (!speechHeldForRecording) {
    speak.disabled = false
    return
  }
  const interrupted = !speakStop.disabled
  answerVersion++
  clearAudio()
  if (interrupted)
    voiceStatus.textContent = t('Áudio interrompido.')
})

record.addEventListener('lia:request-recording', (event) => {
  if (send.disabled || copyingImage || draftBusy || document.querySelector('dialog[open]'))
    event.preventDefault()
})

record.addEventListener('lia:recording-session', ({ detail: active }) => {
  send.disabled = active
  suggestClock.disabled = active
  clockConsult.disabled = active
  clockWithout.disabled = active
  updateClearAction()
})

document.addEventListener('keydown', (event) => {
  if (!event.isTrusted || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey
    || document.querySelector('dialog[open]'))
    return
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'm') {
    const field = event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')
    if (recordCancel.disabled && field && field !== message && !field.matches('input[type="checkbox"], input[type="radio"]'))
      return
    event.preventDefault()
    if (!event.repeat && !record.disabled)
      record.click()
  }
  else if (!event.ctrlKey && !event.shiftKey && event.key === 'Escape' && !recordCancel.disabled) {
    event.preventDefault()
    if (!event.repeat)
      recordCancel.click()
  }
  else if (event.target === message && event.ctrlKey && !event.shiftKey && event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat && !send.disabled && recordCancel.disabled && message.value.trim())
      form.requestSubmit(send)
  }
})

const errors = {
  busy: t('Há uma mensagem em andamento.'),
  cancelled: t('Envio cancelado.'),
  configuration: t('Selecione e confira a conexão de IA no Launcher.'),
  credentials: t('A conexão de IA recusou a credencial. Confira a configuração no Launcher.'),
  invalid: t('Digite uma mensagem válida.'),
  'image-invalid': t('Escolha uma imagem PNG ou JPEG de até 3 MB.'),
  'image-unavailable': t('A conexão selecionada não tem uma rota de visão disponível.'),
  'memory-note-unavailable': t('A nota escolhida mudou ou está indisponível. Escolha-a novamente em Memória.'),
  'memory-note-local-only': t('Use uma IA local para enviar a nota ou retire-a da mensagem.'),
  'markdown-note-unavailable': t('O trecho mudou ou está indisponível. Busque e revise novamente.'),
  'markdown-note-text-only': t('Envie o trecho com uma mensagem de texto ou retire-o do envio.'),
  get 'skill-context-unavailable'() {
    return document.documentElement.lang === 'en-US'
      ? 'Select the Skill references again. A selection may have changed or been revoked.'
      : 'Selecione novamente as referências de Skill. A seleção pode ter mudado ou sido revogada.'
  },
  get 'skill-context-budget'() {
    return document.documentElement.lang === 'en-US'
      ? 'The Skill references exceed the turn allowance.'
      : 'As referências de Skill excedem o saldo do turno.'
  },
  get 'skill-context-local-only'() {
    return document.documentElement.lang === 'en-US'
      ? 'Skill context requires a local conversation model.'
      : 'O contexto de Skills exige um modelo de conversa local.'
  },
  'persona-unavailable': t('Este cartão não está disponível para esta conexão. Use IA local ou selecione a personalidade padrão.'),
  'proposal-unavailable': t('A sugestão ficou desatualizada. Envie a mensagem novamente.'),
  'markdown-text-only': t('Remova a imagem para buscar nas notas do projeto.'),
  'markdown-no-project': t('Abra uma conversa de projeto para usar notas Markdown.'),
  'markdown-invalid': t('Informe um termo de busca com até 200 caracteres.'),
  'markdown-unavailable': t('Pasta de notas indisponível.'),
  'tool-unavailable': t('A consulta de data e hora está disponível em mensagens de texto com IA local compatível.'),
  'rate-limit': t('A conexão de IA atingiu seu limite de uso. Aguarde e tente novamente.'),
  timeout: t('A IA demorou para responder. Tente novamente.'),
  unavailable: t('A IA não respondeu. Verifique o serviço e tente novamente.'),
}

function showContextSources(sources) {
  const context = document.createElement('details')
  context.className = 'message-context'
  const summary = document.createElement('summary')
  summary.textContent = `${t('Contexto enviado à IA')} · ${sources.length}`
  const list = document.createElement('ul')
  const scopeLabels = { global: 'Nota global', project: 'Nota do projeto', conversation: 'Nota desta conversa' }
  for (const source of sources) {
    const item = document.createElement('li')
    if (source.kind === 'markdown') {
      item.textContent = `${source.path} · ${t('Linhas')} ${source.lineStart}–${source.lineEnd}`
    }
    else {
      const title = t(source.kind === 'project-resume' ? 'Ponto de retomada do projeto' : scopeLabels[source.scope])
      const mode = t(source.mode === 'selected' ? 'Escolhido por você' : 'Recuperado da memória')
      const open = document.createElement('button')
      open.type = 'button'
      open.textContent = t('Ver fonte')
      const status = document.createElement('span')
      status.setAttribute('role', 'status')
      open.addEventListener('click', async () => {
        open.disabled = true
        const result = await showReferencedMemory(source)
        status.textContent = result === 'shown' ? '' : result === 'missing' ? t('A versão original foi alterada ou removida.')
          : t('Não foi possível abrir a fonte agora.')
        open.disabled = false
      })
      item.append(`${title} · ${mode} `, open, status)
    }
    list.append(item)
  }
  context.append(summary, list)
  context.addEventListener('toggle', () => {
    if (context.open)
      context.scrollIntoView({ block: 'nearest' })
  })
  return context
}

function appendMessage(author, text, container = messages, saved, contextSources) {
  const entry = document.createElement('div')
  entry.className = 'message'
  entry.dataset.author = author === 'Lia' ? 'lia' : 'user'
  const label = document.createElement('span')
  label.textContent = `${author}: ${text}`
  entry.append(label)
  const actions = document.createElement('span')
  actions.className = 'message-actions'
  const createNote = document.createElement('button')
  createNote.type = 'button'
  createNote.className = 'message-note'
  createNote.textContent = t('Criar nota')
  createNote.setAttribute('aria-label', createNote.textContent + ' — ' + author + ': ' + text.slice(0, 60))
  createNote.addEventListener('click', () => {
    if (activeConversation && !send.disabled && !historyEnabled.disabled)
      reviewNoteFromMessage(text, createNote)
  })
  actions.append(createNote)
  if (saved) {
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'message-remove'
    remove.textContent = t('Apagar mensagem')
    remove.setAttribute('aria-label', `${t('Apagar mensagem')} — ${author}: ${text.slice(0, 60)}`)
    remove.addEventListener('click', async () => {
      if (send.disabled || historyEnabled.disabled || unsavedMessages)
        return
      historyEnabled.disabled = true
      send.disabled = true
      updateClearAction()
      try {
        const result = await window.liaStageChat.removeSavedMessage(saved.id, saved.revision, saved.index, saved.side)
        if (result?.status === 'cancelled')
          return
        if (result?.status !== 'removed')
          throw new Error('history-remove')
        showConversation(result.state)
        answerVersion++
        clearAudio()
        voice.hidden = true
        status.textContent = t('Mensagem apagada.')
        message.focus()
      }
      catch {
        status.textContent = t('Não foi possível apagar esta mensagem.')
      }
      finally {
        historyEnabled.disabled = false
        send.disabled = false
        updateClearAction()
        if (remove.isConnected)
          remove.focus()
      }
    })
    actions.append(remove)
  }
  entry.append(actions)
  if (contextSources?.length)
    entry.append(showContextSources(contextSources))
  container.append(entry)
  if (container === messages)
    messages.scrollTop = messages.scrollHeight
}

function updateDraftActions() {
  const blocked = !activeConversation || send.disabled || historyEnabled.disabled || !recordCancel.disabled || draftBusy
  draftSave.disabled = blocked || !message.value.trim() || message.value === savedDraftText
  draftRestore.disabled = blocked || !hasDraft
  draftDelete.disabled = blocked || !hasDraft
  savedDraftActions.hidden = !hasDraft
}

function clearClockProposal() {
  clockProposal = undefined
  clockProposalPanel.hidden = true
}

function discardClockProposal() {
  const id = clockProposal?.id
  clearClockProposal()
  if (id)
    void window.liaStageChat.dismissClock(id).catch(() => {})
}

function clearMarkdownProposal() {
  markdownProposal = undefined
  markdownProposalPanel.hidden = true
  markdownProposalText.textContent = ''
}

markdownCancel.addEventListener('click', () => {
  clearMarkdownProposal()
  message.focus()
})
markdownReview.addEventListener('click', () => {
  const proposal = markdownProposal
  clearMarkdownProposal()
  if (!proposal || proposal.text !== message.value.trim() || !openMarkdownSearch(proposal)) {
    status.textContent = errors['proposal-unavailable']
    message.focus()
  }
})

async function changeDraft(action) {
  const button = action === 'save' ? draftSave : action === 'restore' ? draftRestore : draftDelete
  if (button.disabled || !recordCancel.disabled || send.disabled || historyEnabled.disabled)
    return
  const id = activeConversation
  const text = message.value
  const prompt = action === 'delete' ? 'Apagar o rascunho guardado desta conversa?'
    : action === 'save' && hasDraft ? 'Substituir o rascunho guardado desta conversa?'
      : action === 'restore' && text.trim() && text !== savedDraftText ? 'Substituir o texto da mensagem pelo rascunho guardado?' : undefined
  if (prompt && !window.confirm(t(prompt)))
    return

  draftBusy = true
  draftStatus.textContent = t('Processando rascunho…')
  updateDraftActions()
  try {
    if (action === 'restore') {
      const restored = await window.liaStageChat.readDraft(id)
      if (typeof restored !== 'string' || id !== activeConversation || message.value !== text)
        throw new Error('draft-restore')
      savedDraftText = restored
      message.value = restored
      discardClockProposal()
      clearMarkdownProposal()
      message.focus()
      draftStatus.textContent = t('Rascunho retomado. Revise antes de enviar.')
    }
    else {
      const saved = action === 'save'
      if (await window.liaStageChat.updateDraft(id, saved ? text : null) !== true || id !== activeConversation)
        throw new Error('draft-write')
      hasDraft = saved
      savedDraftText = saved ? text : undefined
      message.focus()
      draftStatus.textContent = t(saved ? 'Rascunho guardado neste dispositivo.' : 'Rascunho apagado.')
    }
  }
  catch {
    draftStatus.textContent = t('Não foi possível concluir a ação no rascunho. Tente novamente.')
  }
  finally {
    draftBusy = false
    updateDraftActions()
    if (document.activeElement === document.body)
      button.focus()
  }
}

message.addEventListener('input', () => {
  discardClockProposal()
  clearMarkdownProposal()
  updateDraftActions()
})
document.querySelector('#chat-memory').addEventListener('lia:memory-selection-changed', discardClockProposal)
draftSave.addEventListener('click', () => void changeDraft('save'))
draftRestore.addEventListener('click', () => void changeDraft('restore'))
draftDelete.addEventListener('click', () => void changeDraft('delete'))

function updateClearAction() {
  updateDraftActions()
  const blocked = !activeConversation || historyEnabled.disabled || send.disabled
  historyClear.disabled = blocked || !messages.childElementCount
  // Só há o que exportar quando a conversa está guardada.
  historyExport.disabled = historyClear.disabled || !historyEnabled.checked
  for (const remove of messages.querySelectorAll('.message-remove'))
    remove.disabled = blocked || unsavedMessages
  for (const createNote of messages.querySelectorAll('.message-note'))
    createNote.disabled = blocked
}

function showConversation(state) {
  if (state.activeId !== activeConversation) {
    draftStatus.textContent = ''
    discardClockProposal()
    clearMarkdownProposal()
  }
  if (state.activeId !== activeConversation || !state.hasDraft)
    savedDraftText = undefined
  hasDraft = state.hasDraft
  activeConversation = state.activeId
  conversation.replaceChildren(...state.conversations.map(({ id, title, projectName }, index) =>
    new Option((projectName ? `${projectName} · ` : '') + (title || `${t('Conversa')} ${index + 1}`), id)))
  conversation.value = activeConversation
  setMemoryContext({ conversationId: state.activeId, hasProject: Boolean(state.projectName) })
  messages.replaceChildren()
  for (const [index, turn] of state.turns.entries()) {
    const saved = { id: state.activeId, revision: state.revision, index }
    if (turn.user)
      appendMessage(t('Você'), turn.user, messages, { ...saved, side: 'user' })
    if (turn.assistant)
      appendMessage('Lia', turn.assistant, messages, { ...saved, side: 'assistant' }, turn.contextSources)
  }
  unsavedMessages = false
  historyEnabled.checked = state.enabled
  historyImport.disabled = !state.enabled
}

async function changeConversation(action, id) {
  conversation.value = activeConversation
  if (send.disabled || historyEnabled.disabled || speechHeldForRecording || !recordCancel.disabled || draftBusy || id === activeConversation)
    return
  const prompt = action === 'delete'
    ? (hasDraft ? 'Excluir esta conversa, suas mensagens e o rascunho guardado? Notas que só valiam nela ficam em “Notas sem conversa”.' : 'Excluir esta conversa e todas as suas mensagens? Notas que só valiam nela ficam em “Notas sem conversa”.')
    : ((message.value && message.value !== savedDraftText) || attachment || unsavedMessages)
        ? 'Trocar de conversa? O rascunho e as mensagens não guardadas serão descartados.' : undefined
  if (prompt && !window.confirm(t(prompt)))
    return
  const controls = [send, conversation, newConversation, newProject, deleteConversation, historyEnabled, historyClear, historyExport, record, imagePick, imageRemove]
  controls.forEach(control => { control.disabled = true })
  message.readOnly = true
  historyImport.disabled = true
  try {
    const state = await window.liaStageChat.changeConversation(action, id)
    if (!state)
      throw new Error('conversation')
    showConversation(state)
    message.value = ''
    allowClock.checked = false
    clearAttachment()
    answerVersion++
    clearAudio()
    voice.hidden = true
    status.textContent = ''
    historyStatus.textContent = ''
    return true
  }
  catch {
    historyStatus.textContent = t(conversationRefusal(action, conversation.options.length) === 'limit'
      ? 'Não foi possível criar a conversa. O limite é de 12 conversas. Exclua uma para abrir outra.'
      : 'A conversa não pôde ser alterada agora. Aguarde a operação em andamento e tente de novo.')
  }
  finally {
    controls.forEach(control => { control.disabled = false })
    message.readOnly = false
    historyImport.disabled = !historyEnabled.checked
    updateClearAction()
  }
}

bindPendingProjects(async (expected) => {
  if (expected === activeConversation || await changeConversation('select', expected))
    return revealProjectResume(expected)
  return false
})

conversation.addEventListener('change', () => void changeConversation('select', conversation.value))
newProject.addEventListener('click', () => {
  const name = projectName.value.trim()
  if (name)
    void changeConversation('create-project', name)
  else
    projectName.focus()
})
newConversation.addEventListener('click', () => void changeConversation('create'))
deleteConversation.addEventListener('click', () => void changeConversation('delete'))

const personaFile = document.querySelector('#persona-file')
const personaImport = document.querySelector('#persona-import')
const personaDefault = document.querySelector('#persona-default')
const personaStatus = document.querySelector('#persona-status')
const traitsFieldset = document.querySelector('#traits-fieldset')
const traitInputs = document.querySelector('#trait-inputs')
const traitContext = document.querySelector('#trait-context')
const traitSave = document.querySelector('#trait-save')
const traitLabels = {
  confidence: 'Confiança', affection: 'Carinho', shyness: 'Timidez', teasing: 'Provocação',
  sarcasm: 'Sarcasmo', humor: 'Humor', curiosity: 'Curiosidade', energy: 'Energia',
  kindness: 'Gentileza', proactivity: 'Proatividade',
}
const contextLabels = { casual: 'Conversa normal', playful: 'Brincadeira', relaxed: 'Relaxada', praise: 'Elogio', serious: 'Assunto sério', helping: 'Usuário precisa de ajuda' }
traitContext.replaceChildren(...Object.entries(contextLabels).map(([key, label]) => new Option(t(label), key)))

function showTraits(state) {
  traitInputs.replaceChildren()
  for (const [key, label] of Object.entries(traitLabels)) {
    const row = document.createElement('div')
    const name = document.createElement('label')
    const input = document.createElement('input')
    input.id = `persona-${key}`
    input.dataset.trait = key
    input.type = 'number'
    input.min = '0'
    input.max = '100'
    input.step = '1'
    input.value = String(Math.round(state.traits.attributes[key] * 100))
    input.required = true
    name.htmlFor = input.id
    name.textContent = t(label)
    row.append(name, ' ', input)
    traitInputs.append(row)
  }
  traitContext.value = state.traits.contextId
  traitsFieldset.disabled = false
}

traitSave.addEventListener('click', () => {
  const inputs = Array.from(traitInputs.querySelectorAll('input'))
  if (inputs.some(input => !input.reportValidity()))
    return
  const attributes = Object.fromEntries(inputs.map(input => [input.dataset.trait, input.valueAsNumber / 100]))
  void selectPersona(null, { attributes, contextId: traitContext.value })
})

personaImport.addEventListener('click', () => personaFile.click())
personaDefault.addEventListener('click', () => void selectPersona(null))
personaFile.addEventListener('change', () => {
  const file = personaFile.files[0]
  personaFile.value = ''
  if (file && window.confirm(t('Usar a personalidade deste cartão nas conversas com IA local?')))
    void selectPersona(file)
})

async function selectPersona(file, traits) {
  if (send.disabled || personaDefault.disabled)
    return
  personaDefault.disabled = true
  personaImport.disabled = true
  traitsFieldset.disabled = true
  send.disabled = true
  try {
    const archive = file && /\.zip$/i.test(file.name)
    if (file && file.size > (archive ? 64 * 1024 * 1024 : 128 * 1024))
      throw new Error('persona')
    const content = archive ? new Uint8Array(await file.arrayBuffer()) : file ? await file.text() : null
    const name = await window.liaStageChat.changePersona(traits ?? content)
    if (!name)
      throw new Error('persona')
    personaStatus.textContent = `${t('Personalidade ativa')}: ${traits ? t('Lia personalizada') : name}`
    const state = await window.liaStageChat.activePersona().catch(() => undefined)
    if (state?.traits)
      showTraits(state)
    answerVersion++
    clearAudio()
    voice.hidden = true
  }
  catch {
    personaStatus.textContent = t(traits ? 'Não foi possível salvar os traços.' : 'Não foi possível selecionar a personalidade. Use um JSON CCv3 de até 128 KB ou um pacote ZIP de até 64 MB.')
  }
  finally {
    personaDefault.disabled = false
    personaImport.disabled = false
    traitsFieldset.disabled = !traitInputs.childElementCount
    send.disabled = false
  }
}

async function changeHistory(action) {
  historyEnabled.disabled = true
  historyClear.disabled = true
  historyExport.disabled = true
  historyImport.disabled = true
  try {
    if (!await window.liaStageChat.changeHistory(action))
      throw new Error('history')
    if (action !== 'enable') {
      messages.replaceChildren()
      unsavedMessages = false
      answerVersion++
      clearAudio()
      voice.hidden = true
    }
    historyStatus.textContent = action === 'enable' ? t('Histórico ativado.') : t('Conversa limpa.')
  }
  catch {
    if (action !== 'clear')
      historyEnabled.checked = action === 'disable'
    historyStatus.textContent = t('Não foi possível alterar o histórico. Tente novamente após o envio.')
  }
  finally {
    historyEnabled.disabled = false
    historyImport.disabled = !historyEnabled.checked
    updateClearAction()
  }
}

historyEnabled.addEventListener('change', () => {
  if (!historyEnabled.checked && !window.confirm(t('Desativar o histórico e apagar as mensagens guardadas?'))) {
    historyEnabled.checked = true
    return
  }
  void changeHistory(historyEnabled.checked ? 'enable' : 'disable')
})
historyClear.addEventListener('click', () => {
  if (!historyClear.disabled && window.confirm(t('Apagar as mensagens desta conversa?')))
    void changeHistory('clear')
})
historyExport.addEventListener('click', async () => {
  if (historyExport.disabled)
    return
  historyExport.disabled = true
  try {
    const result = await window.liaStageChat.exportHistory(activeConversation)
    // O que está só na tela não vai para o arquivo, e a pessoa precisa saber antes de limpar a conversa.
    const done = unsavedMessages ? 'Conversa exportada sem as mensagens que estão só na tela. O arquivo é texto simples, sem proteção.'
      : 'Conversa exportada como texto simples, sem proteção.'
    historyStatus.textContent = result.ok ? t(done)
      : result.code === 'cancelled' ? ''
        : t(result.code === 'empty' ? 'Não há mensagens guardadas para exportar.' : 'Não foi possível exportar. Escolha um arquivo novo.')
  }
  catch {
    historyStatus.textContent = t('Não foi possível exportar. Escolha um arquivo novo.')
  }
  finally {
    updateClearAction()
    if (!historyExport.disabled)
      historyExport.focus()
  }
})
historyImport.addEventListener('click', () => historyImportFile.click())
historyImportFile.addEventListener('change', async () => {
  const file = historyImportFile.files[0]
  historyImportFile.value = ''
  if (!file)
    return
  if (file.size > 4 * 1024 * 1024) {
    historyStatus.textContent = t('Escolha uma exportação JSON de até 4 MB.')
    return
  }
  if (!window.confirm(t('Importar as trocas de texto mais recentes deste arquivo? Elas ficam disponíveis para leitura local.')))
    return
  historyImport.disabled = true
  historyEnabled.disabled = true
  historyClear.disabled = true
  historyExport.disabled = true
  try {
    const turns = await window.liaStageChat.importHistory(await file.text())
    if (!turns)
      throw new Error('history-import')
    const imported = document.createDocumentFragment()
    for (const turn of turns) {
      appendMessage(t('Você'), turn.user, imported)
      appendMessage('Lia', turn.assistant, imported)
    }
    messages.prepend(imported)
    if (turns.length && !unsavedMessages) {
      const snapshot = await window.liaStageChat.history().catch(() => undefined)
      if (snapshot)
        showConversation(snapshot)
    }
    historyStatus.textContent = t(turns.length ? 'Conversa legada importada para leitura.' : 'Nenhuma troca nova de texto foi importada.')
  }
  catch {
    historyStatus.textContent = t('Não foi possível importar a conversa.')
  }
  finally {
    historyImport.disabled = !historyEnabled.checked
    historyEnabled.disabled = false
    updateClearAction()
  }
})

send.disabled = true
try {
  const personality = await window.liaStageChat.activePersona().catch(() => undefined)
  if (personality?.name)
    personaStatus.textContent = `${t('Personalidade ativa')}: ${personality.name === 'Lia personalizada' ? t(personality.name) : personality.name}`
  if (personality?.traits)
    showTraits(personality)
  const history = await window.liaStageChat.history()
  if (!history)
    throw new Error('history')
  showConversation(history)
  conversation.disabled = false
  newConversation.disabled = false
  newProject.disabled = false
  deleteConversation.disabled = false
  historyEnabled.disabled = false
}
catch {
  historyStatus.textContent = t('Não foi possível recuperar o histórico.')
}
finally {
  send.disabled = false
  record.disabled = false
  updateClearAction()
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const text = message.value.trim()
  if (send.disabled || !recordCancel.disabled || copyingImage || draftBusy || !text)
    return
  const choice = event.submitter === clockConsult ? 'consult' : event.submitter === clockWithout ? 'without-clock' : undefined
  if (choice && (clockProposal?.text !== text || attachment)) {
    discardClockProposal()
    status.textContent = errors['proposal-unavailable']
    message.focus()
    return
  }
  const intent = choice ? { proposalId: clockProposal.id, choice }
    : event.submitter === suggestClock ? { capability: 'local-clock', mode: 'suggest' }
      : allowClock.checked
  clearClockProposal()
  clearMarkdownProposal()

  send.disabled = true
  record.disabled = true
  updateClearAction()
  cancelRequested = false
  const note = selectedMemory()
  allowClock.checked = false
  allowClock.disabled = true
  suggestClock.disabled = true
  cancel.disabled = false
  message.readOnly = true
  imagePick.disabled = true
  imageRemove.disabled = true
  status.textContent = t('Aguardando resposta da Lia…')
  expression.setConversation('thinking')
  let replied = false
  try {
    const bytes = attachment && new Uint8Array(await attachment.arrayBuffer())
    if (cancelRequested) {
      status.textContent = errors.cancelled
      return
    }
    const result = await window.liaStageChat.send(text, bytes, intent, note)
    if (!result.ok) {
      if (result.code === 'markdown-suggested') {
        if (cancelRequested || message.value.trim() !== text || activeConversation !== result.conversationId || attachment) {
          status.textContent = cancelRequested ? errors.cancelled : errors['proposal-unavailable']
        }
        else {
          markdownProposal = { ...result, text }
          markdownProposalText.textContent = result.connected
            ? t('Buscar este termo nas notas do projeto?') + ' ' + result.query
            : t('Conecte uma pasta de notas para buscar neste projeto.')
          markdownReview.textContent = t(result.connected ? 'Buscar nas notas do projeto' : 'Abrir notas do projeto')
          markdownProposalPanel.hidden = false
          status.textContent = ''
        }
        return
      }
      if (result.code === 'capability-suggested') {
        if (cancelRequested || message.value.trim() !== text || selectedMemory() !== note || attachment) {
          void window.liaStageChat.dismissClock(result.proposalId).catch(() => {})
          status.textContent = cancelRequested ? errors.cancelled : errors['proposal-unavailable']
        }
        else {
          clockProposal = { id: result.proposalId, text }
          clockProposalPanel.hidden = false
          status.textContent = ''
        }
        return
      }
      status.textContent = errors[result.code] ?? errors.unavailable
      if (result.code === 'memory-note-unavailable' || result.code === 'markdown-note-unavailable')
        clearSelectedMemory(note)
      else if (note?.kind === 'markdown' && ['cancelled', 'timeout', 'unavailable', 'rate-limit'].includes(result.code)) {
        clearSelectedMemory(note)
        status.textContent += ' ' + t('Para incluir o trecho, revise-o novamente.')
      }
      return
    }
    clearSelectedMemory(note)
    answerVersion++
    clearAudio()
    replied = true
    expression.setConversation('responded')
    appendMessage(t('Você'), text)
    appendMessage('Lia', result.text, messages, undefined, result.contextSources)
    unsavedMessages ||= !historyEnabled.checked || Boolean(attachment) || Boolean(result.historyUnavailable) || Boolean(result.sessionOnly)
    if (!unsavedMessages) {
      const snapshot = await window.liaStageChat.history().catch(() => undefined)
      const latest = snapshot?.turns.at(-1)
      if (latest?.user === text && latest.assistant === result.text)
        showConversation(snapshot)
      else
        unsavedMessages = true
    }
    voice.hidden = false
    voiceStatus.textContent = ''
    message.value = ''
    clearAttachment()
    status.textContent = result.historyUnavailable ? t('Resposta recebida. Não foi possível salvar o histórico.')
      : result.sessionOnly ? t('Esta troca fica apenas nesta sessão.') : ''
    if (voiceAutoPlay.checked)
      speak.click()
  }
  catch {
    status.textContent = errors.unavailable
    if (note?.kind === 'markdown') {
      clearSelectedMemory(note)
      status.textContent += ' ' + t('Para incluir o trecho, revise-o novamente.')
    }
  }
  finally {
    if (!replied)
      expression.setConversation('idle')
    message.readOnly = false
    send.disabled = false
    record.disabled = false
    updateClearAction()
    cancel.disabled = true
    allowClock.disabled = false
    suggestClock.disabled = false
    imagePick.disabled = false
    imageRemove.disabled = false
    if (markdownProposal)
      markdownReview.focus()
    else if (clockProposal)
      clockWithout.focus()
    else
      message.focus()
  }
})

async function playSpeech(result, version, rate) {
  if (audioUrl)
    URL.revokeObjectURL(audioUrl)
  audioUrl = URL.createObjectURL(new Blob([result.audio], { type: 'audio/wav' }))
  audio.src = audioUrl
  audio.playbackRate = rate
  audio.hidden = false
  voiceStatus.textContent = ''
  if (result.continuation) {
    nextSpeech = {
      version, rate,
      result: window.liaStageChat.speak(result.continuation).catch(() => ({ ok: false })),
    }
  }
  try {
    await audio.play()
  }
  catch {
    if (version === answerVersion) {
      clearAudio()
      voiceStatus.textContent = t('Não foi possível reproduzir o áudio. Tente novamente.')
      void window.liaStageChat.stopSpeech().catch(() => {})
    }
  }
}

audio.addEventListener('ended', async () => {
  const next = nextSpeech
  if (!next || next.playingRest)
    return
  next.playingRest = true
  voiceStatus.textContent = t('Preparando o restante da resposta…')
  const result = await next.result
  if (next.version !== answerVersion)
    return
  try {
    if (!result.ok || !result.playbackToken || !await window.liaStageChat.authorizePlayback(result.playbackToken))
      throw new Error('speech-continuation')
    if (next.version === answerVersion)
      await playSpeech(result, next.version, next.rate)
  }
  catch {
    if (next.version === answerVersion) {
      clearAudio()
      voiceStatus.textContent = t('Não foi possível continuar a leitura. A resposta completa está no chat.')
    }
  }
  finally {
    if (next.version === answerVersion && nextSpeech === next) {
      nextSpeech = undefined
      speak.disabled = false
    }
  }
})

speak.addEventListener('click', async () => {
  if (speechHeldForRecording || !recordCancel.disabled)
    return
  const version = ++answerVersion
  const expressiveRate = expression.snapshot().phase === 'responded' ? 1.03 : 1
  clearAudio()
  speak.disabled = true
  speakStop.disabled = false
  voiceStatus.textContent = t('Preparando a resposta em áudio…')
  try {
    const result = await window.liaStageChat.speak(true)
    if (version !== answerVersion)
      return
    if (!result.ok) {
      speakStop.disabled = true
      voiceStatus.textContent = result.code === 'disabled'
        ? t('A saída de voz está desativada.')
        : result.code === 'local-only' ? t('Para ouvir uma resposta que usa uma nota, selecione uma voz local.')
          : result.code === 'cancelled' ? t('Áudio interrompido.') : t('A voz selecionada está indisponível.')
      return
    }
    await playSpeech(result, version, expressiveRate)
  }
  catch {
    if (version === answerVersion) {
      clearAudio()
      voiceStatus.textContent = t('Não foi possível preparar a resposta em áudio.')
      void window.liaStageChat.stopSpeech().catch(() => {})
    }
  }
  finally {
    if (version === answerVersion && !nextSpeech)
      speak.disabled = false
  }
})

speakStop.addEventListener('click', () => {
  answerVersion++
  clearAudio()
  voiceStatus.textContent = t('Áudio interrompido.')
  void window.liaStageChat.stopSpeech().catch(() => {})
})

window.addEventListener('pagehide', clearAudio)

cancel.addEventListener('click', async () => {
  cancelRequested = true
  cancel.disabled = true
  try {
    await window.liaStageChat.cancel()
  }
  catch {
    status.textContent = errors.unavailable
  }
})
