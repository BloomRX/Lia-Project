import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32', 'O gate usa o Electron no Windows.')
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-memory-note-'))
console.log('Evidências em ' + root)
const requests = []
const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request)
    chunks.push(chunk)
  requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({ choices: [{ message: { content: reply(requests.length) } }] }))
})

const note = 'A calibração da antena usa a faixa violeta.'
const initialQuestion = 'Podemos continuar?'
const localVoiceNotice = 'Para ouvir uma resposta que usa uma nota, selecione uma voz local.'
const reply = index => 'Resposta sintética ' + index + (index === 1 ? '. ' + note : '')
const report = { result: 'FAIL', service: 'HTTP sintético em loopback', checks: {}, rendererErrors: 0, exitCodes: [] }
let app
let phase = 'provisionamento'

async function openStage() {
  app = await _electron.launch({
    executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [join(stage, 'out', 'main', 'index.js')],
    env: { ...process.env, LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'profile') },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', () => { report.rendererErrors++ })
  report.electron = await app.evaluate(() => process.versions.electron)
  return page
}
async function closeStage() {
  const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(20_000) })
  await app.close()
  const exit = await exited
  report.exitCodes.push(exit[0])
  assert.deepEqual(exit, [0, null])
  app = undefined
}
async function openPanel(page, section, panel) {
  if (!(await page.locator(panel).isVisible()))
    await page.getByText(section, { exact: true }).click()
}
async function createProject(page, name) {
  await openPanel(page, 'Histórico da conversa', '#conversation')
  await page.getByLabel('Nome do novo projeto', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Criar projeto com conversa', exact: true }).click()
  await page.waitForFunction(expected => document.querySelector('#conversation').selectedOptions[0]?.textContent.startsWith(expected), name)
}
async function selectNote(page) {
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByRole('button', { name: 'Usar no próximo envio', exact: true }).click()
  await page.getByText('Nota para o próximo envio com IA local · ' + note, { exact: true }).waitFor()
}
async function submit(page, text, index) {
  await page.getByLabel('Mensagem', { exact: true }).fill(text)
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.getByText('Lia: ' + reply(index), { exact: true }).waitFor()
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const providerId = 'local-chat'
  const modelId = 'memory-note-gate'
  await Promise.all([
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      provider: { chat: { preferred: { providerId, modelId } } },
      setup: { completed: true },
      voice: { enabled: true, autoPlay: true, tts: { preferred: { providerId: 'openai-audio-speech', voiceId: 'alloy' } } },
    })),
    writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1, revision: 1,
      records: [{
        id: providerId, providerId, definitionId: providerId, type: 'http', protocol: 'chat-completions',
        baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        modelIds: [modelId], adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true, metadata: {}, credentialRef: { scope: providerId, key: 'apiKey' },
      }],
      tombstones: [], migration: { version: 1, imported: [] },
    })),
  ])

  phase = 'criação da nota'
  let page = await openStage()
  await createProject(page, 'Projeto Antena')
  await page.getByLabel('Guardar histórico', { exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByLabel('Usar minhas notas', { exact: true }).check()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  await page.getByLabel('Nova nota', { exact: true }).fill(note)
  await page.locator('#memory-scope').selectOption('project')
  await page.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await page.getByText('Nota salva.', { exact: true }).waitFor()
  await selectNote(page)
  await page.getByRole('button', { name: 'Retirar nota do envio', exact: true }).click()
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#message').evaluate(element => document.activeElement === element), true)
  report.checks.noteCanBeRemoved = true
  await selectNote(page)
  assert.equal(requests.length, 0)
  await closeStage()

  phase = 'retomada'
  page = await openStage()
  assert.equal(await page.locator('#chat-memory').isHidden(), true)
  await selectNote(page)
  await page.locator('#chat-memory').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(root, 'nota-selecionada.png') })
  report.checks.notePersistsAndSelectionIsTemporary = true

  phase = 'envio explícito'
  const chosen = await page.evaluate(async () => {
    const state = await window.liaStageMemory.get()
    const entry = state.value.entries[0]
    const history = await window.liaStageChat.history()
    return { id: entry.id, updatedAt: entry.updatedAt, conversationId: history.activeId }
  })
  await submit(page, initialQuestion, 1)
  assert.equal(requests[0].messages.at(-1).role, 'user')
  assert.ok(requests[0].messages.at(-1).content.startsWith(initialQuestion + '\n\n'))
  assert.ok(requests[0].messages.at(-1).content.includes(note))
  assert.equal(requests[0].messages[0].content.includes(note), false)
  assert.equal(requests[0].tools, undefined)
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  report.checks.selectedNoteInUserTurnOnly = true

  phase = 'proteção da voz'
  await page.getByText(localVoiceNotice, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Ouvir resposta', exact: true }).click()
  await page.getByText(localVoiceNotice, { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.liaStageChat.speak()), { ok: false, code: 'local-only' })
  assert.equal(requests.length, 1)
  report.checks.remoteSpeechRefusedForSelectedNote = true

  phase = 'turno seguinte'
  await closeStage()
  page = await openStage()
  await page.getByText('Lia: ' + reply(1), { exact: true }).waitFor()
  assert.equal(await page.locator('#chat-memory').isHidden(), true)
  await submit(page, 'E agora?', 2)
  assert.deepEqual(requests[1].messages.slice(1), [{ role: 'user', content: 'E agora?' }])
  report.checks.noImplicitReuse = true

  phase = 'troca de projeto'
  await selectNote(page)
  await createProject(page, 'Projeto Farol')
  await page.locator('#chat-memory').waitFor({ state: 'hidden' })
  assert.equal(await page.getByText(note, { exact: true }).count(), 0)
  assert.deepEqual(await page.evaluate(reference => window.liaStageChat.send('Continuamos?', undefined, false, reference), chosen),
    { ok: false, code: 'memory-note-unavailable' })
  assert.equal(requests.length, 2)
  report.checks.crossProjectRefusedBeforeRequest = true

  await closeStage()
  assert.equal(report.rendererErrors, 0)
  report.result = 'PASS'
}
catch (error) {
  report.failurePhase = phase
  throw error
}
finally {
  await app?.close().catch(() => { report.result = 'FAIL' })
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(report.result + ' · ' + root)
}
