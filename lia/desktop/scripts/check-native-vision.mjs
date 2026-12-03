import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createProductionBrainCatalog } from '@lia/core'
import { createLiaSecretVault } from '@lia/core/secrets/vault'
import { createWindowsUserCipher } from '@lia/core/secrets/windows-user-cipher'
import { _electron } from 'playwright'

import { bindCredential } from '../../core/src/credentials/destination.ts'

assert.equal(process.platform, 'win32')
assert.equal(process.argv.length, 4, 'Informe o certificado e a chave TLS sintéticos do ensaio.')
const certificate = resolve(process.argv[2])
const privateKey = resolve(process.argv[3])
const root = await mkdtemp(join(process.env.RUNNER_TEMP ?? tmpdir(), 'lia-native-vision-'))
const stage = fileURLToPath(new URL('../../stage/', import.meta.url))
const token = `fixture-${randomUUID()}`
const providerId = 'groq'
const models = createProductionBrainCatalog().models.filter(model => model.engineId === providerId)
const textModel = models.find(model => !model.capabilities.imageInput)?.id
const visionModel = models.find(model => model.capabilities.imageInput)?.id
assert.ok(textModel && visionModel)
console.log(`Evidências em ${root}`)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD2sAAAAASUVORK5CYII=', 'base64')
const seen = []
const server = createServer({
  cert: await readFile(certificate),
  key: await readFile(privateKey),
}, async (request, response) => {
  const chunks = []
  for await (const chunk of request)
    chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const content = body.messages.at(-1).content
  const authorized = request.headers.authorization === `Bearer ${token}`
  const imageMatches = Array.isArray(content) && content.some(part =>
    part.type === 'image_url' && part.image_url?.url === `data:image/png;base64,${png.toString('base64')}`)
  seen.push({ authorized, model: body.model, imageMatches, path: request.url })
  response.writeHead(authorized ? 200 : 401, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ choices: [{ message: { content: imageMatches ? 'Imagem recebida.' : 'Texto recebido.' } }] }))
})
server.listen(0, '127.0.0.1')
let app
try {
  await once(server, 'listening')
  const destination = new URL(`https://127.0.0.1:${server.address().port}/v1`)
  const unexpected = () => { throw new Error('Backend de credenciais legado inesperado') }
  const vaultPath = join(root, 'lia-secrets.json')
  const vault = createLiaSecretVault({
    filePath: vaultPath,
    cipher: createWindowsUserCipher({ available: () => false, decrypt: unexpected, encrypt: unexpected }),
  })
  assert.ok(await vault.setSecret(providerId, 'apiKey', bindCredential(providerId, destination, token, 'chat')))
  assert.ok(!(await readFile(vaultPath, 'utf8')).includes(token))
  await Promise.all([
    writeFile(join(root, 'lia-product.json'), JSON.stringify({
      brain: { mode: 'automatic' },
      provider: { chat: { preferred: { providerId, modelId: textModel } } },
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
        baseUrl: destination.href,
        modelIds: [textModel],
        adapterOptions: {},
        enabled: true,
        metadata: {},
        credentialRef: { scope: providerId, key: 'apiKey' },
      }],
      tombstones: [],
      migration: { version: 1, imported: [] },
    })),
  ])
  app = await _electron.launch({
    executablePath: join(stage, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [join(stage, 'out', 'main', 'index.js')],
    env: {
      ...process.env,
      NODE_EXTRA_CA_CERTS: certificate,
      NODE_TLS_REJECT_UNAUTHORIZED: '1',
      LIA_USER_DATA: root,
      LIA_STAGE_PROFILE_DIR: join(root, 'profile'),
    },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10_000)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Anexar imagem', exact: true }).click(),
  ])
  await chooser.setFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: png })
  const copy = page.getByRole('button', { name: 'Salvar cópia da imagem' })
  await page.getByText('PNG · 1 × 1 px', { exact: true }).waitFor()
  const destinationFile = join(root, 'copia.png')
  const selectCopy = canceled => app.evaluate(({ dialog }, args) => {
    dialog.showSaveDialog = async (owner, options) => {
      if (!owner || options.defaultPath !== 'lia-imagem.png')
        throw new Error('Unexpected image copy dialog')
      return { canceled: args.canceled, filePath: args.path }
    }
  }, { canceled, path: destinationFile })
  await selectCopy(true)
  await copy.click()
  await page.getByText('Cópia cancelada.', { exact: true }).waitFor()
  await assert.rejects(readFile(destinationFile), { code: 'ENOENT' })
  await selectCopy(false)
  await copy.click()
  await page.getByText('Cópia verificada e salva.', { exact: true }).waitFor()
  assert.deepEqual(await readFile(destinationFile), png)
  await copy.click()
  await page.getByText('O arquivo já existe. Escolha outro nome.', { exact: true }).waitFor()
  assert.deepEqual(await readFile(destinationFile), png)
  assert.equal(seen.length, 0)
  await page.getByText('Registro de cópias desta sessão', { exact: true }).click()
  assert.equal(await page.locator('#image-copy-audit li').count(), 3)
  await page.screenshot({ path: join(root, 'image-copy.png'), fullPage: true })
  const field = page.getByLabel('Mensagem', { exact: true })
  const submit = page.getByRole('button', { name: 'Enviar', exact: true })
  await field.fill('Imagem de teste')
  await submit.click()
  await page.getByText('Lia: Imagem recebida.', { exact: true }).waitFor()
  await field.fill('Apenas texto')
  await submit.click()
  await page.getByText('Lia: Texto recebido.', { exact: true }).waitFor()
  assert.deepEqual(seen, [
    { authorized: true, model: visionModel, imageMatches: true, path: '/v1/chat/completions' },
    { authorized: true, model: textModel, imageMatches: false, path: '/v1/chat/completions' },
  ])
  // Colar uma imagem na Mensagem anexa pelo mesmo caminho do botão; texto colado continua sendo texto.
  const paste = text => field.evaluate((element, args) => {
    const data = new DataTransfer()
    if (args.text)
      data.setData('text/plain', args.text)
    data.items.add(new File([Uint8Array.from(args.bytes)], 'recorte.png', { type: 'image/png' }))
    return element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, { text, bytes: [...png] })
  const attached = page.getByRole('button', { name: 'Remover imagem', exact: true })
  await field.fill('')
  assert.equal(await paste('texto junto da imagem'), true)
  assert.equal(await attached.isHidden(), true)
  assert.equal(await paste(''), false)
  await page.getByText('PNG · 1 × 1 px', { exact: true }).waitFor()
  assert.equal(await attached.isVisible(), true)
  assert.equal(seen.length, 2, 'Colar não pode enviar nada.')
  await field.fill('Imagem colada')
  await submit.click()
  await page.getByText('Lia: Imagem recebida.', { exact: true }).nth(1).waitFor()
  assert.deepEqual(seen[2], { authorized: true, model: visionModel, imageMatches: true, path: '/v1/chat/completions' })
  // Soltar um arquivo no campo usa o arraste do próprio Chromium, com um arquivo no disco.
  await page.waitForFunction(() => !document.querySelector('#image-pick').disabled)
  const dropped = join(root, 'arrastada.png')
  await writeFile(dropped, png)
  const box = await field.boundingBox()
  const target = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const devtools = await page.context().newCDPSession(page)
  const drop = async (file) => {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await devtools.send('Input.dispatchDragEvent', { type, ...target, data: { items: [], files: [file], dragOperationsMask: 1 } })
  }
  // Um arquivo que não é imagem é recusado com a mensagem do botão, sem anexar e sem sair da conversa.
  const refused = join(root, 'arrastado.txt')
  await writeFile(refused, 'não é uma imagem')
  const chatUrl = page.url()
  await drop(refused)
  await page.getByText('Escolha uma imagem PNG ou JPEG de até 3 MB.', { exact: true }).waitFor()
  assert.equal(await attached.isHidden(), true)
  assert.equal(page.url(), chatUrl)
  await drop(dropped)
  await page.getByText('PNG · 1 × 1 px', { exact: true }).waitFor()
  assert.equal(await attached.isVisible(), true)
  assert.equal(seen.length, 3, 'Arrastar não pode enviar nada.')
  assert.equal(await field.inputValue(), '')
  await attached.click()
  assert.equal(await attached.isHidden(), true)
  // A área de transferência real só é escrita no CI, para não apagar a de quem roda o ensaio no próprio computador.
  let systemClipboard = null
  if (process.env.CI) {
    // Imagem feita de pixels: o Chromium não decodifica o PNG de 1 × 1 do ensaio, e escrevê-lo deixava a área vazia.
    const written = await app.evaluate(({ clipboard, nativeImage }) => {
      clipboard.writeImage(nativeImage.createFromBitmap(Buffer.alloc(3 * 2 * 4, 255), { width: 3, height: 2 }))
      return clipboard.readImage().getSize()
    })
    assert.deepEqual(written, { width: 3, height: 2 }, 'A área de transferência não recebeu a imagem.')
    await page.waitForFunction(() => !document.querySelector('#image-pick').disabled)
    await field.focus()
    // Registra o que o Chromium entregou ao campo, para uma falha dizer onde a colagem parou.
    await page.evaluate(() => {
      document.querySelector('#message').addEventListener('paste', (event) => {
        const items = [...event.clipboardData.items].map(item => `${item.kind}:${item.type}`)
        globalThis.liaPaste = { types: [...event.clipboardData.types], items }
      }, { capture: true, once: true })
    })
    await page.keyboard.press('Control+V')
    await page.getByText('PNG · 3 × 2 px', { exact: true }).waitFor().catch(async (error) => {
      const pasted = await page.evaluate(() => globalThis.liaPaste ?? null)
      const system = await app.evaluate(({ clipboard }) => ({ formats: clipboard.availableFormats(), image: clipboard.readImage().getSize() }))
      const screen = await page.evaluate(() => document.querySelector('#message').closest('form')?.textContent?.replace(/\s+/g, ' ').trim())
      throw new Error(`${error.message}\nEvento de colar: ${JSON.stringify(pasted)}\nÁrea de transferência: ${JSON.stringify(system)}\nFormulário: ${screen}`)
    })
    await attached.click()
    systemClipboard = true
  }
  assert.ok(!(await page.locator('body').textContent()).includes(token))
  await page.screenshot({ path: join(root, 'stage.png'), fullPage: true })
  const report = { provider: 'synthetic HTTPS loopback', syntheticCredential: true, encryptedVault: true, visionThenText: true, pastedImage: true, draggedImage: true, systemClipboard, localImageCopy: { dialogResponse: 'injected', cancellationPreservedDestination: true, verifiedBytes: true, refusedOverwrite: true, sessionAudit: true } }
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
