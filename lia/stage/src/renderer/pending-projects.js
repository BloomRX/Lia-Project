import { t } from './locale.js'

export function bindPendingProjects(openProject) {
  const panel = document.querySelector('#pending-projects')
  const heading = panel.querySelector('summary')
  const list = panel.querySelector('#pending-projects-list')
  const status = panel.querySelector('#pending-projects-status')
  let revision = 0
  let switching = false

  async function refresh() {
    const observed = ++revision
    if (!panel.open) {
      list.replaceChildren()
      status.textContent = ''
      return
    }
    for (const button of list.querySelectorAll('button'))
      button.setAttribute('aria-disabled', 'true')
    status.textContent = t('Aguarde…')
    const projects = await window.liaStageMemory.pendingProjects().catch(() => undefined)
    if (observed !== revision || !panel.open)
      return
    const previousFocus = document.activeElement?.dataset.pendingConversation
    list.replaceChildren()
    status.textContent = t(!projects ? 'Não foi possível carregar os projetos. Feche e abra a lista para tentar novamente.'
      : projects.length ? '' : 'Nenhum projeto com passo pendente.')
    if (!projects) {
      if (previousFocus)
        heading.focus()
      return
    }
    for (const { name, ordinal, conversationId, current } of projects) {
      const row = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.pendingConversation = conversationId
      button.textContent = t(current ? 'Ver passo de {project} · projeto atual' : 'Retomar {project}').replace('{project}', () => name)
      if (ordinal !== undefined) {
        const description = document.createElement('small')
        description.textContent = t('Projeto {number} com este nome').replace('{number}', String(ordinal))
        button.append(description)
      }
      button.addEventListener('click', async (event) => {
        if (!event.isTrusted || switching || observed !== revision)
          return
        switching = true
        try {
          if (await openProject(conversationId)) {
            panel.open = false
            return
          }
          button.focus()
        }
        finally { switching = false }
      })
      row.append(button)
      list.append(row)
      if (previousFocus === conversationId)
        button.focus()
    }
    if (previousFocus && !list.contains(document.activeElement))
      heading.focus()
  }

  panel.addEventListener('toggle', () => void refresh())
  document.querySelector('#resume-notes').addEventListener('lia:memory-updated', () => {
    if (panel.open)
      void refresh()
  })
  function openFromPresence() {
    const dialog = document.querySelector('dialog:modal')
    if (dialog) {
      dialog.addEventListener('close', openFromPresence, { once: true })
      return
    }
    if (panel.open)
      void refresh()
    else
      panel.open = true
    heading.focus()
  }

  const unsubscribe = window.liaStageMemory.onPendingProjectsRequested(openFromPresence)
  window.addEventListener('pagehide', unsubscribe, { once: true })
}
