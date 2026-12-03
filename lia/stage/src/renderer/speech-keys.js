// Esc para o áudio da Lia pelo mesmo botão "Parar áudio". Durante a gravação, Esc continua cancelando a gravação.
const speakStop = document.querySelector('#speak-stop')
const recordCancel = document.querySelector('#record-cancel')

document.addEventListener('keydown', (event) => {
  if (!event.isTrusted || event.defaultPrevented || event.isComposing || event.repeat
    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key !== 'Escape')
    return
  if (speakStop.disabled || !recordCancel.disabled || document.querySelector('dialog[open]'))
    return
  event.preventDefault()
  speakStop.click()
})
