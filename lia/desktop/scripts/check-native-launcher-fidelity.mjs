import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32')
assert.ok(process.argv[2], 'Informe uma pasta de evidência que ainda não existe.')
const scale = Number(process.argv[3] || '1')
assert.ok([1, 1.25, 1.5].includes(scale), 'Use fator 1, 1.25 ou 1.5.')
const destination = resolve(process.argv[2])
await mkdir(destination)
const desktop = fileURLToPath(new URL('../', import.meta.url))
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'lia-launcher-visual-'))
const appData = join(profile, 'roaming')
const home = join(profile, 'produto')
const local = join(profile, 'local')
await Promise.all([appData, home, local].map(path => mkdir(path)))

const model = 'lia-local-qa'
let rejectConnectionTest = false
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method === 'GET' && request.url === '/v1/models') {
    response.end(JSON.stringify({ data: [{ id: model }] }))
  }
  else if (request.method === 'POST' && request.url === '/v1/chat/completions') {
    request.resume()
    if (rejectConnectionTest)
      response.writeHead(503).end('{}')
    else
      response.end(JSON.stringify({ choices: [{ message: { content: 'Pronta para conversar.' } }] }))
  }
  else {
    response.writeHead(404).end('{}')
  }
})
server.listen(0, '127.0.0.1')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LIA_|ELECTRON_|APP_USER_DATA_PATH$|NODE_OPTIONS$)/i.test(name)))
const report = {
  source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: desktop, encoding: 'utf8' }).trim(),
  sourceModified: Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: desktop, encoding: 'utf8' }).trim()),
  result: 'FAIL',
  captures: [],
  observations: [],
  dpiOverride: scale,
  checks: {},
}
let app

try {
  await once(server, 'listening')
  app = await _electron.launch({
    executablePath: process.env.LIA_QA_ELECTRON || join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [...(scale === 1 ? [] : ['--force-device-scale-factor=' + scale]), join(desktop, 'out', 'main', 'index.js')],
    env: { ...env, APPDATA: appData, LOCALAPPDATA: local, LIA_USER_DATA: home, LIA_ISOLATED_PREVIEW: '1' },
  })
  report.electron = await app.evaluate(({ app }) => {
    if (!app.getPath('userData').includes('lia-launcher-visual-'))
      throw new Error('Perfil visual fora do primeiro uso isolado.')
    return process.versions.electron
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12_000)
  assert.match(page.url(), /^file:.*\/out\/renderer\/index\.html$/)
  report.devicePixelRatio = await page.evaluate(() => devicePixelRatio)
  if (scale !== 1)
    assert.ok(Math.abs(report.devicePixelRatio - scale) < 0.05)
  assert.ok(await page.evaluate(async () => (await document.fonts.load('600 16px "Plus Jakarta Sans"')).length > 0))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const sizes = [[1320, 860, 'wide'], [880, 660, 'compact']]
  async function resize(width, height) {
    await app.evaluate(({ BrowserWindow }, dimensions) => {
      BrowserWindow.getAllWindows()[0].setContentSize(...dimensions)
    }, [width, height])
    await page.waitForFunction(dimensions => Math.abs(innerWidth - dimensions[0]) < 2 && Math.abs(innerHeight - dimensions[1]) < 2, [width, height])
  }
  async function capture(name, width, height) {
    const file = join(destination, name)
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' })
    report.captures.push({ name, width, height, sha256: createHash('sha256').update(await readFile(file)).digest('hex') })
  }

  const firstRun = page.locator('.home-first-run')
  await firstRun.getByRole('heading', { name: 'Como a Lia vai pensar?', exact: true }).waitFor()
  await button('Neste computador').waitFor()
  await button('Um serviço na internet').waitFor()
  if (scale === 1) {
    await page.locator('.home-hero-image').evaluate(image => image.decode())
    for (const [width, height, size] of sizes) {
      await resize(width, height)
      await capture('home-primeiro-uso-passo1-' + size + '.png', width, height)
    }
  }

  await button('Configurar depois').click()
  await button('Continuar configuração').waitFor()
  if (scale === 1) {
    await button('Configurar IA').waitFor()
    for (const [width, height, size] of sizes) {
      await resize(width, height)
      await capture('home-sem-ia-' + size + '.png', width, height)
    }
  }
  await button('Continuar configuração').click()
  await firstRun.getByRole('button', { name: 'Neste computador', exact: true }).waitFor()
  await button('IA & Recursos').click()
  await button('Neste computador').waitFor()
  assert.equal(await page.locator('.provider-card, #ai-address').count(), 0)
  await button('Neste computador').click()
  await page.getByLabel('Endereço do serviço', { exact: true }).fill('http://127.0.0.1:' + server.address().port + '/v1')
  const confirm = page.getByRole('checkbox', { name: /Confirmo que este endereço/ })
  if (await confirm.isVisible())
    await confirm.check()
  await button('Salvar conexão').click()
  await page.getByText('Conexão local salva. Busque e selecione um modelo para continuar.', { exact: true }).waitFor()
  await button('Buscar modelos disponíveis').click()
  await page.getByLabel('Modelo para conversar', { exact: true }).selectOption(model)
  await button('Salvar conexão').click()
  await page.getByText('Modelo salvo: ' + model, { exact: true }).waitFor()
  if (scale === 1) {
    rejectConnectionTest = true
    await button('Testar conexão').click()
    await page.locator('.ai-form [role=alert]').waitFor()
    for (const [width, height, size] of sizes) {
      await resize(width, height)
      await page.locator('.ai-form [role=alert]').scrollIntoViewIfNeeded()
      await capture('ia-falha-recuperavel-' + size + '.png', width, height)
    }
    rejectConnectionTest = false
  }
  await button('Testar conexão').click()
  await page.getByText('Conversa de texto verificada. O modelo local retornou uma resposta.', { exact: true }).waitFor()
  if (scale === 1)
    report.checks.connectionTestRecovers = true

  await button('Continuar para voz').click()
  await button('Somente texto').waitFor()
  if (scale === 1) {
    for (const [width, height] of sizes) {
      await resize(width, height)
      const [full, text] = await Promise.all([
        button('Texto e voz').boundingBox(),
        button('Somente texto').boundingBox(),
      ])
      assert.ok(full && text)
      assert.ok(Math.abs(full.height - text.height) <= 1)
    }
    report.checks.firstUseOptionsAligned = true
  }
  await button('Somente texto').click()
  await button('Abrir conversa').waitFor()
  await button('Deixar a conversa para depois').click()
  await firstRun.waitFor({ state: 'detached' })

  const views = [
    { nav: 'Configuração', id: 'configuracao', selector: '#configuration-title' },
    { nav: 'Início', id: 'home', selector: '.home-title', art: '.home-hero-image' },
    { nav: 'IA & Recursos', id: 'ia', selector: '.ai-resources h2', art: '.editorial-art img' },
    { nav: 'Voz', id: 'voz', selector: '.voice-header h2', art: '.editorial-art img' },
    { nav: 'Diagnósticos', id: 'diagnosticos', selector: '#diagnostics-title' },
  ]
  for (const [width, height, size] of sizes) {
    await resize(width, height)
    for (const view of views) {
      const started = performance.now()
      await button(view.nav).click()
      const stats = await app.evaluate(({ app, screen }) => ({
        scaleFactors: screen.getAllDisplays().map(display => display.scaleFactor),
        ownProcessWorkingSetKiB: app.getAppMetrics().reduce((total, process) => total + (process.memory.workingSetSize ?? 0), 0),
      }))
      await page.locator(view.selector).waitFor()
      if (view.art)
        await page.locator(view.art).evaluate(image => image.decode())
      if (view.id === 'home')
        await button('Conversar com Lia').waitFor()
      if (view.id === 'voz') {
        await page.getByRole('heading', { name: 'Como a Lia fala' }).waitFor()
        if (size === 'wide') {
          const action = await button('Selecionar motor local').boundingBox()
          assert.ok(action && action.y + action.height <= height + 1, 'A ação de voz local deve caber no WIDE.')
        }
      }
      if (view.id === 'configuracao')
        await button('Salvar configuração').waitFor()
      if (view.id === 'diagnosticos') {
        await button('Atualizar leituras').click()
        await page.waitForFunction(() => !document.querySelector('.diag')?.innerText?.includes('Carregando…'))
        // A captura não publica caminhos locais do rodapé de logs.
        await page.locator('.logbar').evaluate(footer => { footer.style.visibility = 'hidden' })
      }
      const overflow = await page.locator(view.selector).evaluate(element => {
        const rect = element.getBoundingClientRect()
        const stage = document.querySelector('.stage')
        return rect.left < 0 || rect.top < 0 || rect.right > innerWidth || stage.scrollWidth > stage.clientWidth + 1
      })
      assert.equal(overflow, false, view.id + ' tem corte horizontal ou título fora da janela.')
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark')
      const panel = page.locator('.lia-panel').first()
      if (view.id !== 'home')
        assert.match(await panel.evaluate(element => getComputedStyle(element).backgroundImage), /^linear-gradient/)
      report.observations.push({ view: view.id, size, wallMsThroughReady: Math.round(performance.now() - started), ...stats })
      await capture(view.id + '-electron-' + size + '.png', width, height)
    }
  }
  if (scale === 1) {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('.skip-link').focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lia-content')
    await button('Início').focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'IA & Recursos', exact: true }).waitFor()
    const aiTab = button('IA & Recursos')
    assert.equal(await aiTab.evaluate(element => element.matches(':focus-visible')), true)
    report.checks.keyboard = true

    await button('Configuração').click()
    const language = page.locator('select[name=language]')
    await language.focus()
    const currentLanguage = await language.inputValue()
    await page.keyboard.press('Alt+ArrowDown')
    await page.keyboard.press('Escape')
    assert.equal(await language.inputValue(), currentLanguage)
    assert.equal(await language.evaluate(element => element === document.activeElement), true)
    await page.locator('.compatibility summary').focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('.compatibility').evaluate(element => element.open), true)
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('.compatibility').evaluate(element => element.open), false)
    report.checks.nativeSelectAndDisclosureKeyboard = true

    await button('Voz').click()
    const stage = page.locator('main.stage')
    await stage.hover()
    await page.mouse.wheel(0, 280)
    await page.waitForFunction(() => document.querySelector('main.stage').scrollTop > 0)
    const listening = page.getByRole('link', { name: 'Escuta', exact: true })
    await listening.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.activeElement?.id === 'voice-recognition-title')
    report.checks.mouseScrollAndVoiceNavigation = true

    await button('Início').click()
    const action = button('Conversar com Lia')
    assert.ok(await action.evaluate(element => {
      const style = getComputedStyle(element)
      return style.transitionDuration.split(',').every(value => Number.parseFloat(value) === 0)
    }))
    report.checks.reducedMotion = true

    for (const width of [1320, 1170, 1040, 960, 880, 800, 720, 660]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 660), width)
      await page.waitForFunction(w => Math.abs(innerWidth - w) < 2, width)
      for (const view of views) {
        await button(view.nav).click()
        const heading = page.locator(view.selector)
        await heading.waitFor()
        const fits = await heading.evaluate(element => {
          const rect = element.getBoundingClientRect()
          const stage = document.querySelector('.stage')
          return rect.left >= 0 && rect.right <= innerWidth + 1 && stage.scrollWidth <= stage.clientWidth + 1
        })
        assert.ok(fits, view.id + ' não coube em ' + width)
      }
    }
    report.checks.nativeResize = true

    const overlay = await page.evaluate(() => {
      const api = navigator.windowControlsOverlay
      return api ? { visible: api.visible, width: api.getTitlebarAreaRect().width } : null
    })
    assert.ok(overlay?.visible && overlay.width > 0)
    report.windowControlsOverlay = overlay
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), true)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), false)
    report.checks.nativeMinimizeRestore = true
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), true)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), false)
    report.checks.nativeMaximizeRestore = true
  }

  report.result = 'PASS'
}
catch (error) {
  report.failureType = error.name
  throw error
}
finally {
  try {
    if (app) {
      await Promise.all([
        app.waitForEvent('close', { timeout: 10_000 }),
        app.evaluate(({ app }) => { setImmediate(() => app.quit()) }),
      ])
    }
  }
  finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await writeFile(join(destination, 'report.json'), JSON.stringify(report, null, 2))
  }
}
