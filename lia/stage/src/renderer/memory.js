import { setMarkdownContext } from './markdown-notes.js'
import { t } from './locale.js'

const memory = window.liaStageMemory
const controls = document.querySelector('#memory-controls')
const enabled = document.querySelector('#memory-enabled')
const note = document.querySelector('#memory-note')
const save = document.querySelector('#memory-save')
const clear = document.querySelector('#memory-clear')
const entries = document.querySelector('#memory-entries')
const status = document.querySelector('#memory-status')
const scope = document.querySelector('#memory-scope')
const project = scope.querySelector('[value="project"]')
let conversationId
let contextRevision = 0
const kind = document.querySelector('#memory-kind')
const classification = document.querySelector('#memory-classification')
const expires = document.querySelector('#memory-expires')
const cancelEdit = document.querySelector('#memory-cancel-edit')
const exportNotes = document.querySelector('#memory-export')
let current
let editingId
let selection
const message = document.querySelector('#message')
const selectedNote = document.querySelector('#chat-memory')
const selectionSummary = document.querySelector('#chat-memory-summary')
const removeSelection = document.querySelector('#chat-memory-remove')
const review = document.querySelector('#note-review')
const reviewForm = review.querySelector('form')
const reviewNote = document.querySelector('#note-review-text')
const reviewLimit = document.querySelector('#note-review-limit')
const reviewOriginal = document.querySelector('#note-review-original')
const reviewSource = document.querySelector('#note-review-source')
const reviewScope = document.querySelector('#note-review-scope')
const reviewStatus = document.querySelector('#note-review-status')
const reviewSave = document.querySelector('#note-review-save')
const reviewCancel = document.querySelector('#note-review-cancel')
const chatStatus = document.querySelector('#status')
const resume = document.querySelector('#resume-notes')
const resumeControls = document.querySelector('#resume-notes-controls')
const resumeNotes = document.querySelector('#resume-notes-list')
const resumeHeading = document.querySelector('#resume-notes-heading')
const reviewMemoryUse = document.querySelector('#resume-notes-enable')
let noteReview

export function reviewNoteFromMessage(text, opener) {
  if (review.open || !conversationId)
    return
  noteReview = { conversationId, opener }
  const fits = text.length <= reviewNote.maxLength
  reviewNote.value = fits ? text : ''
  reviewOriginal.hidden = fits
  reviewOriginal.open = false
  reviewSource.textContent = fits ? '' : text
  reviewLimit.hidden = fits
  reviewScope.querySelector('[value="project"]').disabled = project.disabled
  reviewScope.value = 'conversation'
  reviewStatus.textContent = ''
  review.showModal()
}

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
  reviewSource.textContent = ''
  if (opener?.isConnected && !opener.disabled)
    opener.focus()
  else
    message.focus()
})

reviewForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (!noteReview || reviewSave.disabled)
    return
  const text = reviewNote.value.trim()
  if (!text || text.length > reviewNote.maxLength) {
    reviewStatus.textContent = t('Escreva uma nota para salvar.')
    reviewNote.focus()
    return
  }
  const expected = noteReview.conversationId
  if (conversationId !== expected) {
    reviewStatus.textContent = t('A conversa mudou. Reabra a nota na conversa desejada.')
    return
  }
  const kind = reviewScope.value
  reviewSave.disabled = true
  reviewCancel.disabled = true
  reviewScope.disabled = true
  reviewNote.readOnly = true
  reviewStatus.textContent = t('Aguarde…')
  const saved = await run(() => memory.mutate({ action: 'save', text }, kind, expected))
  reviewSave.disabled = false
  reviewCancel.disabled = false
  reviewScope.disabled = false
  reviewNote.readOnly = false
  if (saved) {
    review.close()
    chatStatus.textContent = t('Nota salva.')
  }
  else {
    reviewStatus.textContent = t('Não foi possível salvar a nota. Tente novamente.')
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

function resetEditor() {
  editingId = undefined
  note.value = ''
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

function expired(entry) {
  return Boolean(entry.metadata?.expiresAt && Date.parse(entry.metadata.expiresAt) <= Date.now())
}

function useEntry(entry) {
  if (!current?.enabled || expired(entry))
    return false
  showSelection({ text: entry.text, reference: { id: entry.id, updatedAt: entry.updatedAt, conversationId } })
  message.focus()
  return true
}

function renderResume(state) {
  const eligible = state.entries.filter(entry =>
    (entry.scope?.kind === 'conversation' || entry.scope?.kind === 'project') && !expired(entry))
  resume.hidden = eligible.length === 0
  resumeHeading.textContent = t('Notas para retomar') + (state.enabled && eligible.length ? ' · ' + eligible.length : '')
  reviewMemoryUse.hidden = state.enabled
  resumeNotes.replaceChildren()
  if (!state.enabled || !resume.open)
    return
  eligible.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  for (const entry of eligible) {
    const item = document.createElement('li')
    const text = document.createElement('p')
    text.textContent = entry.text
    const label = document.createElement('small')
    label.textContent = scopeLabel(entry)
    const use = document.createElement('button')
    use.type = 'button'
    use.textContent = t('Usar esta nota')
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
    item.append(text, label, use)
    resumeNotes.append(item)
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
  enabled.checked = state.enabled
  if (selection && selection.reference.kind !== 'markdown' && (!state.enabled || !state.entries.some(entry =>
    entry.id === selection.reference.id && entry.updatedAt === selection.reference.updatedAt && !expired(entry))))
    showSelection(undefined)
  clear.disabled = state.entries.length === 0
  exportNotes.disabled = clear.disabled
  if (editingId && !state.entries.some(entry => entry.id === editingId))
    resetEditor()
  renderResume(state)
  entries.replaceChildren()
  for (const entry of state.entries) {
    const row = document.createElement('li')
    const text = document.createElement('span')
    text.textContent = entry.text
    const label = document.createElement('small')
    label.textContent = scopeLabel(entry)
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
    edit.textContent = t('Editar nota')
    edit.addEventListener('click', () => {
      editingId = entry.id
      note.value = entry.text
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
    remove.textContent = t('Remover')
    remove.addEventListener('click', async () => {
      if (window.confirm(t('Remover esta nota?'))) {
        await run(() => memory.mutate({ action: 'remove', id: entry.id }, undefined, conversationId), t('Nota removida.'))
        note.focus()
      }
    })
    row.append(text, ' · ', label, ' ', use, ' ', edit, ' ', remove)
    entries.append(row)
  }
}

async function run(operation, success = '') {
  const revision = contextRevision
  controls.disabled = true
  resumeControls.disabled = true
  status.textContent = t('Aguarde…')
  try {
    const result = await operation()
    if (revision !== contextRevision)
      return false
    if (result.code === 'cancelled') {
      status.textContent = ''
      return false
    }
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
    status.textContent = t('Não foi possível acessar ou alterar a memória. Tente novamente após o envio da mensagem.')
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
  resume.hidden = true
  resume.open = false
  resumeNotes.replaceChildren()
  showSelection(undefined)
  setMarkdownContext(detail)
  project.disabled = !detail.hasProject
  current = undefined
  entries.replaceChildren()
  resetEditor()
  void run(() => memory.get(detail.conversationId))
}
