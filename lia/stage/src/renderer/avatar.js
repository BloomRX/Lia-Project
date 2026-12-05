import { maxAvatarBytes } from './avatar-file.js'
import { readSavedAvatar, removeSavedAvatar, saveAvatar } from './avatar-storage.js'
import { t } from './locale.js'

const details = document.querySelector('#avatar')
const picker = document.querySelector('#avatar-file')
const pickerButton = document.querySelector('#avatar-picker')
const save = document.querySelector('#avatar-save')
const forget = document.querySelector('#avatar-forget')
const autoShow = document.querySelector('#avatar-autoshow')
const autoShowKey = 'lia-stage-avatar-autoshow'
let canvas = document.querySelector('#avatar-canvas')
const status = document.querySelector('#avatar-status')
const actions = document.querySelector('#avatar-actions')
const show = document.querySelector('#avatar-show')
const hide = document.querySelector('#avatar-hide')
const monitor = document.querySelector('#avatar-monitor')
const size = document.querySelector('#avatar-scale')
const commands = Array.from(document.querySelectorAll('[data-presence]'))
let view
let selectedAvatar
let presenceOpen = false
let presenceBusy = false
let savedAvatar = false
let checkedStorage = false

function updateActions() {
  const busy = presenceBusy || picker.disabled
  actions.hidden = !selectedAvatar
  pickerButton.disabled = busy
  show.disabled = busy || presenceOpen
  hide.disabled = busy || !presenceOpen
  save.disabled = busy
  forget.disabled = busy || !savedAvatar
  autoShow.disabled = busy || !savedAvatar
  monitor.disabled = busy || !presenceOpen || monitor.options.length === 0
  size.disabled = busy || !presenceOpen || size.options.length === 0
  for (const command of commands)
    command.disabled = busy || !presenceOpen
}

async function preview(bytes) {
  const { createAvatarView } = await import('./avatar-view.js')
  view ??= createAvatarView(canvas)
  await view.load(bytes)
  selectedAvatar = bytes
  canvas.hidden = false
}

async function syncPresence() {
  if (!presenceOpen)
    return true
  try {
    const result = await window.liaStagePresence.replace(new Uint8Array(selectedAvatar))
    if (result === 'closed')
      presenceOpen = false
    return result === 'updated'
  }
  catch {
    return false
  }
}

async function changeSavedAvatar(operation, message) {
  presenceBusy = true
  updateActions()
  try {
    await operation()
    if (message)
      status.textContent = t(message)
  }
  catch {
    status.textContent = t('Não foi possível acessar o avatar salvo.')
  }
  finally {
    presenceBusy = false
    updateActions()
    releaseClosedPreview()
  }
}

save.addEventListener('click', () => void changeSavedAvatar(async () => {
  await saveAvatar(selectedAvatar)
  savedAvatar = true
}, 'Avatar salvo neste perfil.'))
forget.addEventListener('click', () => {
  if (window.confirm(t('Remover o avatar salvo deste perfil?'))) {
    void changeSavedAvatar(async () => {
      await removeSavedAvatar()
      savedAvatar = false
      setAutoShow(false)
    }, 'Avatar removido deste perfil.')
  }
})

function setAutoShow(value) {
  autoShow.checked = value
  try {
    localStorage.setItem(autoShowKey, value ? '1' : '0')
  }
  catch {}
}
autoShow.addEventListener('change', () => setAutoShow(autoShow.checked))

// Abre a Presença sem montar a prévia; ela só é criada se a seção Avatar for aberta.
async function showSavedAvatarOnStart() {
  checkedStorage = true
  presenceBusy = true
  updateActions()
  let failure = 'Não foi possível acessar o avatar salvo.'
  try {
    const bytes = await readSavedAvatar()
    if (!bytes)
      return
    savedAvatar = true
    // Com o avatar já escolhido, uma falha daqui em diante deixa os controles para tentar de novo.
    selectedAvatar = bytes
    failure = 'Não foi possível alterar a presença no desktop.'
    if (!await window.liaStagePresence.open(new Uint8Array(bytes)))
      throw new Error('presence')
    presenceOpen = true
    await refreshMonitors()
    status.textContent = t('Avatar aberto no desktop.')
  }
  catch {
    checkedStorage = savedAvatar
    status.textContent = t(failure)
  }
  finally {
    if (details.open && selectedAvatar && !view)
      await preview(selectedAvatar).catch(() => { status.textContent = t('Não foi possível abrir este avatar. Escolha um arquivo VRM com recursos incorporados.') })
    presenceBusy = false
    updateActions()
    releaseClosedPreview()
  }
}

async function refreshMonitors() {
  const state = await window.liaStagePresence.displays()
  if (!state)
    throw new Error('presence-displays')
  // Toggle buttons carry aria-pressed in the markup; each one is named after its config field.
  for (const toggle of commands.filter(command => command.hasAttribute('aria-pressed')))
    toggle.setAttribute('aria-pressed', String(state[toggle.dataset.presence]))
  const options = [
    new Option(t('Monitor atual'), 'current'),
    new Option(t('Todos os monitores'), 'all'),
    ...state.displays.map(({ id, workArea }, index) => new Option(
      `${t('Monitor')} ${index + 1} · ${workArea.width} × ${workArea.height}`,
      String(id),
    )),
  ]
  monitor.replaceChildren(...options)
  monitor.value = state.allMonitors ? 'all' : String(state.monitorId ?? 'current')
  if (!monitor.value)
    monitor.value = 'current'
  // A saved size outside the offered steps stays listed, so the control never shows a wrong value.
  const scales = [...new Set([0.75, 1, 1.25, 1.5, state.scale])].sort((a, b) => a - b)
  size.replaceChildren(...scales.map(value => new Option(`${Math.round(value * 100)}%`, String(value))))
  size.value = String(state.scale)
}

async function operate(operation) {
  presenceBusy = true
  updateActions()
  try {
    await operation()
  }
  catch {
    status.textContent = t('Não foi possível alterar a presença no desktop.')
  }
  finally {
    presenceBusy = false
    updateActions()
  }
}

show.addEventListener('click', () => void operate(async () => {
  if (!await window.liaStagePresence.open(new Uint8Array(selectedAvatar)))
    throw new Error('presence')
  presenceOpen = true
  await refreshMonitors()
  status.textContent = t('Avatar aberto no desktop.')
}))
hide.addEventListener('click', () => void operate(async () => {
  await window.liaStagePresence.close()
  presenceOpen = false
  status.textContent = t('Avatar oculto.')
}))
const unsubscribePresenceClosed = window.liaStagePresence.onClosed(() => {
  if (presenceOpen) {
    presenceOpen = false
    status.textContent = t('Avatar oculto.')
    updateActions()
  }
})
window.addEventListener('pagehide', unsubscribePresenceClosed, { once: true })
for (const command of commands) {
  command.addEventListener('click', () => void operate(async () => {
    if (!await window.liaStagePresence.command(command.dataset.presence))
      throw new Error('presence')
    if (command.hasAttribute('aria-pressed'))
      await refreshMonitors()
    status.textContent = t('Presença atualizada.')
  }))
}
monitor.addEventListener('change', () => void operate(async () => {
  const selection = monitor.value === 'current' ? null : monitor.value === 'all' ? 'all' : Number(monitor.value)
  const changed = await window.liaStagePresence.command({ monitor: selection })
  await refreshMonitors()
  if (!changed)
    throw new Error('presence-displays')
  status.textContent = t('Presença atualizada.')
}))
size.addEventListener('change', () => void operate(async () => {
  const changed = await window.liaStagePresence.command({ scale: Number(size.value) })
  await refreshMonitors()
  if (!changed)
    throw new Error('presence-scale')
  status.textContent = t('Presença atualizada.')
}))
window.addEventListener('focus', () => {
  if (presenceOpen && !presenceBusy)
    void refreshMonitors().catch(() => {})
})

function releaseClosedPreview() {
  if (!details.open && !picker.disabled && view) {
    view.dispose()
    view = undefined
    const replacement = canvas.cloneNode()
    replacement.hidden = true
    canvas.replaceWith(replacement)
    canvas = replacement
    status.textContent = ''
  }
}

pickerButton.addEventListener('click', () => picker.click())
picker.addEventListener('change', async () => {
  const file = picker.files[0]
  if (!file || presenceBusy || picker.disabled)
    return
  if (file.size > maxAvatarBytes) {
    status.textContent = t('Escolha um arquivo VRM de até 64 MB.')
    picker.value = ''
    return
  }
  picker.disabled = true
  updateActions()
  status.textContent = t('Carregando avatar…')
  try {
    const bytes = await file.arrayBuffer()
    if (/\.zip$/i.test(file.name)) {
      const extracted = await window.liaStagePresence.readPackagedAvatar(new Uint8Array(bytes))
      if (extracted === 'live2d-unavailable') {
        status.textContent = t('Este cartão usa Live2D. O Stage atual aceita avatares VRM.')
        return
      }
      if (!extracted)
        throw new Error('avatar-package')
      await preview(extracted.buffer)
    }
    else {
      await preview(bytes)
    }
    const synced = await syncPresence()
    status.textContent = t(synced ? 'Avatar carregado.' : 'Não foi possível alterar a presença no desktop.')
  }
  catch {
    status.textContent = t('Não foi possível abrir este avatar. Escolha um arquivo VRM com recursos incorporados.')
  }
  finally {
    picker.value = ''
    picker.disabled = false
    updateActions()
    releaseClosedPreview()
  }
})

details.addEventListener('toggle', () => {
  releaseClosedPreview()
  if (details.open && selectedAvatar && !view && !presenceBusy && !picker.disabled) {
    void changeSavedAvatar(() => preview(selectedAvatar), 'Avatar carregado.')
    return
  }
  if (details.open && !checkedStorage) {
    checkedStorage = true
    void changeSavedAvatar(async () => {
      const bytes = await readSavedAvatar()
      if (bytes) {
        savedAvatar = true
        await preview(bytes)
        status.textContent = t('Avatar carregado.')
      }
    }, '')
  }
})
window.addEventListener('pagehide', () => view?.dispose(), { once: true })

try {
  autoShow.checked = localStorage.getItem(autoShowKey) === '1'
}
catch {}
if (autoShow.checked)
  void showSavedAvatarOnStart()
