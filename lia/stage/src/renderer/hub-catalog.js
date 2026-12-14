import { t } from './locale.js'

const button = document.querySelector('#hub-refresh')
const list = document.querySelector('#hub-capabilities')
const status = document.querySelector('#hub-status')

const search = document.querySelector('#hub-search')
let capabilities = []

function render() {
  list.replaceChildren()
  const query = search.value.trim().toLowerCase()
  const matches = capabilities.filter(({ id, name, type }) =>
    `${name} ${type} ${id}`.toLowerCase().includes(query))
  for (const capability of matches) {
    const row = document.createElement('li')
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = `${capability.name} · ${capability.type}`
    const identifier = document.createElement('p')
    identifier.textContent = `${t('Identificador da capacidade')} · ${capability.id}`
    details.append(summary, identifier)
    row.append(details)
    list.append(row)
  }
  status.textContent = capabilities.length === 0 ? t('Nenhuma capacidade ativa publicada.')
    : matches.length === 0 ? t('Nenhuma capacidade corresponde ao filtro.') : ''
}

search.addEventListener('input', render)
button.addEventListener('click', async () => {
  button.disabled = true
  search.disabled = true
  status.textContent = t('Consultando o catálogo…')
  try {
    const result = await window.liaStageHub.catalog()
    list.replaceChildren()
    if (result.status !== 'ready') {
      status.textContent = t(result.status === 'missing' ? 'O Lia Agent Hub ainda não publicou um catálogo neste perfil.' : 'Não foi possível ler o catálogo do Lia Agent Hub.')
      return
    }
    capabilities = result.capabilities
    search.disabled = capabilities.length === 0
    render()
  }
  catch {
    list.replaceChildren()
    status.textContent = t('Não foi possível ler o catálogo do Lia Agent Hub.')
  }
  finally {
    button.disabled = false
  }
})

const skill = window.liaStageHub
const skillText = document.querySelector('#hub-skill-text')
const panel = skillText.closest('details')
const validate = document.querySelector('#hub-skill-run')
const start = document.querySelector('#hub-skill-start')
const resume = document.querySelector('#hub-skill-resume')
const discard = document.querySelector('#hub-skill-discard')
const cancel = document.querySelector('#hub-skill-cancel')
const audit = document.querySelector('#hub-skill-audit')
const skillStatus = document.querySelector('#hub-skill-status')
const events = document.querySelector('#hub-skill-events')

const states = {
  queued: 'Validação na fila.',
  running: 'Validação em andamento.',
  completed: 'Validação estrutural concluída.',
  failed: 'A validação falhou.',
  cancelled: 'Validação cancelada.',
}

const problems = {
  busy: 'Aguarde a operação em andamento.',
  conflict: 'Selecione o mesmo trecho usado na validação original.',
  forbidden: 'Autorização do operador indisponível ou recusada.',
  'hub-request-storage': 'Não foi possível consultar ou atualizar a tarefa salva neste perfil.',
  'invalid-request': 'Selecione até 65.536 bytes de texto da Skill.',
  'lease-active': 'Aguarde alguns segundos antes de tentar retomar.',
  'not-found': 'O Hub não encontrou a tarefa salva neste perfil.',
  'not-recoverable': 'Não é possível retomar esta validação.',
  'recovery-exhausted': 'O limite de tentativas de retomada foi atingido.',
  unauthorized: 'Autorização do operador indisponível ou recusada.',
}

let snapshot
let notice
let action
let cancelling = false
let auditing = false
let reading
let readRevision = 0
let timer

function messageForProblem(code, kind) {
  if (code === 'declined') {
    if (kind === 'resume')
      return 'Retomada cancelada.'
    if (kind === 'discard')
      return 'Desvinculação cancelada.'
    return states.cancelled
  }
  return Object.hasOwn(problems, code) ? problems[code] : 'O Hub está indisponível.'
}

function pendingTask(task) {
  return task?.state === 'queued' || task?.state === 'running'
}

function taskMessage(task) {
  const message = t(states[task.state])
  return task.counts
    ? `${message} ${t('Erros')}: ${task.counts.error} · ${t('Avisos')}: ${task.counts.warning} · ${t('Informações')}: ${task.counts.info} · ${t('Revisões')}: ${task.counts.review}`
    : message
}

function skillMessage(task) {
  if (notice)
    return t(notice)
  if (snapshot?.problem)
    return t(messageForProblem(snapshot.problem))
  if (cancelling)
    return t('Cancelando validação…')
  if (task && (pendingTask(task) || action?.kind !== 'validate'))
    return taskMessage(task)
  return activeSkillRequest() ? t('Aguardando confirmação ou resposta do Hub.') : ''
}

function renderSkill() {
  const busy = Boolean(action || cancelling || auditing || snapshot?.pending)
  const task = snapshot?.task
  const focused = document.activeElement

  validate.disabled = busy || !snapshot?.canSubmit
  skillText.readOnly = Boolean(action || cancelling)
  cancel.disabled = cancelling || !snapshot?.canCancel
  audit.disabled = busy || !task || pendingTask(task)

  const actions = [
    [start, 'start', snapshot?.canStart],
    [resume, 'resume', snapshot?.canRecover],
    [discard, 'discard', snapshot?.canDiscard],
  ]
  for (const [control, kind, available] of actions) {
    control.hidden = action ? action.kind !== kind : !available
    control.disabled = busy || !available
    if (panel.open && focused === control && control.hidden)
      skillText.focus()
  }

  const message = skillMessage(task)
  if (skillStatus.textContent !== message)
    skillStatus.textContent = message
}

function activeSkillRequest() {
  return Boolean(action || cancelling || snapshot?.pending)
}

function scheduleRead() {
  clearTimeout(timer)
  if (panel.open && (activeSkillRequest() || pendingTask(snapshot?.task)))
    timer = setTimeout(readSkillStatus, 800)
}

function readSkillStatus() {
  clearTimeout(timer)
  if (reading)
    return reading

  const revision = readRevision
  reading = skill.skillStatus().catch(() => undefined).then((status) => {
    if (revision !== readRevision)
      return
    const task = status?.task
    if (task && !pendingTask(task) && (task.taskId !== snapshot?.task?.taskId || task.state !== snapshot?.task?.state))
      notice = undefined
    snapshot = status ?? { problem: 'unavailable' }
    renderSkill()
  }).finally(() => {
    reading = undefined
    scheduleRead()
  })
  return reading
}

async function refreshAfterAction() {
  readRevision++
  await reading
  await readSkillStatus()
}

async function runSkillAction(kind, execute) {
  if (action || cancelling || auditing)
    return
  const current = { kind, cancelRequested: false }
  action = current
  notice = undefined
  if (kind === 'validate' || kind === 'discard')
    events.replaceChildren()
  renderSkill()
  try {
    const request = execute(current)
    void readSkillStatus()
    const response = await request
    if (!current.cancelRequested) {
      if (!response?.ok)
        notice = messageForProblem(response?.code, kind)
      else if (kind === 'discard')
        notice = 'Tarefa desvinculada deste perfil.'
    }
  }
  catch {
    if (!current.cancelRequested)
      notice = messageForProblem()
  }
  finally {
    await refreshAfterAction()
    action = undefined
    renderSkill()
    scheduleRead()
  }
}

function selectedSkillText() {
  const selection = skillText.value.slice(skillText.selectionStart, skillText.selectionEnd)
  if (selection.trim())
    return selection
  notice = 'Selecione o texto da Skill antes de validar.'
  renderSkill()
  skillText.focus()
}

panel.addEventListener('toggle', () => {
  if (panel.open)
    void readSkillStatus()
  else
    clearTimeout(timer)
})

validate.addEventListener('click', () => {
  const selection = selectedSkillText()
  if (!selection)
    return
  void runSkillAction('validate', async (current) => {
    const queued = await skill.validateSkill(selection)
    return queued?.ok && queued.value?.state === 'queued' && !current.cancelRequested
      ? skill.startSkill()
      : queued
  })
})

start.addEventListener('click', () => void runSkillAction('start', () => skill.startSkill()))

resume.addEventListener('click', () => {
  const selection = selectedSkillText()
  if (selection)
    void runSkillAction('resume', () => skill.resumeSkill(selection))
})

discard.addEventListener('click', () => void runSkillAction('discard', () => skill.discardSkillReference()))

cancel.addEventListener('click', async () => {
  if (cancelling)
    return
  if (action)
    action.cancelRequested = true
  cancelling = true
  notice = undefined
  renderSkill()
  try {
    const result = await skill.cancelSkill()
    if (!result?.ok)
      notice = messageForProblem(result?.code)
  }
  catch { notice = messageForProblem() }
  finally {
    await refreshAfterAction()
    cancelling = false
    if (!notice && !snapshot?.task)
      notice = states.cancelled
    renderSkill()
    scheduleRead()
  }
})

audit.addEventListener('click', async () => {
  if (auditing)
    return
  auditing = true
  notice = undefined
  renderSkill()
  try {
    const result = await skill.skillAudit()
    if (!result.ok)
      throw new Error('audit-unavailable')
    events.replaceChildren(...result.value.map(({ sequence, state, at, code }) => {
      const row = document.createElement('li')
      row.textContent = `${sequence} · ${new Date(at * 1000).toLocaleString()} · ${t(states[state])}${code ? ` · ${code}` : ''}`
      return row
    }))
  }
  catch { notice = messageForProblem() }
  finally {
    auditing = false
    renderSkill()
  }
})

const contextPanel = document.querySelector('#hub-context-panel')
const contextMember = document.querySelector('#hub-context-member')
const contextLimit = document.querySelector('#hub-context-limit')
const contextRead = document.querySelector('#hub-context-read')
const contextCancel = document.querySelector('#hub-context-cancel')
const contextStatus = document.querySelector('#hub-context-status')
const contextResult = document.querySelector('#hub-context-result')

function clearContextResult() {
  contextResult.value = ''
  contextResult.hidden = true
}

contextCancel.addEventListener('click', () => {
  void skill.cancelSkillContext().catch(() => {})
})
function dismissContext() {
  clearContextResult()
  contextStatus.textContent = ''
  if (contextRead.disabled)
    void skill.cancelSkillContext().catch(() => {})
}
for (const details of [contextPanel, panel]) {
  details.addEventListener('toggle', () => {
    if (!details.open)
      dismissContext()
  })
}

contextRead.addEventListener('click', async () => {
  contextRead.disabled = true
  contextCancel.hidden = false
  clearContextResult()
  contextStatus.textContent = t('Aguardando seleção e leitura…')
  try {
    const response = await skill.readSkillContext(contextMember.value, contextLimit.valueAsNumber)
    if (!contextPanel.open || !panel.open)
      return
    if (!response.ok) {
      const message = response.code === 'cancelled' ? 'Leitura cancelada.'
        : response.code === 'invalid' ? 'Escolha SKILL.md ou uma referência .md ou .txt e confira o limite.'
        : response.code === 'refused' ? 'O Hub recusou o manifesto, o pacote, o arquivo ou o limite escolhido.'
        : 'Não foi possível consultar a CLI local do Hub.'
      contextStatus.textContent = t(message)
      return
    }
    const { path, bytes, text } = response.value
    contextResult.value = text
    contextResult.hidden = false
    const isEnglish = document.documentElement.lang === 'en-US'
    const turnMessages = isEnglish ? {
      selected: 'Use /skill-context followed by your message in this conversation.',
      duplicate: 'This reference is already selected.',
      limit: 'The reference exceeds the remaining turn allowance.',
      'count-limit': 'Eight references are already selected for this turn.',
    } : {
      selected: 'Nesta conversa, use /skill-context seguido da sua mensagem.',
      duplicate: 'Esta referência já foi selecionada.',
      limit: 'A referência excede o saldo de contexto do turno.',
      'count-limit': 'Este turno já tem oito referências selecionadas.',
    }
    const turnMessage = turnMessages[response.turnSelection?.status]
    const balance = response.turnSelection
      ? `${response.turnSelection.remaining} ${isEnglish ? 'bytes left' : 'bytes de saldo'}`
      : ''
    contextStatus.textContent = [t('Arquivo lido') + ' · ' + path + ' · ' + bytes + ' bytes', turnMessage, balance].filter(Boolean).join(' · ')
  }
  catch {
    if (contextPanel.open && panel.open)
      contextStatus.textContent = t('Não foi possível consultar a CLI local do Hub.')
  }
  finally {
    contextRead.disabled = false
    contextCancel.hidden = true
  }
})
