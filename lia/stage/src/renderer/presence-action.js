import './locale.js'

function bindAction(selector, invoke) {
  document.querySelector(selector).addEventListener('click', (event) => {
    if (event.isTrusted)
      void invoke().catch(() => {})
  })
}

bindAction('#open-projects', window.liaStagePresence.openProjects)
bindAction('#return-to-chat', window.liaStagePresence.returnToChat)
