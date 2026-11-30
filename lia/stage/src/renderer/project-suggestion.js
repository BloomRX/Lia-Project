import { LIA_MEMORY_LIMITS } from '../../../core/src/memory/contracts.ts'

import { maxProjectSuggestionChars } from '../shared/chat-ipc.ts'
import { t } from './locale.js'

const dialog = document.querySelector('#project-suggestion')
const title = document.querySelector('#project-suggestion-title')
const help = document.querySelector('#project-suggestion-help')
const source = document.querySelector('#project-suggestion-source')
const previous = document.querySelector('#project-suggestion-previous')
const previousText = previous.querySelector('span')
const previousPlan = document.querySelector('#project-suggestion-plan')
const previousPlanText = previousPlan.querySelector('span')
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

export async function openProjectSuggestion({ kind, entry, conversationId, opener, isCurrent, saveSuggestion, savedFocus }) {
  if (!conversationId || dialog.open || operation || !isCurrent() || draft.readOnly)
    return
  const plan = kind === 'plan'
  const request = { plan, isCurrent, saveSuggestion, savedFocus, pending: true, saving: false, focus: opener }
  operation = request
  title.textContent = t(plan ? 'Sugestão de sequência' : 'Próximo passo do projeto')
  help.textContent = t(plan ? 'Revise os passos da IA local, um por linha. Guardar mantém o passo atual.'
    : 'Revise a sugestão da IA local antes de guardar no projeto ou inserir no rascunho.')
  source.textContent = entry.text
  previous.hidden = entry.nextStep === undefined
  previousText.textContent = entry.nextStep ?? ''
  previousPlan.hidden = !plan || !entry.upcomingSteps?.length
  previousPlanText.textContent = previousPlan.hidden ? '' : entry.upcomingSteps.join('\n')
  source.closest('details').open = false
  content.hidden = true
  if (plan)
    text.removeAttribute('maxlength')
  else
    text.maxLength = maxProjectSuggestionChars
  status.textContent = t('Preparando sugestão com a IA local…')
  use.hidden = plan
  use.disabled = true
  save.disabled = true
  save.textContent = t(plan ? (entry.upcomingSteps?.length ? 'Substituir passos seguintes' : 'Guardar passos seguintes')
    : entry.nextStep === undefined ? 'Guardar no projeto' : 'Substituir próximo passo')
  dialog.showModal()
  try {
    const selection = { id: entry.id, updatedAt: entry.updatedAt, conversationId }
    const result = await (plan ? window.liaStageChat.suggestProjectPlan(selection) : window.liaStageChat.suggestProjectStep(selection))
    if (operation !== request || !dialog.open)
      return
    if (result.ok && isCurrent()) {
      text.value = result.text
      content.hidden = false
      use.disabled = plan
      save.disabled = false
      status.textContent = ''
      text.focus()
      text.setSelectionRange(0, 0)
      text.scrollTop = 0
    }
    else {
      status.textContent = t(failures[result.ok ? 'changed' : result.code]
        ?? (plan ? 'Não foi possível sugerir uma sequência. Tente novamente ou edite o ponto do projeto.' : 'Não foi possível gerar um próximo passo.'))
    }
  }
  catch {
    if (operation === request && dialog.open)
      status.textContent = t(plan ? 'Não foi possível sugerir uma sequência. Tente novamente ou edite o ponto do projeto.' : 'Não foi possível gerar um próximo passo.')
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
  previousPlanText.textContent = ''
  text.value = ''
  const target = request?.focus?.isConnected ? request.focus : draft
  target.focus()
})

function reviewedSuggestion(request) {
  if (!request || request.pending || request.saving)
    return
  if (!request.isCurrent() || draft.readOnly) {
    status.textContent = t(failures.changed)
    return
  }
  const suggestion = text.value.trim()
  if (request.plan) {
    const steps = suggestion.split('\n').map(step => step.trim()).filter(Boolean)
    if (!steps.length || steps.length > LIA_MEMORY_LIMITS.upcomingSteps || steps.some(step => step.length > LIA_MEMORY_LIMITS.text)) {
      status.textContent = t('Revise de uma a cinco linhas com até 500 caracteres por passo.')
      text.focus()
      return
    }
    return steps
  }
  if (!suggestion || suggestion.length > maxProjectSuggestionChars) {
    status.textContent = t('Revise o texto da sugestão antes de continuar.')
    text.focus()
    return
  }
  return suggestion
}

text.addEventListener('input', () => {
  if (operation?.plan && !operation.saving)
    status.textContent = ''
})

dialog.querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault()
  const request = operation
  if (use.disabled || request?.plan)
    return
  const suggestion = reviewedSuggestion(request)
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
  const suggestion = reviewedSuggestion(request)
  if (!suggestion)
    return
  request.saving = true
  close.disabled = use.disabled = save.disabled = text.readOnly = true
  status.textContent = t('Aguarde…')
  const saved = await request.saveSuggestion(suggestion).catch(() => false)
  close.disabled = save.disabled = text.readOnly = false
  use.disabled = request.plan
  request.saving = false
  if (operation !== request || !dialog.open)
    return
  if (saved) {
    request.focus = request.savedFocus
    dialog.close()
  }
  else {
    status.textContent = t(request.plan ? 'Não foi possível guardar os passos seguintes. Reabra a sugestão e tente novamente.'
      : 'Não foi possível guardar o próximo passo. Reabra a sugestão e tente novamente.')
    text.focus()
  }
})
