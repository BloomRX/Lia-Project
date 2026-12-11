import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { _electron } from 'playwright'

import { createRuntimeRegistry, invokeRuntimeControl } from '../../core/src/runtime/index.ts'

assert.equal(process.platform, 'win32')
const desktop = fileURLToPath(new URL('../', import.meta.url))
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const executablePath = join(stage, 'node_modules', 'electron', 'dist', 'electron.exe')
const script = join(desktop, 'scripts', 'check-stage-window-chat.ps1')
const execute = promisify(execFile)

const evidence = await mkdtemp(join(tmpdir(), 'lia-integrated-preview-'))
console.log('Evidência local:', evidence)
const product = join(evidence, 'product')
const appData = join(evidence, 'roaming')
const localAppData = join(evidence, 'local')
await Promise.all([product, appData, localAppData].map(path => mkdir(path)))
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LIA_|ELECTRON_|APP_USER_DATA_PATH$|NODE_OPTIONS$)/i.test(key)))
Object.assign(env, { APPDATA: appData, LOCALAPPDATA: localAppData, LIA_USER_DATA: product, LIA_ISOLATED_PREVIEW: '1' })

const model = 'preview-qa'
const intro = 'A amostra cenográfica se chama Cobre 72.'
const followup = 'Qual era o nome da amostra?'
const firstReply = 'Amostra Cobre 72 anotada.'
const nextReply = 'O nome era Cobre 72.'
const calls = { models: 0, setup: 0, chat: 0, resumed: 0, invalid: 0 }
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method === 'GET' && request.url === '/v1/models') {
    calls.models++
    response.end(JSON.stringify({ data: [{ id: model }] }))
    return
  }
  try {
    assert.equal(request.method, 'POST')
    assert.equal(request.url, '/v1/chat/completions')
    const chunks = []
    for await (const chunk of request)
      chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    assert.equal(body.model, model)
    const last = body.messages.at(-1).content
    let content = 'Conexão de ensaio disponível.'
    if (last === intro) {
      calls.chat++
      content = firstReply
    }
    else if (last === followup) {
      assert.ok(body.messages.some(message => message.role === 'user' && message.content === intro))
      assert.ok(body.messages.some(message => message.role === 'assistant' && message.content === firstReply))
      calls.resumed++
      content = nextReply
    }
    else {
      calls.setup++
    }
    response.end(JSON.stringify({ choices: [{ message: { content } }] }))
  }
  catch {
    calls.invalid++
    response.writeHead(400).end('{}')
  }
})
server.listen(0, '127.0.0.1')
const registry = createRuntimeRegistry(join(product, 'runtime', 'native-preview'))
const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: desktop, encoding: 'utf8' }).trim()
const sourceModified = Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: desktop, encoding: 'utf8' }).trim())
const report = { source, sourceModified, result: 'FAIL', phase: 'startup', checks: {}, calls }
let app
let launcherPid

async function launch() {
  app = await _electron.launch({ executablePath, args: [join(desktop, 'out', 'main', 'index.js')], env })
  const actual = await app.evaluate(({ app }) => ({
    electron: process.versions.electron,
    pid: process.pid,
    userData: app.getPath('userData'),
    sessionData: app.getPath('sessionData'),
  }))
  assert.equal(actual.electron, '43.4.1')
  assert.equal(actual.userData, join(product, 'native-launcher-profile'))
  assert.equal(actual.sessionData, actual.userData)
  launcherPid = actual.pid
  report.electron = actual.electron
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  return page
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true })
}

async function startStage(page) {
  await button(page, 'Conversar com Lia').click()
  for (let attempt = 0; attempt < 100; attempt++) {
    const entry = await registry.read()
    if (entry.ok) {
      const status = await invokeRuntimeControl(entry.record, 'runtime.status')
      assert.equal(status.windows, 1)
      return entry.record.pid
    }
    await delay(100)
  }
  throw new Error('O Stage não registrou a janela.')
}

async function stopStage(page, pid) {
  await button(page, 'Encerrar conversa').click()
  await page.getByText('Conversa encerrada.', { exact: true }).waitFor({ timeout: 20_000 })
  assert.deepEqual(await registry.read(), { ok: false, problem: 'missing' })
  await waitForExit(pid, 'Stage')
}

async function waitForExit(pid, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      process.kill(pid, 0)
    }
    catch (error) {
      assert.equal(error.code, 'ESRCH')
      return
    }
    await delay(100)
  }
  throw new Error('O processo Main permaneceu aberto: ' + label)
}

async function closeLauncher() {
  const closed = app.waitForEvent('close', { timeout: 10_000 })
  // Queue the normal supervisor quit after replying to the inspector.
  const requested = app.evaluate(({ app }) => { setImmediate(() => app.quit()) })
  await Promise.all([requested, closed])
  await waitForExit(launcherPid, 'Launcher')
  app = undefined
}

async function sendThroughStage(pid, text, reply, { recordHistory = false, previousReply = '' } = {}) {
  await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
    windowsHide: true,
    timeout: 35_000,
    env: {
      ...env,
      LIA_UIA_STAGE_PID: String(pid),
      LIA_UIA_MESSAGE: text,
      LIA_UIA_REPLY: 'Lia: ' + reply,
      LIA_UIA_REPLY_SECONDS: '10',
      LIA_UIA_ENABLE_HISTORY: recordHistory ? '1' : '0',
      LIA_UIA_PREVIOUS_REPLY: previousReply ? 'Lia: ' + previousReply : '',
    },
  })
}

try {
  await once(server, 'listening')
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
  let page = await launch()
  report.phase = 'first-use'
  const firstRun = page.locator('.home-first-run')
  await firstRun.getByRole('heading', { name: 'Como a Lia vai pensar?', exact: true }).waitFor()
  await button(page, 'Neste computador').click()

  report.phase = 'setup'
  await page.getByLabel('Endereço do serviço', { exact: true }).fill(endpoint)
  const confirm = page.getByRole('checkbox', { name: /Confirmo que este endereço/ })
  if (await confirm.isVisible())
    await confirm.check()
  await button(page, 'Salvar conexão').click()
  await page.getByText('Conexão local salva. Busque e selecione um modelo para continuar.', { exact: true }).waitFor()
  await button(page, 'Buscar modelos disponíveis').click()
  await page.getByLabel('Modelo para conversar', { exact: true }).selectOption(model)
  await button(page, 'Salvar conexão').click()
  await page.getByText('Modelo salvo: ' + model, { exact: true }).waitFor()
  await button(page, 'Testar conexão').click()
  await page.getByText('Conversa de texto verificada. O modelo local retornou uma resposta.', { exact: true }).waitFor()
  assert.ok(calls.models >= 1)
  assert.equal(calls.setup, 1)

  report.phase = 'first-use'
  await button(page, 'Continuar para voz').click()
  await button(page, 'Somente texto').click()
  await button(page, 'Abrir conversa').waitFor()
  await button(page, 'Deixar a conversa para depois').click()
  await firstRun.waitFor({ state: 'detached' })
  const preferences = JSON.parse(await readFile(join(product, 'lia-product.json'), 'utf8'))
  assert.equal(preferences.provider.chat.preferred.modelId, model)
  assert.equal(preferences.voice.enabled, false)
  assert.equal(preferences.setup.completed, true)
  report.checks.setup = true
  report.checks.firstUse = true

  report.phase = 'first-conversation'
  await button(page, 'Início').click()
  await button(page, 'Conversar com Lia').waitFor()
  await page.screenshot({ path: join(evidence, 'home-ia-pronta.png'), animations: 'disabled' })
  const firstPid = await startStage(page)
  await sendThroughStage(firstPid, intro, firstReply, { recordHistory: true })
  assert.equal(calls.chat, 1)
  report.checks.firstConversation = true
  await stopStage(page, firstPid)
  await closeLauncher()

  report.phase = 'reopen-and-recover'
  page = await launch()
  const secondPid = await startStage(page)
  await sendThroughStage(secondPid, followup, nextReply, { previousReply: firstReply })
  assert.equal(calls.resumed, 1)
  assert.equal(calls.invalid, 0)
  await stopStage(page, secondPid)
  report.phase = 'launcher-close'
  await closeLauncher()
  report.checks.historyRecoveredInUiAndInRequest = true
  report.checks.stageExitedBothTimes = true
  report.checks.launcherExitedBothTimes = true
  report.result = 'PASS'
  delete report.phase
}
catch (error) {
  report.failureType = error.name
  throw error
}
finally {
  try {
    const last = await registry.read()
    if (last.ok)
      await invokeRuntimeControl(last.record, 'runtime.shutdown')
  }
  finally {
    try {
      if (app)
        await closeLauncher()
    }
    finally {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2))
    }
  }
}
