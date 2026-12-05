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
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method === 'GET' && request.url === '/v1/models') {
    response.end(JSON.stringify({ data: [{ id: model }] }))
  }
  else if (request.method === 'POST' && request.url === '/v1/chat/completions') {
    request.resume()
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
}
let app

try {
  await once(server, 'listening')
  app = await _electron.launch({
    executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [join(desktop, 'out', 'main', 'index.js')],
    env: { ...env, APPDATA: appData, LOCALAPPDATA: local, LIA_USER_DATA: home, LIA_ISOLATED_PREVIEW: '1' },
  })
  report.electron = await app.evaluate(({ app }) => {
    if (!app.getPath('userData').includes('lia-launcher-visual-'))
      throw new Error('Perfil visual fora do primeiro uso isolado.')
    return process.versions.electron
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12_000)
  assert.ok(await page.evaluate(async () => (await document.fonts.load('600 16px "Plus Jakarta Sans"')).length > 0))
  const button = (name) => page.getByRole('button', { name, exact: true })

  await page.getByRole('button', { name: /^Somente texto/ }).click()
  await button('IA & Recursos').click()
  await page.getByRole('button', { name: /^IA local/ }).click()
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

  const views = [
    { nav: 'Início', id: 'home', selector: '.home-title', art: '.home-hero-image' },
    { nav: 'IA & Recursos', id: 'ia', selector: '.ai-resources h2', art: '.editorial-art img' },
    { nav: 'Voz', id: 'voz', selector: '.voice-header h2', art: '.editorial-art img' },
    { nav: 'Diagnósticos', id: 'diagnosticos', selector: '.diag-header h2' },
  ]
  for (const [width, height, size] of [[1320, 860, 'wide'], [880, 660, 'compact']]) {
    await app.evaluate(({ BrowserWindow }, dimensions) => {
      BrowserWindow.getAllWindows()[0].setContentSize(...dimensions)
    }, [width, height])
    await page.waitForFunction(dimensions => innerWidth === dimensions[0] && innerHeight === dimensions[1], [width, height])
    for (const view of views) {
      await button(view.nav).click()
      await page.locator(view.selector).waitFor()
      if (view.art)
        await page.locator(view.art).evaluate(image => image.decode())
      if (view.id === 'home')
        await button('Conversar com Lia').waitFor()
      if (view.id === 'voz')
        await page.getByRole('heading', { name: 'Como a Lia fala' }).waitFor()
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
      const name = view.id + '-electron-' + size + '.png'
      const file = join(destination, name)
      await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' })
      report.captures.push({ name, width, height, sha256: createHash('sha256').update(await readFile(file)).digest('hex') })
    }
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
