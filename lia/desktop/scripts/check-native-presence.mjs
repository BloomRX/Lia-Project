import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { _electron } from 'playwright'

import { defaultPresence } from '../../core/src/presence/index.ts'

function createFixture(externalTexture = false, expressive = false) {
  const bones = {
    hips: null,
    spine: 'hips',
    head: 'spine',
    leftUpperArm: 'spine',
    leftLowerArm: 'leftUpperArm',
    leftHand: 'leftLowerArm',
    rightUpperArm: 'spine',
    rightLowerArm: 'rightUpperArm',
    rightHand: 'rightLowerArm',
    leftUpperLeg: 'hips',
    leftLowerLeg: 'leftUpperLeg',
    leftFoot: 'leftLowerLeg',
    rightUpperLeg: 'hips',
    rightLowerLeg: 'rightUpperLeg',
    rightFoot: 'rightLowerLeg',
  }
  const names = Object.keys(bones)
  const nodes = names.map(name => ({ name, children: [], translation: [0, 0.1, 0] }))
  names.forEach((name, i) => {
    if (bones[name])
      nodes[names.indexOf(bones[name])].children.push(i)
  })
  const positions = Buffer.from(new Float32Array([-0.4, 0, 0, 0.4, 0, 0, 0, 1.5, 0]).buffer)
  const times = Buffer.from(new Float32Array([0, 0.5, 1]).buffer)
  const translations = Buffer.from(new Float32Array([0, 0, 0, 0.15, 0, 0, 0, 0, 0]).buffer)
  const morph = Buffer.from(new Float32Array([0, 0, 0, 0, 0, 0, 0.6, -0.35, 0]).buffer)
  const binary = Buffer.concat([positions, times, translations, ...(expressive ? [morph] : [])])
  const document = {
    asset: { version: '2.0' },
    extensionsUsed: ['VRMC_vrm'],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name: 'Fixture de QA', authors: ['Lia'], licenseUrl: 'https://vrm.dev/licenses/1.0/' },
        humanoid: { humanBones: Object.fromEntries(names.map((name, node) => [name, { node }])) },
        ...(expressive ? { expressions: { preset: { happy: { morphTargetBinds: [{ node: nodes.length, index: 0, weight: 1 }] } } } } : {}),
      },
    },
    scene: 0,
    scenes: [{ nodes: [0, nodes.length] }],
    nodes: [...nodes, { mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0, ...(expressive ? { targets: [{ POSITION: 3 }] } : {}) }] }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0.2, 0.85, 0.3, 1], metallicFactor: 0 } }],
    buffers: [{ byteLength: binary.length }],
    bufferViews: [
      { buffer: 0, byteLength: positions.length },
      { buffer: 0, byteOffset: positions.length, byteLength: times.length },
      { buffer: 0, byteOffset: positions.length + times.length, byteLength: translations.length },
      ...(expressive ? [{ buffer: 0, byteOffset: positions.length + times.length + translations.length, byteLength: morph.length }] : []),
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.4, 0, 0], max: [0.4, 1.5, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC3' },
      ...(expressive ? [{ bufferView: 3, componentType: 5126, count: 3, type: 'VEC3', min: [0, -0.35, 0], max: [0.6, 0, 0] }] : []),
    ],
    animations: expressive ? [] : [{
      samplers: [{ input: 1, output: 2, interpolation: 'LINEAR' }],
      channels: [{ sampler: 0, target: { node: nodes.length, path: 'translation' } }],
    }],
    ...(externalTexture ? { images: [{ uri: 'https://example.invalid/texture.png' }] } : {}),
  }
  const raw = Buffer.from(JSON.stringify(document))
  const json = Buffer.alloc(Math.ceil(raw.length / 4) * 4, 0x20)
  raw.copy(json)
  const header = Buffer.alloc(20)
  header.writeUInt32LE(0x46546C67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(header.length + json.length + 8 + binary.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.writeUInt32LE(0x4E4F534A, 16)
  const binaryChunk = Buffer.alloc(8)
  binaryChunk.writeUInt32LE(binary.length, 0)
  binaryChunk.writeUInt32LE(0x004E4942, 4)
  return Buffer.concat([header, json, binaryChunk, binary])
}

// O Stage recusa a troca de conversa enquanto outra operação do histórico
// (rascunho, nota, importação) ainda está em curso, e o Chat só reabilita o
// seletor depois de aplicar a conversa nova. waitForFunction não aguarda a
// Promise de uma função assíncrona; por isso a troca é confirmada no estado
// do processo principal e no seletor, e repetida quando foi recusada.
async function switchConversation(page, picker, id) {
  const active = () => page.evaluate(async () => (await window.liaStageChat.history()).activeId)
  for (let attempt = 0; attempt < 20; attempt++) {
    await picker.selectOption(id)
    for (let wait = 0; wait < 10; wait++) {
      if (await active() === id && await picker.isEnabled() && await picker.inputValue() === id)
        return
      await delay(50)
    }
  }
  assert.fail('O Stage não aceitou a troca para a conversa anterior.')
}

async function openAvatarPanel(page) {
  const details = page.locator('#avatar')
  await details.evaluate((panel) => {
    panel.addEventListener('toggle', () => { panel.dataset.openedForGate = 'true' }, { once: true })
  })
  await details.locator('summary').click()
  await page.waitForFunction(() => document.querySelector('#avatar')?.dataset.openedForGate === 'true'
    && !document.querySelector('#avatar-picker').disabled && !document.querySelector('#avatar-file').disabled)
}

async function run() {
  assert.equal(process.platform, 'win32', 'Este gate usa o Electron para Windows.')
  const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
  const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-presence-'))
  console.log(`Evidências em ${root}`)
  const fixture = join(root, 'avatar.vrm')
  const invalid = join(root, 'avatar-textura-externa.vrm')
  await Promise.all([
    writeFile(fixture, createFixture()),
    writeFile(invalid, createFixture(true)),
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      presence: { ...defaultPresence, paused: true, home: { x: 5, y: 5 } },
    })),
  ])
  let requests = 0
  const server = createServer((request, response) => {
    requests++
    request.resume()
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ choices: [{ message: { content: 'Resposta para expressão.' } }] }))
  })
  const launch = () => _electron.launch({
    executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [join(stage, 'out', 'main', 'index.js')],
    env: { ...process.env, LIA_USER_DATA: root, LIA_STAGE_PROFILE_DIR: join(root, 'profile') },
  })
  let app
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const modelId = 'expression-gate'
    await writeFile(join(root, 'lia-product.json'), JSON.stringify({
      presence: { ...defaultPresence, paused: true, home: { x: 5, y: 5 } },
      provider: { chat: { preferred: { providerId: 'local-chat', modelId } } },
    }))
    await writeFile(join(root, 'lia-transports.json'), JSON.stringify({
      schemaVersion: 1, revision: 1, tombstones: [], migration: { version: 1, imported: [] },
      records: [{
        id: 'local-chat', definitionId: 'local-chat', providerId: 'local-chat', type: 'http',
        protocol: 'chat-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        enabled: true, modelIds: [modelId], metadata: {},
        adapterOptions: { localOnly: true, allowUnauthenticated: true },
        credentialRef: { scope: 'local-chat', key: 'apiKey' },
      }],
    }))
    app = await launch()
    const chat = await app.firstWindow()
    chat.setDefaultTimeout(10_000)
    const rejectedOverlay = await chat.evaluate(() => window.liaStagePresence.open(new Uint8Array(20)))
    assert.equal(rejectedOverlay, false)
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
    await openAvatarPanel(chat)
    const picker = chat.getByLabel('Abrir avatar VRM')
    await picker.setInputFiles(invalid)
    await chat.getByText('Não foi possível abrir este avatar.', { exact: false }).waitFor()
    await picker.setInputFiles(fixture)
    await chat.getByText('Avatar carregado.', { exact: true }).waitFor()
    await picker.setInputFiles(join(stage, 'test', 'fixtures', 'personality.ccv3.zip'))
    await chat.getByText('Avatar carregado.', { exact: true }).waitFor()
    assert.equal(JSON.parse(await readFile(join(root, 'lia-product.json'), 'utf8')).persona, undefined)
    await picker.setInputFiles(join(stage, 'test', 'fixtures', 'live2d-reference.ccv3.zip'))
    await chat.getByText('Este cartão usa Live2D. O Stage atual aceita avatares VRM.', { exact: true }).waitFor()
    const incompleteCard = await readFile(join(stage, 'test', 'fixtures', 'live2d-reference.ccv3.zip'))
    const entryName = Buffer.from('models/body-model.zip')
    const centralName = incompleteCard.lastIndexOf(entryName)
    assert.ok(centralName >= 46 && incompleteCard.readUInt32LE(centralName - 46) === 0x02014B50)
    incompleteCard.write('models/absent-vrm.zip', centralName)
    await picker.setInputFiles({ name: 'incomplete-card.zip', mimeType: 'application/zip', buffer: incompleteCard })
    await chat.getByText('Não foi possível abrir este avatar. Escolha um arquivo VRM com recursos incorporados.', { exact: true }).waitFor()
    const openButton = chat.getByRole('button', { name: 'Mostrar no desktop', exact: true })
    await app.evaluate(({ BrowserWindow }) => {
      const loadFile = BrowserWindow.prototype.loadFile
      BrowserWindow.prototype.loadFile = function (filename, ...args) {
        if (filename.endsWith('presence-action.html')) {
          BrowserWindow.prototype.loadFile = loadFile
          return Promise.reject(new Error('Falha sintética ao abrir a ação da Presença.'))
        }
        return loadFile.call(this, filename, ...args)
      }
    })
    await openButton.click()
    await chat.getByText('Não foi possível alterar a presença no desktop.', { exact: true }).waitFor()
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
    const [overlay] = await Promise.all([app.waitForEvent('window', { timeout: 10_000 }), openButton.click()])
    await chat.getByText('Avatar aberto no desktop.', { exact: true }).waitFor()
    await overlay.waitForFunction(() => document.querySelector('canvas')?.height > 150, undefined, { timeout: 10_000 })
    const firstFrame = await overlay.screenshot({ path: join(root, 'overlay.png') })
    await delay(180)
    const nextFrame = await overlay.screenshot({ path: join(root, 'overlay-animated.png') })
    assert.ok(!firstFrame.equals(nextFrame), 'Os dois quadros do VRM animado são iguais.')
    const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find(window => window.webContents.getURL().endsWith('/presence.html')).getBounds())
    const initial = await bounds()
    const readActionAlignment = () => app.evaluate(({ BrowserWindow }) => {
      const avatar = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/presence.html'))
      const outer = avatar.getBounds()
      const control = avatar.getChildWindows()[0].getBounds()
      const dx = control.x + control.width / 2 - outer.x - outer.width / 2
      const dy = control.y + control.height - outer.y - outer.height + 8
      return { dx, dy, outer, control }
    })
    async function assertActionAlignment() {
      const alignment = await readActionAlignment()
      // Windows can round DIP coordinates when a display uses fractional scaling.
      assert.ok(Math.abs(alignment.dx) <= 1 && Math.abs(alignment.dy) <= 1, JSON.stringify(alignment))
    }
    await assertActionAlignment()
    const action = app.windows().find(page => page.url().endsWith('/presence-action.html'))
    assert.ok(action)
    const returnButton = action.getByRole('button', { name: 'Voltar à conversa', exact: true })
    const projectsButton = action.getByRole('button', { name: 'Projetos pendentes', exact: true })
    const pending = chat.locator('#pending-projects')
    const point = chat.locator('#resume-notes')
    const draft = chat.getByLabel('Mensagem', { exact: true })
    const before = await chat.evaluate(async () => (await window.liaStageChat.history()).activeId)
    await draft.fill('Rascunho preservado ao voltar pela Presença.')
    const actionRegion = await app.evaluate(({ BrowserWindow }) => {
      const avatar = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/presence.html'))
      const action = avatar.getChildWindows()[0].getBounds()
      const avatarBounds = avatar.getBounds()
      return { x: action.x - avatarBounds.x, y: action.y - avatarBounds.y, width: action.width, height: action.height }
    })
    const setupReturn = await app.evaluate(({ BrowserWindow, screen }) => {
      const windows = BrowserWindow.getAllWindows()
      const avatar = windows.find(window => window.webContents.getURL().endsWith('/presence.html'))
      const stage = windows.find(window => window.webContents.getURL().endsWith('/index.html'))
      const action = avatar.getChildWindows()[0]
      const originalCursor = screen.getCursorScreenPoint
      screen.getCursorScreenPoint = () => {
        const { x, y, width, height } = action.getBounds()
        return { x: x + Math.floor(width / 2), y: y + Math.floor(height * (globalThis.presenceGateRow ?? .75)) }
      }
      globalThis.finishReturnGate = () => { screen.getCursorScreenPoint = originalCursor }
      stage.minimize()
      return { minimized: stage.isMinimized(), avatarFocusable: avatar.isFocusable(), actionFocusable: action.isFocusable() }
    }, actionRegion)
    assert.deepEqual(setupReturn, { minimized: true, avatarFocusable: false, actionFocusable: false })
    try {
      assert.equal(await chat.evaluate(() => window.liaStagePresence.returnToChat()), false)
      assert.equal(await overlay.evaluate(() => window.liaStagePresence.returnToChat()), false)
      assert.equal(await chat.evaluate(() => window.liaStagePresence.openProjects()), false)
      assert.equal(await overlay.evaluate(() => window.liaStagePresence.openProjects()), false)
      assert.equal(await action.evaluate(() => window.liaStageMemory.pendingProjects()), undefined)
      assert.equal(await action.evaluate(() => window.liaStagePresence.openProjects()), false)
      await returnButton.evaluate(element => element.click())
      await projectsButton.evaluate(element => element.click())
      const remainedMinimized = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(window => window.webContents.getURL().endsWith('/index.html')).isMinimized())
      assert.equal(remainedMinimized, true)
      const restored = app.evaluate(async ({ BrowserWindow }) => {
        const stage = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/index.html'))
        if (stage.isMinimized()) {
          await new Promise((resolve, reject) => {
            const onRestore = () => { clearTimeout(timer); resolve() }
            const timer = setTimeout(() => { stage.removeListener('restore', onRestore); reject(new Error('A conversa não foi restaurada.')) }, 5_000)
            stage.once('restore', onRestore)
          })
        }
        return !stage.isMinimized() && stage.isVisible()
      })
      await Promise.all([restored.then(result => assert.equal(result, true)), returnButton.click()])
      assert.equal(await draft.inputValue(), 'Rascunho preservado ao voltar pela Presença.')
      assert.equal(await chat.evaluate(async () => (await window.liaStageChat.history()).activeId), before)
      assert.equal(await pending.evaluate(element => element.open), false)
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 3)
      await mkdir(join(root, 'captures'))
      await action.screenshot({ path: join(root, 'captures', 'voltar-a-conversa.png') })

      await app.evaluate(({ BrowserWindow }) => {
        globalThis.presenceGateRow = .25
        BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/index.html')).minimize()
      })
      assert.equal(await action.evaluate(() => window.liaStagePresence.returnToChat()), false)
      await projectsButton.click()
      await pending.getByText('Nenhum projeto com passo pendente.', { exact: true }).waitFor()
      await pending.locator('summary:focus').waitFor()
      assert.equal(await chat.evaluate(async () => (await window.liaStageChat.history()).activeId), before)
      assert.equal(await draft.inputValue(), 'Rascunho preservado ao voltar pela Presença.')
      await draft.fill('')
      await pending.locator('summary').click()
      await chat.getByText('Histórico da conversa', { exact: true }).click()
      await chat.getByLabel('Nome do novo projeto').fill('Jardim de teste')
      await chat.getByRole('button', { name: 'Criar projeto com conversa', exact: true }).click()
      await point.locator('summary').click()
      await point.getByRole('button', { name: 'Criar ponto de retomada', exact: true }).click()
      await chat.getByLabel('Texto da nota', { exact: true }).fill('Caderno sintético de cultivo.')
      await chat.getByLabel('Próximo passo', { exact: true }).fill('Regar as mudas.')
      await chat.getByRole('button', { name: 'Guardar ponto de retomada', exact: true }).click()
      await point.getByText('Regar as mudas.', { exact: true }).waitFor()
      const conversation = chat.getByLabel('Conversa ativa', { exact: true })
      const projectConversation = await conversation.inputValue()
      assert.notEqual(projectConversation, before)
      await switchConversation(chat, conversation, before)
      const protectedDraft = 'Texto ainda não guardado.'
      await draft.fill(protectedDraft)
      await pending.evaluate((panel) => {
        // A ação da Presença deve iniciar a leitura mesmo sem o evento DOM
        // que é enfileirado quando o Stage volta à tela.
        const intercept = (event) => {
          if (panel.open) {
            panel.removeEventListener('toggle', intercept, true)
            event.stopImmediatePropagation()
          }
        }
        panel.addEventListener('toggle', intercept, true)
      })
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/index.html')).minimize()
      })
      await projectsButton.click()
      await pending.locator('summary:focus').waitFor()
      assert.equal(await draft.inputValue(), protectedDraft)
      const resume = pending.getByRole('button', { name: 'Retomar Jardim de teste', exact: true })
      try {
        await resume.waitFor()
      }
      catch (error) {
        const state = await pending.evaluate(async panel => ({
          open: panel.open,
          status: panel.querySelector('[role="status"]').textContent,
          visibleOptions: panel.querySelectorAll('li').length,
          availableOptions: (await window.liaStageMemory.pendingProjects())?.length,
        })).catch(() => undefined)
        console.error('Estado da lista após voltar da Presença', JSON.stringify(state))
        throw error
      }
      assert.equal(await action.getByText('Jardim de teste', { exact: false }).count(), 0)
      await chat.screenshot({ path: join(root, 'captures', 'projetos-abertos-pela-presenca.png') })
      chat.once('dialog', dialog => dialog.dismiss())
      await resume.click()
      await resume.and(chat.locator(':focus')).waitFor()
      assert.equal(await draft.inputValue(), protectedDraft)
      assert.equal(await conversation.inputValue(), before)
      await chat.getByRole('button', { name: 'Guardar rascunho', exact: true }).click()
      await chat.getByText('Rascunho guardado neste dispositivo.', { exact: true }).waitFor()
      await resume.click()
      await point.locator('summary:focus').waitFor()
      await point.getByText('Regar as mudas.', { exact: true }).waitFor()
      assert.equal(await conversation.inputValue(), projectConversation)
      await point.getByRole('button', { name: 'Concluir próximo passo', exact: true }).click()
      const completion = chat.getByRole('dialog', { name: 'Concluir próximo passo', exact: true })
      const outcome = completion.getByRole('textbox')
      await outcome.fill('Minuta da conclusão.')
      await projectsButton.click()
      assert.equal(await outcome.inputValue(), 'Minuta da conclusão.')
      assert.equal(await pending.evaluate(element => element.open), false)
      await completion.getByRole('button', { name: 'Cancelar', exact: true }).click()
      await pending.locator('summary:focus').waitFor()
      await pending.getByRole('button', { name: 'Ver passo de Jardim de teste · projeto atual', exact: true }).waitFor()
      await pending.locator('summary').click()
      assert.equal(requests, 0)
    }
    finally {
      await app.evaluate(() => globalThis.finishReturnGate())
    }
    await chat.getByRole('button', { name: 'Salvar posição inicial', exact: true }).click()
    await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
    const toggle = (name, pressed) => chat.getByRole('button', { name, exact: true, pressed })
    await toggle('Pausar movimento', true).waitFor()
    await toggle('Fixar no lugar', false).waitFor()
    await toggle('Ocultar ao passar o mouse', false).waitFor()
    await toggle('Manter à frente das janelas', true).waitFor()
    await chat.getByRole('button', { name: 'Pausar movimento', exact: true }).click()
    await toggle('Pausar movimento', false).waitFor()
    await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
    const deadline = Date.now() + 5_000
    let moved
    do {
      const current = await bounds()
      moved = current.x !== initial.x || current.y !== initial.y
      if (!moved)
        await delay(100)
    } while (!moved && Date.now() < deadline)
    assert.ok(moved, 'A janela permaneceu parada depois de retomar.')
    await assertActionAlignment()
    await chat.getByRole('button', { name: 'Fixar no lugar', exact: true }).click()
    await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
    const pinned = await bounds()
    await delay(450)
    assert.deepEqual(await bounds(), pinned)
    await chat.getByRole('button', { name: 'Voltar ao início', exact: true }).click()
    await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
    assert.deepEqual(await bounds(), initial)
    await chat.getByRole('button', { name: 'Ocultar ao passar o mouse', exact: true }).click()
    await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
    const hover = await app.evaluate(async ({ BrowserWindow, screen }, region) => {
      const overlayWindow = BrowserWindow.getAllWindows()
        .find(window => window.webContents.getURL().endsWith('/presence.html'))
      const { x, y } = overlayWindow.getBounds()
      const originalCursor = screen.getCursorScreenPoint
      const wait = () => new Promise(resolve => setTimeout(resolve, 300))
      try {
        screen.getCursorScreenPoint = () => ({ x: x + 1, y: y + 1 })
        await wait()
        const action = overlayWindow.getChildWindows()[0]
        const hidden = overlayWindow.getOpacity() === 0 && !action.isVisible()
        screen.getCursorScreenPoint = () => ({ x: x + Math.floor(region.x + region.width / 2), y: y + Math.floor(region.y + region.height / 2) })
        await wait()
        const actionRemainsVisible = overlayWindow.getOpacity() === 1 && action.isVisible()
        screen.getCursorScreenPoint = () => ({ x: x - 1, y: y - 1 })
        await wait()
        return { hidden, actionRemainsVisible, visibleAgain: overlayWindow.getOpacity() === 1 }
      }
      finally {
        screen.getCursorScreenPoint = originalCursor
      }
    }, actionRegion)
    assert.deepEqual(hover, { hidden: true, actionRemainsVisible: true, visibleAgain: true })
    assert.equal(JSON.parse(await readFile(join(root, 'lia-product.json'), 'utf8')).presence.hideOnHover, true)
    await chat.getByRole('button', { name: 'Ocultar ao passar o mouse', exact: true }).click()
    await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
    await toggle('Ocultar ao passar o mouse', false).waitFor()
    await toggle('Fixar no lugar', true).waitFor()
    const onTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find(window => window.webContents.getURL().endsWith('/presence.html')).isAlwaysOnTop())
    for (const value of [false, true]) {
      await chat.getByRole('button', { name: 'Manter à frente das janelas', exact: true }).click()
      await toggle('Manter à frente das janelas', value).waitFor()
      assert.equal(await onTop(), value)
      assert.equal(JSON.parse(await readFile(join(root, 'lia-product.json'), 'utf8')).presence.alwaysOnTop, value)
    }
    await assertActionAlignment()
    await chat.locator('#avatar-actions').screenshot({ path: join(root, 'captures', 'controles-ligados.png') })
    const fullscreenToggle = chat.getByRole('button', { name: 'Ocultar avatar quando o chat estiver em tela cheia' })
    assert.equal(await fullscreenToggle.getAttribute('aria-pressed'), 'true')
    await fullscreenToggle.click()
    await chat.getByRole('button', { name: 'Ocultar avatar quando o chat estiver em tela cheia', pressed: false }).waitFor()
    assert.equal(JSON.parse(await readFile(join(root, 'lia-product.json'), 'utf8')).presence.pauseOnFullscreen, false)
    await fullscreenToggle.click()
    await chat.getByRole('button', { name: 'Ocultar avatar quando o chat estiver em tela cheia', pressed: true }).waitFor()
    await overlay.evaluate(() => {
      window.fixtureRenderCount = 0
      const clear = WebGL2RenderingContext.prototype.clear
      WebGL2RenderingContext.prototype.clear = function (mask) {
        window.fixtureRenderCount++
        return clear.call(this, mask)
      }
    })
    await overlay.waitForFunction(() => window.fixtureRenderCount > 0)
    const fullscreenResult = await app.evaluate(async ({ BrowserWindow, app }, measure) => {
      const windows = BrowserWindow.getAllWindows()
      const overlay = windows.find(window => window.webContents.getURL().endsWith('/presence.html'))
      const stage = windows.find(window => window.webContents.getURL().endsWith('/index.html'))
      const action = overlay.getChildWindows()[0]
      async function waitFor(condition) {
        const until = Date.now() + 5_000
        while (!condition() && Date.now() < until)
          await new Promise(resolve => setTimeout(resolve, 50))
        return condition()
      }
      async function sampleRenderer() {
        const pid = overlay.webContents.getOSProcessId()
        const metrics = () => app.getAppMetrics().find(process => process.pid === pid)
        const samples = []
        for (let round = 0; round < 3; round++) {
          const started = performance.now()
          const before = metrics()?.cpu.cumulativeCPUUsage
          await new Promise(resolve => setTimeout(resolve, 2_000))
          const after = metrics()
          const elapsedSeconds = (performance.now() - started) / 1_000
          samples.push({
            elapsedSeconds,
            cpuSeconds: before === undefined || after?.cpu.cumulativeCPUUsage === undefined ? null : after.cpu.cumulativeCPUUsage - before,
            workingSetKiB: after?.memory.workingSetSize ?? null,
          })
        }
        return samples
      }
      try {
        const visibleSamples = measure ? await sampleRenderer() : undefined
        stage.setFullScreen(true)
        const hidden = await waitFor(() => stage.isFullScreen() && overlay.getOpacity() === 0 && !action.isVisible())
        const renderCount = () => overlay.webContents.executeJavaScript('window.fixtureRenderCount')
        await new Promise(resolve => setTimeout(resolve, 200))
        const before = await renderCount()
        await new Promise(resolve => setTimeout(resolve, 350))
        const paused = await renderCount() === before
        const hiddenSamples = measure ? await sampleRenderer() : undefined
        stage.setFullScreen(false)
        const visibleAgain = await waitFor(() => !stage.isFullScreen() && overlay.getOpacity() === 1 && action.isVisible())
        await new Promise(resolve => setTimeout(resolve, 300))
        return {
          status: { hidden, visibleAgain, paused, resumed: await renderCount() > before },
          rendererMetrics: measure ? { visible: visibleSamples, hidden: hiddenSamples } : undefined,
        }
      }
      finally {
        if (stage.isFullScreen())
          stage.setFullScreen(false)
      }
    }, process.argv.includes('--measure-renderer'))
    const stageFullscreen = fullscreenResult.status
    assert.deepEqual(stageFullscreen, { hidden: true, visibleAgain: true, paused: true, resumed: true })
    const displays = await chat.evaluate(() => window.liaStagePresence.displays())
    const secondDisplay = displays.displays.find(({ workArea }) =>
      initial.x < workArea.x || initial.x >= workArea.x + workArea.width
      || initial.y < workArea.y || initial.y >= workArea.y + workArea.height)
    if (secondDisplay) {
      const picker = chat.getByRole('combobox', { name: 'Monitor do avatar' })
      await picker.selectOption(String(secondDisplay.id))
      await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
      const placed = await bounds()
      const area = secondDisplay.workArea
      assert.ok(placed.x >= area.x && placed.y >= area.y
        && placed.x + placed.width <= area.x + area.width
        && placed.y + placed.height <= area.y + area.height)
      assert.equal(JSON.parse(await readFile(join(root, 'lia-product.json'), 'utf8')).presence.monitorId, secondDisplay.id)
      await assertActionAlignment()
    }
    const displayRecovery = await app.evaluate(({ BrowserWindow, screen }) => {
      const overlayWindow = BrowserWindow.getAllWindows()
        .find(window => window.webContents.getURL().endsWith('/presence.html'))
      const before = overlayWindow.getBounds()
      const originalGetDisplays = screen.getAllDisplays
      const primary = screen.getPrimaryDisplay()
      let reduced
      try {
        screen.getAllDisplays = () => [{
          ...primary,
          workArea: { x: primary.workArea.x, y: primary.workArea.y, width: 360, height: 180 },
        }]
        screen.emit('display-metrics-changed')
        reduced = overlayWindow.getBounds()
      }
      finally {
        screen.getAllDisplays = originalGetDisplays
        screen.emit('display-added')
      }
      const recovered = overlayWindow.getBounds()
      return { shrank: reduced.height === 180, restored: recovered.width === before.width && recovered.height === before.height }
    })
    assert.deepEqual(displayRecovery, { shrank: true, restored: true })
    // Tamanho do avatar: a janela redimensiona no lugar, os botões continuam alinhados e legíveis, e a escolha é gravada.
    const sizePicker = chat.getByRole('combobox', { name: 'Tamanho do avatar' })
    assert.equal(await sizePicker.inputValue(), '1')
    const sizes = []
    for (const [scale, name] of [['1.5', '150'], ['0.75', '75'], ['1.25', '125']]) {
      await chat.evaluate(() => { document.querySelector('#avatar-status').textContent = '' })
      await sizePicker.selectOption(scale)
      await chat.getByText('Presença atualizada.', { exact: true }).waitFor()
      const sized = await bounds()
      // Windows can round DIP sizes when a display uses fractional scaling.
      assert.ok(Math.abs(sized.width - 240 * Number(scale)) <= 1 && Math.abs(sized.height - 360 * Number(scale)) <= 1, JSON.stringify({ scale, sized }))
      assert.equal(JSON.parse(await readFile(join(root, 'lia-product.json'), 'utf8')).presence.scale, Number(scale))
      await assertActionAlignment()
      await delay(250)
      const sizedAction = app.windows().find(page => page.url().endsWith('/presence-action.html'))
      const clipped = await sizedAction.evaluate(() => Array.from(document.querySelectorAll('button'))
        .filter(button => button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight)
        .map(button => button.textContent.trim()))
      assert.deepEqual(clipped, [], 'Botões da Presença cortados em ' + name + '%.')
      await overlay.screenshot({ path: join(root, 'captures', 'presenca-tamanho-' + name + '.png') })
      await sizedAction.screenshot({ path: join(root, 'captures', 'presenca-botoes-' + name + '.png') })
      sizes.push({ scale: Number(scale), width: sized.width, height: sized.height })
    }
    await chat.locator('#avatar-actions').screenshot({ path: join(root, 'captures', 'controle-de-tamanho.png') })
    await chat.getByRole('button', { name: 'Ocultar do desktop', exact: true }).click()
    await chat.getByText('Avatar oculto.', { exact: true }).waitFor()
    assert.equal(app.windows().length, 1)
    await picker.setInputFiles({ name: 'expressivo.vrm', mimeType: 'application/octet-stream', buffer: createFixture(false, true) })
    await chat.getByText('Avatar carregado.', { exact: true }).waitFor()
    const [reopened] = await Promise.all([app.waitForEvent('window', { timeout: 10_000 }), openButton.click()])
    await chat.getByText('Avatar aberto no desktop.', { exact: true }).waitFor()
    const reopenedAction = app.windows().find(page => page.url().endsWith('/presence-action.html'))
    assert.ok(reopenedAction)
    const neutral = await reopened.screenshot({ path: join(root, 'overlay-neutral.png') })
    async function waitForFrame(matches, message) {
      for (let attempt = 0; attempt < 20; attempt++) {
        const frame = await reopened.screenshot()
        if (matches(frame))
          return frame
        await delay(50)
      }
      assert.fail(message)
    }
    await chat.evaluate(() => window.liaStagePresence.publishExpression('responded'))
    const reaction = await waitForFrame(frame => !neutral.equals(frame), 'A expressão VRM não alterou o quadro.')
    await writeFile(join(root, 'overlay-expression.png'), reaction)
    await chat.evaluate(() => window.liaStagePresence.publishExpression('idle'))
    await waitForFrame(frame => neutral.equals(frame), 'O quadro VRM neutro não foi restaurado.')
    await chat.getByLabel('Mensagem', { exact: true }).fill('Olá, Lia')
    await chat.getByRole('button', { name: 'Enviar', exact: true }).click()
    await chat.getByText('Lia: Resposta para expressão.', { exact: true }).waitFor()
    await waitForFrame(frame => reaction.equals(frame), 'A resposta do Stage não projetou a expressão no VRM.')
    await Promise.all([reopened.waitForEvent('close', { timeout: 10_000 }), reopenedAction.waitForEvent('close', { timeout: 10_000 }), chat.close()])
    await app.close()
    const configFile = join(root, 'lia-product.json')
    const config = JSON.parse(await readFile(configFile, 'utf8'))
    await writeFile(configFile, JSON.stringify({ ...config, preferences: { ...config.preferences, language: 'en-US' } }))
    app = await launch()
    const englishChat = await app.firstWindow()
    englishChat.setDefaultTimeout(10_000)
    await openAvatarPanel(englishChat)
    await englishChat.getByLabel('Open VRM avatar').setInputFiles(fixture)
    await englishChat.getByText('Avatar loaded.', { exact: true }).waitFor()
    await englishChat.getByRole('button', { name: 'Show on desktop', exact: true }).click()
    await englishChat.getByText('Avatar shown on your desktop.', { exact: true }).waitFor()
    const englishAction = app.windows().find(page => page.url().endsWith('/presence-action.html'))
    assert.ok(englishAction)
    assert.equal(await englishAction.title(), 'Presence actions')
    await englishAction.getByRole('button', { name: 'Pending projects', exact: true }).waitFor()
    await englishAction.getByRole('button', { name: 'Return to conversation', exact: true }).waitFor()
    await englishAction.screenshot({ path: join(root, 'captures', 'presenca-en-US.png') })
    // O tamanho escolhido antes de reiniciar volta com a Presença.
    const englishSize = englishChat.getByRole('combobox', { name: 'Avatar size' })
    assert.equal(await englishSize.inputValue(), '1.25')
    const restoredSize = await bounds()
    assert.ok(Math.abs(restoredSize.width - 300) <= 1 && Math.abs(restoredSize.height - 450) <= 1, JSON.stringify(restoredSize))
    // Idioma trocado com a Presença aberta: os botões trocam quando o ponteiro chega, nos dois sentidos, sem recarregar a janela.
    await englishAction.evaluate(() => { window.liaSamePage = true })
    for (const [language, projects, title] of [['pt-BR', 'Projetos pendentes', 'Ações da Presença'], ['en-US', 'Pending projects', 'Presence actions']]) {
      await writeFile(configFile, JSON.stringify({ ...config, preferences: { ...config.preferences, language } }))
      await englishAction.mouse.move(400, 400)
      await englishAction.mouse.move(20, 20)
      await englishAction.getByRole('button', { name: projects, exact: true }).waitFor()
      assert.equal(await englishAction.title(), title)
      assert.equal(await englishAction.evaluate(() => document.documentElement.lang), language)
    }
    assert.equal(await englishAction.evaluate(() => window.liaSamePage), true)
    // Com a opção ligada, a Presença volta sozinha com o avatar lembrado; desligada, não abre.
    const autoShowName = 'Show the remembered avatar when the conversation opens'
    await englishChat.getByRole('button', { name: 'Remember this avatar', exact: true }).click()
    await englishChat.getByText('Avatar saved in this profile.', { exact: true }).waitFor()
    await englishChat.getByRole('checkbox', { name: autoShowName }).check()
    await englishChat.locator('#avatar').screenshot({ path: join(root, 'captures', 'abrir-com-a-conversa.png') })
    await englishChat.close()
    await app.close()
    app = await launch()
    const autoChat = await app.firstWindow()
    autoChat.setDefaultTimeout(10_000)
    await autoChat.waitForFunction(() => document.querySelector('#avatar-hide')?.disabled === false)
    assert.ok(app.windows().some(page => page.url().endsWith('/presence.html')))
    assert.equal(await autoChat.locator('#avatar').evaluate(panel => panel.open), false)
    await openAvatarPanel(autoChat)
    await autoChat.getByText('Avatar loaded.', { exact: true }).waitFor()
    await autoChat.getByRole('checkbox', { name: autoShowName }).uncheck()
    await autoChat.close()
    await app.close()
    app = await launch()
    const quietChat = await app.firstWindow()
    quietChat.setDefaultTimeout(10_000)
    await openAvatarPanel(quietChat)
    await quietChat.getByText('Avatar loaded.', { exact: true }).waitFor()
    assert.equal(app.windows().length, 1)
    await quietChat.close()
    const report = { avatarSizes: { resizedInPlace: sizes, restoredAfterRestart: true }, syntheticVrm: true, expressionProjection: 'typed fixture phase and synthetic chat reply changed pixels; neutral restored', packagedAvatarOpened: true, live2dLimitationVisible: true, incompleteLive2dRejected: true, personaUnchanged: true, animatedFramesDiffer: true, invalidOverlayRejected: true, externalTextureRejected: true, moved, pinned: true, home: true, syntheticHover: hover, stageFullscreen, rendererMetrics: fullscreenResult.rendererMetrics, fullscreenPreferencePersisted: true, connectedDisplays: displays.displays.length, secondDisplayPlacement: secondDisplay ? 'PASS' : 'NOT RUN', syntheticDisplayRecovery: displayRecovery, hidden: true, closedWithChat: true,
      returnToChat: { actionWindowOnly: true, ignoredProgrammaticClick: true, restoredMinimizedWindow: true,
        sameConversation: true, draftPreserved: true, nativeFocusDisabledOnOverlay: true,
        alignmentFollowsAvatar: true, actionLoadFailureClosedBothWindows: true, input: 'trusted Chromium click and injected cursor position' },
      pendingProjects: { actionWindowOnly: true, noProjectDataInPresence: true, ignoredProgrammaticClick: true,
        distinctHitAreas: true, emptyState: true, restoresStageAndFocusesList: true, opensWithoutToggleEvent: true, noAutomaticSwitch: true,
        defersUntilDialogCloses: true, canceledSwitchPreservesDraft: true,
        opensChosenProject: true, zeroModelRequests: true, englishLabelsAfterRestart: true, labelsFollowLanguageWhileOpen: 'on pointer enter, without reload',
        input: 'trusted Chromium click and injected cursor position' } }
    await writeFile(join(root, 'report.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report))
  }
  finally {
    try { await app?.close() }
    finally {
      server.closeAllConnections()
      await new Promise(resolve => server.close(() => resolve()))
    }
  }
}

await run()
