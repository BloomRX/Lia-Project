import { maxProjectSuggestionChars } from '../shared/chat-ipc.ts'
import { t } from './locale.js'

const dialog = document.querySelector('#project-suggestion')
const source = document.querySelector('#project-suggestion-source')
const previous = document.querySelector('#project-suggestion-previous')
const previousText = previous.querySelector('span')
const content = document.querySelector('#project-suggestion-content')
const text = document.querySelector('#project-suggestion-text')
const status = document.querySelector('#project-suggestion-status')
const close = document.querySelector('#project-suggestion-cancel')
const use = document.querySelector('#project-suggestion-use')
const save = document.querySelector('#project-suggestion-save')
const draft = document.querySelector('#message')
let operation

const failures = {
  'local-only': 'Selecione uma conexão de IA local no Launcher para gerar a sugestão.',
  changed: 'O ponto ou a conexão mudou. Reabra a sugestão para tentar novamente.',
  busy: 'Aguarde a operação em andamento para gerar uma sugestão.',
}

export async function openProjectSuggestion({ entry, conversationId, opener, isCurrent, saveStep, savedFocus }) {
  if (!conversationId || dialog.open || operation || !isCurrent() || draft.readOnly)
    return
  const request = { isCurrent, saveStep, savedFocus, pending: true, saving: false, focus: opener }
  operation = request
  source.textContent = entry.text
  previous.hidden = entry.nextStep === undefined
  previousText.textContent = entry.nextStep ?? ''
  source.closest('details').open = false
  content.hidden = true
  status.textContent = t('Preparando sugestão com a IA local…')
  use.disabled = true
  save.disabled = true
  save.textContent = t(entry.nextStep === undefined ? 'Guardar no projeto' : 'Substituir próximo passo')
  dialog.showModal()
  try {
    const result = await window.liaStageChat.suggestProjectStep({ id: entry.id, updatedAt: entry.updatedAt, conversationId })
    if (operation !== request || !dialog.open)
      return
    if (result.ok && isCurrent()) {
      text.value = result.text
      content.hidden = false
      use.disabled = false
      save.disabled = false
      status.textContent = ''
      text.focus()
      text.setSelectionRange(0, 0)
      text.scrollTop = 0
    }
    else {
      status.textContent = t(failures[result.ok ? 'changed' : result.code] ?? 'Não foi possível gerar um próximo passo.')
    }
  }
  catch {
    if (operation === request && dialog.open)
      status.textContent = t('Não foi possível gerar um próximo passo.')
  }
  finally { request.pending = false }
}

close.addEventListener('click', () => dialog.close())
dialog.addEventListener('cancel', (event) => {
  if (operation?.saving)
    event.preventDefault()
})
dialog.addEventListener('close', () => {
  const request = operation
  operation = undefined
  if (request?.pending)
    void window.liaStageChat.cancelProjectSuggestion().catch(() => {})
  source.textContent = ''
  previousText.textContent = ''
  text.value = ''
  const target = request?.focus?.isConnected ? request.focus : draft
  target.focus()
})

function reviewedText(request) {
  if (!request || request.pending || request.saving)
    return
  if (!request.isCurrent() || draft.readOnly) {
    status.textContent = t(failures.changed)
    return
  }
  const suggestion = text.value.trim()
  if (!suggestion || suggestion.length > maxProjectSuggestionChars) {
    status.textContent = t('Revise o texto da sugestão antes de continuar.')
    text.focus()
    return
  }
  return suggestion
}

dialog.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault()
  const request = operation
  if (use.disabled)
    return
  const suggestion = reviewedText(request)
  if (!suggestion)
    return
  const joined = draft.value ? draft.value + '\n\n' + suggestion : suggestion
  if (joined.length > draft.maxLength) {
    status.textContent = t('A sugestão excede o espaço disponível no rascunho.')
    return
  }
  draft.value = joined
  draft.dispatchEvent(new Event('input'))
  request.focus = draft
  dialog.close()
})

save.addEventListener('click', async (event) => {
  if (!event.isTrusted || save.disabled)
    return
  const request = operation
  const suggestion = reviewedText(request)
  if (!suggestion)
    return
  request.saving = true
  close.disabled = use.disabled = save.disabled = text.readOnly = true
  status.textContent = t('Aguarde…')
  const saved = await request.saveStep(suggestion).catch(() => false)
  close.disabled = use.disabled = save.disabled = text.readOnly = false
  request.saving = false
  if (operation !== request || !dialog.open)
    return
  if (saved) {
    request.focus = request.savedFocus
    dialog.close()
  }
  else {
    status.textContent = t('Não foi possível guardar o próximo passo. Reabra a sugestão e tente novamente.')
    text.focus()
  }
})
