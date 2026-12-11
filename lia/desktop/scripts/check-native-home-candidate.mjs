import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32')
const { values } = parseArgs({ options: { electron: { type: 'string' }, output: { type: 'string' } } })
assert.ok(values.electron && values.output, 'Informe --electron e --output.')
const executablePath = await realpath(values.electron)
assert.equal(basename(executablePath), 'electron.exe')
const desktop = fileURLToPath(new URL('../', import.meta.url))
const git = args => execFileSync('git', args, { cwd: desktop, encoding: 'utf8' }).trim()
assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '', 'A captura exige um SHA sem alterações rastreadas.')
const source = git(['rev-parse', 'HEAD'])
const profile = await mkdtemp(join(tmpdir(), 'lia-home-review-'))
const appData = join(profile, 'AppData')
await Promise.all([mkdir(appData), mkdir(values.output)])
const productPath = join(profile, 'lia-product.json')
const setup = async (completed, ready = false) => {
  await writeFile(productPath, JSON.stringify({
    setup: { completed },
    voice: { enabled: false },
    ...(ready && { provider: { chat: { preferred: { providerId: 'local-chat', modelId: 'home-review' } } } }),
  }))
}
let modelRequests = 0
const server = createServer((_request, response) => {
  modelRequests++
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ choices: [{ message: { content: 'Resposta de ensaio.' } }] }))
})
server.listen(0, '127.0.0.1')
let app
const report = { source, result: 'FAIL', electron: undefined, captures: [], modelRequests: 0 }

async function open() {
  app = await _electron.launch({
    executablePath,
    args: [join(desktop, 'out/main/index.js')],
    env: { ...process.env, APPDATA: appData, LIA_USER_DATA: profile },
  })
  report.electron = await app.evaluate(() => process.versions.electron)
  assert.equal(report.electron, '43.4.1')
  const page = await app.firstWindow()
  page.setDefaultTimeout(7000)
  return page
}

try {
  await once(server, 'listening')
  await writeFile(join(profile, 'lia-transports.json'), JSON.stringify({
    schemaVersion: 1, revision: 1,
    records: [{
      id: 'local-chat', providerId: 'local-chat', definitionId: 'local-chat', type: 'http',
      protocol: 'chat-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      modelIds: ['home-review'], adapterOptions: { localOnly: true, allowUnauthenticated: true },
      enabled: true, metadata: {}, credentialRef: { scope: 'local-chat', key: 'apiKey' },
    }],
    tombstones: [], migration: { version: 1, imported: [] },
  }))
  await setup(true, true)
  let page = await open()
  const button = name => page.getByRole('button', { name, exact: true })
  const firstRun = () => page.locator('.home-first-run')
  const readiness = () => page.locator('.home-status')

  async function capture(state, evidence, action, firstRunStep) {
    await page.locator('.home-title').filter({ hasText: /^\s*Lia\s*$/ }).waitFor()
    await evidence.waitFor()
    assert.equal(await action.isDisabled(), state === 'erro')
    await page.waitForFunction((guided) => {
      const voice = guided
        ? document.querySelector('.lia-titlebar .lc-status')?.textContent.includes('Voz: Desativada')
        : document.querySelector('.home-status-row')?.textContent.includes('voz: Desativada')
      return [...document.querySelectorAll('img.brand-mark, img.home-hero-image')].length === 2
        && [...document.querySelectorAll('img.brand-mark, img.home-hero-image')].every(img => img.complete && img.naturalWidth > 0)
        && voice
    }, firstRunStep !== undefined)
    for (const [mode, width, height] of [['wide', 1320, 860], ['compact', 880, 660]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
      await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height])
      await page.locator('.stage').evaluate(element => { element.scrollTop = 0 })
      const actionBounds = await action.boundingBox()
      const layout = await page.evaluate(() => {
        const rect = query => {
          const bounds = document.querySelector(query)?.getBoundingClientRect()
          return bounds?.toJSON()
        }
        const stage = document.querySelector('.stage')
        const firstRun = rect('.home-first-run')
        const voiceScope = firstRun ? '.lia-titlebar' : '.home-status-row'
        return {
          art: rect('.home-hero-visual'), hero: rect('.home-composition'), status: rect('.home-status'), firstRun,
          optionHeights: [...document.querySelectorAll('.home-first-run :is(.lc-setup-choice, .home-first-run-choice button)')].map(item => item.getBoundingClientRect().height),
          wideScrim: getComputedStyle(document.querySelector('.home-composition'), '::after').backgroundImage.startsWith('linear-gradient'),
          horizontalOverflow: stage.scrollWidth > stage.clientWidth,
          verticalScroll: stage.scrollHeight - stage.clientHeight,
          voiceIndicators: [...document.querySelectorAll(`${voiceScope} .lia-status-chip`)].filter(chip => /^voz:/i.test(chip.textContent.trim())).length,
          brandImage: document.querySelector('.brand-mark').getAttribute('src').includes('IconAppToolBar'),
        }
      })
      assert.equal(layout.voiceIndicators, 1)
      assert.equal(layout.brandImage, true)
      assert.equal(layout.horizontalOverflow, false)
      assert.equal(layout.wideScrim, mode === 'wide')
      assert.ok(layout.art.height >= layout.hero.height * 0.95 && layout.art.width >= layout.hero.width * 0.7)
      assert.ok(actionBounds && actionBounds.y >= 0 && actionBounds.y + actionBounds.height < height)
      assert.equal(Boolean(layout.firstRun), firstRunStep !== undefined)
      if (layout.firstRun) {
        assert.equal(await page.locator('.home-action, .home-status').count(), 0)
        if (mode === 'wide')
          assert.equal(layout.verticalScroll, 0)
        assert.ok(layout.firstRun.bottom <= height, JSON.stringify({ state, mode, layout }))
        const options = firstRunStep === 1
          ? ['Neste computador', 'Um serviço na internet', 'Configurar depois']
          : ['Texto e voz', 'Somente texto', 'Pular por agora']
        for (const name of options)
          assert.equal(await firstRun().getByRole('button', { name, exact: true }).isVisible(), true)
        assert.equal(layout.optionHeights.length, 2)
        if (firstRunStep === 2 && mode === 'compact')
          assert.equal(layout.optionHeights[0], layout.optionHeights[1])
      }
      else {
        assert.ok(layout.status.bottom <= height, JSON.stringify({ state, mode, layout }))
      }
      assert.equal(layout.art.left === layout.hero.left, mode === 'wide')
      const filename = `${mode}-${state}.png`
      const path = join(values.output, filename)
      await page.screenshot({ path, animations: 'disabled', caret: 'hide' })
      report.captures.push({
        state, mode, width, height, filename,
        sha256: createHash('sha256').update(await readFile(path)).digest('hex'),
        voiceIndicators: layout.voiceIndicators, horizontalOverflow: layout.horizontalOverflow,
        wideScrim: layout.wideScrim, ...(layout.firstRun && { optionHeights: layout.optionHeights }),
      })
    }
  }

  await capture('pronta', readiness().getByText('IA pronta', { exact: true }), button('Conversar com Lia'))
  await setup(true)
  await page.reload()
  await capture('configurar', page.getByText('IA a configurar', { exact: true }), button('Configurar IA'))
  await app.evaluate(({ ipcMain }) => {
    globalThis.homeRecovery = { allowRetry: false }
    ipcMain.removeHandler('lia:home-status')
    ipcMain.handle('lia:home-status', () => {
      if (!globalThis.homeRecovery.allowRetry)
        throw new Error('PRIVATE_HOME_REVIEW_SENTINEL')
      return { ai: { ready: false } }
    })
  })
  await page.reload()
  await capture('erro', page.getByText('Não foi possível verificar a prontidão.', { exact: true }), button('Conversar com Lia'))
  assert.equal(await page.getByText('PRIVATE_HOME_REVIEW_SENTINEL', { exact: false }).count(), 0)
  await app.evaluate(() => { globalThis.homeRecovery.allowRetry = true })
  await button('Tentar de novo').press('Enter')
  await button('Configurar IA').waitFor()
  assert.equal(await button('Configurar IA').isEnabled(), true)
  await app.close()
  app = undefined
  await setup(false)
  page = await open()
  await capture('primeiro-uso-passo1', firstRun().getByRole('heading', { name: 'Como a Lia vai pensar?', exact: true }), button('Neste computador'), 1)
  await button('Neste computador').click()
  await page.getByRole('checkbox', { name: 'Digitar o ID do modelo manualmente' }).check()
  await page.getByRole('textbox', { name: 'Modelo para conversar' }).fill('home-review')
  await button('Salvar conexão').click()
  await button('Continuar para voz').click()
  await capture('primeiro-uso-passo2', firstRun().getByRole('heading', { name: 'Como você quer ouvir a Lia?', exact: true }), button('Somente texto'), 2)
  await button('Somente texto').click()
  await button('Abrir conversa').waitFor()
  await button('Deixar a conversa para depois').click()
  await firstRun().waitFor({ state: 'detached' })
  const preferences = JSON.parse(await readFile(productPath, 'utf8'))
  assert.equal(preferences.setup.completed, true)
  assert.equal(preferences.voice.enabled, false)
  assert.equal(modelRequests, 0)
  report.checks = { readinessRecoveryFromInjectedIpcFailure: true, keyboardRetry: true, firstRunPersisted: true }
  report.result = 'PASS'
}
finally {
  await app?.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  report.modelRequests = modelRequests
  await writeFile(join(values.output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`${report.result} · ${values.output}`)
}
