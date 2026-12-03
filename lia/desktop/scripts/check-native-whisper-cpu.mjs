import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, open, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32')
const flags = process.argv.slice(6)
const portuguese = flags.includes('--pt-br')
const autoStop = flags.includes('--auto-stop')
assert.equal(process.argv.length, 6 + Number(portuguese) + Number(autoStop), 'Informe whisper-server.exe, ggml-tiny.bin, amostra WAV e porta local.')
const language = portuguese ? 'pt' : 'en'
const fixtureDurationSeconds = portuguese ? 2.05 : 11
const [engine, model, fixture] = process.argv.slice(2, 5).map(path => resolve(path))
const port = Number(process.argv[5])
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535)
const address = `http://127.0.0.1:${port}/v1`
const root = await mkdtemp(join(tmpdir(), 'lia-whisper-cpu-'))
console.log(`Evidências em ${root}`)
// Depois do fim do arquivo o microfone falso do Chromium repete o último trecho em vez de silenciar:
// para a parada automática, a cópia usada no ensaio ganha silêncio de verdade no final.
let microphone = fixture
if (autoStop) {
  const wav = await readFile(fixture)
  let offset = 12
  while (wav.toString('latin1', offset, offset + 4) !== 'data')
    offset += 8 + wav.readUInt32LE(offset + 4) + wav.readUInt32LE(offset + 4) % 2
  const size = wav.readUInt32LE(offset + 4)
  const silence = Buffer.alloc(15 * wav.readUInt32LE(28))
  const padded = Buffer.concat([wav.subarray(0, offset + 8 + size), silence])
  padded.writeUInt32LE(padded.length - 8, 4)
  padded.writeUInt32LE(size + silence.length, offset + 4)
  microphone = join(root, 'with-silence.wav')
  await writeFile(microphone, padded)
}
const ready = () => fetch(address + '/', { signal: AbortSignal.timeout(500) }).then(response => response.ok).catch(() => false)
assert.equal(await ready(), false, 'A porta está em uso.')
const log = await open(join(root, 'server.log'), 'wx')
const start = performance.now()
const server = spawn(engine, [
  '-m', model, '--host', '127.0.0.1', '--port', String(port), '--request-path', '/v1',
  '--inference-path', '/audio/transcriptions', '--convert', '-ng', '-l', language, '-t', '4',
], { cwd: root, windowsHide: true, stdio: ['ignore', log.fd, log.fd] })
let app
try {
  await once(server, 'spawn')
  await log.close()
  let listening = false
  while (!listening && server.exitCode === null && performance.now() - start < 15000) {
    listening = await ready()
    if (!listening)
      await delay(100)
  }
  assert.ok(listening && server.exitCode === null, 'O servidor de transcrição está indisponível.')
  const serverStartupMs = Math.round(performance.now() - start)
  await mkdir(join(root, 'appdata'))
  const stageRoot = fileURLToPath(new URL('../../stage/', import.meta.url))
  const launch = {
    executablePath: join(stageRoot, 'node_modules', 'electron', 'dist', 'electron.exe'),
    env: { ...process.env, APPDATA: join(root, 'appdata'), LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'stage') },
  }
  app = await _electron.launch({ ...launch, args: [fileURLToPath(new URL('../out/main/index.js', import.meta.url))] })
  const launcher = await app.firstWindow()
  await launcher.getByRole('button', { name: 'Voz', exact: true }).click()
  await launcher.getByText('Reconhecimento de fala compatível com OpenAI', { exact: true }).click()
  await launcher.getByLabel('Onde transcrever').selectOption({ label: 'Servidor neste computador' })
  await launcher.getByLabel('Endereço da API de transcrição').fill(address)
  await launcher.getByLabel('Modelo de transcrição').fill('ggml-tiny')
  await launcher.getByRole('button', { name: 'Salvar reconhecimento' }).click()
  await launcher.getByText('Reconhecimento de fala selecionado.', { exact: true }).waitFor()
  await app.close()
  app = undefined

  app = await _electron.launch({ ...launch, args: [
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${microphone}%noloop`,
    join(stageRoot, 'out', 'main', 'index.js'),
  ] })
  const stage = await app.firstWindow()
  if (autoStop)
    await stage.getByRole('checkbox', { name: 'Parar sozinho quando eu terminar de falar', exact: true }).check()
  await stage.getByRole('button', { name: 'Gravar mensagem', exact: true }).click()
  await stage.getByText(autoStop ? 'Gravando… paro sozinho quando você terminar de falar.' : 'Gravando…', { exact: true }).waitFor()
  const recording = performance.now()
  let recordedMs = null
  if (autoStop) {
    // As pausas da amostra não podem encerrar a gravação; o silêncio depois dela precisa encerrar.
    await stage.waitForFunction(() => !document.querySelector('#record-status').textContent.startsWith('Gravando'),
      undefined, { timeout: (fixtureDurationSeconds + 10) * 1000 })
    recordedMs = Math.round(performance.now() - recording)
    assert.ok(recordedMs > (fixtureDurationSeconds - 0.5) * 1000, `Encerrou durante a amostra: ${recordedMs} ms.`)
    assert.ok(recordedMs < (fixtureDurationSeconds + 4) * 1000, `Demorou a encerrar: ${recordedMs} ms.`)
  }
  else {
    await delay(fixtureDurationSeconds * 1000 + 500)
  }
  const begin = performance.now()
  if (!autoStop)
    await stage.getByRole('button', { name: 'Parar e transcrever' }).click()
  await stage.getByText('Transcrição inserida. Revise antes de enviar.', { exact: true }).waitFor({ timeout: 30000 })
  const transcriptionMs = Math.round(performance.now() - begin)
  const transcript = await stage.getByLabel('Mensagem', { exact: true }).inputValue()
  const normalized = transcript.replace(/\s+/g, ' ')
  if (portuguese)
    assert.match(normalized, /dia bonito/i)
  else {
    assert.match(normalized, /your country can do for you/i)
    assert.match(normalized, /you can do for your country/i)
  }
  await stage.screenshot({ path: join(root, 'stage.png'), fullPage: true })
  const report = { backend: 'CPU', language, fixtureDurationSeconds, serverStartupMs, transcriptionMs, transcript, configuredByLauncher: true, draftInserted: true, autoStop, recordedMs }
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
}
finally {
  try {
    await app?.close()
  }
  finally {
    await log.close()
    if (server.pid && server.exitCode === null) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
  }
}
