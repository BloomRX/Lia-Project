import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

assert.equal(process.platform, 'win32', 'Este gate usa o Electron para Windows.')
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const withVoice = process.argv.includes('--voice')
const kokoroVoice = process.argv.find(argument => argument.startsWith('--kokoro-voice='))?.slice('--kokoro-voice='.length)
assert.ok(kokoroVoice === undefined || ['pf_dora', 'pm_alex', 'pm_santa'].includes(kokoroVoice),
  'Informe um identificador de voz Kokoro conhecido.')
const withPublishedHub = process.argv.includes('--agent-hub')
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-history-'))
console.log(`Evidências em ${root}`)
const requests = []
const projectStep = 'Compare a amostra cobre-72 com a observação anterior.'
let heldSuggestion
const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request)
    chunks.push(chunk)
  requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  const requestBody = requests.at(-1)
  response.setHeader('Content-Type', 'application/json')
  if (requestBody.messages[0].content.startsWith('Suggest one concrete next step')) {
    if (heldSuggestion) {
      heldSuggestion.arrived.resolve()
      await heldSuggestion.release.promise
    }
    response.end(JSON.stringify({ choices: [{ message: { content: projectStep } }] }))
    return
  }
  if (requestBody.tools) {
    assert.equal(requestBody.tools.length, 1)
    assert.equal(requestBody.tools[0].function.name, 'lia_local_time')
    response.end(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'clock_fixture', type: 'function', function: { name: 'lia_local_time', arguments: '{}' } }] } }] }))
    return
  }
  if (requests.at(-1).messages.at(-1).content === 'Testar limite') {
    response.writeHead(429)
    response.end(JSON.stringify({ detail: 'fixture-private-upstream-body' }))
    return
  }
  response.end(JSON.stringify({ choices: [{ message: { content: `Resposta ${requests.length}` } }] }))
})
server.listen(0, '127.0.0.1')

let app
try {
  await once(server, 'listening')
  const providerId = 'local-chat'
  const modelId = 'history-gate'
  await Promise.all([
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      provider: { chat: { preferred: { providerId, modelId } } },
      setup: { completed: true },
    })),
    writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1,
      revision: 1,
      records: [{
        id: providerId,
        providerId,
        definitionId: providerId,
        type: 'http',
        protocol: 'chat-completions',
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        modelIds: [modelId],
        adapterOptions: { localOnly: true, allowUnauthenticated: true },
        enabled: true,
        metadata: {},
        credentialRef: { scope: providerId, key: 'apiKey' },
      }],
      tombstones: [],
      migration: { version: 1, imported: [] },
    })),
  ])
  if (kokoroVoice) {
    const appData = join(root, 'launcher-appdata')
    await mkdir(appData)
    const launchLauncher = () => _electron.launch({
      executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
      args: [fileURLToPath(new URL('../out/main/index.js', import.meta.url))],
      env: { ...process.env, APPDATA: appData, LIA_USER_DATA: root },
    })
    app = await launchLauncher()
    let launcher = await app.firstWindow()
    await launcher.getByRole('button', { name: 'Voz', exact: true }).click()
    const localVoice = launcher.getByLabel('Voz local', { exact: true })
    await localVoice.selectOption(kokoroVoice, { timeout: 10_000 })
    await launcher.getByRole('button', { name: 'Selecionar motor local', exact: true }).click()
    await launcher.getByText('Motor local selecionado.', { exact: true }).waitFor({ timeout: 10_000 })
    const invalidAccepted = await launcher.evaluate(() => window.liaApi.useLocalSpeech('invalid'))
    assert.equal(invalidAccepted, false)
    await app.close()
    app = await launchLauncher()
    launcher = await app.firstWindow()
    await launcher.getByRole('button', { name: 'Voz', exact: true }).click()
    await launcher.getByText('Síntese local ativa.', { exact: true }).waitFor({ timeout: 10_000 })
    assert.equal(await launcher.getByLabel('Voz local', { exact: true }).inputValue(), kokoroVoice)
    await launcher.getByLabel('Voz local', { exact: true }).scrollIntoViewIfNeeded()
    await launcher.screenshot({ path: join(root, 'kokoro-selection.png'), fullPage: true })
    await app.close()
    app = undefined
  }
  const hubHome = withPublishedHub ? process.env.LIA_AGENTHUB_HOME : join(root, 'hub-fixture')
  assert.ok(hubHome, 'Defina LIA_AGENTHUB_HOME para o perfil com catálogo publicado.')
  if (!withPublishedHub) {
    const catalog = join(hubHome, 'Comum', 'Capacidades')
    await mkdir(catalog, { recursive: true })
    await writeFile(join(catalog, 'index.json'), JSON.stringify({
      schemaVersion: 1, scope: 'active',
      capabilities: [{ id: 'catalog-fixture', name: 'Capacidade sintética do Hub', type: 'reference', lifecycle: 'active', description: 'fixture-only-private-prose' }],
    }))
  }
  const launch = () => _electron.launch({
    executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: ['--mute-audio', join(stage, 'out', 'main', 'index.js')],
    env: { ...process.env, LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'profile'), LIA_AGENTHUB_HOME: hubHome },
  })
  const submit = async (page, text, index) => {
    await page.getByLabel('Mensagem', { exact: true }).fill(text)
    await page.getByRole('button', { name: 'Enviar', exact: true }).click()
    try {
      await page.getByText(`Lia: Resposta ${index}`, { exact: true }).waitFor()
    }
    catch (error) {
      const diagnostic = await page.evaluate(() => ({
        status: document.querySelector('#status')?.textContent,
        sendDisabled: document.querySelector('button[type="submit"]')?.disabled,
        messageCount: document.querySelector('#messages')?.childElementCount,
      })).catch(() => undefined)
      await writeFile(join(root, 'failed-submit.json'), JSON.stringify({ index, requestCount: requests.length, diagnostic }))
      throw error
    }
  }
  const openHistory = page => page.getByText('Histórico da conversa', { exact: true }).click()
  app = await launch()
  let page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  const stageTheme = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement)
    const submit = getComputedStyle(document.querySelector('button[type="submit"]'))
    return { background: root.backgroundColor, text: root.color, action: submit.backgroundColor, onAction: submit.color }
  })
  assert.deepEqual(stageTheme, { background: 'rgb(20, 17, 34)', text: 'rgb(230, 223, 248)', action: 'rgb(255, 74, 142)', onAction: 'rgb(89, 0, 40)' })
  await page.getByLabel('Mensagem', { exact: true }).focus()
  assert.equal(await page.getByLabel('Mensagem', { exact: true }).evaluate(field => getComputedStyle(field).outlineWidth), '2px')
  await page.screenshot({ path: join(root, 'stage-foundation.png'), fullPage: true })
  await page.getByText('Lia Agent Hub', { exact: true }).click()
  await page.getByRole('button', { name: 'Consultar catálogo' }).click()
  const hubItems = page.locator('#hub-capabilities li')
  await hubItems.first().waitFor()
  const listedHubCapabilities = await hubItems.count()
  if (!withPublishedHub)
    assert.deepEqual(await hubItems.locator('summary').allTextContents(), ['Capacidade sintética do Hub · reference'])
  const hubSearch = page.getByRole('searchbox', { name: 'Filtrar capacidades' })
  await hubSearch.fill('sem-correspondencia-fixture-491')
  await page.getByText('Nenhuma capacidade corresponde ao filtro.', { exact: true }).waitFor()
  assert.equal(await hubItems.count(), 0)
  await hubSearch.clear()
  await hubItems.first().locator('summary').click()
  await hubItems.first().getByText(/^Identificador da capacidade/).waitFor()
  await page.screenshot({ path: join(root, 'hub-catalog.png'), fullPage: true })
  await page.getByText('Lia Agent Hub', { exact: true }).click()
  await openHistory(page)
  const checkbox = page.getByRole('checkbox', { name: 'Guardar histórico' })
  assert.equal(await checkbox.isChecked(), false)
  await checkbox.check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await submit(page, 'Primeira', 1)
  await app.close()

  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByText('Lia: Resposta 1', { exact: true }).waitFor()
  await submit(page, 'Segunda', 2)
  assert.equal(requests[1].messages[0].role, 'system')
  assert.match(requests[1].messages[0].content, /Preset: tsundere/)
  assert.doesNotMatch(requests[1].messages[0].content, /Dirija-se ao usuário pelo nome/)
  assert.deepEqual(requests[1].messages.slice(1), [
    { role: 'user', content: 'Primeira' },
    { role: 'assistant', content: 'Resposta 1' },
    { role: 'user', content: 'Segunda' },
  ])
  await openHistory(page)
  const [legacyChooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10_000 }),
    page.getByRole('button', { name: 'Importar conversa legada', exact: true }).click(),
  ])
  page.once('dialog', dialog => dialog.accept())
  await legacyChooser.setFiles({
    name: 'fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      format: 'chat-sessions-index:v1',
      sessions: {
        fixture: { meta: { updatedAt: 1 }, messages: [{ role: 'user', content: 'Pergunta legada' }, { role: 'assistant', content: 'Resposta legada' }] },
      },
    })),
  })
  await page.getByText('Conversa legada importada para leitura.', { exact: true }).waitFor()
  await page.getByText('Lia: Resposta legada', { exact: true }).waitFor()
  await page.screenshot({ path: join(root, 'history.png'), fullPage: true })
  const clear = page.getByRole('button', { name: 'Limpar conversa', exact: true })
  page.once('dialog', dialog => dialog.dismiss())
  await clear.click()
  assert.equal(await page.getByText('Lia: Resposta 1', { exact: true }).count(), 1)
  page.once('dialog', dialog => dialog.accept())
  await clear.click()
  await page.getByText('Conversa limpa.', { exact: true }).waitFor()
  assert.equal(await page.getByRole('log', { name: 'Mensagens' }).locator('.message').count(), 0)
  assert.equal(await clear.isDisabled(), true, 'O botão Limpar fica desabilitado quando a conversa está vazia.')
  await submit(page, 'Terceira', 3)
  await clear.click({ trial: true })
  assert.deepEqual(requests[2].messages.slice(1), [{ role: 'user', content: 'Terceira' }])
  const draft = page.getByLabel('Mensagem', { exact: true })
  await draft.fill('Testar limite')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.getByText('A conexão de IA atingiu seu limite de uso. Aguarde e tente novamente.', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), 'Testar limite')
  assert.equal(await page.getByText('fixture-private-upstream-body', { exact: false }).count(), 0)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10_000 }),
    page.getByRole('button', { name: 'Anexar imagem', exact: true }).click(),
  ])
  await chooser.setFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD2sAAAAASUVORK5CYII=', 'base64'),
  })
  await draft.fill('Rascunho com imagem')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.getByText('A conexão selecionada não tem uma rota de visão disponível.', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), 'Rascunho com imagem')
  assert.equal(requests.length, 4)
  await page.getByRole('button', { name: 'Remover imagem', exact: true }).click()
  const picker = page.getByLabel('Conversa ativa', { exact: true })
  const first = await picker.inputValue()
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Nova conversa', exact: true }).click()
  assert.equal(await draft.inputValue(), 'Rascunho com imagem')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Nova conversa', exact: true }).click()
  await picker.locator('option').nth(1).waitFor({ state: 'attached' })
  const second = await picker.inputValue()
  assert.notEqual(second, first)
  assert.equal(await page.getByRole('checkbox', { name: 'Guardar histórico' }).isChecked(), false)
  assert.equal(await page.getByRole('log', { name: 'Mensagens' }).locator('.message').count(), 0)
  assert.equal(await clear.isDisabled(), true, 'O botão Limpar fica desabilitado quando a conversa está vazia.')
  await submit(page, 'Outro assunto', 5)
  assert.deepEqual(requests[4].messages.slice(1), [{ role: 'user', content: 'Outro assunto' }])
  page.once('dialog', dialog => dialog.accept())
  await picker.selectOption(first)
  await page.getByText('Você: Terceira', { exact: true }).waitFor()
  assert.equal(await page.getByText('Você: Outro assunto', { exact: true }).count(), 0)
  await page.screenshot({ path: join(root, 'conversations.png'), fullPage: true })
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await page.getByText('Você: Terceira', { exact: true }).waitFor()
  await openHistory(page)
  // Exportar grava só o texto guardado, num arquivo novo escolhido no diálogo do Main.
  const conversationFile = join(root, 'conversa.txt')
  const answerConversationExport = choice => app.evaluate(({ dialog }, result) => {
    dialog.showSaveDialog = async (owner, options) => {
      if (!owner || options.defaultPath !== 'lia-conversa.txt')
        throw new Error('Unexpected conversation export contract')
      return result
    }
  }, choice)
  const exportConversation = page.getByRole('button', { name: 'Exportar conversa', exact: true })
  await answerConversationExport({ canceled: true })
  await exportConversation.click()
  await page.waitForFunction(() => !document.querySelector('#history-export').disabled)
  await assert.rejects(readFile(conversationFile))
  await answerConversationExport({ canceled: false, filePath: conversationFile })
  await exportConversation.click()
  await page.getByText('Conversa exportada como texto simples, sem proteção.', { exact: true }).waitFor()
  const exportedText = await readFile(conversationFile, 'utf8')
  assert.ok(exportedText.startsWith('Você:\nTerceira\n\nLia:\n'), exportedText)
  await exportConversation.click()
  await page.getByText('Não foi possível exportar. Escolha um arquivo novo.', { exact: true }).waitFor()
  assert.equal(await readFile(conversationFile, 'utf8'), exportedText)
  await page.getByLabel('Conversa ativa', { exact: true }).selectOption(second)
  const deleteButton = page.getByRole('button', { name: 'Excluir conversa', exact: true })
  // Uma nota presa à conversa excluída continua visível e removível.
  const memorySummary = page.getByText('Memória', { exact: true })
  await memorySummary.click()
  await page.getByLabel('Nova nota', { exact: true }).fill('Nota sintética da conversa excluída.')
  await page.locator('#memory-scope').selectOption('conversation')
  await page.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await page.getByText('Nota salva.', { exact: true }).waitFor()
  assert.equal(await page.locator('#memory-orphans').isHidden(), true)
  page.once('dialog', dialog => dialog.dismiss())
  await deleteButton.click()
  assert.equal(await page.getByLabel('Conversa ativa', { exact: true }).inputValue(), second)
  page.once('dialog', dialog => dialog.accept())
  await deleteButton.click()
  await page.getByText('Você: Terceira', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Conversa ativa', { exact: true }).locator('option').count(), 1)
  await page.getByText('Notas sem conversa · 1', { exact: true }).click()
  const orphan = page.locator('#memory-orphan-entries li')
  await orphan.getByText('Nota sintética da conversa excluída.', { exact: true }).waitFor()
  assert.equal(await page.locator('#memory-entries li').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Apagar notas', exact: true }).isDisabled(), false)
  await page.screenshot({ path: join(root, 'memory-orphans.png'), fullPage: true })
  const answerOrphan = response => app.evaluate(({ dialog }, choice) => {
    dialog.showMessageBox = async (owner, options) => {
      if (!owner || options.defaultId !== 0 || options.cancelId !== 0 || options.buttons[1] !== 'Remover'
        || options.detail !== 'Nota sintética da conversa excluída.')
        throw new Error('Unexpected orphan note confirmation contract')
      return { response: choice }
    }
  }, response)
  const removeOrphan = orphan.getByRole('button', { name: 'Remover — Nota sintética da conversa excluída.', exact: true })
  await answerOrphan(0)
  await removeOrphan.click()
  await page.waitForFunction(() => !document.querySelector('#memory-controls').disabled)
  assert.equal(await orphan.count(), 1)
  assert.equal(await removeOrphan.evaluate(button => button === document.activeElement), true)
  await answerOrphan(1)
  await removeOrphan.click()
  await page.getByText('Nota removida.', { exact: true }).waitFor()
  assert.equal(await page.locator('#memory-orphans').isHidden(), true)
  await page.waitForFunction(() => document.activeElement?.id === 'memory-note')
  assert.equal(await page.getByRole('button', { name: 'Apagar notas', exact: true }).isDisabled(), true)
  await memorySummary.click()
  const openPersona = target => target.getByText('Personalidade', { exact: true }).click()
  await openPersona(page)
  const [personaChooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 10_000 }),
    page.getByRole('button', { name: 'Importar cartão' }).click(),
  ])
  page.once('dialog', dialog => dialog.accept())
  await personaChooser.setFiles({
    name: 'personality.ccv3.zip',
    mimeType: 'application/zip',
    buffer: await readFile(join(stage, 'test', 'fixtures', 'personality.ccv3.zip')),
  })
  await page.getByText('Personalidade ativa: Cartão de teste', { exact: true }).waitFor()
  await submit(page, 'Conversa com cartão', 6)
  const identity = 'Você é Lia, a companheira digital pessoal deste aplicativo.'
  assert.ok(requests[1].messages[0].content.startsWith(identity))
  assert.ok(requests[5].messages[0].content.startsWith(identity))
  assert.match(requests[5].messages[0].content, /Tom da personalidade de teste/)
  assert.deepEqual(requests[5].messages.slice(1), [{ role: 'user', content: 'Conversa com cartão' }])
  await page.screenshot({ path: join(root, 'personality.png'), fullPage: true })
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await openPersona(page)
  await page.getByText('Personalidade ativa: Cartão de teste', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Usar personalidade padrão' }).click()
  await page.getByText('Personalidade ativa: Lia', { exact: true }).waitFor()
  await submit(page, 'Retorno à Lia', 7)
  await page.locator('#expression-status[data-phase="responded"]').waitFor()
  assert.match(requests[6].messages[0].content, /Preset: tsundere/)
  assert.ok(!JSON.stringify(requests[6]).includes('Conversa com cartão'))
  if (withVoice) {
    const autoPlay = page.getByRole('checkbox', { name: 'Ler respostas automaticamente' })
    assert.equal(await autoPlay.isChecked(), false)
    const speak = page.getByRole('button', { name: 'Ouvir resposta' })
    const stop = page.getByRole('button', { name: 'Parar áudio' })
    const audio = page.locator('audio')
    await speak.click()
    await stop.click()
    await page.getByText('Áudio interrompido.', { exact: true }).waitFor()
    assert.equal(await audio.isVisible(), false)
    await speak.click()
    await audio.waitFor({ state: 'visible', timeout: 90_000 })
    await page.waitForFunction(() => document.querySelector('audio').currentTime > 0)
    await page.locator('#expression-status[data-phase="speaking"]').waitFor()
    await page.screenshot({ path: join(root, 'voice.png'), fullPage: true })
    await stop.click()
    assert.equal(await audio.isVisible(), false)
    await autoPlay.click()
    await page.getByText('Preferência de leitura salva.', { exact: true }).waitFor()
    assert.equal(await autoPlay.isChecked(), true)
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    const restoredAutoPlay = page.getByRole('checkbox', { name: 'Ler respostas automaticamente' })
    await page.locator('#voice-autoplay:checked').waitFor()
    assert.equal(await restoredAutoPlay.isChecked(), true)
    await submit(page, 'Leitura automática', 8)
    await page.locator('audio').waitFor({ state: 'visible', timeout: 90_000 })
    await page.waitForFunction(() => document.querySelector('audio').currentTime > 0)
    await page.screenshot({ path: join(root, 'autoplay.png'), fullPage: true })
    await page.getByRole('button', { name: 'Parar áudio' }).click()
    await restoredAutoPlay.click()
    await page.getByText('Preferência de leitura salva.', { exact: true }).waitFor()
    assert.equal(await restoredAutoPlay.isChecked(), false)
    await submit(page, 'Sem leitura automática', 9)
    assert.equal(await page.getByRole('button', { name: 'Parar áudio' }).isDisabled(), true)
  }
  const editor = page.getByText('Editar traços da Lia', { exact: true })
  if (!await editor.isVisible())
    await openPersona(page)
  await editor.click()
  await page.getByRole('spinbutton', { name: 'Energia' }).fill('20')
  await page.getByLabel('Contexto base', { exact: true }).selectOption('serious')
  await page.getByRole('button', { name: 'Salvar traços' }).click()
  await page.getByText('Personalidade ativa: Lia personalizada', { exact: true }).waitFor()
  await submit(page, 'Usar os traços', requests.length + 1)
  assert.match(requests.at(-1).messages[0].content, /energia 0\.2/)
  assert.match(requests.at(-1).messages[0].content, /Contexto base: Assunto sério/)
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  await openPersona(page)
  await page.getByText('Editar traços da Lia', { exact: true }).click()
  await page.getByText('Personalidade ativa: Lia personalizada', { exact: true }).waitFor()
  assert.equal(await page.getByRole('spinbutton', { name: 'Energia' }).inputValue(), '20')
  assert.equal(await page.getByLabel('Contexto base', { exact: true }).inputValue(), 'serious')
  await page.screenshot({ path: join(root, 'traits.png'), fullPage: true })
  const clock = page.getByRole('checkbox', { name: 'Solicitar consulta à data e hora deste computador nesta mensagem' })
  assert.equal(await clock.isChecked(), false)
  const confirmClock = response => app.evaluate(({ dialog }, choice) => {
    dialog.showMessageBox = async (owner, options) => {
      if (!owner || options.defaultId !== 0 || options.cancelId !== 0 || options.buttons[1] !== 'Consultar')
        throw new Error('Unexpected clock confirmation contract')
      return { response: choice }
    }
  }, response)
  const callIndex = requests.length
  const clockDraft = page.getByLabel('Mensagem', { exact: true })
  const clockSend = page.getByRole('button', { name: 'Enviar', exact: true })
  const clockPlan = page.locator('#clock-proposal')
  const withoutClock = page.getByRole('button', { name: 'Enviar sem consultar', exact: true })
  const consultClock = page.getByRole('button', { name: 'Consultar relógio', exact: true })
  await clockDraft.fill('Que horas são?')
  await page.getByRole('button', { name: 'Sugerir plano para data e hora' }).click()
  await clockPlan.waitFor()
  assert.equal(requests.length, callIndex)
  assert.equal(await clockDraft.inputValue(), 'Que horas são?')
  await clockDraft.fill('Que horas são no Japão?')
  await clockPlan.waitFor({ state: 'hidden' })
  const dismissed = await page.evaluate(async () => {
    const proposal = await window.liaStageChat.send('Que horas são?')
    await window.liaStageChat.dismissClock(proposal.proposalId)
    return window.liaStageChat.send('Que horas são?', undefined, { proposalId: proposal.proposalId, choice: 'without-clock' })
  })
  assert.deepEqual(dismissed, { ok: false, code: 'proposal-unavailable' })
  await clockDraft.fill('Que horas são?')
  await clockSend.click()
  await clockPlan.waitFor()
  assert.equal(requests.length, callIndex)
  assert.equal(await withoutClock.evaluate(element => element === document.activeElement), true)
  await mkdir(join(root, 'captures'), { recursive: true })
  await page.screenshot({ path: join(root, 'captures', 'sugestao-relogio.png') })
  await confirmClock(0)
  await consultClock.click()
  await page.getByText('Envio cancelado.', { exact: true }).waitFor()
  assert.equal(requests.length, callIndex)
  assert.equal(await clockDraft.inputValue(), 'Que horas são?')
  await confirmClock(1)
  await clockSend.click()
  await clockPlan.waitFor()
  assert.equal(requests.length, callIndex)
  await consultClock.click()
  await page.getByText(/^Lia: Relógio deste computador · .*\d{2}:\d{2}:\d{2}/).waitFor()
  assert.equal(requests.length, callIndex)
  await clock.check()
  await clockDraft.fill('Consulte o relógio deste computador.')
  await clockSend.click()
  await page.getByText(`Lia: Resposta ${callIndex + 2}`, { exact: true }).waitFor()
  assert.equal(requests[callIndex].messages.at(-1).role, 'user')
  assert.deepEqual(requests[callIndex + 1].messages.at(-1).tool_call_id, 'clock_fixture')
  assert.equal(requests[callIndex + 1].messages.at(-1).role, 'tool')
  assert.match(requests[callIndex + 1].messages.at(-1).content, /\d{2}:\d{2}:\d{2}/)
  assert.equal(requests[callIndex + 1].tools, undefined)
  assert.equal(await clock.isChecked(), false)
  await clockDraft.fill('Qual é a data de hoje?')
  await clockSend.click()
  await clockPlan.waitFor()
  assert.equal(requests.length, callIndex + 2)
  await withoutClock.click()
  await page.getByText(`Lia: Resposta ${callIndex + 3}`, { exact: true }).waitFor()
  assert.equal(requests.at(-1).tools, undefined)
  assert.equal(requests.at(-1).messages.at(-1).content, 'Qual é a data de hoje?')
  await submit(page, 'Mensagem sem ferramenta', requests.length + 1)
  assert.equal(requests.at(-1).tools, undefined)
  assert.equal(requests.at(-1).messages.some(message => message.role === 'tool'), false)
  await page.getByText('Memória', { exact: true }).click()
  const memoryNote = () => page.getByLabel('Nova nota', { exact: true })
  const clearNotes = () => page.getByRole('button', { name: 'Apagar notas', exact: true })
  assert.equal(await clearNotes().isDisabled(), true)
  await memoryNote().fill('Nota sintética para exclusão.')
  await page.getByRole('button', { name: 'Salvar nota', exact: true }).click()
  await page.getByText('Nota salva.', { exact: true }).waitFor()
  const answerToClear = response => app.evaluate(({ dialog }, choice) => {
    dialog.showMessageBox = async (owner, options) => {
      if (!owner || options.defaultId !== 0 || options.cancelId !== 0 || options.buttons[1] !== 'Apagar notas')
        throw new Error('Unexpected memory confirmation contract')
      return { response: choice }
    }
  }, response)
  await answerToClear(0)
  await clearNotes().click()
  await page.waitForFunction(() => document.activeElement?.id === 'memory-clear')
  await page.getByText('Nota sintética para exclusão.', { exact: true }).waitFor()
  await answerToClear(1)
  await clearNotes().click()
  await page.getByText('Notas apagadas.', { exact: true }).waitFor()
  assert.equal(await page.getByText('Nota sintética para exclusão.', { exact: true }).count(), 0)
  assert.equal(await clearNotes().isDisabled(), true)
  await page.waitForFunction(() => document.activeElement?.id === 'memory-note')
  assert.equal(await page.getByText('Você: Mensagem sem ferramenta', { exact: true }).count(), 1)
  await page.screenshot({ path: join(root, 'memory-cleared.png'), fullPage: true })
  const removeMessage = page.getByRole('button', { name: 'Apagar mensagem — Você: Mensagem sem ferramenta', exact: true })
  const answerToDelete = response => app.evaluate(({ dialog }, choice) => {
    dialog.showMessageBox = async (owner, options) => {
      if (!owner || options.defaultId !== 0 || options.cancelId !== 0 || options.buttons[1] !== 'Apagar mensagem')
        throw new Error('Unexpected message confirmation contract')
      return { response: choice }
    }
  }, response)
  await answerToDelete(0)
  await removeMessage.click()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Apagar mensagem — Você: Mensagem sem ferramenta')
  await answerToDelete(1)
  await removeMessage.click()
  await page.getByText('Mensagem apagada.', { exact: true }).waitFor()
  assert.equal(await page.getByText('Você: Mensagem sem ferramenta', { exact: true }).count(), 0)
  assert.equal(await page.getByText(`Lia: Resposta ${requests.length}`, { exact: true }).count(), 1)
  const notesOptIn = () => page.getByRole('checkbox', { name: 'Usar minhas notas' })
  const saveFixtureNote = async (text, expiry = '') => {
    await memoryNote().fill(text)
    await page.getByLabel('Tipo de nota').selectOption('project')
    await page.getByLabel('Classificação').selectOption('hypothesis')
    await page.getByLabel('Recuperar até (data UTC, opcional)').fill(expiry)
    await page.getByRole('button', { name: 'Salvar nota', exact: true }).click()
    await page.getByText('Nota salva.', { exact: true }).waitFor()
  }
  await notesOptIn().check()
  await page.getByText('Preferência salva.', { exact: true }).waitFor()
  await saveFixtureNote('Observatório: usar filtro âmbar.')
  await saveFixtureNote('Observatório: versão expirada.', '2000-01-01')
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByText('Memória', { exact: true }).click()
  await page.getByText('Observatório: usar filtro âmbar.', { exact: true }).waitFor()
  assert.equal(await notesOptIn().isChecked(), true)
  await submit(page, 'Qual filtro usar no Observatório?', requests.length + 1)
  assert.match(requests.at(-1).messages.at(-1).content, /filtro âmbar/)
  assert.doesNotMatch(requests.at(-1).messages[0].content, /filtro âmbar/)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /versão expirada/)
  await page.getByRole('button', { name: 'Editar nota', exact: true }).first().click()
  assert.equal(await memoryNote().inputValue(), 'Observatório: usar filtro âmbar.')
  await saveFixtureNote('Observatório: usar filtro violeta.')
  await submit(page, 'Reveja o filtro do Observatório?', requests.length + 1)
  assert.match(requests.at(-1).messages.at(-1).content, /filtro violeta/)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /filtro âmbar/)
  const exportPath = join(root, 'exported-memory.json')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async owner => {
      if (!owner)
        throw new Error('Missing export owner')
      return { canceled: false, filePath }
    }
  }, exportPath)
  await page.getByRole('button', { name: 'Exportar notas', exact: true }).click()
  await page.getByText('Notas exportadas.', { exact: true }).waitFor()
  const exported = JSON.parse(await readFile(exportPath, 'utf8'))
  assert.equal(exported.entries.length, 2)
  assert.equal(exported.entries[0].metadata.provenance, 'user')
  assert.equal(exported.entries[0].metadata.classification, 'hypothesis')
  await answerToClear(1)
  await clearNotes().click()
  await page.getByText('Notas apagadas.', { exact: true }).waitFor()
  await submit(page, 'Ainda há notas do Observatório?', requests.length + 1)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /filtro violeta|versão expirada/)
  page.on('dialog', dialog => dialog.accept())
  await openHistory(page)
  const projectInput = () => page.getByLabel('Nome do novo projeto')
  const createProject = async name => {
    await projectInput().fill(name)
    await page.getByRole('button', { name: 'Criar projeto com conversa' }).click()
    await page.waitForFunction(label => document.querySelector('#conversation').selectedOptions[0]?.textContent.startsWith(label), name)
  }
  const scopedNote = async (scope, text) => {
    await page.locator('#memory-controls').getByLabel('Escopo da nota', { exact: true }).selectOption(scope)
    await saveFixtureNote(text)
  }
  await createProject('Alfa')
  await scopedNote('global', 'Farol global: âmbar.')
  await scopedNote('project', 'Farol do projeto Alfa: verde.')
  await scopedNote('conversation', 'Farol da conversa Alfa: violeta.')
  await submit(page, 'Qual é o Farol?', requests.length + 1)
  assert.match(requests.at(-1).messages.at(-1).content, /âmbar/)
  assert.match(requests.at(-1).messages.at(-1).content, /verde/)
  assert.match(requests.at(-1).messages.at(-1).content, /violeta/)
  let selector = page.getByLabel('Conversa ativa')
  const firstAlfa = await selector.inputValue()
  await page.getByRole('button', { name: 'Nova conversa', exact: true }).click()
  await page.waitForFunction(previous => document.querySelector('#conversation').value !== previous, firstAlfa)
  await submit(page, 'Qual é o Farol?', requests.length + 1)
  assert.match(requests.at(-1).messages.at(-1).content, /verde/)
  assert.doesNotMatch(requests.at(-1).messages.at(-1).content, /violeta/)
  await createProject('Beta')
  await scopedNote('project', 'Farol do projeto Beta: azul.')
  await submit(page, 'Qual é o Farol?', requests.length + 1)
  assert.match(requests.at(-1).messages.at(-1).content, /azul/)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /verde|violeta/)
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  page.on('dialog', dialog => dialog.accept())
  await openHistory(page)
  selector = page.getByLabel('Conversa ativa')
  await selector.selectOption(firstAlfa)
  await submit(page, 'Qual é o Farol?', requests.length + 1)
  assert.match(requests.at(-1).messages.at(-1).content, /verde/)
  assert.match(requests.at(-1).messages.at(-1).content, /violeta/)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /azul/)
  await page.getByText('Memória', { exact: true }).click()
  await page.getByText('Farol da conversa Alfa: violeta.', { exact: true }).waitFor()
  assert.equal(await page.getByText('Farol do projeto Beta: azul.', { exact: true }).count(), 0)
  const scopedExport = join(root, 'scoped-memory-export.json')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, scopedExport)
  await page.getByRole('button', { name: 'Exportar notas' }).click()
  await page.getByText('Notas exportadas.', { exact: true }).waitFor()
  const scopedSnapshot = JSON.parse(await readFile(scopedExport, 'utf8'))
  assert.equal(scopedSnapshot.schemaVersion, 2)
  assert.deepEqual(scopedSnapshot.entries.map(entry => entry.scope?.kind ?? 'global'), ['global', 'project', 'conversation', 'project'])
  assert.notEqual(scopedSnapshot.entries[1].scope.projectId, scopedSnapshot.entries[3].scope.projectId)
  await page.screenshot({ path: join(root, 'memory-scopes.png'), fullPage: true })

  const checkpointText = 'Farol: a próxima observação começa pela amostra cobre-54.'
  const checkpointEdited = 'Farol: a próxima observação começa pela amostra cobre-72.'
  const sourceRequest = 'Organize o roteiro de observações do Farol.'
  const resumePanel = () => page.locator('#resume-notes')
  const resumeReview = () => page.locator('#note-review')
  const useResume = () => resumePanel().getByRole('button', { name: /^Usar ponto no próximo envio/ })
  if (!await page.getByLabel('Guardar histórico', { exact: true }).isVisible())
    await openHistory(page)
  await page.getByLabel('Guardar histórico', { exact: true }).check()
  await page.getByText('Histórico ativado.', { exact: true }).waitFor()
  await submit(page, sourceRequest, requests.length + 1)
  const beforeResume = requests.length
  await resumePanel().locator('summary').click()
  const openCreate = () => resumePanel().getByRole('button', { name: 'Criar ponto de retomada', exact: true })
  await openCreate().click()
  await resumeReview().getByText('Ver último pedido salvo', { exact: true }).click()
  await resumeReview().getByText(sourceRequest, { exact: true }).waitFor()
  await resumeReview().getByLabel('Texto da nota').fill('Ponto que será descartado.')
  await resumeReview().getByRole('button', { name: 'Cancelar', exact: true }).click()
  assert.equal(await openCreate().evaluate(element => element === document.activeElement), true)
  await openCreate().click()
  await resumeReview().getByLabel('Texto da nota').fill(checkpointText)
  await resumeReview().getByRole('button', { name: 'Guardar ponto de retomada', exact: true }).click()
  await page.getByText('Ponto de retomada guardado.', { exact: true }).waitFor()
  assert.equal(requests.length, beforeResume)
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  page.on('dialog', dialog => dialog.accept())
  await resumePanel().getByText('Retomar projeto', { exact: true }).click()
  await resumePanel().getByText(checkpointText, { exact: true }).waitFor()
  assert.equal(requests.length, beforeResume)
  const editing = () => resumePanel().getByRole('button', { name: 'Editar ponto de retomada', exact: true })
  await editing().click()
  assert.equal(await resumeReview().getByLabel('Texto da nota').inputValue(), checkpointText)
  await resumeReview().getByLabel('Texto da nota').fill(checkpointEdited)
  await resumeReview().getByRole('button', { name: 'Guardar ponto de retomada', exact: true }).click()
  await resumePanel().getByText(checkpointEdited, { exact: true }).waitFor()
  assert.equal(await resumePanel().getByText(checkpointText, { exact: true }).count(), 0)
  await page.screenshot({ path: join(root, 'captures', 'ponto-retomada.png') })
  const resumeDraft = page.getByLabel('Mensagem', { exact: true })
  const suggestionButton = resumePanel().getByRole('button', { name: 'Sugerir próximo passo', exact: true })
  const suggestion = page.getByRole('dialog', { name: 'Próximo passo do projeto' })
  const suggestionInput = suggestion.getByLabel('Sugestão editável')
  const historyBeforeSuggestion = await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8')
  const messageCount = await page.locator('#messages .message').count()
  const sizeBeforeSuggestion = requests.length
  await resumeDraft.fill('Rascunho original.')
  await suggestionButton.click()
  await suggestionInput.waitFor()
  assert.equal(await suggestionInput.inputValue(), projectStep)
  assert.equal(await suggestionInput.evaluate(element => element === document.activeElement), true)
  assert.equal(await suggestionInput.evaluate(element => getComputedStyle(element).outlineStyle), 'solid')
  assert.equal(await suggestionInput.evaluate(element => getComputedStyle(element).outlineWidth), '2px')
  await suggestion.getByText('Ver ponto utilizado', { exact: true }).click()
  await suggestion.getByText(checkpointEdited, { exact: true }).waitFor()
  await suggestionInput.focus()
  await page.screenshot({ path: join(root, 'captures', 'revisao-proximo-passo.png') })
  assert.equal(requests.length, sizeBeforeSuggestion + 1)
  assert.equal(requests.at(-1).messages.length, 2)
  assert.match(requests.at(-1).messages[1].content, /cobre-72/)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /âmbar|violeta|verde|cobre-54|Rascunho original|Organize o roteiro/)
  assert.equal(requests.at(-1).tools, undefined)
  const editedStep = 'Compare a amostra amanhã, após conferir a data.'
  await suggestionInput.fill(editedStep)
  await suggestion.getByRole('button', { name: 'Inserir no rascunho' }).click()
  await suggestion.waitFor({ state: 'hidden' })
  assert.equal(await resumeDraft.inputValue(), 'Rascunho original.\n\n' + editedStep)
  // Hiding the dialog is observable before its close event restores focus.
  await resumeDraft.and(page.locator(':focus')).waitFor()
  assert.equal(requests.length, sizeBeforeSuggestion + 1)
  assert.equal(await page.locator('#messages .message').count(), messageCount)
  assert.equal(await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8'), historyBeforeSuggestion)
  heldSuggestion = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
  try {
    await suggestionButton.click()
    await Promise.race([
      heldSuggestion.arrived.promise,
      once(AbortSignal.timeout(5_000), 'abort').then(() => { throw new Error('A sugestão não chegou ao serviço sintético.') }),
    ])
    await suggestion.getByRole('button', { name: 'Fechar sugestão' }).press('Escape')
    await suggestion.waitFor({ state: 'hidden' })
    await suggestionButton.and(page.locator(':focus')).waitFor()
  }
  finally {
    heldSuggestion.release.resolve()
    heldSuggestion = undefined
  }
  assert.equal(await resumeDraft.inputValue(), 'Rascunho original.\n\n' + editedStep)
  assert.equal(await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8'), historyBeforeSuggestion)
  await resumeDraft.fill('')
  const reference = await page.evaluate(async (conversationId) => {
    const result = await window.liaStageMemory.get(conversationId)
    const point = result.value.entries.find(entry => entry.projectResume)
    return { id: point.id, updatedAt: point.updatedAt, conversationId }
  }, firstAlfa)
  const separateProject = await page.locator('#conversation option').filter({ hasText: /^Beta ·/ }).getAttribute('value')
  heldSuggestion = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
  const pendingSuggestion = page.evaluate(selection => window.liaStageChat.suggestProjectStep(selection), reference)
  try {
    await Promise.race([
      heldSuggestion.arrived.promise,
      once(AbortSignal.timeout(5_000), 'abort').then(() => { throw new Error('A sugestão da troca de projeto não chegou.') }),
    ])
    const switched = await page.evaluate(id => window.liaStageChat.changeConversation('select', id), separateProject)
    assert.equal(switched.activeId, separateProject)
    assert.deepEqual(await pendingSuggestion, { ok: false, code: 'cancelled' })
    assert.deepEqual(await page.evaluate(selection => window.liaStageChat.suggestProjectStep(selection), reference), { ok: false, code: 'changed' })
    assert.equal(requests.length, sizeBeforeSuggestion + 3)
  }
  finally {
    heldSuggestion.release.resolve()
    heldSuggestion = undefined
    await page.evaluate(id => window.liaStageChat.changeConversation('select', id), firstAlfa)
  }
  const historyAfterNavigation = await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8')
  const withoutOpenedAt = (json) => {
    const document = JSON.parse(json)
    for (const item of document.conversations)
      delete item.openedAt
    return document
  }
  assert.deepEqual(withoutOpenedAt(historyAfterNavigation), withoutOpenedAt(historyBeforeSuggestion))
  assert.notEqual(historyAfterNavigation, historyBeforeSuggestion)
  const savedStep = 'Confirme a amostra rubi-209 na próxima revisão.'
  const reopenResume = async () => {
    const summary = resumePanel().getByText('Retomar projeto', { exact: true })
    await summary.waitFor()
    if (await resumePanel().getAttribute('open') === null)
      await summary.click()
  }
  await reopenResume()
  const requestsBeforeSave = requests.length
  await resumeDraft.fill('Rascunho preservado ao guardar.')
  await suggestionButton.click()
  await suggestionInput.fill(savedStep)
  await page.screenshot({ path: join(root, 'captures', 'guardar-proximo-passo.png') })
  await suggestion.getByRole('button', { name: 'Guardar no projeto', exact: true }).click()
  await suggestion.waitFor({ state: 'hidden' })
  await page.getByText('Próximo passo guardado neste projeto.', { exact: true }).waitFor()
  await resumePanel().getByText(savedStep, { exact: true }).waitFor()
  await resumePanel().getByText(checkpointEdited, { exact: true }).waitFor()
  await resumePanel().locator('summary:focus').waitFor()
  assert.equal(await resumeDraft.inputValue(), 'Rascunho preservado ao guardar.')
  assert.equal(requests.length, requestsBeforeSave + 1)
  assert.equal(await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8'), historyAfterNavigation)
  assert.deepEqual(await page.evaluate(({ selection, text }) => window.liaStageMemory.mutate({
    action: 'save-project-resume', text, nextStep: 'Revisão obsoleta.',
    revision: { id: selection.id, updatedAt: selection.updatedAt },
  }, undefined, selection.conversationId), { selection: reference, text: checkpointEdited }), { ok: false, code: 'missing' })
  await suggestionButton.click()
  await suggestion.getByRole('button', { name: 'Substituir próximo passo', exact: true }).waitFor({ state: 'visible' })
  await suggestionInput.fill('Rascunho de substituição que foi descartado.')
  await suggestion.getByText('Ver ponto utilizado', { exact: true }).click()
  await suggestion.getByText(savedStep, { exact: true }).waitFor()
  await suggestion.getByRole('button', { name: 'Fechar sugestão', exact: true }).click()
  await resumePanel().getByText(savedStep, { exact: true }).waitFor()
  await resumeDraft.fill('')
  const answerSources = index => page.locator('#messages .message')
    .filter({ has: page.getByText(`Lia: Resposta ${index}`, { exact: true }) }).locator('.message-context')
  const recalledIndex = requests.length + 1
  await submit(page, 'Pergunta comum sobre o Farol.', recalledIndex)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /cobre-54|cobre-72|rubi-209/)
  await page.waitForFunction(() => document.querySelector('#message').value === '')
  await answerSources(recalledIndex).getByText('Contexto enviado à IA · 3', { exact: true }).click()
  await answerSources(recalledIndex).getByText(/Nota do projeto · Recuperado da memória/u).waitFor()
  assert.equal(await answerSources(recalledIndex).getByText(/cobre-/u).count(), 0)
  await page.waitForFunction(() => {
    const log = document.querySelector('#messages').getBoundingClientRect()
    const list = document.querySelector('#messages .message-context[open] ul')?.getBoundingClientRect()
    return list && list.top >= log.top && list.bottom <= log.bottom
  })
  await page.screenshot({ path: join(root, 'captures', 'contexto-recuperado.png') })
  await useResume().click()
  assert.equal(await page.getByLabel('Mensagem', { exact: true }).evaluate(element => element === document.activeElement), true)
  const selectedIndex = requests.length + 1
  await submit(page, 'Diga qual é a próxima amostra que registrei.', selectedIndex)
  assert.match(requests.at(-1).messages.at(-1).content, /cobre-72/)
  assert.match(requests.at(-1).messages.at(-1).content, /rubi-209/)
  const unrelatedIndex = requests.length + 1
  await submit(page, 'Pergunta seguinte.', unrelatedIndex)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /cobre-54|cobre-72|rubi-209/)
  assert.equal(await answerSources(unrelatedIndex).count(), 0)

  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  page.on('dialog', dialog => dialog.accept())
  await reopenResume()
  await resumePanel().getByText(savedStep, { exact: true }).waitFor()
  await resumePanel().getByText(checkpointEdited, { exact: true }).waitFor()
  await page.screenshot({ path: join(root, 'captures', 'proximo-passo-reaberto.png') })
  const selectedSources = answerSources(selectedIndex)
  await selectedSources.getByText('Contexto enviado à IA · 1', { exact: true }).click()
  await selectedSources.getByText(/Ponto de retomada do projeto · Escolhido por você/u).waitFor()
  await selectedSources.getByRole('button', { name: 'Ver fonte', exact: true }).click()
  const row = page.locator('#memory-entries li').filter({ hasText: checkpointEdited })
  await row.waitFor()
  assert.equal(await row.evaluate(element => element === document.activeElement), true)
  const historyDocument = await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8')
  assert.doesNotMatch(historyDocument, /cobre-54|cobre-72|rubi-209/)
  assert.match(historyDocument, /"kind":"project-resume"/)
  const memoryFile = join(root, 'profile', 'lia-memory.json')
  const memoryFixture = JSON.parse(await readFile(memoryFile, 'utf8'))
  const editedPoint = memoryFixture.entries.find(entry => entry.projectResume)
  assert.ok(editedPoint)
  assert.equal(editedPoint.nextStep, savedStep)
  editedPoint.text = 'Farol: próxima revisão no módulo principal.'
  editedPoint.updatedAt = new Date(Date.parse(editedPoint.updatedAt) + 1).toISOString()
  await writeFile(memoryFile, JSON.stringify(memoryFixture))
  assert.equal(await row.count(), 1)
  await selectedSources.getByRole('button', { name: 'Ver fonte', exact: true }).click()
  await selectedSources.getByText('A versão original foi alterada ou removida.', { exact: true }).waitFor()
  assert.equal(await row.count(), 0)
  await openHistory(page)
  selector = page.getByLabel('Conversa ativa')
  const betaCheckpoint = await selector.locator('option').filter({ hasText: /^Beta ·/ }).getAttribute('value')
  await selector.selectOption(betaCheckpoint)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, betaCheckpoint)
  await resumePanel().getByText(/Notas para retomar/u).waitFor()
  assert.equal(await resumePanel().getByText(checkpointEdited, { exact: true }).count(), 0)
  assert.equal(await page.getByText(savedStep, { exact: true }).count(), 0)
  await selector.selectOption(firstAlfa)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, firstAlfa)
  await reopenResume()
  await editing().click()
  const nextStepField = resumeReview().getByLabel('Próximo passo', { exact: true })
  assert.equal(await nextStepField.inputValue(), savedStep)
  await nextStepField.fill('')
  await resumeReview().getByRole('button', { name: 'Guardar ponto de retomada', exact: true }).click()
  await resumeReview().waitFor({ state: 'hidden' })
  assert.equal(await resumePanel().getByText(savedStep, { exact: true }).count(), 0)
  const clearedStep = JSON.parse(await readFile(memoryFile, 'utf8'))
  assert.equal(clearedStep.schemaVersion, 3)
  assert.equal(clearedStep.entries.find(entry => entry.projectResume)?.text, editedPoint.text)
  assert.equal(clearedStep.entries.find(entry => entry.projectResume)?.nextStep, undefined)
  await page.getByLabel('Guardar histórico', { exact: true }).uncheck()
  await page.getByText('Conversa limpa.', { exact: true }).waitFor()
  const projectCheckpoint = { review: true, cancelled: true, restart: true, edited: true, noAutomaticRecall: true,
    selectedForOneMessage: true, composerFocused: true, isolatedProjects: true, savedHistoryUsedAsReference: true }
  const contextSources = { recalled: true, selected: true, absentInUnrelated: true, reopened: true,
    opensOriginal: true, changedVersionReported: true, sourceTextExcludedFromHistory: true }
  const nextProjectStep = { checkpointOnly: true, noTools: true, editedAndAppended: true, restoredComposerFocus: true,
    cancelledPending: true, cancelledOnConversationChange: true, otherProjectDenied: true, noAutomaticSend: true, excludedFromHistory: true,
    reviewedAndSaved: true, staleWriteDenied: true, replacementCancelled: true, restoredAfterRestart: true, stepSelectedOnce: true,
    preservedCheckpointOnRemoval: true }

  const savedDraft = 'Rascunho privado da conversa Alfa.\nRever a lista de observações.'
  const composer = () => page.getByLabel('Mensagem', { exact: true })
  const draftButton = name => page.getByRole('button', { name, exact: true })
  const currentDraftId = await selector.inputValue()
  assert.equal(currentDraftId, firstAlfa)
  assert.equal(await page.getByLabel('Guardar histórico', { exact: true }).isChecked(), false)
  assert.equal(await draftButton('Guardar rascunho').isDisabled(), true)
  await composer().fill(savedDraft)
  await draftButton('Guardar rascunho').click()
  await page.getByText('Rascunho guardado neste dispositivo.', { exact: true }).waitFor()
  const beforeDraftRequests = requests.length
  await composer().fill('Texto que ficou somente na tela.')
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await draftButton('Retomar rascunho').waitFor()
  assert.equal(await composer().inputValue(), '')
  const confirmDraftAction = async (name, accepted, prompt) => {
    const confirmation = page.waitForEvent('dialog').then(async (dialog) => {
      const question = dialog.message()
      await (accepted ? dialog.accept() : dialog.dismiss())
      assert.equal(question, prompt)
    })
    await Promise.all([confirmation, draftButton(name).click()])
  }
  await composer().fill('Texto em edição.')
  await confirmDraftAction('Retomar rascunho', false, 'Substituir o texto da mensagem pelo rascunho guardado?')
  assert.equal(await composer().inputValue(), 'Texto em edição.')
  await confirmDraftAction('Retomar rascunho', true, 'Substituir o texto da mensagem pelo rascunho guardado?')
  await page.getByText('Rascunho retomado. Revise antes de enviar.', { exact: true }).waitFor()
  assert.equal(await composer().inputValue(), savedDraft)
  assert.equal(await composer().evaluate(element => element === document.activeElement), true)
  const revisedDraft = savedDraft + '\nConfirmar o prazo.'
  await composer().fill(revisedDraft)
  await confirmDraftAction('Guardar rascunho', true, 'Substituir o rascunho guardado desta conversa?')
  await page.getByText('Rascunho guardado neste dispositivo.', { exact: true }).waitFor()
  assert.equal(requests.length, beforeDraftRequests)
  await page.screenshot({ path: join(root, 'captures', 'rascunho-guardado.png') })

  await submit(page, 'Uma pergunta separada na conversa Alfa.', requests.length + 1)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Rascunho privado da conversa Alfa/)
  await openHistory(page)
  selector = page.getByLabel('Conversa ativa')
  const otherProject = await selector.locator('option').filter({ hasText: /^Beta ·/ }).getAttribute('value')
  page.once('dialog', dialog => dialog.accept())
  await selector.selectOption(otherProject)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, otherProject)
  await draftButton('Retomar rascunho').waitFor({ state: 'hidden' })
  assert.equal(await composer().inputValue(), '')
  const isolated = await page.evaluate(async (id) => {
    const { activeId } = await window.liaStageChat.history()
    return {
      draft: await window.liaStageChat.readDraft(id),
      overwrite: await window.liaStageChat.updateDraft(id, 'invasive edit'),
      invalid: await window.liaStageChat.updateDraft(activeId, 'x'.repeat(8001)),
    }
  }, firstAlfa)
  assert.deepEqual(isolated, { draft: undefined, overwrite: false, invalid: undefined })
  await submit(page, 'Uma pergunta sem o rascunho.', requests.length + 1)
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Rascunho privado da conversa Alfa/)
  page.once('dialog', dialog => dialog.accept())
  await selector.selectOption(firstAlfa)
  await draftButton('Retomar rascunho').click()
  await page.getByText('Rascunho retomado. Revise antes de enviar.', { exact: true }).waitFor()
  assert.equal(await composer().inputValue(), revisedDraft)
  await confirmDraftAction('Apagar rascunho', false, 'Apagar o rascunho guardado desta conversa?')
  assert.equal(await draftButton('Retomar rascunho').isVisible(), true)
  await confirmDraftAction('Apagar rascunho', true, 'Apagar o rascunho guardado desta conversa?')
  await page.getByText('Rascunho apagado.', { exact: true }).waitFor()
  assert.equal(await composer().inputValue(), revisedDraft)
  assert.equal(requests.length, beforeDraftRequests + 2)

  // A recusa por limite diz que o limite foi atingido, e só nesse caso.
  const conversationCount = () => page.locator('#conversation option').count()
  const createConversation = () => page.getByRole('button', { name: 'Nova conversa', exact: true }).click()
  // O rascunho da conversa atual pede confirmação só na primeira troca.
  const discardDraft = page.waitForEvent('dialog').then(dialog => dialog.accept())
  for (let count = await conversationCount(); count < 12; count = await conversationCount()) {
    await createConversation()
    await page.waitForFunction(previous => document.querySelectorAll('#conversation option').length > previous, count)
  }
  await discardDraft
  await createConversation()
  const limitMessage = 'Não foi possível criar a conversa. O limite é de 12 conversas. Exclua uma para abrir outra.'
  await page.getByText(limitMessage, { exact: true }).waitFor()
  assert.equal(await conversationCount(), 12)
  await page.locator('#conversation').selectOption(firstAlfa)
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, firstAlfa)
  await page.waitForFunction(() => document.querySelector('#history-status').textContent === '')
  // Idioma trocado com a janela aberta: ao voltar a ela, um aviso no idioma novo, sem recarregar a página nem perder o rascunho.
  const configPath = join(root, 'lia-product.json')
  const portugueseConfig = await readFile(configPath, 'utf8')
  // Trazer a janela para a frente depende do Windows deixar; o gate dispara na página o mesmo evento `focus` que a janela recebe.
  const refocus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const notice = page.locator('#language-notice')
  assert.equal(await notice.isHidden(), true)
  const messageField = page.getByLabel('Mensagem', { exact: true })
  await messageField.fill('Rascunho durante a troca de idioma.')
  const switched = JSON.parse(portugueseConfig)
  switched.preferences = { ...switched.preferences, language: 'en-US' }
  await writeFile(configPath, JSON.stringify(switched))
  await refocus()
  await page.getByText('The Lia language changed. Close the chat and open it again to apply it. Anything not saved is lost when it closes.', { exact: true }).waitFor()
  assert.equal(await notice.getAttribute('lang'), 'en-US')
  assert.equal(await messageField.inputValue(), 'Rascunho durante a troca de idioma.')
  await page.screenshot({ path: join(root, 'language-notice.png') })
  await writeFile(configPath, portugueseConfig)
  await refocus()
  await notice.waitFor({ state: 'hidden' })
  await messageField.fill('')
  await app.close()
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  config.preferences = { ...config.preferences, language: 'en-US' }
  await writeFile(configPath, JSON.stringify(config))
  app = await launch()
  page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  await page.getByLabel('Message', { exact: true }).waitFor()
  await page.waitForFunction(id => document.querySelector('#conversation').value === id, firstAlfa)
  assert.equal(await draftButton('Restore draft').count(), 0)
  await page.getByLabel('Message', { exact: true }).fill('A draft in the English interface.')
  await draftButton('Save draft').click()
  await page.getByText('Draft saved on this device.', { exact: true }).waitFor()
  await draftButton('Restore draft').waitFor()
  await draftButton('Delete draft').waitFor()
  await page.getByLabel('Message', { exact: true }).fill('What time is it?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('button', { name: 'Check the clock', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Send without checking', exact: true }).waitFor()
  assert.equal(requests.length, beforeDraftRequests + 2)

  // Hold the cleanup's final quit so the live renderer can attempt one late write.
  const lateDraft = 'A late write during shutdown.'
  await app.evaluate(({ app }) => {
    globalThis.quitBeforeDraftProbe = app.quit.bind(app)
    app.quit = () => {}
    globalThis.quitBeforeDraftProbe()
  })
  try {
    assert.equal(await page.evaluate(({ id, text }) => window.liaStageChat.updateDraft(id, text),
      { id: firstAlfa, text: lateDraft }), undefined)
  }
  finally {
    await app.evaluate(({ app }) => { app.quit = globalThis.quitBeforeDraftProbe })
  }
  const onDisk = await readFile(join(root, 'profile', 'lia-chat-history.json'), 'utf8')
  assert.doesNotMatch(onDisk, /A late write during shutdown/)

  const report = { service: 'synthetic local HTTP', optIn: true, reopened: true, resumed: true, legacyTextImported: true, cancellationPreservedHistory: true, cleared: true, clearDisabledWhenEmpty: true, rateLimitSanitized: true, refusedImageWithoutVision: true, conversationsIsolated: true, selectionRestored: true, deletionConfirmed: true, builtInPersonaInRequest: true, importedPersonaInRequest: true, importedPersonaRestored: true, personaContextIsolated: true, kokoroSelectedByLauncher: Boolean(kokoroVoice), kokoroVoice: kokoroVoice ?? (withVoice ? 'default' : null), localKokoroMutedPlayback: withVoice ? 'cancelled, retried, played and stopped' : null, autoPlay: withVoice ? 'opt-in, persisted, played, opted out' : null, customizedTraitsPersisted: true }
  report.designFoundation = { colorsApplied: true, keyboardFocusVisible: true }
  report.conversationLimit = { messageAtTwelve: true, selectionRestored: true }
  report.simulatedExpression = { successfulReply: true, localMutedPlayback: withVoice ? true : null }
  report.localClockRoundTrip = true
  report.clockSuggestion = { contextual: true, draftPreserved: true, noModelRequest: true, editedDraftInvalidated: true,
    dismissedIdRejected: true, safeChoiceFocused: true, sendWithoutTool: true, locales: ['pt-BR', 'en-US'] }
  report.clockConfirmation = { dialogResponse: 'injected', deniedWithoutRequest: true,
    localReadingWithoutModel: true, manualRoundTrip: true }
  report.identityStableWithImportedPersona = true
  report.languageChangeWhileOpen = { noticeInNewLanguage: true, draftPreserved: true, hiddenWhenRestored: true, focus: 'focus event dispatched in the page' }
  report.singleMessageRemoved = { dialogResponse: 'injected', remainingReplyVisible: true }
  report.scopedMemory = { explicitScope: true, projectIsolation: true, conversationIsolation: true, globalsRecalled: true, restart: true, scopedExport: true }
  report.projectCheckpoint = projectCheckpoint
  report.contextSources = contextSources
  report.nextProjectStep = nextProjectStep
  report.memoryLifecycle = { reopened: true, lexicalRecall: true, expiredExcluded: true, edited: true, exported: true, deletionExcluded: true, dialogResponse: 'injected' }
  report.memoryClear = { dialogResponse: 'injected', cancelPreservedNote: true, clearPreservedConversation: true, focusRestored: true }
  report.hubCatalog = { source: withPublishedHub ? 'published Hub index' : 'synthetic index', listed: listedHubCapabilities, filtered: true, inspected: true }
  report.savedDraft = { optInPerSave: true, historyOff: true, restarted: true, isolated: true, invalidRejected: true,
    notSent: true, replacementConfirmed: true, deletionConfirmed: true, focusedComposer: true, lateWriteRejected: true,
    locales: ['pt-BR', 'en-US'] }
  assert.ok(!JSON.stringify(requests).includes('fixture-only-private-prose'))
  await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
}
finally {
  try {
    await app?.close()
  }
  finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
