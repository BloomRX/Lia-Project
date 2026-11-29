import { t } from './locale.js'

const connect = document.querySelector('#markdown-connect')
const disconnect = document.querySelector('#markdown-disconnect')
const query = document.querySelector('#markdown-query')
const search = document.querySelector('#markdown-search')
const status = document.querySelector('#markdown-status')
const results = document.querySelector('#markdown-results')
const panel = document.querySelector('#memory-panel')
const heading = document.querySelector('#markdown-heading')
let generation = 0
let hasProject = false
let conversationId
let source

function controls(busy) {
  connect.disabled = !hasProject || busy
  disconnect.disabled = !source || busy
  query.disabled = !source || busy
  search.disabled = !source || busy
  for (const button of results.querySelectorAll('button'))
    button.disabled = busy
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
  query.value = proposal.query
  heading.focus()
  if (proposal.connected)
    void run('search', proposal.conversationId)
  return true
}

connect.addEventListener('click', () => void run('connect'))
disconnect.addEventListener('click', () => void run('disconnect'))
search.addEventListener('click', () => {
  if (query.value.trim())
    void run('search')
  else
    query.focus()
})
