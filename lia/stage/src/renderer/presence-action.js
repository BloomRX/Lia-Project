import './locale.js'

document.querySelector('button').addEventListener('click', (event) => {
  if (event.isTrusted)
    void window.liaStagePresence.returnToChat().catch(() => {})
})
