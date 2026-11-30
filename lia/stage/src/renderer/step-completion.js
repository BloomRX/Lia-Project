import { t } from './locale.js'

const dialog = document.querySelector('#step-completion')
const title = dialog.querySelector('#step-completion-title')
const source = dialog.querySelector('#step-completion-source')
const help = dialog.querySelector('#step-completion-help')
const fields = dialog.querySelector('#step-completion-fields')
const fieldLabel = fields.querySelector('label')
const result = dialog.querySelector('#step-completion-result')
const status = dialog.querySelector('#step-completion-status')
const cancel = dialog.querySelector('#step-completion-cancel')
const submit = dialog.querySelector('#step-completion-save')
let review

export function reviewStepCompletion(entry, opener, save, summary, action = 'complete') {
  if (dialog.open || review)
    return
  const reopening = Boolean(entry.completion) && action === 'complete'
  const advance = action === 'advance'
  const planned = action === 'planned'
  const showInput = !reopening && !planned
  review = { advance, showInput, save, focus: opener, summary }
  title.textContent = t(planned ? 'Avançar para o passo planejado'
    : advance ? 'Avançar para novo passo' : reopening ? 'Reabrir próximo passo' : 'Concluir próximo passo')
  source.textContent = planned ? entry.upcomingSteps[0] : entry.nextStep
  help.textContent = t(planned ? 'Este será o novo próximo passo. A conclusão anterior fica no histórico do projeto.'
    : advance ? 'O passo concluído e seu resultado ficam no histórico do projeto. Escreva o que deve acontecer a seguir.'
    : reopening
    ? 'A data e o resultado da conclusão serão removidos. O passo e a última busca ficam guardados.'
    : 'Confirme que o passo foi concluído. Você pode registrar o resultado para a próxima vez.')
  fields.hidden = !showInput
  fieldLabel.textContent = t(advance ? 'Novo próximo passo' : 'Resultado (opcional)')
  result.required = advance
  status.textContent = ''
  submit.textContent = t(planned ? 'Avançar' : advance ? 'Guardar novo passo' : reopening ? 'Reabrir passo' : 'Marcar como concluído')
  dialog.showModal()
}

cancel.addEventListener('click', () => dialog.close())
dialog.addEventListener('cancel', (event) => {
  if (submit.disabled)
    event.preventDefault()
})
dialog.addEventListener('close', () => {
  const target = review?.focus
  const fallback = review?.summary
  review = undefined
  source.textContent = ''
  result.value = ''
  if (target)
    (target.isConnected ? target : fallback)?.focus()
})

dialog.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const current = review
  if (!event.isTrusted || !current || submit.disabled)
    return
  const text = current.showInput ? result.value.trim() : ''
  if (current.advance && !text) {
    status.textContent = t('Escreva o novo próximo passo.')
    result.focus()
    return
  }
  if (text.length > result.maxLength)
    return
  submit.disabled = cancel.disabled = result.readOnly = true
  status.textContent = t('Aguarde…')
  const saved = await current.save(text || undefined).catch(() => false)
  submit.disabled = cancel.disabled = result.readOnly = false
  if (review !== current || !dialog.open)
    return
  if (saved === true) {
    current.focus = current.summary
    dialog.close()
  }
  else {
    status.textContent = t(saved === 'limit' ? 'O histórico atingiu o limite. Exporte os registros que quer guardar e remova um passo do histórico.'
      : 'O passo pode ter mudado. Feche a revisão e confira o ponto de retomada.')
    const target = current.showInput ? result : cancel
    target.focus()
  }
})

export function closeStepCompletion() {
  if (dialog.open) {
    if (review)
      review.focus = undefined
    dialog.close()
  }
}
