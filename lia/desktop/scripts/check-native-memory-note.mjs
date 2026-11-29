import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32', 'O gate usa o Electron no Windows.')
const { values } = parseArgs({ options: {
  'installed-stage': { type: 'string' },
  'local-port': { type: 'string' },
  'local-model': { type: 'string' },
  'voice-input': { type: 'string' },
  'stt-port': { type: 'string' },
} })
const localPort = Number(values['local-port'] ?? 0)
const localModel = values['local-model']
assert.ok((values['local-port'] === undefined && localModel === undefined)
  || (Number.isInteger(localPort) && localPort > 0 && localPort <= 65_535
    && typeof localModel === 'string' && /^[a-z0-9_.:-]{1,128}$/i.test(localModel)),
'Informe a porta e o identificador do modelo local em conjunto.')
const sttPort = Number(values['stt-port'] ?? 0)
const voiceInput = values['voice-input'] === undefined ? undefined : await realpath(values['voice-input'])
assert.ok((!voiceInput && values['stt-port'] === undefined)
  || (voiceInput && localPort && Number.isInteger(sttPort) && sttPort > 0 && sttPort <= 65_535 && sttPort !== localPort),
'Informe o WAV de teste e uma porta de transcrição local separada, com modelo de chat local.')
const sttProvider = 'app-local-audio-transcription'
const sttModel = 'ggml-tiny'
const voiceConfig = voiceInput
  ? { enabled: true, autoPlay: false, stt: { preferred: { providerId: sttProvider, modelId: sttModel } },
      tts: { preferred: { providerId: 'kokoro', voiceId: 'pf_dora' } } }
  : localPort ? { enabled: false }
    : { enabled: true, autoPlay: true, tts: { preferred: { providerId: 'openai-audio-speech', voiceId: 'alloy' } } }
let installed
if (values['installed-stage'] !== undefined) {
  assert.ok(isAbsolute(values['installed-stage']), 'Informe o caminho absoluto do Stage instalado.')
  const executable = await realpath(values['installed-stage'])
  assert.equal(basename(executable).toLowerCase(), 'liastage.exe')
  const archive = await realpath(join(dirname(executable), 'resources', 'app.asar'))
  const asarSha256 = createHash('sha256').update(await readFile(archive)).digest('hex')
  installed = { executable, archive, asarSha256, verifiedLaunches: 0 }
}
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-memory-note-'))
console.log('Evidências em ' + root)
const requests = []
const server = localPort ? undefined : createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request)
    chunks.push(chunk)
  requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ choices: [{ message: { content: reply(requests.length) } }] }))
})

const note = 'A calibração da antena usa a faixa violeta.'
const initialQuestion = 'Podemos continuar?'
const localVoiceNotice = 'Para ouvir uma resposta que usa uma nota, selecione uma voz local.'
const longAnswer = 'Resposta longa da fixture. '.repeat(22).trim()
const reviewedNote = 'Levar as coordenadas do farol para a próxima reunião.'
const reply = index => index === 3 ? longAnswer : 'Resposta sintética ' + index + (index === 1 ? '. ' + note : '')
const report = {
  result: 'FAIL',
  service: localPort ? 'API de chat local fornecida pelo operador' : 'HTTP sintético em loopback',
  model: localModel ?? 'memory-note-gate',
  installed,
  audio: voiceInput ? { input: 'WAV sintético no microfone virtual', stt: sttModel, output: 'Kokoro com reprodução silenciada' } : undefined,
  checks: {},
  rendererErrors: 0,
  exitCodes: [],
}
let app
let phase = 'provisionamento'
let stagePage

async function openStage() {
  const profile = join(root, 'profile')
  const env = { ...process.env, LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: profile }
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'LIA_MANAGED', 'LIA_RUNTIME_STATE_DIR'])
    delete env[key]
  app = await _electron.launch({
    executablePath: installed?.executable ?? join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [
      ...(voiceInput ? ['--mute-audio', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + voiceInput + '%noloop'] : []),
      ...(installed ? [] : [join(stage, 'out', 'main', 'index.js')]),
    ],
    cwd: installed ? root : undefined,
    env,
  })
  const page = await app.firstWindow()
  stagePage = page
  page.setDefaultTimeout(10_000)
  page.on('pageerror', () => { report.rendererErrors++ })
  const runtime = await app.evaluate(({ app }) => ({
    electron: process.versions.electron, packaged: app.isPackaged, archive: app.getAppPath(),
    executable: process.execPath, userData: app.getPath('userData'),
  }))
  report.electron = runtime.electron
  assert.equal(runtime.packaged, Boolean(installed))
  assert.equal(await realpath(runtime.userData), await realpath(profile))
  if (installed) {
    assert.equal(await realpath(runtime.executable), installed.executable)
    const archive = await realpath(runtime.archive)
    assert.equal(archive, installed.archive)
    assert.equal(createHash('sha256').update(await readFile(archive)).digest('hex'), installed.asarSha256)
    installed.verifiedLaunches++
  }
  return page
}
async function closeStage() {
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(20_000) })
  await app.close()
  const exit = await exited
  report.exitCodes.push(exit[0])
  assert.deepEqual(exit, [0, null])
  app = undefined
}
async function openPanel(page, section, panel) {
  if (!(await page.locator(panel).isVisible()))
    await page.getByText(section, { exact: true }).click()
}
async function createProject(page, name) {
  await openPanel(page, 'Histórico da conversa', '#conversation')
  await page.getByLabel('Nome do novo projeto', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Criar projeto com conversa', exact: true }).click()
  await page.waitForFunction(expected => document.querySelector('#conversation').selectedOptions[0]?.textContent.startsWith(expected), name)
}
async function selectNote(page, text = note) {
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByRole('button', { name: 'Usar no próximo envio', exact: true }).click()
  await page.getByText('Nota para o próximo envio com IA local · ' + text, { exact: true }).waitFor()
}
async function sendMessage(page, text) {
  await page.getByLabel('Mensagem', { exact: true }).fill(text)
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
}
async function submit(page, text, index) {
  await sendMessage(page, text)
  await page.getByText('Lia: ' + reply(index), { exact: true }).waitFor()
}

async function observeAudio(page) {
  await page.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const player = document.querySelector('#voice audio')
    const observed = { captures: [], playing: 0, ended: 0 }
    const tracks = []
    player.addEventListener('playing', () => { observed.playing++ })
    player.addEventListener('ended', () => { observed.ended++ })
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      observed.captures.push({
        paused: player.paused,
        hidden: player.hidden,
        hasSource: player.hasAttribute('src'),
        playbackEnded: observed.ended,
      })
      const stream = await original(constraints)
      tracks.push(...stream.getAudioTracks())
      return stream
    }
    window.qaAudio = () => ({ ...observed, tracks: tracks.map(track => track.readyState) })
  })
}

async function recordQuestion(page) {
  const draft = page.getByLabel('Mensagem', { exact: true })
  await draft.press('Control+Shift+M')
  await page.getByText('Gravando…', { exact: true }).waitFor()
  // Chromium plays the PCM fixture into the microphone in real time.
  await delay(4_000)
  const start = performance.now()
  await draft.press('Control+Shift+M')
  await page.getByText('Transcrição inserida. Revise antes de enviar.', { exact: true }).waitFor({ timeout: 30_000 })
  report.audio.transcriptionMs = Math.round(performance.now() - start)
  assert.equal(await draft.evaluate(element => element === document.activeElement), true)
  const transcript = await draft.inputValue()
  const reviewed = 'Qual palavra escolhemos para identificar o projeto Neblina? Copie exatamente o identificador da nota e responda apenas com esse valor.'
  report.audio.transcript = transcript
  assert.match(transcript.normalize('NFC').replace(/\s/g, ''), /^qual[ao]?palavraescolhemosparaidentificaroprojetoneblina[?!.]?$/i)
  assert.deepEqual(await page.evaluate(() => window.qaAudio().tracks), ['ended'])
  await draft.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'transcricao-memoria.png') })
  if (transcript !== reviewed)
    await draft.fill(reviewed)
  report.audio.reviewedTranscript = reviewed
  report.audio.transcriptEdited = transcript !== reviewed
  report.checks.localTranscriptionInsertedDraftAndReleasedTrack = true
}

async function playMemoryReply(page) {
  const audio = page.locator('#voice audio')
  const start = performance.now()
  await page.getByRole('button', { name: 'Ouvir resposta', exact: true }).click()
  await audio.waitFor({ timeout: 90_000 })
  await page.waitForFunction(() => {
    const player = document.querySelector('#voice audio')
    return !player.paused && player.currentTime > 0
  })
  report.audio.playbackStartedMs = Math.round(performance.now() - start)
  const playback = await audio.evaluate(async (element) => {
    const result = await fetch(element.currentSrc)
    const bytes = await result.arrayBuffer()
    const context = new OfflineAudioContext(1, 1, 24_000)
    const decoded = await context.decodeAudioData(bytes.slice(0))
    return {
      wav: Array.from(new Uint8Array(bytes)),
      seconds: decoded.duration,
      channels: decoded.numberOfChannels,
      peak: decoded.getChannelData(0).reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0),
    }
  })
  const wav = Buffer.from(playback.wav)
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  assert.ok(playback.peak > 0.001 && playback.seconds > 0, 'A resposta não gerou áudio utilizável.')
  await writeFile(join(root, 'resposta-kokoro.wav'), wav, { flag: 'wx' })
  Object.assign(report.audio, { seconds: playback.seconds, channels: playback.channels, peak: playback.peak,
    wavSha256: createHash('sha256').update(wav).digest('hex') })
  report.checks.memoryReplySynthesizedLocallyAndPlayed = true
}

async function verifyRecordingHandoff(page) {
  const audio = page.locator('#voice audio')
  const listen = page.getByRole('button', { name: 'Ouvir resposta', exact: true })
  const draft = page.getByLabel('Mensagem', { exact: true })
  const draftText = 'Para confirmar que continuamos, responda só com a palavra SEGUIMOS.'
  await draft.fill(draftText)
  assert.equal(await audio.evaluate(player => !player.paused && !player.ended), true)
  const before = await page.evaluate(() => window.qaAudio())
  assert.ok(before.playing > 0)
  await draft.press('Control+Shift+M')
  await page.getByText('Gravando…', { exact: true }).waitFor()
  const capture = await page.evaluate(() => window.qaAudio().captures.at(-1))
  report.audio.playerAtMicrophoneOpen = capture
  assert.deepEqual(capture, { paused: true, hidden: true, hasSource: false, playbackEnded: 0 })
  assert.equal(await listen.isDisabled(), true)
  await draft.press('Escape')
  await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), draftText)
  assert.equal(await draft.evaluate(element => element === document.activeElement), true)
  assert.equal(await listen.isEnabled(), true)
  await audio.waitFor({ state: 'hidden' })
  assert.equal(await audio.evaluate(element => element.paused && !element.hasAttribute('src')), true)
  const after = await page.evaluate(() => window.qaAudio())
  assert.equal(after.captures.length, before.captures.length + 1)
  assert.deepEqual(after.tracks, ['ended', 'ended'])
  assert.equal(after.playing, before.playing)
  report.checks.recordingInterruptedMemoryReplyAndPreservedDraft = true

  const send = page.getByRole('button', { name: 'Enviar', exact: true })
  await draft.press('Control+Enter')
  await page.getByText(/^Lia:\s+SEGUIMOS[.!]?$/i).waitFor({ timeout: 60_000 })
  await send.and(page.locator(':enabled')).waitFor()
  assert.equal(await draft.inputValue(), '')
  report.checks.conversationContinuedAfterRecordingCancel = true
}

async function verifyRealMemoryResume() {
  const code = 'LIA-' + randomBytes(5).toString('hex').toUpperCase()
  const checkpoint = voiceInput
    ? 'A palavra que escolhemos para identificar o projeto Neblina é ' + code + '.'
    : 'Chave de retomada acordada para a iniciativa Neblina: ' + code + '.'

  phase = 'conversa com o modelo local'
  let page = await openStage()
  await createProject(page, 'Projeto Neblina')
  await page.getByLabel('Guardar histórico', { exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await openPanel(page, 'Avatar', '#avatar-picker')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Abrir avatar VRM', exact: true }).click(),
  ])
  await page.waitForFunction(() => !document.querySelector('#avatar-picker').disabled)
  await chooser.setFiles(join(stage, 'test', 'fixtures', 'robo-pendulo.vrm'))
  await page.getByText('Avatar carregado.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Lembrar este avatar', exact: true }).click()
  await page.getByText('Avatar salvo neste perfil.', { exact: true }).waitFor()

  const start = performance.now()
  await sendMessage(page, 'Responda apenas com a palavra PRONTO, sem pontuação.')
  const first = page.getByText(/^Lia:.*PRONTO/i)
  await first.waitFor({ timeout: 60_000 })
  report.firstReplyMs = Math.round(performance.now() - start)
  assert.equal(await page.getByText(code, { exact: false }).count(), 0)
  report.checks.localModelRepliedBeforeCreatingNote = true

  phase = 'gravação do ponto de retomada'
  await page.getByRole('button', { name: /^Criar nota — Lia:/ }).click()
  const review = page.getByRole('dialog', { name: 'Criar nota da conversa' })
  await review.getByLabel('Texto da nota', { exact: true }).fill(checkpoint)
  await review.getByLabel('Escopo da nota', { exact: true }).selectOption('project')
  await page.screenshot({ path: join(root, 'revisao-de-nota.png') })
  await review.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  await page.getByText('Nota salva.', { exact: true }).waitFor()
  await closeStage()

  phase = 'retomada com o modelo local'
  page = await openStage()
  await page.getByText(/^Lia:.*PRONTO/i).waitFor()
  await openPanel(page, 'Avatar', '#avatar-picker')
  await page.getByText('Avatar carregado.', { exact: true }).waitFor()
  report.checks.chatAndTestAvatarRestored = true
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByLabel('Usar minhas notas', { exact: true }).check()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  if (voiceInput) {
    const quick = page.locator('#resume-notes')
    await page.locator('#resume-notes-heading').click()
    await quick.getByRole('button', { name: /^Usar esta nota/ }).click()
    await page.getByText('Nota para o próximo envio com IA local · ' + checkpoint, { exact: true }).waitFor()
    await observeAudio(page)
    await recordQuestion(page)
    assert.equal(await page.getByText('Nota para o próximo envio com IA local · ' + checkpoint, { exact: true }).isVisible(), true)
  }
  else {
    await selectNote(page, checkpoint)
  }
  const original = await page.evaluate(async () => {
    const state = await window.liaStageMemory.get()
    return { id: state.value.entries[0].id, updatedAt: state.value.entries[0].updatedAt }
  })
  const startResume = performance.now()
  if (voiceInput)
    await page.getByLabel('Mensagem', { exact: true }).press('Control+Enter')
  else
    await sendMessage(page, 'Qual é o identificador combinado para a próxima sessão? Responda só com o valor.')
  await page.getByText(new RegExp('^Lia:.*' + code, 'is')).waitFor({ timeout: 60_000 })
  report.resumedReplyMs = Math.round(performance.now() - startResume)
  if (voiceInput)
    report.checks.voiceTurnControlledByKeyboard = true
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  await page.locator('#messages').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'retomada-modelo-local.png') })
  report.checks.modelReturnedExactCodeFromReviewedNote = true
  if (voiceInput) {
    phase = 'voz local da resposta com memória'
    await playMemoryReply(page)
    phase = 'troca de turno durante a resposta com memória'
    await verifyRecordingHandoff(page)
  }

  phase = 'isolamento em outro projeto'
  await createProject(page, 'Projeto Horizonte')
  await page.waitForFunction(() => document.querySelector('#memory-entries').childElementCount === 0)
  assert.equal(await page.getByText(checkpoint, { exact: true }).count(), 0)
  const refused = await page.evaluate(async (reference) => {
    const current = await window.liaStageChat.history()
    return window.liaStageChat.send('Qual é o identificador?', undefined, false, {
      ...reference, conversationId: current.activeId,
    })
  }, original)
  assert.deepEqual(refused, { ok: false, code: 'memory-note-unavailable' })
  report.checks.noteRefusedInOtherProject = true
}

async function verifySyntheticMemoryResume() {
  phase = 'criação da nota'
  let page = await openStage()
  await createProject(page, 'Projeto Antena')
  await page.getByLabel('Guardar histórico', { exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByLabel('Usar minhas notas', { exact: true }).check()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  await page.getByLabel('Nova nota', { exact: true }).fill(note)
  await page.locator('#memory-scope').selectOption('project')
  await page.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await page.getByText('Nota salva.', { exact: true }).waitFor()
  await selectNote(page)
  await page.getByRole('button', { name: 'Retirar nota do envio', exact: true }).click()
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#message').evaluate(element => document.activeElement === element), true)
  report.checks.noteCanBeRemoved = true
  await selectNote(page)
  assert.equal(requests.length, 0)
  await closeStage()

  phase = 'retomada'
  page = await openStage()
  assert.equal(await page.locator('#chat-memory').isHidden(), true)
  await selectNote(page)
  await page.locator('#chat-memory').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'nota-selecionada.png') })
  report.checks.notePersistsAndSelectionIsTemporary = true

  phase = 'envio explícito'
  const chosen = await page.evaluate(async () => {
    const state = await window.liaStageMemory.get()
    const entry = state.value.entries[0]
    const history = await window.liaStageChat.history()
    return { id: entry.id, updatedAt: entry.updatedAt, conversationId: history.activeId }
  })
  await submit(page, initialQuestion, 1)
  assert.equal(requests[0].messages.at(-1).role, 'user')
  assert.ok(requests[0].messages.at(-1).content.startsWith(initialQuestion + '\n\n'))
  assert.ok(requests[0].messages.at(-1).content.includes(note))
  assert.equal(requests[0].messages[0].content.includes(note), false)
  assert.equal(requests[0].tools, undefined)
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  report.checks.selectedNoteInUserTurnOnly = true

  phase = 'proteção da voz'
  await page.getByText(localVoiceNotice, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Ouvir resposta', exact: true }).click()
  await page.getByText(localVoiceNotice, { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.liaStageChat.speak()), { ok: false, code: 'local-only' })
  assert.equal(requests.length, 1)
  report.checks.remoteSpeechRefusedForSelectedNote = true

  phase = 'turno seguinte'
  await closeStage()
  page = await openStage()
  await page.getByText('Lia: ' + reply(1), { exact: true }).waitFor()
  assert.equal(await page.locator('#chat-memory').isHidden(), true)
  await submit(page, 'E agora?', 2)
  assert.deepEqual(requests[1].messages.slice(1), [{ role: 'user', content: 'E agora?' }])
  report.checks.noImplicitReuse = true

  phase = 'troca de projeto'
  await selectNote(page)
  await createProject(page, 'Projeto Farol')
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  assert.equal(await page.getByText(note, { exact: true }).count(), 0)
  assert.deepEqual(await page.evaluate(reference => window.liaStageChat.send('Continuamos?', undefined, false, reference), chosen),
    { ok: false, code: 'memory-note-unavailable' })
  assert.equal(requests.length, 2)
  report.checks.crossProjectRefusedBeforeRequest = true

  phase = 'criação de nota a partir da mensagem'
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByLabel('Usar minhas notas', { exact: true }).uncheck()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  assert.equal(await page.locator('#history-enabled').isChecked(), false)
  const turnText = 'Quero guardar o que decidimos.'
  await submit(page, turnText, 3)
  const chatDraft = page.getByLabel('Mensagem', { exact: true })
  const memoryDraft = page.getByLabel('Nova nota', { exact: true })
  await chatDraft.fill('Uma nova mensagem em preparo.')
  await memoryDraft.fill('Rascunho independente da Memória.')
  const fromUser = page.getByRole('button', { name: 'Criar nota — Você: ' + turnText, exact: true })
  const review = page.getByRole('dialog', { name: 'Criar nota da conversa' })
  await fromUser.press('Enter')
  await review.waitFor()
  const editor = review.getByLabel('Texto da nota', { exact: true })
  const scope = review.getByLabel('Escopo da nota', { exact: true })
  assert.equal(await editor.inputValue(), turnText)
  assert.equal(await editor.evaluate(element => element === document.activeElement), true)
  assert.equal(await scope.inputValue(), 'conversation')
  await editor.fill('Este rascunho será descartado.')
  await editor.press('Escape')
  await review.waitFor({ state: 'hidden' })
  assert.equal(await fromUser.evaluate(element => element === document.activeElement), true)
  assert.equal(await page.locator('#memory-entries > li').count(), 0)
  assert.equal(requests.length, 3)
  assert.equal(await chatDraft.inputValue(), 'Uma nova mensagem em preparo.')
  assert.equal(await memoryDraft.inputValue(), 'Rascunho independente da Memória.')
  report.checks.messageDraftCanBeCancelled = true

  const fromLia = page.getByRole('button', { name: /^Criar nota — Lia:/ })
  await fromLia.click()
  await review.waitFor()
  assert.equal(await editor.inputValue(), '')
  assert.equal(await review.getByText(/A mensagem tem mais de 500 caracteres/).isVisible(), true)
  await review.getByText('Ver mensagem de origem', { exact: true }).click()
  assert.equal(await review.locator('#note-review-source').textContent(), longAnswer)
  await review.getByText('Ver mensagem de origem', { exact: true }).click()
  await editor.fill(reviewedNote)
  await scope.selectOption('project')
  await page.screenshot({ path: join(root, 'revisao-de-nota.png') })
  await review.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Nota salva.')
  assert.equal(await fromLia.evaluate(element => element === document.activeElement), true)
  const saved = await page.evaluate(() => window.liaStageMemory.get())
  assert.equal(saved.value.enabled, false)
  assert.deepEqual(saved.value.entries.map(entry => [entry.text, entry.scope.kind]), [[reviewedNote, 'project']])
  assert.equal(requests.length, 3)
  assert.equal(await chatDraft.inputValue(), 'Uma nova mensagem em preparo.')
  assert.equal(await memoryDraft.inputValue(), 'Rascunho independente da Memória.')
  report.checks.reviewedTextSavedInProjectWithMemoryAndHistoryOff = true

  phase = 'retomada do texto revisado'
  await closeStage()
  page = await openStage()
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByText(reviewedNote, { exact: true }).waitFor()
  assert.equal(await page.getByText('Lia: ' + longAnswer, { exact: true }).count(), 0)
  const quick = page.locator('#resume-notes')
  const quickHeading = page.locator('#resume-notes-heading')
  await quickHeading.press('Enter')
  assert.equal(await quick.locator('li').count(), 0)
  await quick.getByRole('button', { name: 'Revisar uso da memória' }).click()
  const optIn = page.getByLabel('Usar minhas notas', { exact: true })
  assert.equal(await optIn.isChecked(), false)
  assert.equal(await optIn.evaluate(element => document.activeElement === element), true)
  await optIn.check()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  await openPanel(page, 'Histórico da conversa', '#conversation')
  await page.getByLabel('Guardar histórico', { exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await quick.getByText(reviewedNote, { exact: true }).waitFor()
  assert.equal(await quick.getByText('Projeto atual', { exact: true }).count(), 1)
  assert.equal(await page.locator('#chat-memory').isHidden(), true)
  await quick.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'notas-para-retomar.png') })
  await quick.getByRole('button', { name: /^Usar esta nota/ }).press('Enter')
  await page.getByText('Nota para o próximo envio com IA local · ' + reviewedNote, { exact: true }).waitFor()
  assert.equal(await quick.evaluate(element => element.open), false)
  assert.equal(await page.locator('#message').evaluate(element => document.activeElement === element), true)
  assert.equal(requests.length, 3)
  report.checks.quickNotesRequireOptInAndExplicitSelection = true
  await submit(page, 'Podemos seguir?', 4)
  assert.equal(requests.length, 4)
  const resumed = requests[3].messages.at(-1)
  assert.ok(resumed.content.includes(reviewedNote))
  assert.equal(resumed.content.includes(longAnswer), false)
  const antenna = await page.locator('#conversation option').filter({ hasText: /^Projeto Antena/ }).getAttribute('value')
  assert.ok(antenna)
  await page.locator('#conversation').selectOption(antenna)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, antenna)
  await page.getByText(note, { exact: true }).waitFor()
  assert.equal(await page.getByText(reviewedNote, { exact: true }).count(), 0)
  report.checks.reviewedNoteResumesAfterRestartAndStaysInProject = true

  phase = 'notas da conversa reaberta'
  const farol = await page.locator('#conversation option').filter({ hasText: /^Projeto Farol/ }).getAttribute('value')
  const wrongContext = await page.evaluate(id => window.liaStageMemory.get(id), farol)
  assert.deepEqual(wrongContext, { ok: false, code: 'unavailable' })
  await page.locator('#conversation').selectOption(farol)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, farol)
  await page.getByText('Lia: ' + reply(4), { exact: true }).waitFor()
  await quickHeading.press('Enter')
  await quick.getByText(reviewedNote, { exact: true }).waitFor()
  assert.equal(await quick.getByText(note, { exact: true }).count(), 0)
  assert.equal(await page.locator('#chat-memory').isHidden(), true)
  assert.equal(requests.length, 4)
  report.checks.quickNotesFollowReopenedConversation = true

  phase = 'leitura atrasada após troca de projeto'
  await app.evaluate((_electron, memoryFile) => {
    const fs = process.getBuiltinModule('node:fs/promises')
    const { syncBuiltinESMExports } = process.getBuiltinModule('node:module')
    const readFile = fs.readFile
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const restore = () => {
      fs.readFile = readFile
      syncBuiltinESMExports()
    }
    fs.readFile = async (path, ...args) => {
      if (path === memoryFile) {
        restore()
        started.resolve()
        await release.promise
      }
      return readFile(path, ...args)
    }
    syncBuiltinESMExports()
    globalThis.qaMemoryRead = {
      wait: async () => {
        let timer
        try {
          await Promise.race([started.promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Leitura de memória não observada.')), 5_000)
          })])
        }
        finally { clearTimeout(timer) }
      },
      finish: () => {
        restore()
        release.resolve()
      },
    }
  }, join(root, 'profile', 'lia-memory.json'))
  const pending = page.evaluate(id => window.liaStageMemory.get(id), farol)
  try {
    await app.evaluate(() => globalThis.qaMemoryRead.wait())
    await page.locator('#conversation').selectOption(antenna)
    await page.waitForFunction(id => document.querySelector('#conversation').value === id, antenna)
  }
  finally {
    await app.evaluate(() => globalThis.qaMemoryRead.finish())
  }
  assert.deepEqual(await pending, { ok: false, code: 'unavailable' })
  assert.equal(requests.length, 4)
  report.checks.lateNotesRefusedAfterConversationSwitch = true
}

try {
  if (server) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  const providerId = 'local-chat'
  const modelId = report.model
  await Promise.all([
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      provider: { chat: { preferred: { providerId, modelId } } },
      setup: { completed: true },
      voice: voiceConfig,
    })),
    writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1, revision: 1,
      records: [{
        id: providerId, providerId, definitionId: providerId, type: 'http', protocol: 'chat-completions',
        baseUrl: 'http://127.0.0.1:' + (localPort || server.address().port) + '/v1',
        modelIds: [modelId], adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: providerId, key: 'apiKey' },
      }, ...(voiceInput ? [{
        id: sttProvider, providerId: sttProvider, definitionId: sttProvider, type: 'http', protocol: 'audio-transcription',
        baseUrl: 'http://127.0.0.1:' + sttPort + '/v1', modelIds: [sttModel],
        adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: sttProvider, key: 'apiKey' },
      }] : [])],
      tombstones: [], migration: { version: 1, imported: [] },
    })),
  ])

  if (localPort) {
    await verifyRealMemoryResume()
  }
  else {
    await verifySyntheticMemoryResume()
  }

  await closeStage()
  assert.equal(report.rendererErrors, 0)
  report.result = 'PASS'
}
catch (error) {
  report.failurePhase = phase
  if (stagePage && !stagePage.isClosed()) {
    report.status = await stagePage.evaluate(() => ({
      chat: document.querySelector('#status')?.textContent,
      avatar: document.querySelector('#avatar-status')?.textContent,
      recording: document.querySelector('#record-status')?.textContent,
      voice: document.querySelector('#voice-status')?.textContent,
    })).catch(() => undefined)
    await stagePage.screenshot({ path: join(root, 'falha.png') }).catch(() => {})
  }
  throw error
}
finally {
  await app?.close().catch(() => { report.result = 'FAIL' })
  if (server) {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(report.result + ' · ' + root)
}
