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
try {
  app = await _electron.launch({
    executablePath: process.env.LIA_QA_ELECTRON || join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [...(scale === 1 ? [] : ['--force-device-scale-factor=' + scale]), join(desktop, 'out', 'main', 'index.js')],
    env: { ...env, APPDATA: appData, LOCALAPPDATA: local, LIA_USER_DATA: home, LIA_ISOLATED_PREVIEW: '1' },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  async function resize(width, height) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
    await page.waitForFunction(size => Math.abs(innerWidth - size[0]) < 2 && Math.abs(innerHeight - size[1]) < 2, [width, height])
  }
  async function shot(name) {
    for (const [width, height, size] of [[1320, 860, 'wide'], [880, 660, 'compact']]) {
      await resize(width, height)
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(destination, name + '-' + size + '.png'), animations: 'disabled', caret: 'hide' })
      report.screens[name + '-' + size] = await page.evaluate(() => {
        const stageElement = document.querySelector('.stage')
        return {
          horizontalOverflow: stageElement.scrollWidth - stageElement.clientWidth,
          verticalScroll: stageElement.scrollHeight - stageElement.clientHeight,
          unnamedButtons: [...document.querySelectorAll('button')].filter(item => !(item.getAttribute('aria-label') || item.textContent.trim())).length,
        }
      })
      if (report.screens[name + '-' + size].verticalScroll > 1) {
        await page.locator('.stage').evaluate(element => { element.scrollTop = element.scrollHeight })
        await page.screenshot({ path: join(destination, name + '-' + size + '-fim.png'), animations: 'disabled', caret: 'hide' })
        await page.locator('.stage').evaluate(element => { element.scrollTop = 0 })
      }
    }
  }
  await page.locator('.home-title').waitFor()
  await shot('inicio-primeiro-uso')
  await page.getByRole('button', { name: /^Somente texto/ }).click()
  await page.locator('.home-first-run').waitFor({ state: 'detached' })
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
