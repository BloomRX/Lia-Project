import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32')
const nativeDialog = process.argv[4] === '--native-dialog'
const local = process.argv.length === 3 && process.argv[2] === '--local'
assert.equal(process.argv.length, local ? 3 : nativeDialog ? 5 : 4, 'Use --local ou informe o certificado e a chave TLS sintéticos do ensaio.')
const cert = local ? undefined : resolve(process.argv[2])
const key = local ? undefined : resolve(process.argv[3])
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-stt-'))
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const token = `fixture-${randomUUID()}`
const modelId = 'fixture-model'
const transcript = 'Transcrição sintética.'
const audio = Buffer.alloc(46)
audio.write('RIFF', 0)
audio.writeUInt32LE(38, 4)
audio.write('WAVEfmt ', 8)
audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20)
audio.writeUInt16LE(1, 22)
audio.writeUInt32LE(16000, 24)
audio.writeUInt32LE(32000, 28)
audio.writeUInt16LE(2, 32)
audio.writeUInt16LE(16, 34)
audio.write('data', 36)
audio.writeUInt32LE(2, 40)

const requests = []
const chatRequests = []
let heldTranscription
let heldReply
let transcriptionArrived
const server = local ? createHttpServer() : createHttpsServer({ cert: await readFile(cert), key: await readFile(key) })
server.on('request', async (request, response) => {
  const chunks = []
  for await (const chunk of request)
    chunks.push(chunk)
  const authorized = local ? request.headers.authorization === undefined : request.headers.authorization === `Bearer ${token}`
  const data = Buffer.concat(chunks)
  if (local && request.url === '/v1/chat/completions') {
    chatRequests.push(JSON.parse(data.toString('utf8')))
    await heldReply?.promise
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: 'Resposta ao texto revisado.' } }] }))
    return
  }
  requests.push({ authorized, audioMatches: data.includes(audio), webm: data.includes(Buffer.from([0x1A, 0x45, 0xDF, 0xA3])), path: request.url })
  transcriptionArrived?.resolve()
  await heldTranscription?.promise
  response.writeHead(authorized ? 200 : 401, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ text: transcript, ignored: token }))
})
server.listen(0, local ? '127.0.0.1' : '127.0.0.2')

let app
try {
  await once(server, 'listening')
  // O endereço alternativo mantém o tráfego no loopback do Windows
  // e exercita o consentimento dos adaptadores remotos do produto.
  const destination = new URL(`${local ? 'http://127.0.0.1' : 'https://127.0.0.2'}:${server.address().port}/v1`)
  console.log(`Evidências em ${root}`)
  const launcherProfile = join(root, 'appdata')
  await mkdir(launcherProfile)
  const executablePath = join(stage, 'node_modules', 'electron', 'dist', 'electron.exe')
  const env = { ...process.env, APPDATA: launcherProfile, ...(cert ? { NODE_EXTRA_CA_CERTS: cert } : {}), NODE_TLS_REJECT_UNAUTHORIZED: '1', LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'profile') }
  app = await _electron.launch({ executablePath, args: [fileURLToPath(new URL('../out/main/index.js', import.meta.url))], env })
  const launcher = await app.firstWindow()
  launcher.setDefaultTimeout(10_000)
  await launcher.getByRole('button', { name: 'Voz', exact: true }).click()
  await launcher.getByText('Reconhecimento de fala compatível com OpenAI', { exact: true }).click()
  if (local) {
    await launcher.getByLabel('Onde transcrever').selectOption({ label: 'Servidor neste computador' })
    await launcher.getByLabel('Chave de transcrição').waitFor({ state: 'hidden' })
  }
  await launcher.getByLabel('Endereço da API de transcrição').fill(destination.href)
  await launcher.getByLabel('Modelo de transcrição').fill(modelId)
  if (!local)
    await launcher.getByLabel('Chave de transcrição').fill(token)
  await launcher.getByRole('button', { name: 'Salvar reconhecimento' }).click()
  const saved = launcher.getByText('Reconhecimento de fala selecionado.', { exact: true })
  await saved.waitFor()
  if (local) {
    await assert.rejects(readFile(join(root, 'lia-secrets.json')), { code: 'ENOENT' })
  }
  else {
    assert.equal(await launcher.getByLabel('Chave de transcrição').inputValue(), '')
    assert.ok(!(await readFile(join(root, 'lia-secrets.json'), 'utf8')).includes(token))
  }
  await saved.scrollIntoViewIfNeeded()
  await launcher.screenshot({ path: join(root, 'transcription-settings.png'), fullPage: true })
  await app.close()
  app = undefined
  if (local) {
    const productFile = join(root, 'lia-product.json')
    const transportFile = join(root, 'lia-transports.json')
    const product = JSON.parse(await readFile(productFile, 'utf8'))
    const transports = JSON.parse(await readFile(transportFile, 'utf8'))
    const providerId = 'local-chat'
    const chatModel = 'keyboard-fixture'
    product.provider = { ...product.provider, chat: { preferred: { providerId, modelId: chatModel } } }
    delete product.brain
    transports.records.push({ id: providerId, providerId, definitionId: providerId, type: 'http', protocol: 'chat-completions',
      baseUrl: destination.href, modelIds: [chatModel], enabled: true, metadata: {},
      adapterOptions: { localOnly: true, allowUnauthenticated: true }, credentialRef: { scope: providerId, key: 'apiKey' } })
    await writeFile(productFile, JSON.stringify(product))
    await writeFile(transportFile, JSON.stringify(transports))
  }
  app = await _electron.launch({
    executablePath,
    args: [...(nativeDialog ? [] : ['--use-fake-device-for-media-stream']), join(stage, 'out', 'main', 'index.js')],
    env,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  const send = async (response) => {
    if (local) {
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => { throw new Error('Unexpected remote consent for local transcription') }
      })
    }
    else if (nativeDialog) {
      console.log(response === 0 ? 'Escolha Cancelar no diálogo do Stage.' : 'Escolha Enviar gravação no diálogo do Stage.')
    }
    else {
      await app.evaluate(({ dialog }, choice) => {
        dialog.showMessageBox = async (_owner, options) => {
          if (options.defaultId !== 0 || options.cancelId !== 0 || options.buttons.length !== 2)
            throw new Error('Unexpected confirmation contract')
          return { response: choice }
        }
      }, response)
    }
    return page.evaluate(bytes => window.liaStageChat.transcribe(Uint8Array.from(bytes), 'audio/wav'), [...audio])
  }
  if (!local) {
    assert.deepEqual(await send(0), { ok: false, code: 'cancelled' })
    assert.deepEqual(requests, [])
  }
  assert.deepEqual(await send(1), { ok: true, text: transcript })
  assert.deepEqual(requests, [{ authorized: true, audioMatches: true, webm: false, path: '/v1/audio/transcriptions' }])
  // O idioma é lido a cada confirmação: com o produto em inglês, o mesmo diálogo sai em inglês e recusar não envia.
  let englishDialog = null
  if (!local && !nativeDialog) {
    const productFile = join(root, 'lia-product.json')
    const original = await readFile(productFile, 'utf8')
    const product = JSON.parse(original)
    product.preferences = { ...product.preferences, language: 'en-US' }
    await writeFile(productFile, JSON.stringify(product))
    await app.evaluate(({ dialog }) => {
      globalThis.liaApproving = dialog.showMessageBox
      dialog.showMessageBox = async (_owner, options) => {
        globalThis.liaConsent = { message: options.message, detail: options.detail, buttons: options.buttons, defaultId: options.defaultId, cancelId: options.cancelId }
        return { response: 0 }
      }
    })
    assert.deepEqual(await page.evaluate(bytes => window.liaStageChat.transcribe(Uint8Array.from(bytes), 'audio/wav'), [...audio]), { ok: false, code: 'cancelled' })
    const { detail, ...shown } = await app.evaluate(() => globalThis.liaConsent)
    assert.deepEqual(shown, { message: 'Send this recording for transcription?', buttons: ['Cancel', 'Send recording'], defaultId: 0, cancelId: 0 })
    assert.ok(detail.startsWith('The audio will be sent to '), detail)
    assert.ok(detail.includes(destination.host), detail)
    assert.equal(requests.length, 1)
    await writeFile(productFile, original)
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = globalThis.liaApproving })
    englishDialog = true
  }
  let chromiumRecording = null
  if (!nativeDialog) {
    await page.evaluate(() => {
      const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      const enumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
      window.captureFixture = { tracks: [], constraints: [] }
      // Chromium's virtual microphone only reports the default alias in this
      // profile. Inject a second inventory entry to exercise exact selection.
      navigator.mediaDevices.enumerateDevices = async () => [
        ...await enumerate(),
        { kind: 'audioinput', deviceId: 'lia-fixture-secondary', label: 'Microfone de teste' },
      ]
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        window.captureFixture.constraints.push(constraints)
        const stream = await acquire(constraints.audio?.deviceId?.exact === 'lia-fixture-secondary'
          ? { audio: true }
          : constraints)
        window.captureFixture.tracks.push(...stream.getTracks())
        return stream
      }
    })
    const picker = page.getByLabel('Microfone', { exact: true })
    const record = page.getByRole('button', { name: 'Gravar mensagem', exact: true })
    const draft = page.getByLabel('Mensagem', { exact: true })
    const sendButton = page.getByRole('button', { name: 'Enviar', exact: true })
    await page.waitForFunction(() => !document.querySelector('#record').disabled)
    await page.getByText('Memória', { exact: true }).click()
    const note = page.getByLabel('Nova nota', { exact: true })
    await note.press('Control+Shift+M')
    assert.equal(await page.evaluate(() => window.captureFixture.constraints.length), 0)
    assert.equal(await record.isEnabled(), true)
    await page.getByText('Memória', { exact: true }).click()

    await draft.fill('Rascunho que será preservado.')
    await draft.focus()
    await page.keyboard.down('Control')
    await page.keyboard.down('Shift')
    await page.keyboard.down('M')
    await page.getByText('Gravando…', { exact: true }).waitFor()
    await page.keyboard.down('M')
    await page.keyboard.up('M')
    await page.keyboard.up('Shift')
    await page.keyboard.up('Control')
    assert.equal(await page.getByRole('button', { name: 'Parar e transcrever' }).isVisible(), true)
    assert.equal(await sendButton.isDisabled(), true)
    await draft.press('Control+Enter')
    assert.equal(chatRequests.length, 0)
    await picker.locator('option[value="lia-fixture-secondary"]').waitFor({ state: 'attached' })
    await page.locator('#allow-clock').press('Escape')
    await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
    assert.equal(requests.length, 1)
    assert.equal(await draft.inputValue(), 'Rascunho que será preservado.')
    assert.equal(await draft.evaluate(element => element === document.activeElement), true)
    await picker.selectOption('lia-fixture-secondary')
    const deviceId = await picker.inputValue()
    assert.ok(deviceId)
    await draft.fill('')
    await draft.press('Control+Shift+M')
    await page.getByText('Gravando…', { exact: true }).waitFor()
    await page.waitForFunction(() => window.captureFixture.tracks.some(track => track.readyState === 'live'))
    await new Promise(resolve => setTimeout(resolve, 600))
    if (local)
      heldTranscription = Promise.withResolvers()
    try {
      await page.getByRole('button', { name: 'Parar e transcrever', exact: true }).press('Control+Shift+M')
      if (local) {
        await page.getByText('Transcrevendo a gravação…', { exact: true }).waitFor()
        await draft.press('Control+Enter')
        assert.equal(await sendButton.isDisabled(), true)
        assert.equal(chatRequests.length, 0)
      }
    }
    finally {
      heldTranscription?.resolve()
    }
    await page.getByText('Transcrição inserida. Revise antes de enviar.', { exact: true }).waitFor()
    assert.equal(await draft.inputValue(), transcript)
    assert.equal(await draft.evaluate(element => element === document.activeElement), true)
    assert.equal(await page.evaluate(id => window.captureFixture.constraints.at(-1).audio.deviceId.exact === id, deviceId), true)
    assert.equal(await page.evaluate(() => window.captureFixture.tracks.every(track => track.readyState === 'ended')), true)
    assert.deepEqual(requests[1], { authorized: true, audioMatches: false, webm: true, path: '/v1/audio/transcriptions' })
    const draftFocus = await draft.evaluate(element => element === document.activeElement)
    await draft.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(root, 'keyboard-review.png') })
    await page.screenshot({ path: join(root, 'microphone.png'), fullPage: true })
    if (local) {
      assert.equal(chatRequests.length, 0)
      await draft.press('Enter')
      assert.equal(chatRequests.length, 0)
      assert.match(await draft.inputValue(), /\n/u)
      const reviewed = 'Texto da transcrição revisado antes de enviar.'
      await draft.fill(reviewed)
      heldReply = Promise.withResolvers()
      try {
        await draft.press('Control+Enter')
        await page.getByText('Aguardando resposta da Lia…', { exact: true }).waitFor()
        await draft.press('Control+Shift+M')
        assert.equal(await record.isDisabled(), true)
        assert.equal(await page.evaluate(() => window.captureFixture.tracks.length), 2)
      }
      finally {
        heldReply.resolve()
      }
      await page.getByText('Lia: Resposta ao texto revisado.', { exact: true }).waitFor()
      assert.equal(chatRequests.length, 1)
      assert.equal(chatRequests[0].messages.at(-1).content, reviewed)
      await page.waitForFunction(() => !document.querySelector('#record').disabled)
      await page.getByRole('button', { name: /^Criar nota — Você:/u }).click()
      const noteDialog = page.locator('#note-review')
      const saveNote = noteDialog.getByRole('button', { name: 'Salvar nota', exact: true })
      await saveNote.press('Control+Shift+M')
      assert.equal(await page.evaluate(() => window.captureFixture.tracks.length), 2)
      assert.equal(await record.isEnabled(), true)
      await saveNote.press('Escape')
      await noteDialog.waitFor({ state: 'hidden' })

      const nextDraft = 'Rascunho antes de cancelar a transcrição.'
      await draft.fill(nextDraft)
      await draft.press('Control+Shift+M')
      await page.getByText('Gravando…', { exact: true }).waitFor()
      await new Promise(resolve => setTimeout(resolve, 600))
      heldTranscription = Promise.withResolvers()
      transcriptionArrived = Promise.withResolvers()
      try {
        await draft.press('Control+Shift+M')
        await Promise.race([
          transcriptionArrived.promise,
          once(AbortSignal.timeout(5_000), 'abort').then(() => { throw new Error('A requisição de transcrição não chegou.') }),
        ])
        await page.getByText('Memória', { exact: true }).click()
        await note.press('Escape')
        await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
      }
      finally {
        heldTranscription.resolve()
        transcriptionArrived = undefined
      }
      assert.equal(await draft.inputValue(), nextDraft)
      assert.equal(await draft.evaluate(element => element === document.activeElement), true)
      assert.equal(await page.evaluate(() => window.captureFixture.tracks.every(track => track.readyState === 'ended')), true)
      assert.equal(chatRequests.length, 1)
    }
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Fixture microphone absent', 'NotFoundError') }
    })
    await record.click()
    await page.getByText('O microfone solicitado não está disponível.', { exact: true }).waitFor()
    assert.equal(requests.length, local ? 3 : 2)
    chromiumRecording = { deviceInventory: 'synthetic additional input', selectedDeviceConstraint: true, capturedWebm: true, audioTracksReleased: true, cancellationPreventedUpload: true, draftInserted: true, missingMicrophoneError: 'injected NotFoundError',
      keyboard: { toggle: true, ignoredOtherTextField: true, ignoredRepeat: true, cancelledAndPreservedDraft: true,
        sendDisabledDuringCapture: true, sendDisabledDuringTranscription: local ? true : null,
        recordingDisabledDuringSend: local ? true : null, draftFocus, explicitReviewedSend: local ? true : null,
        cancelledPendingTranscription: local ? true : null, ignoredOpenDialog: local ? true : null } }
  }
  const report = { configuredByLauncher: true, dialogResponse: local ? null : nativeDialog ? 'interactive' : 'injected in test', englishDialog, denialPreventedUpload: local ? null : true, approvalAllowedUpload: local ? null : true, service: local ? 'synthetic HTTP loopback without credentials' : 'synthetic HTTPS loopback', syntheticAudio: true, chromiumRecording }
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
}
finally {
  try {
    await app?.close()
  }
  finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
