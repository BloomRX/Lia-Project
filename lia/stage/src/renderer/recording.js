import { t } from './locale.js'
import { createSpeechEnd } from './speech-end.ts'

const record = document.querySelector('#record')
const cancel = document.querySelector('#record-cancel')
const status = document.querySelector('#record-status')
const draft = document.querySelector('#message')
const microphone = document.querySelector('#microphone')
const microphoneStatus = document.querySelector('#microphone-status')
const autoStop = document.querySelector('#record-auto-stop')
const autoStopKey = 'lia.recording.auto-stop'
const microphoneKey = 'lia.recording.microphone'
const noSpeechHintMs = 5_000
const mimeType = 'audio/webm;codecs=opus'
let current
let listing = 0
let preferredMicrophone = ''

// O identificador opaco do Chromium só é útil neste perfil. Guarde apenas a escolha explícita.
try {
  preferredMicrophone = localStorage.getItem(microphoneKey) ?? ''
}
catch {}
if (preferredMicrophone) {
  microphone.add(new Option(t('Microfone escolhido'), preferredMicrophone))
  microphone.value = preferredMicrophone
}

async function refreshMicrophones(activeTrack) {
  const version = ++listing
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    if (version !== listing)
      return
    const inputs = devices.filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications')
    // Chromium may hide the device list even while the selected track is available.
    const activeId = activeTrack?.getSettings().deviceId
    if (activeId && !['default', 'communications'].includes(activeId) && !inputs.some(device => device.deviceId === activeId))
      inputs.push({ deviceId: activeId, label: activeTrack.label })
    const choices = [
      new Option(t('Microfone padrão'), ''),
      ...inputs.map((device, index) => new Option(device.label || `${t('Microfone')} ${index + 1}`, device.deviceId)),
    ]
    const missing = preferredMicrophone && !choices.some(option => option.value === preferredMicrophone)
    if (missing)
      choices.push(new Option(t('Microfone escolhido'), preferredMicrophone))
    microphone.replaceChildren(...choices)
    microphone.value = preferredMicrophone
    microphoneStatus.textContent = missing && inputs.length > 0
      ? t('O microfone escolhido não está na lista. Conecte-o ou selecione outro.')
      : ''
  }
  catch {
    if (version === listing)
      microphoneStatus.textContent = t('Não foi possível listar os microfones.')
  }
}

void refreshMicrophones()
navigator.mediaDevices?.addEventListener('devicechange', () => void refreshMicrophones())
microphone.addEventListener('change', () => {
  preferredMicrophone = microphone.value
  microphoneStatus.textContent = ''
  try {
    if (preferredMicrophone)
      localStorage.setItem(microphoneKey, preferredMicrophone)
    else
      localStorage.removeItem(microphoneKey)
  }
  catch {}
})

try {
  autoStop.checked = localStorage.getItem(autoStopKey) === '1'
}
catch {}
autoStop.addEventListener('change', () => {
  try {
    localStorage.setItem(autoStopKey, autoStop.checked ? '1' : '0')
  }
  catch {}
})

// Só mede o volume do microfone já aberto; nada é tocado, guardado ou enviado.
function watchSpeech(stream, onReading) {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 4096
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const speech = createSpeechEnd()
  const started = performance.now()
  let last = started
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples)
    const now = performance.now()
    const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
    onReading(speech(level, now - last), now - started)
    last = now
  }, 100)
  void context.resume().catch(() => {})
  return () => {
    clearInterval(timer)
    void context.close().catch(() => {})
  }
}

function release(job) {
  clearTimeout(job.timer)
  job.stopListening?.()
  job.stopListening = undefined
  job.stream?.getTracks().forEach(track => track.stop())
}

async function finish(job, message, cancelMicrophone = false, focusDraft = false) {
  release(job)
  if (current !== job || job.finishing)
    return
  job.finishing = true
  if (cancelMicrophone && job.microphoneRequested) {
    record.disabled = true
    cancel.disabled = true
    status.textContent = t('Encerrando a gravação…')
    await window.liaStageChat.cancelTranscription().catch(() => {})
  }
  current = undefined
  record.textContent = t('Gravar mensagem')
  record.disabled = false
  cancel.disabled = true
  microphone.disabled = false
  autoStop.disabled = false
  status.textContent = message
  record.dispatchEvent(new CustomEvent('lia:recording-audio-hold', { detail: false }))
  record.dispatchEvent(new CustomEvent('lia:recording-session', { detail: false }))
  if (focusDraft)
    draft.focus()
}

function discard(focusDraft = false) {
  const job = current
  if (!job || job.finishing)
    return
  if (job.recorder?.state === 'recording')
    job.recorder.stop()
  void finish(job, t('Gravação cancelada.'), true, focusDraft)
}

record.addEventListener('click', async () => {
  if (current?.recorder?.state === 'recording') {
    record.disabled = true
    current.recorder.stop()
    return
  }
  if (current || !record.dispatchEvent(new Event('lia:request-recording', { cancelable: true })))
    return
  const job = { chunks: [], size: 0 }
  current = job
  record.disabled = true
  cancel.disabled = false
  microphone.disabled = true
  autoStop.disabled = true
  record.dispatchEvent(new CustomEvent('lia:recording-session', { detail: true }))
  const deviceId = microphone.value
  status.textContent = t('Aguardando acesso ao microfone…')

  try {
    if (!MediaRecorder.isTypeSupported(mimeType))
      throw new Error('Microphone unavailable')
    job.microphoneRequested = true
    if (!await window.liaStageChat.armMicrophone()) {
      job.microphoneRequested = false
      throw new Error('Microphone unavailable')
    }
    if (current !== job || job.finishing)
      return
    record.dispatchEvent(new CustomEvent('lia:recording-audio-hold', { detail: true }))
    job.stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true })
    if (current !== job || job.finishing) {
      release(job)
      return
    }
    void refreshMicrophones(job.stream.getAudioTracks()[0])
    const recorder = new MediaRecorder(job.stream, { mimeType })
    job.recorder = recorder
    recorder.addEventListener('dataavailable', ({ data }) => {
      if (current !== job || job.finishing)
        return
      job.size += data.size
      if (job.size <= 24 * 1024 * 1024)
        job.chunks.push(data)
      else
        discard()
    })
    recorder.addEventListener('error', () => finish(job, t('Não foi possível gravar a mensagem.'), true))
    recorder.addEventListener('stop', async () => {
      release(job)
      if (current !== job || job.finishing)
        return
      record.disabled = true
      status.textContent = t('Transcrevendo a gravação…')
      try {
        const bytes = new Uint8Array(await new Blob(job.chunks).arrayBuffer())
        if (current !== job || job.finishing)
          return
        const result = await window.liaStageChat.transcribe(bytes, mimeType)
        if (current !== job || job.finishing)
          return
        if (!result.ok || !result.text.trim()) {
          finish(job, result.code === 'cancelled'
            ? t('Transcrição cancelada.')
            : t('Não foi possível transcrever. Confira a configuração de transcrição.'), true)
          return
        }
        const text = [draft.value.trim(), result.text.trim()].filter(Boolean).join(' ')
        if (text.length > draft.maxLength) {
          finish(job, t('A transcrição excede o limite da mensagem.'))
          return
        }
        draft.value = text
        draft.dispatchEvent(new Event('input'))
        finish(job, t('Transcrição inserida. Revise antes de enviar.'), false, true)
      }
      catch {
        finish(job, t('Não foi possível transcrever a gravação.'), true)
      }
    }, { once: true })
    recorder.start(500)
    job.timer = setTimeout(() => {
      if (recorder.state === 'recording')
        recorder.stop()
    }, 60_000)
    record.textContent = t('Parar e transcrever')
    record.disabled = false
    const stopsAlone = autoStop.checked
    const recording = stopsAlone ? t('Gravando… paro sozinho quando você terminar de falar.') : t('Gravando…')
    status.textContent = recording
    try {
      job.stopListening = watchSpeech(job.stream, (state, elapsedMs) => {
        if (recorder.state !== 'recording')
          return
        if (stopsAlone && state === 'ended') {
          record.disabled = true
          recorder.stop()
          return
        }
        const text = state === 'silent' && elapsedMs >= noSpeechHintMs
          ? t('Ainda não ouvi sua voz. Confira o microfone escolhido.')
          : recording
        // A região é anunciada por leitores de tela: só muda quando o aviso muda.
        if (status.textContent !== text)
          status.textContent = text
      })
    }
    catch {
      if (stopsAlone)
        status.textContent = t('Gravando… não consegui acompanhar o silêncio; pare pelo botão.')
    }
  }
  catch (error) {
    const key = error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError'
      ? 'O microfone solicitado não está disponível.'
      : 'Não foi possível acessar o microfone.'
    finish(job, t(key), true)
  }
})

cancel.addEventListener('click', () => discard(true))
window.addEventListener('pagehide', () => discard())
