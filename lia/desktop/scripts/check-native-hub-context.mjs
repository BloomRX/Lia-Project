import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

const [cli, fixture, evidence] = process.argv.slice(2)
assert.equal(process.platform, 'win32')
assert.ok(process.argv.length === 5 && [cli, fixture, evidence].every(path => isAbsolute(path)),
  'Informe caminhos absolutos da CLI Windows, fixture de Skill e uma pasta nova de evidências.')

const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const executablePath = await realpath(join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'))
const lock = join(fixture, 'lock.json')
const packagePath = (await readFile(join(fixture, 'bundle-path.txt'), 'utf8')).trim()
const member = 'references/guia.md'
const context = await readFile(join(fixture, 'source', member))
const pin = JSON.parse(await readFile(lock, 'utf8'))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
await mkdir(evidence)
const profile = join(evidence, 'profile')
const revocations = join(evidence, 'revogacoes.json')
const report = {
  result: 'FAIL',
  electron: null,
  cliSha256: digest(await readFile(cli)),
  memberSha256: digest(context),
  bytes: context.byteLength,
  dialogs: 'seleção e confirmação injetadas no Main do Electron Windows',
  checks: {},
}

const env = {
  ...process.env,
  LIA_USER_DATA: profile,
  LIA_STAGE_PROFILE_DIR: profile,
  LIA_AGENTHUB_CLI: cli,
  LIA_AGENTHUB_REVOCATIONS: revocations,
  LIA_AGENTHUB_HOME: join(evidence, 'hub-unused'),
}
for (const key of ['LIA_AGENTHUB_EXECUTION_HOME', 'LIA_AGENTHUB_CONSUMER_TOKEN', 'LIA_AGENTHUB_GRANT_ID'])
  delete env[key]

let app
let phase = 'abrir'
async function openStage() {
  app = await _electron.launch({ executablePath, args: [join(stage, 'out', 'main', 'index.js')], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByText('Lia Agent Hub', { exact: true }).click()
  await page.getByText('Leitura local de Skill', { exact: true }).click()
  return page
}

async function closeStage() {
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(20_000) })
  await app.close()
  assert.deepEqual(await exited, [0, null])
  app = undefined
}

async function choose(response) {
  await app.evaluate(({ dialog }, inputs) => {
    let selection = 0
    dialog.showOpenDialog = async (owner, options) => {
      if (!owner || owner.isDestroyed() || options.properties.join() !== 'openFile' || selection >= 2)
        throw new Error('Seletor de teste incompatível.')
      const file = selection++ === 0 ? inputs.lock : inputs.packagePath
      return { canceled: false, filePaths: [file] }
    }
    dialog.showMessageBox = async (owner, options) => {
      if (!owner || owner.isDestroyed() || options.defaultId !== 0 || options.cancelId !== 0
        || options.buttons[1] !== 'Ler arquivo' || !options.detail.split('\n').includes(inputs.member))
        throw new Error('Confirmação de teste incompatível.')
      return { response: inputs.response, checkboxChecked: false }
    }
  }, { lock, packagePath, member, response })
}

async function updateRevocations(revisions) {
  await writeFile(revocations, JSON.stringify({ revocationVersion: 1, revisions }))
}

try {
  await updateRevocations([])
  const page = await openStage()
  report.electron = await app.evaluate(() => process.versions.electron)
  const output = page.locator('#hub-context-result')
  const message = page.locator('#hub-context-status')
  const read = page.getByRole('button', { name: 'Escolher pacote e ler', exact: true })
  const memberField = page.getByLabel('Arquivo no pacote', { exact: true })
  const limitField = page.getByLabel('Limite de leitura em bytes', { exact: true })
  await memberField.fill(member)
  await limitField.fill(String(context.byteLength))
  const [memberRect, limitLabelRect, limitRect] = await Promise.all([
    memberField.boundingBox(),
    page.locator('label[for="hub-context-limit"]').boundingBox(),
    limitField.boundingBox(),
  ])
  assert.ok(memberRect && limitLabelRect && limitRect
    && memberRect.y + memberRect.height <= limitLabelRect.y
    && limitLabelRect.y + limitLabelRect.height <= limitRect.y,
  'O limite deve ter seu próprio rótulo entre os campos.')
  report.checks.stackedFields = true

  phase = 'consentimento'
  await choose(0)
  await read.click()
  await message.getByText('Leitura cancelada.', { exact: true }).waitFor()
  assert.equal(await output.inputValue(), '')
  report.checks.declined = true

  phase = 'leitura'
  await choose(1)
  await read.click()
  await output.waitFor({ state: 'visible' })
  assert.equal(await output.inputValue(), context.toString('utf8').replace(/\r\n/g, '\n'))
  assert.match(await message.textContent(), new RegExp(String(context.byteLength) + ' bytes$'))
  assert.equal(await page.locator('#hub-skill-text').inputValue(), '')
  await page.screenshot({ path: join(evidence, 'leitura-local.png') })
  report.checks.selectedText = true

  phase = 'franquia'
  await page.locator('#hub-context-limit').fill(String(context.byteLength - 1))
  await choose(1)
  await read.click()
  await message.getByText(/O Hub recusou/).waitFor()
  assert.equal(await output.inputValue(), '')
  report.checks.byteBudget = true

  phase = 'revogação'
  await updateRevocations([{ skillId: pin.skillId, revision: pin.revision, treeSha256: pin.treeSha256 }])
  await page.locator('#hub-context-limit').fill(String(context.byteLength))
  await choose(1)
  await read.click()
  await message.getByText(/O Hub recusou/).waitFor()
  assert.equal(await output.inputValue(), '')
  report.checks.revoked = true

  phase = 'reinício'
  await closeStage()
  const reopened = await openStage()
  assert.equal(await reopened.locator('#hub-context-result').inputValue(), '')
  assert.equal(await reopened.locator('#hub-context-member').inputValue(), 'SKILL.md')
  assert.equal(await reopened.locator('#hub-context-status').textContent(), '')
  await closeStage()
  report.checks.ephemeral = true
  report.result = 'PASS'
}
catch (error) {
  report.failurePhase = phase
  throw error
}
finally {
  await app?.close().catch(() => { report.result = 'FAIL' })
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(report.result + ' · ' + evidence)
}
