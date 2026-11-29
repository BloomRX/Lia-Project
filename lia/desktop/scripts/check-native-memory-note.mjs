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
const longAnswer = 'Resposta longa da fixture. '.repeat(22).trim()
const reviewedNote = 'Levar as coordenadas do farol para a próxima reunião.'
const reply = index => index === 3 ? longAnswer : 'Resposta sintética ' + index + (index === 1 ? '. ' + note : '')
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
async function selectNote(page, text = note) {
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByRole('button', { name: 'Usar no próximo envio', exact: true }).click()
  await page.getByText('Nota para o próximo envio com IA local · ' + text, { exact: true }).waitFor()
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

  phase = 'criação de nota a partir da mensagem'
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByLabel('Usar minhas notas', { exact: true }).uncheck()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  assert.equal(await page.locator('#history-enabled').isChecked(), false)
  const turnText = 'Quero guardar o que decidimos.'
  await submit(page, turnText, 3)
  const chatDraft = page.getByLabel('Mensagem', { exact: true })
  const memoryDraft = page.getByLabel('Nova nota', { exact: true })
  await chatDraft.fill('Uma nova mensagem em preparo.')
  await memoryDraft.fill('Rascunho independente da Memória.')
  const fromUser = page.getByRole('button', { name: 'Criar nota — Você: ' + turnText, exact: true })
  const review = page.getByRole('dialog', { name: 'Criar nota da conversa' })
  await fromUser.press('Enter')
  await review.waitFor()
  const editor = review.getByLabel('Texto da nota', { exact: true })
  const scope = review.getByLabel('Escopo da nota', { exact: true })
  assert.equal(await editor.inputValue(), turnText)
  assert.equal(await editor.evaluate(element => element === document.activeElement), true)
  assert.equal(await scope.inputValue(), 'conversation')
  await editor.fill('Este rascunho será descartado.')
  await editor.press('Escape')
  await review.waitFor({ state: 'hidden' })
  assert.equal(await fromUser.evaluate(element => element === document.activeElement), true)
  assert.equal(await page.locator('#memory-entries > li').count(), 0)
  assert.equal(requests.length, 3)
  assert.equal(await chatDraft.inputValue(), 'Uma nova mensagem em preparo.')
  assert.equal(await memoryDraft.inputValue(), 'Rascunho independente da Memória.')
  report.checks.messageDraftCanBeCancelled = true

  const fromLia = page.getByRole('button', { name: /^Criar nota — Lia:/ })
  await fromLia.click()
  await review.waitFor()
  assert.equal(await editor.inputValue(), '')
  assert.equal(await review.getByText(/A mensagem tem mais de 500 caracteres/).isVisible(), true)
  await review.getByText('Ver mensagem de origem', { exact: true }).click()
  assert.equal(await review.locator('#note-review-source').textContent(), longAnswer)
  await review.getByText('Ver mensagem de origem', { exact: true }).click()
  await editor.fill(reviewedNote)
  await scope.selectOption('project')
  await page.screenshot({ path: join(root, 'revisao-de-nota.png') })
  await review.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Nota salva.')
  assert.equal(await fromLia.evaluate(element => element === document.activeElement), true)
  const saved = await page.evaluate(() => window.liaStageMemory.get())
  assert.equal(saved.value.enabled, false)
  assert.deepEqual(saved.value.entries.map(entry => [entry.text, entry.scope.kind]), [[reviewedNote, 'project']])
  assert.equal(requests.length, 3)
  assert.equal(await chatDraft.inputValue(), 'Uma nova mensagem em preparo.')
  assert.equal(await memoryDraft.inputValue(), 'Rascunho independente da Memória.')
  report.checks.reviewedTextSavedInProjectWithMemoryAndHistoryOff = true

  phase = 'retomada do texto revisado'
  await closeStage()
  page = await openStage()
  await openPanel(page, 'Memória', '#memory-controls')
  await page.getByText(reviewedNote, { exact: true }).waitFor()
  assert.equal(await page.getByText('Lia: ' + longAnswer, { exact: true }).count(), 0)
  await page.getByLabel('Usar minhas notas', { exact: true }).check()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  await openPanel(page, 'Histórico da conversa', '#conversation')
  await page.getByLabel('Guardar histórico', { exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await selectNote(page, reviewedNote)
  await submit(page, 'Podemos seguir?', 4)
  assert.equal(requests.length, 4)
  const resumed = requests[3].messages.at(-1)
  assert.ok(resumed.content.includes(reviewedNote))
  assert.equal(resumed.content.includes(longAnswer), false)
  const antenna = await page.locator('#conversation option').filter({ hasText: /^Projeto Antena/ }).getAttribute('value')
  assert.ok(antenna)
  await page.locator('#conversation').selectOption(antenna)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, antenna)
  await page.getByText(note, { exact: true }).waitFor()
  assert.equal(await page.getByText(reviewedNote, { exact: true }).count(), 0)
  report.checks.reviewedNoteResumesAfterRestartAndStaysInProject = true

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
