// Capturas e conferências da D02 (candidata do concept original) no Electron real, com perfil isolado.
// Uso: node scripts/check-native-d02-concept.mjs <pasta nova> [fator DPI]. LIA_QA_ELECTRON aponta outro electron.exe.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32')
assert.ok(process.argv[2], 'Informe uma pasta de evidência que ainda não existe.')
const scale = Number(process.argv[3] || '1')
const destination = resolve(process.argv[2])
await mkdir(destination)
const desktop = fileURLToPath(new URL('../', import.meta.url))
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'lia-d02-visual-'))
const [appData, home, local] = ['roaming', 'produto', 'local'].map(name => join(profile, name))
await Promise.all([appData, home, local].map(path => mkdir(path)))

const model = 'lia-local-qa'
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.url === '/v1/models')
    return response.end(JSON.stringify({ data: [{ id: model }] }))
  request.resume()
  response.end(JSON.stringify({ choices: [{ message: { content: 'Pronta.' } }] }))
})
server.listen(0, '127.0.0.1')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LIA_|ELECTRON_|APP_USER_DATA_PATH$|NODE_OPTIONS$)/i.test(name)))
const report = { source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: desktop, encoding: 'utf8' }).trim(), dpiOverride: scale, result: 'FAIL', captures: [], checks: {} }
let app
try {
  await once(server, 'listening')
  app = await _electron.launch({
    executablePath: process.env.LIA_QA_ELECTRON || join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [...(scale === 1 ? [] : ['--force-device-scale-factor=' + scale]), join(desktop, 'out', 'main', 'index.js')],
    env: { ...env, APPDATA: appData, LOCALAPPDATA: local, LIA_USER_DATA: home, LIA_ISOLATED_PREVIEW: '1' },
  })
  report.electron = await app.evaluate(() => process.versions.electron)
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const button = name => page.getByRole('button', { name, exact: true })
  async function resize(width, height) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
    await page.waitForFunction(size => Math.abs(innerWidth - size[0]) < 2 && Math.abs(innerHeight - size[1]) < 2, [width, height])
  }
  async function capture(name) {
    const file = join(destination, name + '.png')
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' })
    report.captures.push({ name, sha256: createHash('sha256').update(await readFile(file)).digest('hex') })
  }
  async function measure(label) {
    report.checks[label] = await page.evaluate(() => {
      const stageElement = document.querySelector('.stage')
      const clipped = [...document.querySelectorAll('.ov-panel, .ov .lc-card, .lc-status .lia-status-chip, .nav-item')]
        .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className)
      const voiceAction = stageElement.querySelector('.speak-card button')
      const voicePanel = voiceAction?.closest('.ov-panel')
      const voiceBottomGap = voicePanel && voicePanel.getBoundingClientRect().bottom - voiceAction.getBoundingClientRect().bottom
      return { horizontalOverflow: stageElement.scrollWidth - stageElement.clientWidth, verticalScroll: stageElement.scrollHeight - stageElement.clientHeight, clipped, voiceBottomGap }
    })
  }
  const sizes = [[1320, 860, 'wide'], [880, 660, 'compact']]

  await button('IA & Recursos').click()
  await button('Neste computador').waitFor()
  await page.locator('.editorial-art img').evaluate(image => image.decode())
  assert.equal(await page.locator('.provider-card, #ai-address').count(), 0)
  const fresh = await page.evaluate(async () => {
    const api = window.liaApi
    const catalog = await api.aiProviders()
    const states = await Promise.all(catalog.filter(item => item.availability === 'ready').map(item => api.aiConnectionGet(item.definitionId)))
    const product = await api.productConfig()
    return { attached: states.some(state => state.ok === false || state.selected || state.connectionId), model: !!product.snapshot?.provider?.chat?.preferred }
  })
  assert.deepEqual(fresh, { attached: false, model: false })
  report.checks.cleanProfile = true
  for (const [width, height, size] of sizes) {
    await resize(width, height)
    await capture('d02-configuracao-primeiro-uso-' + size)
    await measure('first-use-' + size)
    assert.ok(report.checks['first-use-' + size].horizontalOverflow <= 1)
  }
  await resize(1320, 860)
  await button('Um serviço na internet').click()
  await page.locator('.provider-card').first().waitFor()
  assert.equal(await page.locator('.provider-card[aria-pressed=true], #ai-address').count(), 0)
  report.checks.onlineRequiresExplicitService = true
  await button('Voltar às opções de IA').click()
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
  await button('Testar conexão').click()
  await page.getByText('Conversa de texto verificada. O modelo local retornou uma resposta.', { exact: true }).waitFor()
  report.checks.configureAndTest = true

  await button('Voltar à visão geral').click()
  await page.locator('.brain-model').waitFor()
  assert.equal(await page.locator('.brain-model').textContent(), model)
  for (const [width, height, size] of sizes) {
    await resize(width, height)
    await capture('d02-visao-geral-' + size)
    await measure('overview-' + size)
    const checks = report.checks['overview-' + size]
    if (checks.verticalScroll > 1) {
      await page.locator('.stage').evaluate(element => { element.scrollTop = element.scrollHeight })
      await capture('d02-visao-geral-' + size + '-fim')
      await page.locator('.stage').evaluate(element => { element.scrollTop = 0 })
    }
    assert.ok(checks.horizontalOverflow <= 1, 'Rolagem horizontal na visão geral ' + size)
    assert.deepEqual(checks.clipped, [], 'Conteúdo cortado na visão geral ' + size)
    if (size === 'compact')
      assert.equal(checks.verticalScroll, 0, 'Rolagem vertical na visão geral compacta')
    else
      assert.ok(checks.voiceBottomGap >= 0 && checks.voiceBottomGap <= 27, 'Espaço abaixo de Configurar voz na visão geral ampla')
  }

  // Teclado: da visão geral se chega à configuração e de volta; os atalhos de voz abrem a tela de voz.
  await resize(1320, 860)
  await page.getByRole('button', { name: 'Configurar', exact: true }).focus()
  // Ida e volta pelo teclado para o anel :focus-visible aparecer de fato.
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  report.checks.focusRing = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)
  assert.notEqual(report.checks.focusRing, 'none')
  await capture('d02-foco-teclado')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: /^IA local/ }).waitFor()
  await button('Voltar à visão geral').focus()
  await page.keyboard.press('Enter')
  await page.locator('.brain-model').waitFor()
  await button('Configurar voz').click()
  await page.locator('.voice-header h2').waitFor()
  report.checks.keyboardAndVoiceLink = true
  await button('IA & Recursos').click()
  await page.locator('.brain-model').waitFor()
  report.checks.persistedAfterNavigation = true
  report.checks.unnamedButtons = await page.evaluate(() => [...document.querySelectorAll('button')]
    .filter(element => !(element.getAttribute('aria-label') || element.textContent.trim())).length)
  assert.equal(report.checks.unnamedButtons, 0)
  report.checks.metrics = await app.evaluate(({ app }) => ({
    processes: app.getAppMetrics().length,
    workingSetMiB: Math.round(app.getAppMetrics().reduce((total, item) => total + item.memory.workingSetSize, 0) / 1024),
  }))
  assert.deepEqual(errors, [])
  report.result = 'PASS'
}
finally {
  await app?.close()
  server.close()
  await writeFile(join(destination, 'relatorio.json'), JSON.stringify(report, null, 2) + '\n')
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  console.log(JSON.stringify(report.checks), report.result)
}
