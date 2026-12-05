import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32')
const { values } = parseArgs({ options: { 'packaged-stage': { type: 'string' } } })
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex')
let packaged
if (values['packaged-stage'] !== undefined) {
  assert.ok(isAbsolute(values['packaged-stage']), 'Informe o caminho absoluto do Stage empacotado.')
  const executable = await realpath(values['packaged-stage'])
  assert.equal(basename(executable).toLowerCase(), 'liastage.exe')
  const archive = await realpath(join(dirname(executable), 'resources', 'app.asar'))
  packaged = { executable, archive, asarSha256: await hash(archive), verifiedLaunches: 0 }
}
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-microphone-restart-'))
const profile = join(root, 'profile')
const selected = 'lia-test-headset'
const report = { result: 'FAIL', deviceInventory: 'synthetic', microphoneCapture: false, packaged, checks: {}, exitCodes: [] }
let app

async function openStage() {
  app = await _electron.launch({
    executablePath: packaged?.executable ?? join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: packaged ? [] : [join(stage, 'out', 'main', 'index.js')],
    env: { ...process.env, LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: profile },
  })
  const runtime = await app.evaluate(({ app }) => ({
    packaged: app.isPackaged, executable: process.execPath, archive: app.getAppPath(),
    electron: process.versions.electron, profile: app.getPath('userData'),
  }))
  assert.equal(runtime.packaged, Boolean(packaged))
  assert.equal(await realpath(runtime.profile), await realpath(profile))
  report.electron = runtime.electron
  if (packaged) {
    const archive = await realpath(runtime.archive)
    assert.equal(await realpath(runtime.executable), packaged.executable)
    assert.equal(archive, packaged.archive)
    assert.equal(await hash(archive), packaged.asarSha256)
    packaged.verifiedLaunches++
  }
  const page = await app.firstWindow()
  page.setDefaultTimeout(5_000)
  await page.getByRole('button', { name: 'Gravar mensagem', exact: true }).waitFor()
  await page.evaluate(() => {
    window.microphoneFixture = { inventory: [], requests: [] }
    navigator.mediaDevices.enumerateDevices = async () => window.microphoneFixture.inventory
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.microphoneFixture.requests.push(constraints)
      throw new DOMException('Dispositivo indisponível no ensaio', 'NotFoundError')
    }
  })
  return page
}

async function showDevices(page, ...ids) {
  await page.evaluate((values) => {
    window.microphoneFixture.inventory = values.map(deviceId => ({ kind: 'audioinput', deviceId, label: deviceId }))
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  }, ids)
}

async function closeStage() {
  const closed = once(app.process(), 'exit', { signal: AbortSignal.timeout(10_000) })
  await app.close()
  const exit = await closed
  app = undefined
  report.exitCodes.push(exit[0])
  assert.deepEqual(exit, [0, null])
}

try {
  let page = await openStage()
  const picker = () => page.getByLabel('Microfone', { exact: true })
  await showDevices(page, 'lia-test-primary', selected)
  await picker().selectOption(selected)
  assert.equal(await picker().inputValue(), selected)
  await closeStage()

  page = await openStage()
  await showDevices(page, 'lia-test-primary', selected)
  await picker().locator('option', { hasText: selected }).waitFor({ state: 'attached' })
  assert.equal(await picker().inputValue(), selected, 'O Stage deve retomar o dispositivo escolhido no mesmo perfil')
  assert.deepEqual(await page.evaluate(() => window.microphoneFixture.requests), [])
  report.checks.selectionRestoredWithoutCapture = true

  await showDevices(page, '')
  await picker().locator('option', { hasText: 'Microfone escolhido' }).waitFor({ state: 'attached' })
  assert.equal(await picker().inputValue(), selected)
  report.checks.selectionSurvivesHiddenInventory = true

  await showDevices(page, 'lia-test-primary')
  await page.getByText('O microfone escolhido não está na lista. Conecte-o ou selecione outro.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Gravar mensagem', exact: true }).click()
  await page.getByText('O microfone solicitado não está disponível.', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.microphoneFixture.requests), [{ audio: { deviceId: { exact: selected } } }])
  report.checks.unavailableDeviceDoesNotOpenDefault = true

  await showDevices(page, 'lia-test-primary', selected)
  await picker().locator('option', { hasText: selected }).waitFor({ state: 'attached' })
  assert.equal(await picker().inputValue(), selected)
  await picker().selectOption('')
  await closeStage()

  page = await openStage()
  await showDevices(page, selected)
  await picker().locator('option', { hasText: selected }).waitFor({ state: 'attached' })
  assert.equal(await picker().inputValue(), '')
  assert.deepEqual(await page.evaluate(() => window.microphoneFixture.requests), [])
  report.checks.explicitDefaultRestoredOnNextStart = true
  await closeStage()
  report.result = 'PASS'
}
finally {
  await app?.close()
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`${report.result} · ${root}`)
}
