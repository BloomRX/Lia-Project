import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32', 'O ensaio usa Kokoro local no Electron Windows.')
const handoff = process.argv[2] === '--recording-handoff'
const threePartFixture = /^--expect-parts=[23]$/.test(process.argv[2] ?? '')
const expectedParts = threePartFixture ? Number(process.argv[2].at(-1)) : 2
assert.equal(process.argv.length, handoff || threePartFixture ? 3 : 2, 'Argumento desconhecido.')
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-first-speech-'))
console.log('Evidências em ' + root)
const opening = 'A reunião continua na terça-feira.'
const rest = 'Leve as coordenadas do farol e a versão revisada do mapa. Antes de sair, confirme se a pasta do projeto contém as duas imagens de referência.'
const answer = threePartFixture
  ? 'A revisão do projeto continua na terça-feira, depois do almoço. Leve as coordenadas do farol. Confirme também se a pasta tem as duas imagens aprovadas. Na chegada, compare os arquivos com a versão revisada e guarde todas as anotações.'
  : opening + ' ' + rest
const modelId = 'speech-timing-fixture'
const providerId = 'local-chat'
const transcriptionProvider = 'app-local-audio-transcription'
const transcript = 'Transcrição sintética em loopback.'
let uploads = 0
let onHeldUpload
const report = { result: 'FAIL', chat: 'HTTP sintético em loopback', voice: 'Kokoro CPU, Dora', attempts: [], exitCodes: [], rendererErrors: 0 }
const server = createServer((request, response) => {
  if (request.url === '/v1/audio/transcriptions') {
    let bytes = 0
    request.on('data', (chunk) => { bytes += chunk.length })
    request.once('end', () => {
      if (!handoff || !bytes || request.headers.authorization !== undefined) {
        response.writeHead(400).end()
        return
      }
      uploads++
      if (onHeldUpload) {
        onHeldUpload()
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text: transcript }))
    })
    return
  }
  request.resume()
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ choices: [{ message: { content: answer } }] }))
})
let app
let page
let mode = 'provisionamento'

async function launch() {
  app = await _electron.launch({
    executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: ['--mute-audio', ...(handoff ? ['--use-fake-device-for-media-stream'] : []), join(stage, 'out', 'main', 'index.js')],
    env: { ...process.env, LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'profile') },
  })
  report.electron = await app.evaluate(() => process.versions.electron)
  page = await app.firstWindow()
  page.on('pageerror', () => { report.rendererErrors++ })
  page.setDefaultTimeout(10_000)
  await page.getByLabel('Mensagem', { exact: true }).fill('O que combinamos?')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.getByText('Lia: ' + answer, { exact: true }).waitFor()
}

async function close() {
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(20_000) })
  await app.close()
  const [code, signal] = await exited
  report.exitCodes.push(code)
  assert.deepEqual([code, signal], [0, null])
  app = undefined
}

async function verifyRecordingHandoff() {
  mode = 'gravação durante reprodução'
  await launch()
  await page.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const audio = document.querySelector('#voice audio')
    window.qaRecording = { reads: [], tracks: [], playStarts: 0, chunks: 0 }
    const start = MediaRecorder.prototype.start
    MediaRecorder.prototype.start = function (...args) {
      window.qaRecording.chunks = 0
      this.addEventListener('dataavailable', ({ data }) => {
        if (data.size)
          window.qaRecording.chunks++
      })
      return start.apply(this, args)
    }
    audio.addEventListener('playing', () => { window.qaRecording.playStarts++ })
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.qaRecording.reads.push({ paused: audio.paused, hidden: audio.hidden, hasSource: audio.hasAttribute('src') })
      if (window.qaRecording.deny)
        throw new DOMException('Negado pelo ensaio.', 'NotAllowedError')
      const stream = await original(constraints)
      window.qaRecording.tracks.push(...stream.getAudioTracks())
      return stream
    }
  })
  const listen = page.getByRole('button', { name: 'Ouvir resposta', exact: true })
  const record = page.getByRole('button', { name: 'Gravar mensagem', exact: true })
  const cancel = page.getByRole('button', { name: 'Cancelar gravação', exact: true })
  const draft = page.getByLabel('Mensagem', { exact: true })
  const audio = page.locator('#voice audio')
  await draft.fill('Meu rascunho.')
  await listen.click()
  await page.waitForFunction(() => window.qaRecording.playStarts === 1, undefined, { timeout: 90_000 })
  await record.click()
  await page.getByText('Gravando…', { exact: true }).waitFor()
  const captureEntry = await page.evaluate(() => window.qaRecording.reads[0])
  report.captureEntry = captureEntry
  assert.deepEqual(captureEntry, { paused: true, hidden: true, hasSource: false })
  assert.equal(await listen.isDisabled(), true)
  await app.evaluate(() => {
    globalThis.qaClock = Date.now
    Date.now = () => globalThis.qaClock() + 16_000
  })
  try {
    assert.deepEqual(await page.evaluate(() => window.liaStageChat.speak(true)), { ok: false, code: 'unavailable' })
  }
  finally {
    await app.evaluate(() => { Date.now = globalThis.qaClock })
  }
  assert.equal(await page.evaluate(() => window.qaRecording.playStarts), 1)
  assert.equal(uploads, 0)
  await page.locator('#record-status').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'gravar-interrompe-a-fala.png') })
  await page.waitForFunction(() => window.qaRecording.chunks > 0)
  await page.getByRole('button', { name: 'Parar e transcrever', exact: true }).click()
  await page.getByText('Transcrição inserida. Revise antes de enviar.', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), 'Meu rascunho. ' + transcript)
  assert.equal(await listen.isEnabled(), true)
  assert.equal(await audio.isHidden(), true)
  assert.equal(await page.evaluate(() => window.qaRecording.playStarts), 1)
  assert.equal(uploads, 1)
  report.speechInterruptedBeforeMicrophone = true
  report.transcriptAppendedAndSpeechUnlocked = true

  mode = 'gravação durante síntese pendente'
  await listen.click()
  await page.getByText('Preparando a resposta em áudio…', { exact: true }).waitFor()
  await record.click()
  await page.getByText('Gravando…', { exact: true }).waitFor()
  assert.equal(await listen.isDisabled(), true)
  await cancel.click()
  await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
  assert.equal(await listen.isEnabled(), true)
  assert.equal(await audio.isHidden(), true)
  assert.equal(await draft.inputValue(), 'Meu rascunho. ' + transcript)
  assert.equal(uploads, 1)
  assert.deepEqual(await page.evaluate(() => window.qaRecording.tracks.map(track => track.readyState)), ['ended', 'ended'])
  assert.equal(await page.evaluate(() => window.qaRecording.playStarts), 1)
  await page.getByText('Lia: ' + answer, { exact: true }).waitFor()
  report.pendingSpeechDiscardedAndTracksReleased = true

  mode = 'microfone indisponível'
  await page.evaluate(() => { window.qaRecording.deny = true })
  await record.click()
  await page.getByText('Não foi possível acessar o microfone.', { exact: true }).waitFor()
  assert.equal(await listen.isEnabled(), true)
  assert.equal(await audio.isHidden(), true)
  assert.equal(uploads, 1)
  await page.evaluate(() => { window.qaRecording.deny = false })
  const requestReceived = Promise.withResolvers()
  onHeldUpload = requestReceived.resolve
  await record.click()
  await page.getByText('Gravando…', { exact: true }).waitFor()
  report.deniedDeviceReleasedHandoff = true

  mode = 'cancelamento durante transcrição'
  await page.waitForFunction(() => window.qaRecording.chunks > 0)
  await page.getByRole('button', { name: 'Parar e transcrever', exact: true }).click()
  let uploadTimer
  try {
    await Promise.race([requestReceived.promise, new Promise((_, reject) => {
      uploadTimer = setTimeout(() => reject(new Error('O STT não recebeu a gravação do ensaio.')), 10_000)
    })])
  }
  finally { clearTimeout(uploadTimer) }
  await cancel.click()
  await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
  assert.equal(uploads, 2)
  assert.equal(await draft.inputValue(), 'Meu rascunho. ' + transcript)
  await record.click()
  await page.getByText('Gravando…', { exact: true }).waitFor()
  await cancel.click()
  await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
  report.cancelledTranscriptionAllowsImmediateRearm = true

  mode = 'expiração de uma reserva sem captura'
  assert.equal(await page.evaluate(() => window.liaStageChat.armMicrophone()), true)
  assert.equal(await page.evaluate(() => window.liaStageChat.armMicrophone()), false)
  await app.evaluate(() => { Date.now = () => globalThis.qaClock() + 16_000 })
  try {
    assert.equal(await page.evaluate(() => window.liaStageChat.armMicrophone()), true)
    await page.evaluate(() => window.liaStageChat.cancelTranscription())
  }
  finally {
    await app.evaluate(() => { Date.now = globalThis.qaClock })
  }
  report.unusedMicrophoneGrantExpires = true
  await close()
}

async function verifySpeechTiming() {
  mode = 'síntese integral'
  await launch()
  const complete = await page.evaluate(async () => {
    const start = performance.now()
    const result = await window.liaStageChat.speak()
    if (!result.ok || result.continuation)
      throw new Error('A síntese integral não produziu um WAV único.')
    const audio = document.querySelector('#voice audio')
    const url = URL.createObjectURL(new Blob([result.audio], { type: 'audio/wav' }))
    try {
      audio.src = url
      await audio.play()
      return { firstMs: Math.round(performance.now() - start), duration: audio.duration }
    }
    finally {
      audio.pause()
      audio.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  })
  report.attempts.push({ mode, ...complete })
  await close()

  mode = 'síntese em ' + expectedParts + ' partes'
  await launch()
  await page.evaluate(() => {
    const button = document.querySelector('#speak')
    const audio = document.querySelector('#voice audio')
    window.qaSpeech = { marks: [] }
    button.addEventListener('click', () => { window.qaSpeech.started = performance.now() }, { capture: true, once: true })
    audio.addEventListener('ended', () => {
      const { marks, started } = window.qaSpeech
      marks.at(-1).endedMs = Math.round(performance.now() - started)
    })
    audio.addEventListener('playing', () => {
      const { started, marks } = window.qaSpeech
      marks.push({ src: audio.currentSrc, startedMs: Math.round(performance.now() - started), duration: audio.duration })
    })
  })
  const listen = page.getByRole('button', { name: 'Ouvir resposta', exact: true })
  await listen.click()
  await page.waitForFunction(count => window.qaSpeech.marks[count - 1]?.endedMs !== undefined, expectedParts, { timeout: 90_000 })
  const marks = await page.evaluate(() => window.qaSpeech.marks)
  assert.equal(marks.length, expectedParts)
  assert.equal(new Set(marks.map(mark => mark.src)).size, expectedParts)
  assert.equal(await listen.isEnabled(), true)
  const parts = marks.map(({ startedMs, endedMs, duration }) => ({ startedMs, endedMs, duration }))
  const [first] = parts
  const gapsMs = parts.slice(1).map((part, index) => part.startedMs - parts[index].endedMs)
  assert.ok(parts.every(part => part.duration > 0))
  assert.ok(Math.abs(parts.reduce((total, part) => total + part.duration, 0) - complete.duration) < 1)
  assert.ok(gapsMs.every(gap => gap >= 0))
  await page.getByText('Lia: ' + answer, { exact: true }).waitFor()
  await page.locator('#voice').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'leitura-progressiva.png') })
  report.attempts.push({ mode, firstMs: first.startedMs, parts, gapsMs })

  mode = 'parada durante reprodução'
  const stop = page.getByRole('button', { name: 'Parar áudio', exact: true })
  await listen.click()
  await page.waitForFunction(count => window.qaSpeech.marks.length === count, expectedParts + 1, { timeout: 90_000 })
  await stop.click()
  assert.equal(await page.locator('#voice audio').isHidden(), true)

  mode = 'reprodução logo após parar'
  await listen.click()
  await page.waitForFunction(count => window.qaSpeech.marks.length === count, expectedParts + 2, { timeout: 90_000 })
  report.replayAfterStop = true
  await stop.click()

  mode = 'cancelamento da primeira parte'
  await listen.click()
  await page.getByText('Preparando a resposta em áudio…', { exact: true }).waitFor()
  await stop.click()
  await page.getByText('Áudio interrompido.', { exact: true }).waitFor()
  assert.equal(await page.locator('#voice audio').isHidden(), true)
  report.stopAndCancel = true
  await close()
  assert.ok(first.startedMs < complete.firstMs, 'Não houve ganho no início da fala neste ensaio.')
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  await Promise.all([
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      provider: { chat: { preferred: { providerId, modelId } } },
      setup: { completed: true },
      voice: {
        enabled: true, autoPlay: false, tts: { preferred: { providerId: 'kokoro', voiceId: 'pf_dora' } },
        ...(handoff ? { stt: { preferred: { providerId: transcriptionProvider, modelId: 'transcription-fixture' } } } : {}),
      },
    })),
    writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1, revision: 1,
      records: [{
        id: providerId, providerId, definitionId: providerId, type: 'http', protocol: 'chat-completions',
        baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        modelIds: [modelId], adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: providerId, key: 'apiKey' },
      }, ...(handoff ? [{
        id: transcriptionProvider, providerId: transcriptionProvider, definitionId: transcriptionProvider,
        type: 'http', protocol: 'audio-transcription', baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        modelIds: ['transcription-fixture'], adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: transcriptionProvider, key: 'apiKey' },
      }] : [])],
      tombstones: [], migration: { version: 1, imported: [] },
    })),
  ])

  if (handoff)
    await verifyRecordingHandoff()
  else
    await verifySpeechTiming()
  assert.equal(report.rendererErrors, 0)
  report.result = 'PASS'
}
catch (error) {
  report.failurePhase = mode
  report.voiceStatus = await page?.locator('#voice-status').textContent({ timeout: 1000 }).catch(() => undefined)
  report.recordStatus = await page?.locator('#record-status').textContent({ timeout: 1000 }).catch(() => undefined)
  throw error
}
finally {
  await app?.close().catch(() => {})
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(report.result + ' · ' + root)
}
