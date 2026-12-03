import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

// Ensaio da gravação que para sozinha: o microfone do Chromium é alimentado por WAVs sintéticos
// (um com som parecido com fala seguido de silêncio, outro só com silêncio). Não é um microfone real.
assert.equal(process.platform, 'win32')
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-speech-end-'))
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const transcript = 'Transcrição sintética.'
const option = 'Parar sozinho quando eu terminar de falar'
const listening = 'Gravando… paro sozinho quando você terminar de falar.'
const unheard = 'Ainda não ouvi sua voz. Confira o microfone escolhido.'
const rate = 48_000
const speech = { before: 0.5, during: 2, after: 12 }

// Ruído de fundo fraco o tempo todo e, no trecho de "fala", harmônicos modulados como sílabas.
function wave(seconds, voiced) {
  const samples = Math.round(seconds * rate)
  const data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF', 0)
  data.writeUInt32LE(36 + samples * 2, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24)
  data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(samples * 2, 40)
  let seed = 7
  for (let index = 0; index < samples; index++) {
    const time = index / rate
    seed = (seed * 48271) % 2147483647
    let value = (seed / 2147483647 - 0.5) * 0.002
    if (voiced(time)) {
      const pitch = 140 + 25 * Math.sin(2 * Math.PI * 1.3 * time)
      let tone = 0
      for (let harmonic = 1; harmonic <= 12; harmonic++)
        tone += Math.sin(2 * Math.PI * harmonic * pitch * time) / harmonic
      value += tone * 0.18 * (0.35 + 0.65 * Math.abs(Math.sin(2 * Math.PI * 2 * time)))
    }
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + index * 2)
  }
  return data
}

const speechFile = join(root, 'speech.wav')
const silenceFile = join(root, 'silence.wav')
await writeFile(speechFile, wave(speech.before + speech.during + speech.after,
  time => time >= speech.before && time < speech.before + speech.during))
await writeFile(silenceFile, wave(15, () => false))

let requests = 0
const server = createServer(async (request, response) => {
  for await (const _chunk of request) { /* o áudio não é guardado */ }
  requests++
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ text: transcript }))
})
server.listen(0, '127.0.0.1')

let app
try {
  await once(server, 'listening')
  console.log(`Evidências em ${root}`)
  await mkdir(join(root, 'appdata'))
  const executablePath = join(stage, 'node_modules', 'electron', 'dist', 'electron.exe')
  const env = { ...process.env, APPDATA: join(root, 'appdata'), LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'profile') }
  app = await _electron.launch({ executablePath, args: [fileURLToPath(new URL('../out/main/index.js', import.meta.url))], env })
  const launcher = await app.firstWindow()
  launcher.setDefaultTimeout(10_000)
  await launcher.getByRole('button', { name: 'Voz', exact: true }).click()
  await launcher.getByText('Reconhecimento de fala compatível com OpenAI', { exact: true }).click()
  await launcher.getByLabel('Onde transcrever').selectOption({ label: 'Servidor neste computador' })
  await launcher.getByLabel('Endereço da API de transcrição').fill(`http://127.0.0.1:${server.address().port}/v1`)
  await launcher.getByLabel('Modelo de transcrição').fill('fixture-model')
  await launcher.getByRole('button', { name: 'Salvar reconhecimento' }).click()
  await launcher.getByText('Reconhecimento de fala selecionado.', { exact: true }).waitFor()
  await app.close()
  app = undefined

  // Cada gravação ganha um medidor próprio do ensaio, para os controles negativos provarem que havia som.
  const open = async (fixture) => {
    app = await _electron.launch({
      executablePath,
      args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fixture}%noloop`, join(stage, 'out', 'main', 'index.js')],
      env,
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(10_000)
    await page.waitForFunction(() => !document.querySelector('#record').disabled)
    await page.evaluate(() => {
      const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      window.capture = { tracks: [], peak: 0 }
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await acquire(constraints)
        window.capture.tracks.push(...stream.getTracks())
        window.capture.peak = 0
        const context = new AudioContext()
        const analyser = context.createAnalyser()
        analyser.fftSize = 4096
        context.createMediaStreamSource(stream).connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        const timer = setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
          window.capture.peak = Math.max(window.capture.peak, level)
          if (stream.getTracks().every(track => track.readyState === 'ended')) {
            clearInterval(timer)
            void context.close()
          }
        }, 100)
        return stream
      }
    })
    return page
  }
  const peak = page => page.evaluate(() => window.capture.peak)
  const released = page => page.evaluate(() => window.capture.tracks.every(track => track.readyState === 'ended'))
  const stillRecording = async (page, status) => {
    await delay((speech.before + speech.during) * 1000 + 4_500)
    assert.equal(await page.locator('#record-status').textContent(), status)
    assert.equal(await page.getByRole('button', { name: 'Parar e transcrever', exact: true }).isEnabled(), true)
    await page.getByRole('button', { name: 'Cancelar gravação', exact: true }).click()
    await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
    assert.equal(await released(page), true)
  }

  let page = await open(speechFile)
  const checkbox = () => page.getByRole('checkbox', { name: option, exact: true })
  assert.equal(await checkbox().isChecked(), false, 'A opção deve vir desligada.')

  // Controle negativo: com a opção desligada, a mesma fala seguida de silêncio não encerra.
  await page.getByRole('button', { name: 'Gravar mensagem', exact: true }).click()
  await page.getByText('Gravando…', { exact: true }).waitFor()
  await stillRecording(page, 'Gravando…')
  const offPeak = await peak(page)
  assert.ok(offPeak > 0.05, `O controle precisa ter ouvido a fala sintética (pico ${offPeak}).`)
  assert.equal(requests, 0)

  await checkbox().check()
  await page.getByRole('button', { name: 'Gravar mensagem', exact: true }).click()
  await page.getByText(listening, { exact: true }).waitFor()
  const started = performance.now()
  assert.equal(await checkbox().isDisabled(), true)
  await page.screenshot({ path: join(root, 'listening.png'), fullPage: true })
  await page.getByText('Transcrição inserida. Revise antes de enviar.', { exact: true }).waitFor({ timeout: 20_000 })
  const stoppedAfterMs = Math.round(performance.now() - started)
  assert.ok(stoppedAfterMs > (speech.before + speech.during + 1) * 1000, `Encerrou cedo demais: ${stoppedAfterMs} ms.`)
  assert.ok(stoppedAfterMs < (speech.before + speech.during + 5) * 1000, `Demorou demais: ${stoppedAfterMs} ms.`)
  assert.equal(requests, 1)
  assert.equal(await page.getByLabel('Mensagem', { exact: true }).inputValue(), transcript)
  assert.equal(await released(page), true)
  assert.equal(await checkbox().isEnabled(), true)
  await page.screenshot({ path: join(root, 'stopped.png'), fullPage: true })
  await app.close()
  app = undefined

  // Controle negativo: a opção volta ligada depois de reabrir e, sem fala, a gravação continua.
  page = await open(silenceFile)
  assert.equal(await checkbox().isChecked(), true, 'A escolha deve sobreviver à reabertura.')
  await page.getByRole('button', { name: 'Gravar mensagem', exact: true }).click()
  await page.getByText(listening, { exact: true }).waitFor()
  await stillRecording(page, unheard)
  const silentPeak = await peak(page)
  assert.ok(silentPeak < 0.012, `O arquivo silencioso não deveria ter som (pico ${silentPeak}).`)

  // O aviso de que nada foi ouvido não depende da opção de parar sozinho.
  await checkbox().uncheck()
  await page.getByRole('button', { name: 'Gravar mensagem', exact: true }).click()
  await page.getByText('Gravando…', { exact: true }).waitFor()
  await page.getByText(unheard, { exact: true }).waitFor()
  await page.screenshot({ path: join(root, 'unheard.png'), fullPage: true })
  await stillRecording(page, unheard)
  assert.equal(requests, 1)

  const report = {
    microphone: 'synthetic WAV through the Chromium fake capture device',
    defaultOff: true,
    optionOffKeptRecording: true,
    stoppedAfterMs,
    silenceKeptRecording: true,
    unheardVoiceWarned: true,
    preferenceSurvivedRestart: true,
    speechPeak: offPeak,
    silentPeak,
  }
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
