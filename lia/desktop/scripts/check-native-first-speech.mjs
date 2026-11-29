import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32', 'O ensaio usa Kokoro local no Electron Windows.')
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-first-speech-'))
console.log('Evidências em ' + root)
const opening = 'A reunião continua na terça-feira.'
const rest = 'Leve as coordenadas do farol e a versão revisada do mapa. Antes de sair, confirme se a pasta do projeto contém as duas imagens de referência.'
const answer = opening + ' ' + rest
const modelId = 'speech-timing-fixture'
const providerId = 'local-chat'
const report = { result: 'FAIL', chat: 'HTTP sintético em loopback', voice: 'Kokoro CPU, Dora', attempts: [], exitCodes: [], rendererErrors: 0 }
const server = createServer((request, response) => {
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
    args: ['--mute-audio', join(stage, 'out', 'main', 'index.js')],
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

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  await Promise.all([
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      provider: { chat: { preferred: { providerId, modelId } } },
      setup: { completed: true },
      voice: { enabled: true, autoPlay: false, tts: { preferred: { providerId: 'kokoro', voiceId: 'pf_dora' } } },
    })),
    writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1, revision: 1,
      records: [{
        id: providerId, providerId, definitionId: providerId, type: 'http', protocol: 'chat-completions',
        baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        modelIds: [modelId], adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: providerId, key: 'apiKey' },
      }],
      tombstones: [], migration: { version: 1, imported: [] },
    })),
  ])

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

  mode = 'síntese em duas partes'
  await launch()
  await page.evaluate(() => {
    const button = document.querySelector('#speak')
    const audio = document.querySelector('#voice audio')
    window.qaSpeech = { marks: [] }
    button.addEventListener('click', () => { window.qaSpeech.started = performance.now() }, { capture: true, once: true })
    audio.addEventListener('ended', () => {
      window.qaSpeech.endedMs = Math.round(performance.now() - window.qaSpeech.started)
    }, { once: true })
    audio.addEventListener('playing', () => {
      const { started, marks } = window.qaSpeech
      if (!marks.some(mark => mark.src === audio.currentSrc))
        marks.push({ src: audio.currentSrc, startedMs: Math.round(performance.now() - started), duration: audio.duration })
    })
  })
  const listen = page.getByRole('button', { name: 'Ouvir resposta', exact: true })
  await listen.click()
  await page.waitForFunction(() => window.qaSpeech.marks.length === 2, undefined, { timeout: 90_000 })
  const [first, second] = await page.evaluate(() => window.qaSpeech.marks.map(({ startedMs, duration }) => ({ startedMs, duration })))
  const firstEndedMs = await page.evaluate(() => window.qaSpeech.endedMs)
  assert.ok(first.duration > 0 && second.duration > 0)
  assert.ok(Math.abs(first.duration + second.duration - complete.duration) < 1)
  assert.ok(first.startedMs < firstEndedMs && firstEndedMs <= second.startedMs)
  await page.getByText('Lia: ' + answer, { exact: true }).waitFor()
  await page.locator('#voice').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'leitura-em-duas-partes.png') })
  report.attempts.push({ mode, firstMs: first.startedMs, firstDuration: first.duration,
    firstEndedMs, secondStartedMs: second.startedMs, secondDuration: second.duration, gapMs: second.startedMs - firstEndedMs })
  await page.getByRole('button', { name: 'Parar áudio', exact: true }).click()
  assert.equal(await page.locator('#voice audio').isHidden(), true)

  mode = 'cancelamento da primeira parte'
  await listen.click()
  await page.getByText('Preparando a resposta em áudio…', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Parar áudio', exact: true }).click()
  await page.getByText('Áudio interrompido.', { exact: true }).waitFor()
  assert.equal(await page.locator('#voice audio').isHidden(), true)
  report.stopAndCancel = true
  await close()
  assert.ok(first.startedMs < complete.firstMs, 'Não houve ganho no início da fala neste ensaio.')
  assert.equal(report.rendererErrors, 0)
  report.result = 'PASS'
}
catch (error) {
  report.failurePhase = mode
  report.voiceStatus = await page?.locator('#voice-status').textContent({ timeout: 1000 }).catch(() => undefined)
  throw error
}
finally {
  await app?.close().catch(() => {})
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(report.result + ' · ' + root)
}
