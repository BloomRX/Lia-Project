import { t } from './locale.js'

const connect = document.querySelector('#markdown-connect')
const disconnect = document.querySelector('#markdown-disconnect')
const query = document.querySelector('#markdown-query')
const search = document.querySelector('#markdown-search')
const status = document.querySelector('#markdown-status')
const results = document.querySelector('#markdown-results')
const panel = document.querySelector('#memory-panel')
const heading = document.querySelector('#markdown-heading')
const projectHint = document.querySelector('#markdown-project-search')
const cancelProject = document.querySelector('#markdown-cancel-project-search')
const suggestionPanel = document.querySelector('#markdown-query-suggestion')
const suggestQuery = document.querySelector('#markdown-suggest-query')
const suggestionStatus = document.querySelector('#markdown-query-suggestion-status')
let generation = 0
let hasProject = false
let conversationId
let source
let projectSearch
let busy = false

function controls(pending) {
  busy = pending
  const suggesting = Boolean(projectSearch?.suggestion)
  connect.disabled = !hasProject || busy
  disconnect.disabled = !source || busy
  query.disabled = !source || busy
  search.disabled = !source || busy || suggesting
  suggestQuery.disabled = !source || busy || suggesting
  cancelProject.textContent = t(projectSearch?.pending ? 'Cancelar busca' : 'Voltar ao ponto de retomada')
  for (const button of results.querySelectorAll('button'))
    button.disabled = busy || suggesting
}

function cancelQuerySuggestion() {
  if (!projectSearch?.suggestion)
    return
  projectSearch.suggestion = undefined
  void window.liaStageMemory.cancelProjectQuery().catch(() => {})
}

function setProjectSearch(value) {
  cancelQuerySuggestion()
  projectSearch = value
  projectHint.hidden = cancelProject.hidden = suggestionPanel.hidden = !value
  suggestionStatus.textContent = ''
  search.textContent = t(value ? 'Revisar busca' : 'Buscar notas')
  controls(busy)
}

async function reviewHit(hit) {
  const observed = generation
  const conversation = conversationId
  controls(true)
  try {
    const result = await window.liaStageMemory.markdown('review', hit.id, conversation)
    if (observed !== generation) {
      if (result.status === 'selected')
        void window.liaStageMemory.markdown('dismiss', result.reference.id, conversation).catch(() => {})
      return
    }
    if (result.status === 'selected')
      results.dispatchEvent(new CustomEvent('lia:markdown-selected', { detail: result }))
    else if (result.status === 'busy')
      status.textContent = t('Aguarde a operação em andamento nas notas.')
    else if (result.status !== 'cancelled')
      status.textContent = t('O trecho mudou ou está indisponível. Busque e revise novamente.')
  }
  catch {
    if (observed === generation)
      status.textContent = t('O trecho mudou ou está indisponível. Busque e revise novamente.')
  }
  finally {
    if (observed === generation)
      controls(false)
  }
}

function showHits(hits) {
  results.replaceChildren(...hits.map((hit) => {
    const row = document.createElement('li')
    const origin = document.createElement('p')
    const excerpt = document.createElement('pre')
    origin.textContent = `${hit.path} · ${t('Linhas')} ${hit.lineStart}–${hit.lineEnd} · ${hit.size} B · ${hit.modifiedAt} · SHA-256 ${hit.sha256}`
    origin.style.overflowWrap = 'anywhere'
    excerpt.style.whiteSpace = 'pre-wrap'
    excerpt.style.overflowWrap = 'anywhere'
    excerpt.textContent = hit.excerpt
    const review = document.createElement('button')
    review.type = 'button'
    review.textContent = t('Revisar trecho')
    review.addEventListener('click', () => void reviewHit(hit))
    row.append(origin, excerpt, review)
    return row
  }))
}

async function run(action, expectedConversation) {
  const observed = ++generation
  cancelQuerySuggestion()
  suggestionStatus.textContent = ''
  controls(true)
  results.replaceChildren()
  status.textContent = t('Aguarde…')
  try {
    const result = await window.liaStageMemory.markdown(action, action === 'search' ? query.value : undefined, expectedConversation)
    if (observed !== generation)
      return
    if (result.status === 'connected' || result.status === 'ready')
      source = result.path
    else if (result.status === 'disconnected' || result.status === 'no-project')
      source = undefined
    if (result.status === 'ready') {
      showHits(result.hits)
      status.textContent = result.limited ? t('Busca limitada pelos tetos de leitura.')
        : result.hits.length ? source : t('Nenhum trecho encontrado.')
    }
    else if (['connected', 'disconnected', 'cancelled'].includes(result.status))
      status.textContent = source ?? t('Nenhuma pasta conectada.')
    else if (result.status === 'busy')
      status.textContent = t('Aguarde a operação em andamento nas notas.')
    else
      status.textContent = t('Pasta de notas indisponível.')
    if ((action === 'connect' && result.status === 'connected') || (action === 'disconnect' && result.status === 'disconnected'))
      results.dispatchEvent(new Event('lia:markdown-source-changed'))
  }
  catch {
    if (observed === generation)
      status.textContent = t('Pasta de notas indisponível.')
  }
  finally {
    if (observed === generation)
      controls(false)
  }
}

export function setMarkdownContext(context) {
  generation++
  hasProject = context.hasProject
  conversationId = context.conversationId
  source = undefined
  setProjectSearch(undefined)
  query.value = ''
  results.replaceChildren()
  controls(false)
  if (hasProject)
    void run('status')
  else
    status.textContent = t('Abra uma conversa de projeto para usar notas Markdown.')
}

export function openMarkdownSearch(proposal) {
  if (!hasProject || proposal.conversationId !== conversationId)
    return false
  panel.open = true
  if (!projectSearch?.pending)
    setProjectSearch(undefined)
  else
    return false
  query.value = proposal.query
  heading.focus()
  if (proposal.connected)
    void run('search', proposal.conversationId)
  return true
}

export function openProjectStepSearch(selection, opener, refresh) {
  if (!hasProject || selection.conversationId !== conversationId || projectSearch?.pending)
    return
  setProjectSearch({ selection, opener, refresh, pending: false })
  panel.open = true
  query.value = ''
  results.replaceChildren()
  if (busy || !source)
    heading.focus()
  else
    query.focus()
}

export function reconcileProjectStepSearch(entries) {
  if (!projectSearch)
    return
  const { selection, pending } = projectSearch
  if (entries.some(entry => entry.id === selection.id && entry.updatedAt === selection.updatedAt
    && entry.nextStep && !entry.completion))
    return
  setProjectSearch(undefined)
  if (pending)
    controls(false)
}

suggestQuery.addEventListener('click', async (event) => {
  const current = projectSearch
  if (!event.isTrusted || !current || suggestQuery.disabled)
    return
  const request = {}
  current.suggestion = request
  controls(false)
  query.focus()
  suggestionStatus.textContent = t('Sugerindo um termo…')
  try {
    const result = await window.liaStageMemory.suggestProjectQuery(current.selection)
    if (projectSearch !== current || current.suggestion !== request)
      return
    if (result.ok) {
      query.value = result.text
      suggestionStatus.textContent = t('Revise o termo sugerido antes da busca.')
    }
    else {
      const message = {
        'local-only': 'Escolha uma conexão de IA local no Launcher ou digite um termo.',
        changed: 'Confira se o próximo passo ainda vale e se o uso de notas está ativo.',
        busy: 'Aguarde a operação da Lia ou digite um termo.',
      }[result.code]
      suggestionStatus.textContent = t(message ?? 'Digite um termo para continuar.')
    }
  }
  catch {
    if (projectSearch === current && current.suggestion === request)
      suggestionStatus.textContent = t('Digite um termo para continuar.')
  }
  finally {
    if (projectSearch === current && current.suggestion === request) {
      current.suggestion = undefined
      controls(busy)
    }
  }
})

query.addEventListener('input', () => {
  cancelQuerySuggestion()
  suggestionStatus.textContent = ''
  controls(busy)
})

async function searchForProjectStep() {
  const current = projectSearch
  const observed = generation
  current.pending = true
  controls(true)
  results.replaceChildren()
  cancelProject.focus()
  status.textContent = t('Aguarde…')
  try {
    const result = await window.liaStageMemory.searchProjectNotes(current.selection, query.value)
    if (observed !== generation || projectSearch !== current)
      return
    if (result.status === 'ready') {
      showHits(result.hits)
      status.textContent = t(result.recorded ? 'Busca registrada no ponto de retomada.' : 'A busca terminou, mas o resultado não foi registrado.')
      if (result.limited)
        status.textContent += ' ' + t('Busca limitada pelos tetos de leitura.')
      if (!result.hits.length)
        status.textContent += ' ' + t('Nenhum trecho encontrado.')
      if (result.recorded)
        await current.refresh()
    }
    else {
      status.textContent = t({
        cancelled: 'Busca cancelada.',
        changed: 'O ponto mudou. Volte ao ponto de retomada para abrir outra busca.',
        busy: 'Aguarde a operação em andamento nas notas.',
        disconnected: 'Nenhuma pasta conectada.',
        invalid: 'Revise o termo da busca.',
      }[result.status] ?? 'Pasta de notas indisponível.')
    }
  }
  catch {
    if (observed === generation && projectSearch === current)
      status.textContent = t('Pasta de notas indisponível.')
  }
  finally {
    if (observed === generation && projectSearch === current) {
      current.pending = false
      controls(false)
      if (document.activeElement === cancelProject)
        query.focus()
    }
  }
}

cancelProject.addEventListener('click', () => {
  if (projectSearch?.pending) {
    void window.liaStageMemory.cancelProjectSearch().catch(() => {})
    return
  }
  const opener = projectSearch?.opener
  setProjectSearch(undefined)
  controls(busy)
  if (opener?.isConnected)
    opener.focus()
  else
    document.querySelector('#resume-notes-heading').focus()
})

connect.addEventListener('click', () => void run('connect'))
disconnect.addEventListener('click', () => void run('disconnect'))
search.addEventListener('click', () => {
  if (!query.value.trim())
    query.focus()
  else if (projectSearch)
    void searchForProjectStep()
  else
    void run('search')
})
