import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

import { createHubSkillFixture, fixtureSkill } from './check-hub-skill-cli.mjs'

const hubCommit = 'd668fcce3d1afc935da5ee8a03c3d6b0f0c94661'
const [cli, python, hubSource] = process.argv.slice(2)
assert.equal(process.platform, 'win32')
assert.ok(process.argv.length === 5 && [cli, python, hubSource].every(path => isAbsolute(path)),
  'Informe caminhos absolutos para a CLI Windows, Python e checkout do Hub.')
for (const executable of [cli, python])
  assert.ok(/\.exe$/i.test(executable) && (await lstat(executable)).isFile(), 'Executável Windows inválido.')
assert.equal(execFileSync('git', ['-C', hubSource, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), hubCommit)


const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const electronExecutable = await realpath(join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'))
const evidence = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-hub-recovery-'))
const pinnedSource = join(evidence, 'pinned-source')
const archive = join(evidence, 'hub-source.zip')
await mkdir(pinnedSource)
execFileSync('git', ['-C', hubSource, 'archive', '--format=zip', `--output=${archive}`, hubCommit, 'src/lia_agenthub'], { windowsHide: true })
// Load only the archive from the pinned commit. Local Python modules are excluded.
execFileSync(python, ['-I', '-B', '-m', 'zipfile', '--extract', archive, pinnedSource], { windowsHide: true })
const profile = join(evidence, 'profile')
const hubHome = join(evidence, 'hub')
await mkdir(hubHome)
const sentinel = 'SENTINELA FORA DA SELEÇÃO DO GATE'
const requestFile = join(profile, 'lia-stage-hub-request.json')
const reportPath = join(evidence, 'report.json')
const report = {
  result: 'FAIL', platform: process.platform, arch: process.arch, hubCommit,
  executableSha256: createHash('sha256').update(await readFile(cli)).digest('hex'),
  sourceArchiveSha256: createHash('sha256').update(await readFile(archive)).digest('hex'),
  firstValidator: 'controlled Python barrier on real Broker and SQLite',
  confirmation: 'injected Electron Main dialog response',
  checks: {},
}
let app
let worker
let fixture
let grant
let phase = 'provisionamento'
console.log(`Evidências em ${evidence}`)

function assertRedacted(value) {
  const privateValues = [fixture?.token, grant?.grantId, fixtureSkill, sentinel].filter(Boolean)
  for (const privateValue of privateValues) {
    assert.ok(!value.includes(privateValue) && !value.includes(JSON.stringify(privateValue).slice(1, -1)),
      'O gate encontrou dados privados na projeção.')
  }
}

function success(response) {
  assert.equal(response.ok, true, 'Chamada esperada foi recusada.')
  return response.result
}

function ledger(taskId) {
  return success(fixture.call('audit', { taskId })).events.map(event => event.state)
}

async function openStage(grantId, beforePanel) {
  const env = {
    ...process.env, LIA_USER_DATA: profile, LIA_STAGE_PROFILE_DIR: profile,
    LIA_AGENTHUB_CLI: cli, LIA_AGENTHUB_EXECUTION_HOME: hubHome,
    LIA_AGENTHUB_CONSUMER_TOKEN: fixture.token,
  }
  delete env.LIA_AGENTHUB_GRANT_ID
  if (grantId)
    env.LIA_AGENTHUB_GRANT_ID = grantId
  app = await _electron.launch({
    executablePath: electronExecutable,
    args: [join(stage, 'out', 'main', 'index.js')], env,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  beforePanel?.()
  await page.getByText('Lia Agent Hub', { exact: true }).click()
  return page
}

async function confirm(button, message) {
  await app.evaluate(({ dialog }, expected) => {
    dialog.showMessageBox = async (owner, options) => {
      if (!owner || owner.isDestroyed() || options.defaultId !== 0 || options.cancelId !== 0
        || options.buttons[0] !== 'Cancelar' || options.buttons[1] !== expected.button || options.message !== expected.message)
        throw new Error('Diálogo de autorização incompatível.')
      return { response: 1, checkboxChecked: false }
    }
  }, { button, message })
}

async function closeStage() {
  const [[exitCode, signal]] = await Promise.all([
    once(app.process(), 'exit', { signal: AbortSignal.timeout(20_000) }), app.close(),
  ])
  assert.equal(exitCode, 0)
  assert.equal(signal, null)
  app = undefined
}

async function stopChild(child) {
  assert.ok(child.pid && child.exitCode === null && child.signalCode === null, 'Processo do gate saiu antes da interrupção.')
  assert.equal(child.kill(), true, 'Não foi possível interromper o processo do gate.')
  const [code, signal] = await once(child, 'exit', { signal: AbortSignal.timeout(10_000) })
  assert.ok(code !== 0 || signal, 'Encerramento abrupto não observado.')
}

const pythonWorker = String.raw`
import json
from pathlib import Path
import sys
from threading import Event
import time

sys.path.insert(0, str(Path(sys.argv[1]) / 'src'))
from lia_agenthub.adapters import supervised_execution as execution

def await_parent(_text):
    print(json.dumps({'phase': 'validator-entered', 'observedAt': time.time_ns() // 1_000_000}), flush=True)
    Event().wait()

execution.validate_skill = await_parent
execution.Broker(Path(sys.argv[2]) / 'SupervisedExecution').call(json.load(sys.stdin))
`

async function startBlocked(taskId) {
  worker = spawn(python, ['-I', '-B', '-u', '-c', pythonWorker, pinnedSource, hubHome], {
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  })
  worker.stderr.resume()
  const lines = createInterface({ input: worker.stdout })
  const done = new AbortController()
  const signal = AbortSignal.any([done.signal, AbortSignal.timeout(10_000)])
  const ready = Promise.race([
    once(lines, 'line', { signal }).then(([line]) => JSON.parse(line)),
    once(worker, 'exit', { signal }).then(() => { throw new Error('Executor saiu sem alcançar a barreira.') }),
  ])
  worker.stdin.on('error', () => done.abort())
  worker.stdin.end(JSON.stringify({ schemaVersion: 1, token: fixture.token, action: 'startRecoverable', taskId }))
  try {
    const marker = await ready
    assert.equal(marker.phase, 'validator-entered')
    assert.ok(Number.isSafeInteger(marker.observedAt) && marker.observedAt > 0)
    return marker.observedAt
  }
  finally {
    done.abort()
    lines.close()
  }
}

try {
  fixture = createHubSkillFixture(cli, hubHome)
  grant = fixture.grant(300)
  phase = 'opt-in'
  const optIn = success(fixture.call('discoverRecovery'))
  assert.deepEqual(optIn, { leaseSeconds: 5, maxAttempts: 2, actions: ['lookupRequest', 'startRecoverable', 'recover'] })
  report.checks.optIn = true

  phase = 'fila e registro no perfil'
  const first = await openStage(grant.grantId)
  report.electron = await app.evaluate(() => process.versions.electron)
  await confirm('Validar', 'Enviar a seleção ao validador local do Hub?')
  const submitted = await first.evaluate(text => window.liaStageHub.validateSkill(text), fixtureSkill)
  assert.equal(submitted.ok, true)
  assert.equal(submitted.value.state, 'queued')
  const { taskId } = submitted.value
  assert.match(taskId, /^[0-9a-f]{32}$/)
  const requestText = await readFile(requestFile, 'utf8')
  const entry = JSON.parse(requestText)
  assert.deepEqual(Object.keys(entry).sort(), ['requestId', 'version'])
  assert.equal(entry.version, 1)
  assert.match(entry.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assertRedacted(requestText)
  assertRedacted(JSON.stringify(submitted))
  const queued = success(fixture.call('lookupRequest', { requestId: entry.requestId }))
  assert.equal(queued.taskId, taskId)
  assert.equal(queued.state, 'queued')
  report.checks.persistedOnlyRequestId = true

  phase = 'interrupção após running'
  const observedAt = await startBlocked(taskId)
  assert.equal(success(fixture.call('status', { taskId })).state, 'running')
  assert.deepEqual(ledger(taskId), ['queued', 'running'])
  await stopChild(worker)
  worker = undefined
  // Playwright starts Electron through cmd.exe on Windows. The inspector
  // identifies the Stage Main even when the child handle refers to the shell.
  const target = await app.evaluate(() => ({ pid: process.pid, executable: process.execPath }))
  assert.ok(Number.isSafeInteger(target.pid) && target.pid > 0 && target.pid !== process.pid)
  assert.equal((await realpath(target.executable)).toLowerCase(), electronExecutable.toLowerCase())
  const stageExited = once(app.process(), 'exit', { signal: AbortSignal.timeout(10_000) })
  assert.equal(process.kill(target.pid, 'SIGKILL'), true, 'A interrupção do Stage não foi iniciada.')
  const [stageCode, stageSignal] = await stageExited
  assert.ok(stageCode !== 0 || stageSignal, 'O Stage encerrou normalmente em vez de ser interrompido.')
  assert.throws(() => process.kill(target.pid, 0), { code: 'ESRCH' })
  report.interruptedStageMain = true
  report.afterAbruptExit = ledger(taskId)
  await app.close().catch(() => {})
  app = undefined
  assert.deepEqual(report.afterAbruptExit, ['queued', 'running'])
  report.checks.workerAndStageInterrupted = true

  phase = 'reabertura sem reexecução'
  const reopened = await openStage(undefined, () => { report.beforePanelOpened = ledger(taskId) })
  phase = 'visibilidade da retomada'
  const resume = reopened.getByRole('button', { name: 'Retomar validação com o Hub', exact: true })
  await resume.waitFor({ state: 'visible' })
  const restored = await reopened.evaluate(() => window.liaStageHub.skillStatus())
  report.restoredState = restored.task?.state ?? 'none'
  report.restoredProblem = restored.problem
  assert.equal(restored.task?.taskId, taskId)
  assert.equal(restored.task?.state, 'running')
  await delay(Math.max(0, observedAt + optIn.leaseSeconds * 1000 + 1 - Date.now()))
  assert.deepEqual(ledger(taskId), ['queued', 'running'])
  const input = reopened.locator('#hub-skill-text')
  assert.equal(await input.inputValue(), '')
  await reopened.screenshot({ path: join(evidence, 'restored-running.png'), fullPage: true })
  report.checks.reopenedWithoutGrantOrAutoStart = true

  phase = 'nova seleção e confirmação'
  await input.fill(fixtureSkill + sentinel)
  await input.evaluate((field, length) => field.setSelectionRange(0, length), fixtureSkill.length)
  await confirm('Retomar', 'Retomar a validação com o trecho selecionado?')
  await resume.click()
  await reopened.locator('#hub-skill-status').getByText(/Validação estrutural concluída.*Erros: 0/).waitFor()
  const projection = await reopened.evaluate(async () => ({
    hasResume: typeof window.liaStageHub.resumeSkill === 'function',
    status: await window.liaStageHub.skillStatus(),
    audit: await window.liaStageHub.skillAudit(),
  }))
  assert.equal(projection.hasResume, true)
  assert.equal(projection.status.task?.taskId, taskId)
  assert.equal(projection.status.task?.state, 'completed')
  assert.equal(projection.audit.ok, true)
  const states = ['queued', 'running', 'running', 'completed']
  assert.deepEqual(projection.audit.value.map(event => event.state), states)
  assert.deepEqual(ledger(taskId), states)
  const finished = success(fixture.call('lookupRequest', { requestId: entry.requestId }))
  assert.equal(finished.taskId, taskId)
  assert.deepEqual(finished.result.counts, { error: 0, warning: 0, info: 0, review: 0 })
  assertRedacted(JSON.stringify({ restored, projection, finished }))
  assert.equal(await readFile(requestFile, 'utf8'), requestText)
  report.checks.sameTaskAndNoPrivateProjection = true
  report.events = states
  await input.fill('')
  await reopened.screenshot({ path: join(evidence, 'recovered.png'), fullPage: true })
  phase = 'encerramento após a retomada'
  await closeStage()
  report.checks.closedNormally = true

  phase = 'encerramento com validação na fila'
  grant = fixture.grant(300)
  const closing = await openStage(grant.grantId)
  await confirm('Validar', 'Enviar a seleção ao validador local do Hub?')
  const queuedForClose = await closing.evaluate(text => window.liaStageHub.validateSkill(text), fixtureSkill)
  assert.equal(queuedForClose.ok, true)
  assert.equal(queuedForClose.value.state, 'queued')
  const closingTaskId = queuedForClose.value.taskId
  assert.notEqual(closingTaskId, taskId)
  await closeStage()
  assert.deepEqual(ledger(closingTaskId), ['queued', 'cancelled'])
  assert.equal(success(fixture.call('status', { taskId: closingTaskId })).state, 'cancelled')
  report.checks.normalCloseCancelsQueued = true
  report.result = 'PASS'
}
catch {
  report.failurePhase = phase
  process.exitCode = 1
}
finally {
  if (worker?.pid && worker.exitCode === null && worker.signalCode === null) {
    await stopChild(worker).catch(() => { process.exitCode = 1; report.result = 'FAIL' })
  }
  if (app)
    await app.close().catch(() => { process.exitCode = 1; report.result = 'FAIL' })
  const payload = JSON.stringify(report, null, 2)
  assertRedacted(payload)
  await writeFile(reportPath, payload, { flag: 'wx' })
  console.log(JSON.stringify({ result: report.result, reportPath, ...(report.failurePhase && { failurePhase: report.failurePhase }) }))
}
