import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

assert.equal(process.platform, 'win32')
const { values } = parseArgs({ options: { electron: { type: 'string' }, output: { type: 'string' }, playwright: { type: 'string' } } })
const stage = fileURLToPath(new URL('../', import.meta.url))
const git = args => execFileSync('git', args, { cwd: stage, encoding: 'utf8' }).trim()
assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '', 'O ensaio precisa corresponder a um commit.')
const source = git(['rev-parse', 'HEAD'])
const root = await mkdtemp(join(tmpdir(), 'lia-stage-d07-'))
const output = resolve(values.output ?? root)
if (values.output)
  await mkdir(output)
const require = createRequire(new URL('../../desktop/package.json', import.meta.url))
const { _electron } = require(values.playwright ? resolve(values.playwright) : 'playwright')
const executablePath = await realpath(values.electron ?? join(stage, 'node_modules/electron/dist/electron.exe'))
const profile = join(root, 'profile')
const requests = []
const closed = []
const original = 'Podemos retomar a revisão do protótipo amanhã?'
const responseText = 'Podemos. Primeiro, vamos conferir o resultado da revisão anterior.'
const draftText = 'Guardar o próximo passo para conversar depois.'
const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request)
    chunks.push(chunk)
  requests.push({ path: request.url, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ choices: [{ message: { content: responseText } }] }))
})
const report = { source, reference: 'projects/16024010420848713258/screens/node_17823937609925030180', viewport: [460, 640], service: 'loopback sintético', result: 'FAIL', exitCodes: closed }
let app

async function openStage() {
  app = await _electron.launch({
    executablePath,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', join(stage, 'out/main/index.js')],
    env: { ...process.env, APPDATA: join(root, 'AppData'), LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: profile, LIA_AGENTHUB_HOME: join(root, 'hub') },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByRole('heading', { name: 'Conversa com Lia', exact: true }).waitFor()
  const runtime = await app.evaluate(({ app, BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/index.html'))
    if (!window?.isVisible())
      throw new Error('Janela da conversa indisponível.')
    window.setContentSize(...size)
    return { version: process.versions.electron, profile: app.getPath('userData') }
  }, report.viewport)
  assert.equal(await realpath(runtime.profile), await realpath(profile))
  assert.equal(runtime.version, '43.4.1')
  report.electron = runtime.version
  await page.waitForFunction(size => innerWidth === size[0] && innerHeight === size[1], report.viewport)
  return page
}

async function closeStage() {
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(10_000) })
  await app.close()
  app = undefined
  const [code] = await exited
  closed.push(code)
  assert.equal(code, 0)
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const providerId = 'local-chat'
  const modelId = 'd07-gate'
  await Promise.all([
    mkdir(join(root, 'AppData')),
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      provider: { chat: { preferred: { providerId, modelId } } },
      voice: { enabled: false },
      setup: { completed: true },
    })),
    writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1,
      revision: 1,
      records: [{
        id: providerId, providerId, definitionId: providerId, type: 'http', protocol: 'chat-completions',
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        modelIds: [modelId], adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: providerId, key: 'apiKey' },
      }],
      tombstones: [], migration: { version: 1, imported: [] },
    })),
  ])

  let page = await openStage()
  const button = name => page.getByRole('button', { name, exact: true })
  const message = () => page.getByLabel('Mensagem', { exact: true })
  const summary = page.getByText('Histórico da conversa', { exact: true })
  report.firstViewport = await page.evaluate(() => ({
    sendBottom: document.querySelector('button[type="submit"]').getBoundingClientRect().bottom,
    recordBottom: document.querySelector('#record').getBoundingClientRect().bottom,
    draftTop: document.querySelector('#draft-save').getBoundingClientRect().top,
    overflow: document.documentElement.scrollWidth > innerWidth,
  }))
  assert.ok(report.firstViewport.sendBottom <= report.firstViewport.draftTop, 'Envio deve aparecer junto ao compositor, antes das ações de rascunho.')
  assert.ok(report.firstViewport.sendBottom <= 640 && report.firstViewport.recordBottom <= 640)
  assert.equal(report.firstViewport.overflow, false)
  await summary.click()
  await page.getByRole('checkbox', { name: 'Guardar histórico', exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await summary.click()
  await message().fill(original)
  await button('Enviar').click()
  await page.getByText(`Lia: ${responseText}`, { exact: true }).waitFor()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/v1/chat/completions')
  assert.equal(requests[0].body.messages.at(-1).content, original)

  await message().fill(draftText)
  await button('Gravar mensagem').click()
  await button('Parar e transcrever').waitFor()
  assert.equal(await button('Enviar').isDisabled(), true)
  await button('Cancelar gravação').click()
  await page.getByText('Gravação cancelada.', { exact: true }).waitFor()
  assert.equal(await message().inputValue(), draftText)
  assert.equal(requests.length, 1)
  await button('Guardar rascunho').click()
  await page.getByText('Rascunho guardado neste dispositivo.', { exact: true }).waitFor()
  await closeStage()

  page = await openStage()
  await page.getByText(`Lia: ${responseText}`, { exact: true }).waitFor()
  assert.equal(await message().inputValue(), '')
  await button('Retomar rascunho').click()
  await page.getByText('Rascunho retomado. Revise antes de enviar.', { exact: true }).waitFor()
  assert.equal(await message().inputValue(), draftText)
  assert.equal(await message().evaluate(input => document.activeElement === input), true)
  assert.equal(requests.length, 1)
  const positions = await page.evaluate(() => {
    const user = document.querySelector('.message[data-author="user"]')?.getBoundingClientRect()
    const lia = document.querySelector('.message[data-author="lia"]')?.getBoundingClientRect()
    return { userStart: user?.left, liaStart: lia?.left }
  })
  assert.ok(positions.userStart > positions.liaStart, 'Mensagem da pessoa e resposta da Lia devem ocupar lados distintos.')
  const screenshot = join(output, 'stage-d07-460x640.png')
  const png = await page.screenshot({ type: 'png' })
  await writeFile(screenshot, png, { flag: 'wx' })
  report.screenshot = { filename: 'stage-d07-460x640.png', sha256: createHash('sha256').update(png).digest('hex') }
  await closeStage()
  report.result = 'PASS'
  report.checks = { composerVisible: true, loopbackReply: true, virtualMicCancelledWithDraftPreserved: true, historyRestored: true, draftRestoredAndFocused: true, automaticSend: false }
}
finally {
  try {
    if (app)
      await closeStage()
  }
  finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    report.requestCount = requests.length
    await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
    console.log(`${report.result} · ${output}`)
  }
}
