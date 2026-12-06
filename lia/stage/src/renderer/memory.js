import { LIA_MEMORY_LIMITS } from '../../../core/src/memory/contracts.ts'

import { openProjectStepSearch, reconcileProjectStepSearch, setMarkdownContext } from './markdown-notes.js'
import { t } from './locale.js'
import { memoryFailureText, memoryNoteCounter } from './memory-limits.ts'
import { openProjectSuggestion } from './project-suggestion.js'
import { closeStepCompletion, reviewStepCompletion } from './step-completion.js'

const memory = window.liaStageMemory
const controls = document.querySelector('#memory-controls')
const enabled = document.querySelector('#memory-enabled')
const note = document.querySelector('#memory-note')
const noteCounter = document.querySelector('#memory-note-count')
let lastFailure
const save = document.querySelector('#memory-save')
const clear = document.querySelector('#memory-clear')
const entries = document.querySelector('#memory-entries')
const status = document.querySelector('#memory-status')
const scope = document.querySelector('#memory-scope')
const project = scope.querySelector('[value="project"]')
let conversationId
let contextRevision = 0
let contextLoad
const kind = document.querySelector('#memory-kind')
const classification = document.querySelector('#memory-classification')
const expires = document.querySelector('#memory-expires')
const cancelEdit = document.querySelector('#memory-cancel-edit')
const exportNotes = document.querySelector('#memory-export')
const orphans = document.querySelector('#memory-orphans')
const orphanHeading = document.querySelector('#memory-orphans-heading')
const orphanEntries = document.querySelector('#memory-orphan-entries')
let orphanCount = 0
let orphanRequest = 0
let current
let editingId
let selection
const message = document.querySelector('#message')
const selectedNote = document.querySelector('#chat-memory')
const selectionSummary = document.querySelector('#chat-memory-summary')
const removeSelection = document.querySelector('#chat-memory-remove')
const review = document.querySelector('#note-review')
const reviewForm = review.querySelector('form')
const reviewTitle = document.querySelector('#note-review-title')
const reviewHelp = document.querySelector('#note-review-help')
const reviewNote = document.querySelector('#note-review-text')
const reviewNextStep = document.querySelector('#note-review-next-step')
const reviewNextStepFields = document.querySelector('#note-review-next-step-fields')
const reviewPlan = document.querySelector('#note-review-plan')
const reviewUpcomingSteps = document.querySelector('#note-review-upcoming-steps')
const reviewLimit = document.querySelector('#note-review-limit')
const reviewOriginal = document.querySelector('#note-review-original')
const reviewOriginalLabel = reviewOriginal.querySelector('summary')
const reviewSource = document.querySelector('#note-review-source')
const reviewScope = document.querySelector('#note-review-scope')
const reviewScopeControls = document.querySelector('#note-review-scope-controls')
const reviewStatus = document.querySelector('#note-review-status')
const reviewSave = document.querySelector('#note-review-save')
const reviewCancel = document.querySelector('#note-review-cancel')
const chatStatus = document.querySelector('#status')
const resume = document.querySelector('#resume-notes')
const resumeControls = document.querySelector('#resume-notes-controls')
const resumeNotes = document.querySelector('#resume-notes-list')
const pointList = document.querySelector('#project-resume-entry')
const resumeHeading = document.querySelector('#resume-notes-heading')
const editProjectResume = document.querySelector('#project-resume-edit')
const reviewMemoryUse = document.querySelector('#resume-notes-enable')
let noteReview

function openNoteReview({ opener, source, text, projectResume = false, revision, nextStep, completed, upcomingSteps = [] }) {
  if (review.open || !conversationId)
    return
  noteReview = { conversationId, opener, projectResume, revision, completed }
  reviewTitle.textContent = t(projectResume ? 'Ponto de retomada do projeto' : 'Criar nota da conversa')
  reviewHelp.textContent = t(projectResume
    ? (completed ? 'Para trocar o passo concluído, use a ação de avanço no ponto de retomada.'
        : 'Registre onde você parou. O próximo passo é opcional se não houver outros passos.')
    : 'Revise o texto e escolha onde a nota pode ser usada. Ela fica neste perfil.')
  reviewSave.textContent = t(projectResume ? 'Guardar ponto de retomada' : 'Salvar nota')
  reviewNote.rows = projectResume ? 2 : 4
  reviewNote.value = text
  reviewNextStepFields.hidden = !projectResume
  reviewNextStep.value = nextStep ?? ''
  reviewNextStep.readOnly = Boolean(completed)
  reviewPlan.open = upcomingSteps.length > 0
  reviewUpcomingSteps.value = upcomingSteps.join('\n')
  reviewOriginal.hidden = !source
  reviewOriginalLabel.textContent = t(projectResume ? 'Ver último pedido salvo' : 'Ver mensagem de origem')
  reviewOriginal.open = false
  reviewSource.textContent = source ?? ''
  reviewLimit.hidden = projectResume || !source
  reviewScopeControls.hidden = projectResume
  reviewScope.querySelector('[value="project"]').disabled = project.disabled
  reviewScope.value = 'conversation'
  reviewStatus.textContent = ''
  review.showModal()
}

export function reviewNoteFromMessage(text, opener) {
  const fits = text.length <= reviewNote.maxLength
  openNoteReview({ opener, source: fits ? undefined : text, text: fits ? text : '' })
}

async function reviewProjectResume(opener) {
  if (review.open || !current || project.disabled || editProjectResume.disabled)
    return
  editProjectResume.disabled = true
  const observed = contextRevision
  try {
    const history = await window.liaStageChat.history().catch(() => undefined)
    if (observed !== contextRevision)
      return
    const point = current?.entries.find(entry => entry.projectResume)
    const origin = history?.activeId === conversationId && history.enabled
      ? history.turns.findLast(turn => turn.user && turn.assistant)?.user
      : undefined
    const revision = point ? { id: point.id, updatedAt: point.updatedAt } : undefined
    openNoteReview({ opener, projectResume: true, revision, text: point?.text ?? '', source: origin, nextStep: point?.nextStep,
      completed: Boolean(point?.completion), upcomingSteps: point?.upcomingSteps })
  }
  finally {
    editProjectResume.disabled = false
  }
}

editProjectResume.addEventListener('click', () => void reviewProjectResume(editProjectResume))
reviewCancel.addEventListener('click', () => review.close())
review.addEventListener('cancel', (event) => {
  if (reviewSave.disabled)
    event.preventDefault()
})
review.addEventListener('close', () => {
  if (review.open)
    return
  const opener = noteReview?.opener
  noteReview = undefined
  reviewNote.value = ''
  reviewNextStep.value = ''
  reviewUpcomingSteps.value = ''
  reviewSource.textContent = ''
  if (opener?.isConnected && !opener.disabled)
    opener.focus()
  else
    message.focus()
})
reviewForm.addEventListener('input', () => {
  if (!reviewSave.disabled)
    reviewStatus.textContent = ''
})

reviewForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!noteReview || reviewSave.disabled)
    return
  const text = reviewNote.value.trim()
  if (!text || text.length > reviewNote.maxLength) {
    reviewStatus.textContent = t(noteReview.projectResume ? 'Escreva o ponto de retomada.' : 'Escreva uma nota para salvar.')
    reviewNote.focus()
    return
  }
  const expected = noteReview.conversationId
  if (conversationId !== expected) {
    reviewStatus.textContent = t('A conversa mudou. Reabra a nota na conversa desejada.')
    return
  }
  const { projectResume, revision, completed } = noteReview
  const nextStep = reviewNextStep.value.trim()
  const upcomingSteps = reviewUpcomingSteps.value.split('\n').map(step => step.trim()).filter(Boolean)
  if (projectResume && (upcomingSteps.length > LIA_MEMORY_LIMITS.upcomingSteps || upcomingSteps.some(step => step.length > LIA_MEMORY_LIMITS.text))) {
    reviewStatus.textContent = t('Use até cinco linhas com 500 caracteres por passo.')
    reviewPlan.open = true
    reviewUpcomingSteps.focus()
    return
  }
  if (projectResume && upcomingSteps.length && !nextStep) {
    reviewStatus.textContent = t('Escreva o próximo passo antes dos passos seguintes.')
    reviewNextStep.focus()
    return
  }
  const request = projectResume
    ? { action: 'save-project-resume', text, revision, upcomingSteps, ...(completed ? {} : { nextStep: nextStep || null }) }
    : { action: 'save', text }
  const kind = projectResume ? undefined : reviewScope.value
  reviewSave.disabled = true
  reviewCancel.disabled = true
  reviewScope.disabled = true
  reviewNote.readOnly = true
  reviewNextStep.readOnly = true
  reviewUpcomingSteps.readOnly = true
  reviewStatus.textContent = t('Aguarde…')
  const saved = await run(() => memory.mutate(request, kind, expected))
  reviewSave.disabled = false
  reviewCancel.disabled = false
  reviewScope.disabled = false
  reviewNote.readOnly = false
  reviewNextStep.readOnly = Boolean(completed)
  reviewUpcomingSteps.readOnly = false
  if (saved) {
    review.close()
    chatStatus.textContent = t(projectResume ? 'Ponto de retomada guardado.' : 'Nota salva.')
  }
  else {
    reviewStatus.textContent = memoryFailureText(lastFailure, projectResume ? 'Não foi possível guardar o ponto. Reabra a revisão e tente novamente.' : 'Não foi possível salvar a nota. Tente novamente.', t)
    reviewNote.focus()
  }
})

function showSelection(value) {
  const changed = selection !== value
  if (changed && selection?.reference.kind === 'markdown')
    void window.liaStageMemory.markdown('dismiss', selection.reference.id, selection.reference.conversationId).catch(() => {})
  selection = value
  selectedNote.hidden = !selection
  const external = selection?.reference.kind === 'markdown'
  selectionSummary.textContent = selection
    ? t(external ? 'Trecho para o próximo envio com IA local' : 'Nota para o próximo envio com IA local') + ' · ' + selection.text
    : ''
  removeSelection.textContent = t(external ? 'Retirar trecho do envio' : 'Retirar nota do envio')
  if (changed)
    selectedNote.dispatchEvent(new Event('lia:memory-selection-changed'))
}

document.querySelector('#markdown-results').addEventListener('lia:markdown-selected', ({ detail: { reference, hit } }) => {
  if (reference.conversationId !== conversationId)
    return
  showSelection({ reference, text: `${hit.path} · ${t('Linhas')} ${hit.lineStart}–${hit.lineEnd} · ${hit.excerpt}` })
  message.focus()
})
document.querySelector('#markdown-results').addEventListener('lia:markdown-source-changed', () => {
  if (selection?.reference.kind === 'markdown')
    showSelection(undefined)
})

export function selectedMemory() {
  return selection?.reference
}

export function clearSelectedMemory(reference) {
  if (reference && selection?.reference === reference)
    showSelection(undefined)
}

removeSelection.addEventListener('click', () => {
  showSelection(undefined)
  message.focus()
})

function showNoteCount() {
  noteCounter.textContent = memoryNoteCounter(note.value.length, t)
}
note.addEventListener('input', showNoteCount)
showNoteCount()

function resetEditor() {
  editingId = undefined
  note.value = ''
  showNoteCount()
  scope.value = project.disabled ? 'global' : 'conversation'
  scope.disabled = false
  kind.value = 'user'
  classification.value = 'fact'
  expires.value = ''
  cancelEdit.hidden = true
}

function scopeLabel(entry) {
  return t(entry.scope?.kind === 'project' ? 'Projeto atual' : entry.scope?.kind === 'conversation' ? 'Conversa atual' : 'Global')
}

export async function showReferencedMemory(source) {
  const expected = conversationId
  if (!expected)
    return 'unavailable'
  const observed = contextRevision
  const result = await memory.get(expected).catch(() => undefined)
  if (!result?.ok || observed !== contextRevision || (controls.disabled && current))
    return 'unavailable'
  render(result.value)
  const available = result.value.entries.some(entry => entry.id === source.id && entry.updatedAt === source.updatedAt
    && (entry.scope?.kind ?? 'global') === source.scope && Boolean(entry.projectResume) === (source.kind === 'project-resume'))
  if (!available)
    return 'missing'
  const row = [...entries.children].find(item => item.dataset.noteId === source.id)
  if (!row)
    return 'unavailable'
  document.querySelector('#memory-panel').open = true
  row.focus()
  return 'shown'
}

function expired(entry) {
  return Boolean(entry.metadata?.expiresAt && Date.parse(entry.metadata.expiresAt) <= Date.now())
}

function appendNextStep(container, { nextStep, completion, lastSearch }) {
  if (nextStep === undefined)
    return
  const step = document.createElement('p')
  step.className = 'project-next-step'
  const label = document.createElement('strong')
  label.textContent = t(completion ? 'Passo concluído' : 'Próximo passo guardado')
  const value = document.createElement('span')
  value.textContent = nextStep
  step.append(label, document.createElement('br'), value)
  if (completion) {
    const date = document.createElement('small')
    date.textContent = t('Conclusão registrada em') + ' ' + new Date(completion.at).toLocaleString(document.documentElement.lang)
    step.append(document.createElement('br'), date)
    if (completion.result) {
      const result = document.createElement('span')
      result.textContent = t('Resultado registrado') + ' · ' + completion.result
      step.append(document.createElement('br'), result)
    }
  }
  container.append(step)
  if (lastSearch) {
    const { at, query, hits, limited } = lastSearch
    const search = document.createElement('p')
    search.className = 'project-next-step'
    search.textContent = [
      t('Última busca nas notas'), new Date(at).toLocaleString(document.documentElement.lang), query,
      t(hits === 1 ? '1 trecho' : '{total} trechos').replace('{total}', String(hits)),
      ...(limited ? [t('Resultado parcial')] : []),
    ].join(' · ')
    container.append(search)
  }
}

function appendArchivedSteps(container, entry, wasOpen) {
  if (!entry.archivedSteps?.length)
    return
  const details = document.createElement('details')
  details.className = 'project-archived-steps'
  details.open = wasOpen
  const summary = document.createElement('summary')
  summary.textContent = t('Histórico de passos') + ' · ' + entry.archivedSteps.length
  const list = document.createElement('ul')
  for (const step of [...entry.archivedSteps].reverse()) {
    const row = document.createElement('li')
    appendNextStep(row, { nextStep: step.text, completion: step.completion, lastSearch: step.lastSearch })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = t('Remover do histórico')
    remove.setAttribute('aria-label', remove.textContent + ' — ' + step.text)
    remove.addEventListener('click', async (event) => {
      if (!event.isTrusted || !conversationId)
        return
      const expected = conversationId
      const request = { action: 'remove-archived-step', id: entry.id, updatedAt: entry.updatedAt, archivedId: step.id }
      const saved = await run(() => memory.mutate(request, undefined, expected), t('Passo removido do histórico.'))
      if (conversationId !== expected)
        return
      if (saved) {
        const target = pointList.querySelector('.project-archived-steps summary') ?? resumeHeading
        target.focus()
      }
      else if (remove.isConnected) {
        remove.focus()
      }
    })
    row.append(remove)
    list.append(row)
  }
  details.append(summary, list)
  container.append(details)
}

function useEntry(entry) {
  if (!current?.enabled || expired(entry))
    return false
  const text = entry.nextStep === undefined ? entry.text
    : entry.text + ' · ' + t(entry.completion ? 'Passo concluído' : 'Próximo passo') + ' — ' + entry.nextStep
  showSelection({ text, reference: { id: entry.id, updatedAt: entry.updatedAt, conversationId } })
  message.focus()
  return true
}

function projectSuggestionAction(entry, kind, enabled) {
  const plan = kind === 'plan'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = t(plan ? 'Sugerir sequência' : 'Sugerir próximo passo')
  button.disabled = !enabled
  button.addEventListener('click', (event) => {
    if (!event.isTrusted)
      return
    const context = contextRevision
    const expected = conversationId
    const isCurrent = () => context === contextRevision && current?.enabled
      && current.entries.some(note => note.id === entry.id && note.updatedAt === entry.updatedAt)
    const saveSuggestion = async (suggestion) => {
      const request = { action: 'save-project-resume', text: entry.text,
        revision: { id: entry.id, updatedAt: entry.updatedAt },
        ...(plan ? { upcomingSteps: suggestion } : { nextStep: suggestion }) }
      const saved = await run(() => memory.mutate(request, undefined, expected))
      if (saved)
        chatStatus.textContent = t(plan ? 'Passos seguintes guardados neste projeto.' : 'Próximo passo guardado neste projeto.')
      return saved
    }
    void openProjectSuggestion({ kind, entry, conversationId: expected, opener: button, isCurrent, saveSuggestion, savedFocus: resumeHeading })
  })
  return button
}

function renderResume(state) {
  const point = state.entries.find(entry => entry.projectResume)
  const eligible = state.entries.filter(entry =>
    (entry.scope?.kind === 'conversation' || entry.scope?.kind === 'project') && !expired(entry))
  resume.hidden = project.disabled && eligible.length === 0
  resumeHeading.textContent = point ? t('Retomar projeto')
    : t('Notas para retomar') + (state.enabled && eligible.length ? ' · ' + eligible.length : '')
  editProjectResume.hidden = project.disabled
  editProjectResume.textContent = t(point ? 'Editar ponto de retomada' : 'Criar ponto de retomada')
  reviewMemoryUse.hidden = state.enabled || eligible.length === 0
  resumeNotes.replaceChildren()
  const historyOpen = Boolean(pointList.querySelector('.project-archived-steps[open]'))
  pointList.replaceChildren()
  pointList.hidden = !point || expired(point)
  if (!resume.open)
    return
  const visible = state.enabled ? eligible : eligible.filter(entry => entry.projectResume)
  visible.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  for (const entry of visible) {
    const item = document.createElement('li')
    const text = document.createElement('p')
    text.textContent = entry.text
    const label = document.createElement('small')
    label.textContent = entry.projectResume ? t('Ponto de retomada do projeto') : scopeLabel(entry)
    const use = document.createElement('button')
    use.type = 'button'
    use.textContent = t(entry.projectResume ? 'Usar ponto no próximo envio' : 'Usar esta nota')
    use.disabled = !state.enabled
    use.setAttribute('aria-label', use.textContent + ' — ' + entry.text.slice(0, 60))
    use.addEventListener('click', () => {
      if (useEntry(entry)) {
        resume.open = false
      }
      else {
        renderResume(state)
        if (resume.hidden)
          message.focus()
        else
          resumeHeading.focus()
      }
    })
    item.append(text, label)
    if (entry.projectResume) {
      appendNextStep(item, entry)
      if (entry.upcomingSteps?.length) {
        const heading = document.createElement('p')
        heading.textContent = t('Passos seguintes')
        const next = document.createElement('ol')
        next.setAttribute('aria-label', heading.textContent)
        for (const step of entry.upcomingSteps) {
          const row = document.createElement('li')
          row.textContent = step
          next.append(row)
        }
        item.append(heading, next)
      }
      const actions = document.createElement('div')
      actions.id = 'project-resume-buttons'
      actions.append(use)
      if (!entry.completion)
        actions.append(projectSuggestionAction(entry, 'step', state.enabled))
      if (entry.nextStep)
        actions.append(projectSuggestionAction(entry, 'plan', state.enabled))
      if (entry.nextStep && !entry.completion) {
        const search = document.createElement('button')
        search.type = 'button'
        search.textContent = t('Buscar notas para este passo')
        search.addEventListener('click', (event) => {
          if (!event.isTrusted)
            return
          const expected = conversationId
          openProjectStepSearch({ id: entry.id, updatedAt: entry.updatedAt, conversationId: expected }, search,
            () => run(() => memory.get(expected)))
        })
        actions.append(search)
      }
      if (entry.nextStep) {
        const completion = document.createElement('button')
        completion.type = 'button'
        completion.textContent = t(entry.completion ? 'Reabrir próximo passo' : 'Concluir próximo passo')
        completion.addEventListener('click', (event) => {
          if (!event.isTrusted || !conversationId)
            return
          const expected = conversationId
          const save = async (result) => {
            const { id, updatedAt } = entry
            const request = entry.completion ? { action: 'reopen-project-step', id, updatedAt }
              : { action: 'complete-project-step', id, updatedAt, ...(result === undefined ? {} : { result }) }
            const saved = await run(() => memory.mutate(request, undefined, expected))
            if (saved)
              chatStatus.textContent = t(entry.completion ? 'Passo reaberto.' : 'Conclusão guardada no projeto.')
            return saved
          }
          reviewStepCompletion(entry, completion, save, resumeHeading)
        })
        actions.append(completion)
      }
      if (entry.completion) {
        const planned = Boolean(entry.upcomingSteps?.length)
        const advance = document.createElement('button')
        advance.type = 'button'
        advance.textContent = t(planned ? 'Avançar para o passo planejado' : 'Avançar para novo passo')
        advance.addEventListener('click', (event) => {
          if (!event.isTrusted || !conversationId)
            return
          const expected = conversationId
          const save = async (nextStep) => {
            const { id, updatedAt } = entry
            const request = planned ? { action: 'advance-planned-step', id, updatedAt }
              : { action: 'advance-project-step', id, updatedAt, nextStep }
            let failure
            const saved = await run(async () => {
              const response = await memory.mutate(request, undefined, expected)
              if (!response.ok)
                failure = response.code
              return response
            })
            if (saved)
              chatStatus.textContent = t('Novo passo guardado. O anterior ficou no histórico.')
            return failure === 'limit' ? 'limit' : saved
          }
          reviewStepCompletion(entry, advance, save, resumeHeading, planned ? 'planned' : 'advance')
        })
        actions.append(advance)
      }
      item.append(actions)
      appendArchivedSteps(item, entry, historyOpen)
    }
    else {
      item.append(use)
    }
    const list = entry.projectResume ? pointList : resumeNotes
    list.append(item)
  }
}

resume.addEventListener('toggle', () => {
  if (current)
    renderResume(current)
})

reviewMemoryUse.addEventListener('click', () => {
  document.querySelector('#memory-panel').open = true
  enabled.focus()
})

function render(state) {
  current = state
  resume.dispatchEvent(new Event('lia:memory-updated'))
  reconcileProjectStepSearch(state.entries)
  enabled.checked = state.enabled
  if (selection && selection.reference.kind !== 'markdown' && (!state.enabled || !state.entries.some(entry =>
    entry.id === selection.reference.id && entry.updatedAt === selection.reference.updatedAt && !expired(entry))))
    showSelection(undefined)
  syncBulkActions()
  void refreshOrphans()
  if (editingId && !state.entries.some(entry => entry.id === editingId))
    resetEditor()
  renderResume(state)
  entries.replaceChildren()
  for (const entry of state.entries) {
    const row = document.createElement('li')
    row.dataset.noteId = entry.id
    row.tabIndex = -1
    const text = document.createElement('span')
    text.textContent = entry.text
    const label = document.createElement('small')
    label.textContent = entry.projectResume ? t('Ponto de retomada do projeto') : scopeLabel(entry)
    const use = document.createElement('button')
    use.type = 'button'
    use.textContent = t('Usar no próximo envio')
    use.disabled = !state.enabled || expired(entry)
    use.addEventListener('click', () => {
      if (!useEntry(entry))
        use.disabled = true
    })
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.textContent = t(entry.projectResume ? 'Editar ponto de retomada' : 'Editar nota')
    edit.addEventListener('click', () => {
      if (entry.projectResume) {
        void reviewProjectResume(edit)
        return
      }
      editingId = entry.id
      note.value = entry.text
      showNoteCount()
      scope.value = entry.scope?.kind ?? 'global'
      scope.disabled = true
      kind.value = entry.metadata?.kind ?? 'user'
      classification.value = entry.metadata?.classification ?? 'fact'
      expires.value = entry.metadata?.expiresAt?.slice(0, 10) ?? ''
      cancelEdit.hidden = false
      note.focus()
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = t(entry.projectResume ? 'Remover ponto de retomada' : 'Remover')
    remove.addEventListener('click', async () => {
      if (!entry.projectResume && !window.confirm(t('Remover esta nota?')))
        return
      await run(() => memory.mutate({
        action: 'remove', id: entry.id, ...(entry.projectResume ? { updatedAt: entry.updatedAt } : {}),
      }, undefined, conversationId), t(entry.projectResume ? 'Ponto de retomada removido.' : 'Nota removida.'))
      note.focus()
    })
    row.append(text, ' · ', label, ' ', use, ' ', edit, ' ', remove)
    appendNextStep(row, entry)
    entries.append(row)
  }
}

// Apagar e exportar valem para o arquivo inteiro, inclusive o que não aparece nesta conversa.
function syncBulkActions() {
  clear.disabled = !current?.entries.length && !orphanCount
  exportNotes.disabled = clear.disabled
}

function renderOrphans(list) {
  orphanCount = list.length
  orphans.hidden = orphanCount === 0
  orphanHeading.textContent = t('Notas sem conversa') + ' · ' + orphanCount
  orphanEntries.replaceChildren()
  for (const entry of list) {
    const row = document.createElement('li')
    const text = document.createElement('span')
    text.textContent = entry.text
    const label = document.createElement('small')
    label.textContent = t(entry.projectResume ? 'Ponto de retomada do projeto'
      : entry.scope?.kind === 'project' ? 'Nota de projeto' : 'Nota de conversa')
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = t('Remover')
    remove.setAttribute('aria-label', remove.textContent + ' — ' + entry.text.slice(0, 60))
    remove.addEventListener('click', (event) => {
      if (event.isTrusted)
        void removeOrphan(entry, remove)
    })
    row.append(text, ' · ', label, ' ', remove)
    appendNextStep(row, entry)
    if (entry.upcomingSteps?.length) {
      const next = document.createElement('ol')
      next.setAttribute('aria-label', t('Passos seguintes'))
      for (const step of entry.upcomingSteps) {
        const item = document.createElement('li')
        item.textContent = step
        next.append(item)
      }
      row.append(next)
    }
    orphanEntries.append(row)
  }
  syncBulkActions()
}

async function refreshOrphans() {
  const request = ++orphanRequest
  const result = await memory.orphans().catch(() => undefined)
  if (request === orphanRequest)
    renderOrphans(result?.ok ? result.value.entries : [])
}

async function removeOrphan(entry, opener) {
  const revision = contextRevision
  let removed = false
  controls.disabled = true
  try {
    const result = await memory.removeOrphan(entry.id, entry.updatedAt)
    if (revision !== contextRevision || result.code === 'cancelled')
      return
    if (!result.ok)
      throw new Error('memory')
    removed = true
    orphanRequest++
    renderOrphans(result.value.entries)
    status.textContent = t('Nota removida.')
  }
  catch {
    if (revision === contextRevision) {
      status.textContent = t('Não foi possível acessar ou alterar a memória. Tente novamente após o envio da mensagem.')
      await refreshOrphans()
    }
  }
  finally {
    if (revision === contextRevision) {
      controls.disabled = false
      // Sem isto o foco do teclado cai fora da lista ao cancelar ou remover.
      if (!removed && opener.isConnected)
        opener.focus()
      else if (orphanCount)
        orphanHeading.focus()
      else
        note.focus()
    }
  }
}

async function run(operation, success = '') {
  const revision = contextRevision
  controls.disabled = true
  resumeControls.disabled = true
  status.textContent = t('Aguarde…')
  lastFailure = undefined
  try {
    const result = await operation()
    if (revision !== contextRevision)
      return false
    if (result.code === 'cancelled') {
      status.textContent = ''
      return false
    }
    lastFailure = result.ok ? undefined : result.code
    if (!result.ok)
      throw new Error('memory')
    render(result.value)
    status.textContent = success
    return true
  }
  catch {
    if (revision !== contextRevision)
      return false
    if (current)
      enabled.checked = current.enabled
    status.textContent = memoryFailureText(lastFailure, 'Não foi possível acessar ou alterar a memória. Tente novamente após o envio da mensagem.', t)
    return false
  }
  finally {
    if (revision === contextRevision) {
      controls.disabled = false
      resumeControls.disabled = false
    }
  }
}

enabled.addEventListener('change', () => {
  void run(() => memory.mutate({ action: 'enable', enabled: enabled.checked }, undefined, conversationId), t('Preferência salva.'))
})
save.addEventListener('click', async () => {
  const text = note.value.trim()
  if (!text) {
    status.textContent = t('Escreva uma nota para salvar.')
    note.focus()
    return
  }
  const metadata = {
    kind: kind.value,
    classification: classification.value,
    expiresAt: expires.value ? `${expires.value}T23:59:59.999Z` : null,
  }
  if (await run(() => memory.mutate({ action: 'save', id: editingId, text, metadata }, editingId ? undefined : scope.value, conversationId), t('Nota salva.')))
    resetEditor()
  note.focus()
})

cancelEdit.addEventListener('click', () => {
  resetEditor()
  note.focus()
})

exportNotes.addEventListener('click', async () => {
  controls.disabled = true
  try {
    const result = await memory.exportNotes()
    status.textContent = result.ok ? t('Notas exportadas.')
      : result.code === 'cancelled' ? '' : t('Não foi possível exportar. Escolha um arquivo novo.')
  }
  catch {
    status.textContent = t('Não foi possível exportar. Escolha um arquivo novo.')
  }
  finally {
    controls.disabled = false
    exportNotes.focus()
  }
})

clear.addEventListener('click', async () => {
  const cleared = await run(() => memory.mutate({ action: 'clear', confirmed: true }), t('Notas apagadas.'))
  if (cleared)
    note.focus()
  else
    clear.focus()
})

export function setMemoryContext(detail) {
  if (detail.conversationId === conversationId)
    return
  conversationId = detail.conversationId
  contextRevision++
  document.querySelector('#project-suggestion').close()
  closeStepCompletion()
  resume.hidden = true
  resume.open = false
  resumeNotes.replaceChildren()
  pointList.replaceChildren()
  pointList.hidden = true
  showSelection(undefined)
  setMarkdownContext(detail)
  project.disabled = !detail.hasProject
  current = undefined
  entries.replaceChildren()
  resetEditor()
  contextLoad = run(() => memory.get(detail.conversationId))
}

export async function revealProjectResume(expected) {
  await contextLoad
  if (conversationId !== expected || resume.hidden)
    return false
  resume.open = true
  resumeHeading.focus()
  return true
}
