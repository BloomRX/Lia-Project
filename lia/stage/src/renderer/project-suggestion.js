import { maxProjectSuggestionChars } from '../shared/chat-ipc.ts'
import { t } from './locale.js'

const dialog = document.querySelector('#project-suggestion')
const source = document.querySelector('#project-suggestion-source')
const content = document.querySelector('#project-suggestion-content')
const text = document.querySelector('#project-suggestion-text')
const status = document.querySelector('#project-suggestion-status')
const close = document.querySelector('#project-suggestion-cancel')
const use = document.querySelector('#project-suggestion-use')
const draft = document.querySelector('#message')
let operation

const failures = {
  'local-only': 'Selecione uma conexão de IA local no Launcher para gerar a sugestão.',
  changed: 'O ponto ou a conexão mudou. Reabra a sugestão para tentar novamente.',
  busy: 'Aguarde a operação em andamento para gerar uma sugestão.',
}

export async function openProjectSuggestion(entry, conversationId, opener, current) {
  if (!conversationId || dialog.open || operation || !current() || draft.readOnly)
    return
  const request = { opener, current, pending: true, applied: false }
  operation = request
  source.textContent = entry.text
  source.closest('details').open = false
  content.hidden = true
  status.textContent = t('Preparando sugestão com a IA local…')
  use.disabled = true
  dialog.showModal()
  try {
    const result = await window.liaStageChat.suggestProjectStep({ id: entry.id, updatedAt: entry.updatedAt, conversationId })
    if (operation !== request || !dialog.open)
      return
    if (result.ok && current()) {
      text.value = result.text
      content.hidden = false
      use.disabled = false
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
dialog.addEventListener('close', () => {
  const request = operation
  operation = undefined
  if (request?.pending)
    void window.liaStageChat.cancelProjectSuggestion().catch(() => {})
  source.textContent = ''
  text.value = ''
  if (request?.applied || !request?.opener.isConnected)
    draft.focus()
  else
    request.opener.focus()
})

dialog.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault()
  if (!operation || use.disabled || operation.pending)
    return
  if (!operation.current() || draft.readOnly) {
    status.textContent = t(failures.changed)
    return
  }
  const suggestion = text.value.trim()
  if (!suggestion || suggestion.length > maxProjectSuggestionChars) {
    status.textContent = t('Revise o texto da sugestão antes de inserir.')
    text.focus()
    return
  }
  const joined = draft.value ? draft.value + '\n\n' + suggestion : suggestion
  if (joined.length > draft.maxLength) {
    status.textContent = t('A sugestão excede o espaço disponível no rascunho.')
    return
  }
  draft.value = joined
  draft.dispatchEvent(new Event('input'))
  operation.applied = true
  dialog.close()
})
