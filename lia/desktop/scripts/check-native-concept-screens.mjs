// Capturas das telas pelo sistema dos concepts, no Electron real com perfil isolado.
// Uso: node scripts/check-native-concept-screens.mjs <pasta nova> [fator DPI]. LIA_QA_ELECTRON aponta outro electron.exe.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
const profile = await mkdtemp(join(tmpdir(), 'lia-concept-visual-'))
const [appData, home, local] = ['roaming', 'produto', 'local'].map(name => join(profile, name))
await Promise.all([appData, home, local].map(path => mkdir(path)))
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LIA_|ELECTRON_|APP_USER_DATA_PATH$|NODE_OPTIONS$)/i.test(name)))
const report = { dpiOverride: scale, result: 'FAIL', screens: {} }
let app
const errors = []
async function launch() {
  app = await _electron.launch({
    executablePath: process.env.LIA_QA_ELECTRON || join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [...(scale === 1 ? [] : ['--force-device-scale-factor=' + scale]), join(desktop, 'out', 'main', 'index.js')],
    env: { ...env, APPDATA: appData, LOCALAPPDATA: local, LIA_USER_DATA: home, LIA_ISOLATED_PREVIEW: '1' },
  })
  const window = await app.firstWindow()
  window.setDefaultTimeout(15_000)
  window.on('pageerror', error => errors.push(error.message))
  return window
}
try {
  let page = await launch()
  const button = name => page.getByRole('button', { name, exact: true })
  async function keyFocus(target) {
    await target.waitFor()
    for (let index = 0; index < 50; index++) {
      if (await target.evaluate(element => element === document.activeElement)) {
        assert.ok(await target.evaluate(element => element.matches(':focus-visible') && getComputedStyle(element).outlineStyle !== 'none'), 'Controle sem foco visível.')
        return
      }
      await page.keyboard.press('Tab')
    }
    assert.fail('Controle não alcançado com Tab.')
  }
  async function enter(name) {
    await keyFocus(button(name))
    await page.keyboard.press('Enter')
  }
  async function resize(width, height) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
    await page.waitForFunction(size => Math.abs(innerWidth - size[0]) < 2 && Math.abs(innerHeight - size[1]) < 2, [width, height])
  }
  async function shot(name) {
    for (const [width, height, size] of [[1320, 860, 'wide'], [880, 660, 'compact']]) {
      await resize(width, height)
      await page.waitForTimeout(250)
      await page.locator('.stage').evaluate(element => { element.scrollTop = 0 })
      await page.screenshot({ path: join(destination, name + '-' + size + '.png'), animations: 'disabled', caret: 'hide' })
      const checks = await page.evaluate(() => {
        const stageElement = document.querySelector('.stage')
        const flow = stageElement.querySelector('.home-first-run, .home-resume, .ai-first-run')?.getBoundingClientRect()
        const viewport = stageElement.getBoundingClientRect()
        const homeFlowOpen = !!stageElement.querySelector('.home-first-run')
        return {
          horizontalOverflow: stageElement.scrollWidth - stageElement.clientWidth,
          verticalScroll: stageElement.scrollHeight - stageElement.clientHeight,
          unnamedButtons: [...document.querySelectorAll('button')].filter(item => !(item.getAttribute('aria-label') || item.textContent.trim() || item.getAttribute('aria-labelledby'))).length,
          flowClipped: !!flow && (flow.bottom > viewport.bottom + 1 || flow.right > viewport.right + 1 || flow.top < viewport.top - 1),
          homeFlowOpen,
          duplicateHomeControls: homeFlowOpen && !!stageElement.querySelector('.home-action, .home-status-row, .home-hint'),
        }
      })
      report.screens[name + '-' + size] = checks
      if (checks.verticalScroll > 1) {
        await page.locator('.stage').evaluate(element => { element.scrollTop = element.scrollHeight })
        await page.screenshot({ path: join(destination, name + '-' + size + '-fim.png'), animations: 'disabled', caret: 'hide' })
        await page.locator('.stage').evaluate(element => { element.scrollTop = 0 })
      }
      assert.ok(checks.horizontalOverflow <= 1, 'Rolagem horizontal em ' + name + '-' + size)
      assert.equal(checks.unnamedButtons, 0)
      assert.equal(checks.flowClipped, false, 'Primeiro uso cortado em ' + name + '-' + size)
      assert.equal(checks.duplicateHomeControls, false, 'Ações repetidas no primeiro uso em ' + name + '-' + size)
      if (checks.homeFlowOpen && size === 'wide')
        assert.equal(checks.verticalScroll, 0, 'Rolagem vertical no primeiro uso em ' + name + '-wide')
    }
  }
  await button('Neste computador').waitFor()
  await page.locator('.home-hero-image').evaluate(image => image.decode())
  await shot('primeiro-uso-passo1')
  await shot('inicio-primeiro-uso')
  await enter('Configurar depois')
  await enter('Continuar configuração')
  await enter('IA & Recursos')
  await button('Neste computador').waitFor()
  await shot('ia-sem-modelo')
  await enter('Início')
  await page.locator('.home-first-run').getByRole('button', { name: 'Neste computador', exact: true }).waitFor()
  assert.equal(await page.locator('.home-resume, .provider-card, #ai-address').count(), 0)
  await enter('Neste computador')
  await keyFocus(page.getByRole('checkbox', { name: 'Digitar o ID do modelo manualmente' }))
  await page.keyboard.press('Space')
  await keyFocus(page.getByRole('textbox', { name: 'Modelo para conversar' }))
  await page.keyboard.type('lia-primeiro-uso-qa')
  await enter('Salvar conexão')
  await enter('Continuar para voz')
  await button('Somente texto').waitFor()
  await shot('primeiro-uso-passo2')
  await enter('Pular por agora')
  await button('Continuar de onde parou').waitFor()
  await app.close()
  app = undefined
  page = await launch()
  await button('Continuar de onde parou').waitFor()
  await shot('primeiro-uso-retomar')
  await enter('Continuar de onde parou')
  await enter('Somente texto')
  await button('Abrir conversa').waitFor()
  await shot('primeiro-uso-passo3')
  await enter('Deixar a conversa para depois')
  await page.locator('.home-first-run').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.home-resume').count(), 0)
  report.keyboardAndResume = true
  await shot('inicio')
  for (const [label, name, ready] of [['Voz', 'voz', '.voice-header h2'], ['Diagnósticos', 'diagnosticos', '.stage--diagnostics'], ['Configuração', 'configuracao', 'select[name=language]']]) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.locator(ready).first().waitFor()
    await page.waitForTimeout(600)
    await shot(name)
  }
  assert.deepEqual(errors, [])
  report.result = 'PASS'
}
finally {
  await app?.close()
  await writeFile(join(destination, 'relatorio.json'), JSON.stringify(report, null, 2) + '\n')
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  console.log(JSON.stringify(report.screens), report.result)
}
