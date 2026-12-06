import type { LiaRuntimeService } from '../../../core/src/runtime/index.ts'
import type { LiaMemoryContext, LiaMemoryMutation, LiaMemoryScope } from '../../../core/src/memory/contracts.ts'
import type { StageMemorySelection, StagePendingProject } from '../shared/chat-ipc.ts'
import type { PresenceAction } from '../shared/presence-action.ts'

import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveVoiceRuntimeHome } from '@lia/core/bootstrap/runtime-root'
import { liaProductPaths } from '@lia/core/paths/product-paths'
import { readLiaProductConfig, updateLiaProductConfig } from '@lia/core/product/config'
import { createLiaSecretVault } from '@lia/core/secrets/vault'
import { createWindowsUserCipher } from '@lia/core/secrets/windows-user-cipher'
import { createKokoroVoiceEngine } from '@lia/core/voice/engines/kokoro'
import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron'

import { createLiaMemoryStore } from '../../../core/src/memory/store.ts'
import { readPublishedHubCatalog } from '../../../core/src/hub/published-catalog.ts'
import { startLiaRuntimeService } from '../../../core/src/runtime/index.ts'
import { createTransportRepository } from '../../../core/src/transports/repository.ts'
import { stageChatCancel, stageChatSend, stageChatSpeak, stageMarkdown, stageMemoryGet, stageMemoryMutate, stageMemoryOrphans, stageMemoryRemoveOrphan, stageMicrophoneArm, stagePresenceClose, stagePresenceCommand, stagePresenceOpen, stagePresenceRead, stagePresenceRendered, stageTranscribe, stageTranscriptionCancel } from '../shared/chat-ipc.ts'
import { stageConversationChange, stageHistoryChange, stageHistoryExport, stageHistoryGet, stageHistoryImport, stageHistoryRemoveMessage, stageLanguageGet, stagePresenceDisplays } from '../shared/chat-ipc.ts'
import { stageHistoryDraft } from '../shared/chat-ipc.ts'
import { stageChatDismissClock } from '../shared/chat-ipc.ts'
import { stagePersonaChange, stagePersonaGet } from '../shared/chat-ipc.ts'
import { stagePresenceClosed, stagePresenceOpenProjects, stagePresenceReadPackagedAvatar, stagePresenceReplace, stagePresenceReturnToChat } from '../shared/chat-ipc.ts'
import { stagePendingProjects, stagePendingProjectsRequested, stageProjectCancelQuery, stageProjectCancelSearch, stageProjectCancelSuggestion, stageProjectSearchNotes, stageProjectSuggest, stageProjectSuggestPlan, stageProjectSuggestQuery } from '../shared/chat-ipc.ts'
import { stageExpressionGet, stageExpressionSet, stageHubCatalogGet, stageHubSkillAudit, stageHubSkillCancel, stageHubSkillDiscard, stageHubSkillResume, stageHubSkillRun, stageHubSkillStart, stageHubSkillStatus, stageImageAudit, stageImageCopy, stageImageCopyCancel, stageImageInspect, stageMemoryExport } from '../shared/chat-ipc.ts'
import { stageChatAuthorizePlayback, stageChatStopSpeech, stageHubContextCancel, stageHubContextRead, stageVoiceAutoPlay } from '../shared/chat-ipc.ts'
import { isExpressionPhase } from '../shared/expression-phase.ts'
import { stageLocale, stageText } from '../shared/locale.ts'
import { createStageHubContextReader, isStageHubContextMember, stageHubContextMaxBytes } from './stage-hub-context.ts'
import { createStageHubTurn, StageSkillContextError } from './stage-hub-turn.ts'
import { createStageHubRequestStore } from './stage-hub-request.ts'
import { createStageHubSkill } from './stage-hub-skill.ts'
import { createStageChat, readMemorySelection } from './stage-chat.ts'
import { createStageImageCopy } from './stage-image-copy.ts'
import { createStageMarkdown, readMarkdownCommand, validMarkdownQuery } from './stage-markdown.ts'
import { createStageHistory, isStageDraftText } from './stage-history.ts'
import { createStageHost } from './stage-host.ts'
import { createStagePersona, defaultTraits, readPackagedAvatar } from './stage-persona.ts'
import { createStageRemoteSpeech } from './stage-remote-speech.ts'
import { createStagePresence } from './stage-presence.ts'
import { createStageTranscription } from './stage-transcription.ts'
import { createStageVoice } from './stage-voice.ts'

async function waitForHubCancellation(work: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([work, new Promise<void>(resolve => { timer = setTimeout(resolve, 3_000) })])
  }
  finally {
    clearTimeout(timer)
  }
}

async function main(): Promise<void> {
  const profile = process.env.LIA_STAGE_PROFILE_DIR?.trim()
  if (profile) {
    mkdirSync(profile, { recursive: true })
    app.setPath('userData', profile)
  }
  if (!app.requestSingleInstanceLock()) {
    app.exit(1)
    return
  }
  const hubSkill = createStageHubSkill(createStageHubRequestStore(join(app.getPath('userData'), 'lia-stage-hub-request.json')))
  const hubContext = createStageHubContextReader()
  const hubRevocations = process.env.LIA_AGENTHUB_REVOCATIONS?.trim() || undefined
  const hubTurn = createStageHubTurn(hubContext.read, hubRevocations)
  let readingHubContext: AbortController | undefined
  let hubContextProcess: ReturnType<typeof hubContext.read> | undefined
  await app.whenReady()
  const paths = liaProductPaths()
  const repository = createTransportRepository(join(paths.userDataDir, 'lia-transports.json'))
  let voiceInstallDir: string | undefined
  const readProduct = () => readLiaProductConfig(paths.productConfigFile)
  const readLocale = async () => {
    const config = await readProduct()
    return stageLocale(config.status === 'ok' ? config.value.preferences?.language : undefined)
  }
  let window: BrowserWindow | undefined
  const remoteSpeech = createStageRemoteSpeech({
    readProduct,
    readTransports: repository.read,
    readCredential: providerId => vault.getSecret(providerId, 'apiKey'),
    async approve(origin, signal) {
      const owner = window
      if (!owner || owner.isDestroyed())
        return false
      const locale = await readLocale()
      if (signal.aborted || owner.isDestroyed())
        return false
      const { response } = await dialog.showMessageBox(owner, {
        type: 'question', title: 'Lia',
        message: stageText(locale, 'Enviar a resposta da Lia para síntese de voz?'),
        detail: `${stageText(locale, 'O texto da resposta será enviado a')} ${origin}.`,
        buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Enviar resposta')],
        defaultId: 0, cancelId: 0, noLink: true, signal,
      })
      return response === 1 && !signal.aborted && !owner.isDestroyed()
    },
  })
  const presence = createStagePresence({
    isHostFullscreen: () => Boolean(window && !window.isDestroyed() && window.isFullScreen()),
    onClosed() {
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send(stagePresenceClosed)
    },
    async loadConfig() {
      const config = await readProduct()
      return config.status === 'ok' ? config.value.presence : undefined
    },
    async saveConfig(value) {
      const result = await updateLiaProductConfig(paths.productConfigFile, { presence: value })
      if (result.status !== 'ok')
        throw new Error('presence-storage')
    },
  })
  const voice = createStageVoice(createKokoroVoiceEngine({
    installDirOverride: () => voiceInstallDir,
    runtimeHome: () => resolveVoiceRuntimeHome({ userDataDir: paths.userDataDir }),
  }), async () => {
    const config = await readProduct()
    voiceInstallDir = config.status === 'ok' ? config.value.voice?.runtime?.installDir : undefined
    return config
  }, remoteSpeech)
  const vault = createLiaSecretVault({
    filePath: paths.vaultFile,
    cipher: createWindowsUserCipher({
      available: () => safeStorage.isEncryptionAvailable(),
      decrypt: payload => safeStorage.decryptString(payload),
      encrypt: value => safeStorage.encryptString(value),
    }),
  })
  const memory = createLiaMemoryStore({ filePath: join(app.getPath('userData'), 'lia-memory.json') })
  const memoryImport = await memory.importIfMissing(join(paths.userDataDir, 'stage-profile', 'lia-memory.json'))
  if (!memoryImport.ok)
    console.warn('Lia: não foi possível migrar as notas do perfil anterior.')
  const history = createStageHistory(join(app.getPath('userData'), 'lia-chat-history.json'))
  const markdown = createStageMarkdown(join(app.getPath('userData'), 'lia-markdown-sources.json'))
  let markdownSearch: AbortController | undefined
  let projectSearch: AbortController | undefined
  let markdownReview: AbortController | undefined
  let markdownContextRevision = 0
  const clearMarkdownContext = () => {
    hubTurn.clear()
    markdownContextRevision++
    markdownSearch?.abort()
    projectSearch?.abort()
    markdownReview?.abort()
    markdown.clearTurn()
  }
  const persona = createStagePersona(join(app.getPath('userData'), 'personality'))
  async function readProjectPoint(selection: StageMemorySelection, context: LiaMemoryContext, use: 'search' | 'query' | 'plan' = 'search') {
    if (!context.projectId || selection.conversationId !== context.conversationId)
      return undefined
    const result = await memory.get(context)
    if (!result.ok || (use !== 'search' && !result.value.enabled))
      return undefined
    return result.value.entries.find(entry => entry.projectResume && entry.nextStep && (use === 'plan' || !entry.completion)
      && entry.id === selection.id && entry.updatedAt === selection.updatedAt
      && (!entry.metadata?.expiresAt || Date.parse(entry.metadata.expiresAt) > Date.now()))
  }
  const send = createStageChat({
    storage: history,
    async recallMemory(query) {
      const context = await history.memoryContext().catch(() => ({}))
      return memory.recallContext(query, context)
    },
    async recallSelectedMemory(selection) {
      const context = await history.memoryContext().catch(() => undefined)
      if (!context || context.conversationId !== selection.conversationId)
        return { ok: false, code: 'missing' }
      return memory.recallSelected(selection.id, selection.updatedAt, context)
    },
    async readProjectSearchStep(selection) {
      const context = await history.memoryContext()
      return (await readProjectPoint(selection, context, 'query'))?.nextStep
    },
    async readProjectPlanSource(selection) {
      const context = await history.memoryContext()
      const point = await readProjectPoint(selection, context, 'plan')
      if (point)
        return JSON.stringify({ checkpoint: point.text, nextStep: point.nextStep, stepStatus: point.completion ? 'completed' : 'pending' })
    },
    async prepareMarkdown(selection) {
      const context = await history.memoryContext().catch(() => undefined)
      if (context?.projectId && context.conversationId === selection.conversationId)
        return markdown.prepare(context.projectId, selection)
    },
    readCredential: providerId => vault.getSecret(providerId, 'apiKey'),
    readPersona: async id => (await persona.read(id))?.prompt,
    readProduct,
    readTransports: repository.read,
  })
  const transcribe = createStageTranscription({
    readCredential: providerId => vault.getSecret(providerId, 'apiKey'),
    readProduct,
    readTransports: repository.read,
  })
  let runtimeService: LiaRuntimeService | undefined
  let active: AbortController | undefined
  let projectSuggestion: { kind: 'step' | 'query' | 'plan', controller: AbortController } | undefined
  let imageCopy: AbortController | undefined
  const imageFiles = createStageImageCopy()
  let recording: AbortController | undefined
  let recordingSettled: Promise<void> | undefined
  let updatingHistory = false
  let writingDraft: Promise<boolean> | undefined
  let lastAnswer: { text: string, localVoiceOnly?: true } | undefined
  let speechRevision = 0
  let interruptedSpeech: Promise<void> | undefined
  const stopSpeech = () => {
    speechRevision++
    const drain = voice.cancelAndWait()
    interruptedSpeech = drain
    void drain.then(() => {
      if (interruptedSpeech === drain)
        interruptedSpeech = undefined
    })
    return drain
  }
  const updateAnswer = (answer?: typeof lastAnswer) => {
    void stopSpeech()
    lastAnswer = answer
  }
  let microphoneUntil = 0
  let microphoneGranted = false
  const voiceBlockedForRecording = () => microphoneGranted || Date.now() < microphoneUntil || Boolean(recording)
  const releaseMicrophone = () => {
    microphoneUntil = 0
    microphoneGranted = false
  }
  const cancel = () => {
    send.clearProposal()
    active?.abort()
  }
  const cancelOperations = () => {
    releaseMicrophone()
    cancel()
    projectSuggestion?.controller.abort()
    recording?.abort()
    clearMarkdownContext()
    imageCopy?.abort()
    readingHubContext?.abort()
    const hubCancellation = hubSkill.cancel().catch(() => undefined)
    presence.setExpression('idle')
    void stopSpeech()
    return Promise.allSettled([hubCancellation, hubContextProcess])
  }
  const authorized = (event: Electron.IpcMainInvokeEvent) =>
    window && !window.isDestroyed() && event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame
  let closingStage = false
  const hubActionAllowed = (event: Electron.IpcMainInvokeEvent) => !closingStage && authorized(event)
  const confirmHubAction = async (
    event: Electron.IpcMainInvokeEvent,
    signal: AbortSignal,
    message: string,
    confirmation: string,
    bytes?: number,
  ) => {
    const owner = window
    if (!owner || !hubActionAllowed(event) || signal.aborted)
      return false
    const locale = await readLocale()
    if (!hubActionAllowed(event) || signal.aborted)
      return false
    const { response } = await dialog.showMessageBox(owner, {
      type: 'question', title: 'Lia Agent Hub', message: stageText(locale, message),
      detail: bytes === undefined ? stageText(locale, 'O vínculo local será removido deste perfil.') : `${bytes} bytes · skill.validate`,
      buttons: [stageText(locale, 'Cancelar'), stageText(locale, confirmation)],
      defaultId: 0, cancelId: 0, noLink: true, signal,
    })
    return response === 1 && Boolean(hubActionAllowed(event)) && !signal.aborted
  }
  ipcMain.handle(stageHubSkillRun, (event, text: unknown) => hubActionAllowed(event)
    ? hubSkill.run(text, (signal, bytes) => confirmHubAction(event, signal, 'Enviar a seleção ao validador local do Hub?', 'Validar', bytes))
    : { ok: false, code: 'unavailable' })
  ipcMain.handle(stageHubSkillResume, (event, text: unknown) => hubActionAllowed(event)
    ? hubSkill.resume(text, (signal, bytes) => confirmHubAction(event, signal, 'Retomar a validação com o trecho selecionado?', 'Retomar', bytes))
    : { ok: false, code: 'unavailable' })
  ipcMain.handle(stageHubSkillDiscard, event => hubActionAllowed(event)
    ? hubSkill.discard(signal => confirmHubAction(event, signal, 'Desvincular a tarefa indisponível deste perfil?', 'Desvincular'))
    : { ok: false, code: 'unavailable' })
  ipcMain.handle(stageHubSkillStart, event => hubActionAllowed(event) ? hubSkill.start() : { ok: false, code: 'unavailable' })
  ipcMain.handle(stageHubSkillStatus, event => hubActionAllowed(event) ? hubSkill.status() : undefined)
  ipcMain.handle(stageHubSkillCancel, event => hubActionAllowed(event) ? hubSkill.cancel() : undefined)
  ipcMain.handle(stageHubSkillAudit, event => hubActionAllowed(event) ? hubSkill.audit() : { ok: false, code: 'unavailable' })

  ipcMain.handle(stageHubContextCancel, (event) => {
    if (hubActionAllowed(event))
      readingHubContext?.abort()
  })
  ipcMain.handle(stageHubContextRead, async (event, member: unknown, maxBytes: unknown) => {
    const owner = window
    if (!owner || !hubActionAllowed(event) || !hubContext.available || readingHubContext)
      return { ok: false, code: 'unavailable' }
    if (!isStageHubContextMember(member) || typeof maxBytes !== 'number' || !Number.isSafeInteger(maxBytes)
      || maxBytes < 1 || maxBytes > stageHubContextMaxBytes)
      return { ok: false, code: 'invalid' }

    const controller = new AbortController()
    readingHubContext = controller
    const allowed = () => !controller.signal.aborted && hubActionAllowed(event)
    try {
      const locale = await readLocale()
      const scope = (await history.memoryContext()).conversationId
      if (!allowed())
        return { ok: false, code: 'cancelled' }
      const pin = await dialog.showOpenDialog(owner, {
        title: stageText(locale, 'Escolher manifesto local da Skill'),
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      const lock = pin.filePaths[0]
      if (!allowed() || pin.canceled || !lock)
        return { ok: false, code: 'cancelled' }
      const selected = await dialog.showOpenDialog(owner, {
        title: stageText(locale, 'Escolher pacote local da Skill'),
        properties: ['openFile'],
        filters: [{ name: 'Lia Agent Hub', extensions: ['lia-capability'] }],
      })
      const packagePath = selected.filePaths[0]
      if (!allowed() || selected.canceled || !packagePath)
        return { ok: false, code: 'cancelled' }
      const { response } = await dialog.showMessageBox(owner, {
        type: 'question',
        title: 'Lia Agent Hub',
        message: stageText(locale, 'Ler este arquivo do pacote local?'),
        detail: [basename(lock), basename(packagePath), member, String(maxBytes) + ' bytes'].join('\n'),
        buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Ler arquivo'),
          locale === 'en-US' ? 'Read and select for chat' : 'Ler e selecionar para o chat'],
        defaultId: 0, cancelId: 0, noLink: true, signal: controller.signal,
      })
      if ((response !== 1 && response !== 2) || !allowed())
        return { ok: false, code: 'cancelled' }
      hubContextProcess = hubContext.read({ lock, packagePath, member, maxBytes, revocations: hubRevocations }, controller.signal)
      const result = await hubContextProcess
      if (!allowed() || (await history.memoryContext()).conversationId !== scope || !allowed())
        return { ok: false, code: 'cancelled' }
      if (result.ok && response === 2) {
        const turnSelection = hubTurn.select(scope, { lock, packagePath, member }, result.value)
        return { ...result, turnSelection }
      }
      return result
    }
    catch {
      return { ok: false, code: allowed() ? 'unavailable' : 'cancelled' }
    }
    finally {
      hubContextProcess = undefined
      readingHubContext = undefined
    }
  })

  let readingHubCatalog: ReturnType<typeof readPublishedHubCatalog> | undefined
  const hubHome = process.env.LIA_AGENTHUB_HOME?.trim() || undefined
  ipcMain.handle(stageHubCatalogGet, async (event) => {
    if (!authorized(event))
      return { status: 'unavailable' }
    readingHubCatalog ??= readPublishedHubCatalog(homedir(), hubHome).finally(() => { readingHubCatalog = undefined })
    return readingHubCatalog
  })
  let readingPackagedAvatar = false
  ipcMain.handle(stagePresenceReadPackagedAvatar, async (event, input: unknown) => {
    if (!authorized(event) || readingPackagedAvatar)
      return undefined
    readingPackagedAvatar = true
    try {
      return await readPackagedAvatar(input)
    }
    catch {
      return undefined
    }
    finally {
      readingPackagedAvatar = false
    }
  })

  ipcMain.handle(stageExpressionGet, event => presence.ownsOverlay(event) ? presence.expression() : undefined)
  ipcMain.on(stageExpressionSet, (event, input: unknown) => {
    if (authorized(event) && isExpressionPhase(input))
      presence.setExpression(input)
  })
  ipcMain.handle(stageImageInspect, (event, bytes: unknown) => authorized(event) ? imageFiles.inspect(bytes) : undefined)
  ipcMain.handle(stageImageCopyCancel, event => {
    if (authorized(event))
      imageCopy?.abort()
  })
  ipcMain.handle(stageImageAudit, event => authorized(event) ? imageFiles.audit() : [])
  ipcMain.handle(stageImageCopy, async (event, bytes: unknown) => {
    const owner = window
    if (!owner || !authorized(event) || imageCopy || active)
      return { ok: false, code: 'unavailable' }
    const controller = new AbortController()
    imageCopy = controller
    try {
      return await imageFiles.save(bytes, controller.signal, async (image) => {
        const locale = await readLocale()
        if (controller.signal.aborted || !authorized(event))
          return undefined
        const extension = image.format === 'jpeg' ? 'jpg' : 'png'
        const result = await dialog.showSaveDialog(owner, {
          title: stageText(locale, 'Salvar cópia da imagem'),
          defaultPath: `lia-imagem.${extension}`,
          filters: [{ name: image.format.toUpperCase(), extensions: [extension] }],
        })
        return result.canceled || !authorized(event) ? undefined : result.filePath
      })
    }
    finally { imageCopy = undefined }
  })

  ipcMain.handle(stageMarkdown, async (event, action: unknown, query: unknown, expectedConversation: unknown) => {
    if (closingStage || !authorized(event))
      return { status: 'unavailable' }
    if (projectSearch && action !== 'status')
      return { status: 'busy' }
    const owner = window
    const revision = markdownContextRevision
    const context = await history.memoryContext().catch(() => undefined)
    if (!owner || !context?.projectId)
      return { status: 'no-project' }
    const needsConversation = action === 'review' || action === 'dismiss'
    if ((needsConversation || expectedConversation !== undefined)
      && ((!needsConversation && action !== 'search') || expectedConversation !== context.conversationId))
      return { status: 'cancelled' }
    const project = context.projectId
    const stillActive = async () => {
      const current = await history.memoryContext().catch(() => undefined)
      return !closingStage && revision === markdownContextRevision && Boolean(authorized(event))
        && current?.conversationId === context.conversationId && current?.projectId === project
    }
    if (!await stillActive())
      return { status: 'cancelled' }
    let result
    if (action === 'status')
      result = await markdown.status(project)
    else if (action === 'search') {
      if (markdownSearch || updatingHistory)
        return { status: 'busy' }
      const controller = new AbortController()
      markdownSearch = controller
      try { result = await markdown.search(project, query, controller.signal, context.conversationId) }
      finally { markdownSearch = undefined }
    }
    else if (action === 'review' || action === 'dismiss') {
      if (typeof query !== 'string' || query.length !== 36 || !context.conversationId)
        return { status: 'unavailable' }
      if (action === 'dismiss') {
        markdown.dismiss(query)
        return { status: 'dismissed' }
      }
      if (active || updatingHistory || markdownReview)
        return { status: 'busy' }
      const controller = new AbortController()
      markdownReview = controller
      try {
        result = await markdown.review(project, context.conversationId, query, async (hit) => {
          const locale = await readLocale()
          if (controller.signal.aborted || !await stillActive())
            return false
          const { response } = await dialog.showMessageBox(owner, {
            type: 'question',
            title: 'Lia',
            message: stageText(locale, 'Usar este trecho com a IA local?'),
            detail: `${hit.path} · ${stageText(locale, 'Linhas')} ${hit.lineStart}–${hit.lineEnd}\n\n${hit.excerpt}\n\n${stageText(locale, 'Somente no próximo envio de texto. Esta troca fica apenas nesta sessão.')}`,
            buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Usar trecho')],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
            signal: controller.signal,
          })
          return response === 1 && !controller.signal.aborted && await stillActive()
        })
        if (result.status === 'selected')
          send.clearProposal()
      }
      catch {
        return { status: controller.signal.aborted ? 'cancelled' : 'unavailable' }
      }
      finally { markdownReview = undefined }
    }
    else if (action === 'disconnect')
      result = await markdown.disconnect(project)
    else if (action === 'connect') {
      result = await markdown.connect(project, async () => {
        const locale = await readLocale()
        if (!await stillActive())
          return undefined
        const chosen = await dialog.showOpenDialog(owner, {
          title: stageText(locale, 'Escolher pasta de notas Markdown'),
          properties: ['openDirectory'],
        })
        return !chosen.canceled && await stillActive() ? chosen.filePaths[0] : undefined
      })
    }
    return result && await stillActive() ? result : { status: 'cancelled' }
  })

  ipcMain.handle(stageProjectSearchNotes, async (event, input: unknown, rawQuery: unknown, ...extra: unknown[]) => {
    const owner = window
    if (!owner || closingStage || !authorized(event))
      return { status: 'unavailable' }
    const selection = readMemorySelection(input)
    if (extra.length || !selection || !validMarkdownQuery(rawQuery) || /\p{Cc}/u.test(rawQuery))
      return { status: 'invalid' }
    const suggestingQuery = projectSuggestion?.kind === 'query' && !projectSuggestion.controller.signal.aborted
    if (projectSearch || suggestingQuery || markdownSearch || markdownReview || active || updatingHistory || confirmingMemoryClear)
      return { status: 'busy' }
    const controller = new AbortController()
    projectSearch = controller
    const revision = markdownContextRevision
    const query = rawQuery.trim()
    try {
      const context = await history.memoryContext()
      const { projectId, conversationId } = context
      if (!projectId || conversationId !== selection.conversationId)
        return { status: 'changed' }
      const stillCurrent = async () => {
        const latest = await history.memoryContext()
        return revision === markdownContextRevision && !closingStage && Boolean(authorized(event))
          && latest.projectId === projectId && latest.conversationId === conversationId
      }
      const stillActive = async () => await stillCurrent() && !controller.signal.aborted
      const point = await readProjectPoint(selection, context)
      if (!point || !await stillActive())
        return { status: 'changed' }
      let changed = false
      const result = await markdown.search(projectId, query, controller.signal, conversationId, async (root) => {
        const locale = await readLocale()
        if (!await stillActive())
          return false
        const { response } = await dialog.showMessageBox(owner, {
          type: 'question', title: 'Lia',
          message: stageText(locale, 'Buscar nas notas para este próximo passo?'),
          detail: [stageText(locale, 'Consultar somente a pasta conectada e guardar no projeto o termo, a data e a contagem.'),
            root.path, query].join('\n\n'),
          buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Buscar e registrar')],
          defaultId: 0, cancelId: 0, noLink: true, signal: controller.signal,
        })
        if (response !== 1 || !await stillActive())
          return false
        changed = !await readProjectPoint(selection, context)
        return !changed && await stillActive()
      })
      if (changed)
        return { status: 'changed' }
      if (result.status !== 'ready')
        return result
      if (!await stillActive() || updatingHistory)
        return { status: 'cancelled' }
      updatingHistory = true
      try {
        const record = { query, at: new Date().toISOString(), hits: result.hits.length, limited: result.limited }
        const saved = await memory.recordProjectSearch(selection, record, context, controller.signal)
        if (!await stillCurrent() || (!saved.ok && controller.signal.aborted))
          return { status: 'cancelled' }
        if (!saved.ok && saved.code === 'missing')
          return { status: 'changed' }
        return { ...result, recorded: saved.ok }
      }
      finally { updatingHistory = false }
    }
    catch { return { status: controller.signal.aborted ? 'cancelled' : 'unavailable' } }
    finally { projectSearch = undefined }
  })
  ipcMain.handle(stageProjectCancelSearch, (event) => {
    if (authorized(event))
      projectSearch?.abort()
  })

  ipcMain.handle(stageMemoryGet, async (event, expectedConversation: unknown) => {
    if (!authorized(event))
      return { ok: false, code: 'invalid' }
    const context = await history.memoryContext().catch(() => undefined)
    if (expectedConversation !== undefined && expectedConversation !== context?.conversationId)
      return { ok: false, code: 'unavailable' }
    if (!authorized(event))
      return { ok: false, code: 'invalid' }
    const result = await memory.get(context ?? {})
    const latest = await history.memoryContext().catch(() => undefined)
    if (latest?.conversationId !== context?.conversationId || latest?.projectId !== context?.projectId)
      return { ok: false, code: 'unavailable' }
    return authorized(event) ? result : { ok: false, code: 'invalid' }
  })
  ipcMain.handle(stagePendingProjects, async (event, ...args: unknown[]): Promise<StagePendingProject[] | undefined> => {
    if (args.length || closingStage || !authorized(event))
      return undefined
    const revision = markdownContextRevision
    try {
      const [projects, snapshot] = await Promise.all([history.projectConversations(), memory.get()])
      if (!snapshot.ok || closingStage || !authorized(event) || revision !== markdownContextRevision)
        return undefined
      const points = new Map(snapshot.value.entries.flatMap(entry => entry.projectResume && entry.nextStep
        && (!entry.completion || entry.upcomingSteps?.length) && entry.scope?.kind === 'project'
        && (!entry.metadata?.expiresAt || Date.parse(entry.metadata.expiresAt) > Date.now())
        ? [[entry.scope.projectId, Date.parse(entry.updatedAt)] as const]
        : []))
      const ordinals = new Map<string, number>()
      const counts = new Map<string, number>()
      for (const { name } of projects)
        counts.set(name, (counts.get(name) ?? 0) + 1)
      return projects.flatMap(({ projectId, name, conversationId, current }) => {
        const ordinal = (ordinals.get(name) ?? 0) + 1
        ordinals.set(name, ordinal)
        const updatedAt = points.get(projectId)
        return updatedAt === undefined ? [] : [{ updatedAt, view: { name, conversationId, current, ...(counts.get(name)! > 1 ? { ordinal } : {}) } }]
      }).sort((a, b) => b.updatedAt - a.updatedAt).map(item => item.view)
    }
    catch { return undefined }
  })
  // Sem histórico legível não há como saber o que ficou sem conversa: nada é listado nem removido.
  ipcMain.handle(stageMemoryOrphans, async (event) => {
    if (!authorized(event))
      return { ok: false, code: 'invalid' }
    const contexts = await history.memoryContexts().catch(() => undefined)
    if (!contexts || !authorized(event))
      return { ok: false, code: 'unavailable' }
    const result = await memory.unreachable(contexts)
    return authorized(event) ? result : { ok: false, code: 'invalid' }
  })
  let exportingMemory = false
  ipcMain.handle(stageMemoryExport, async (event) => {
    const owner = window
    if (!owner || !authorized(event) || exportingMemory)
      return { ok: false, code: 'unavailable' }
    exportingMemory = true
    try {
      const locale = await readLocale()
      if (!authorized(event))
        return { ok: false, code: 'cancelled' }
      const result = await dialog.showSaveDialog(owner, {
        title: stageText(locale, 'Exportar notas'),
        defaultPath: 'lia-memoria.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      if (result.canceled || !result.filePath || !authorized(event))
        return { ok: false, code: 'cancelled' }
      const snapshot = await memory.get()
      if (!snapshot.ok || !authorized(event))
        return { ok: false, code: 'unavailable' }
      await writeFile(result.filePath, JSON.stringify(snapshot.value, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      return { ok: true }
    }
    catch { return { ok: false, code: 'unavailable' } }
    finally { exportingMemory = false }
  })
  let confirmingMemoryClear = false
  ipcMain.handle(stageMemoryRemoveOrphan, async (event, id: unknown, updatedAt: unknown) => {
    const owner = window
    if (!owner || closingStage || !authorized(event) || active || updatingHistory || confirmingMemoryClear)
      return { ok: false, code: 'unavailable' }
    confirmingMemoryClear = true
    try {
      const listed = await memory.unreachable(await history.memoryContexts())
      const entry = listed.ok ? listed.value.entries.find(note => note.id === id && note.updatedAt === updatedAt) : undefined
      if (!entry)
        return { ok: false, code: 'missing' }
      const locale = await readLocale()
      if (closingStage || !authorized(event))
        return { ok: false, code: 'cancelled' }
      // O ponto leva junto o plano e o histórico: a confirmação diz o que se perde.
      const { response } = await dialog.showMessageBox(owner, {
        type: 'warning', title: 'Lia',
        message: stageText(locale, !entry.projectResume ? 'Remover esta nota sem conversa?'
          : entry.archivedSteps?.length ? 'Remover este ponto de retomada sem conversa e o histórico de passos dele?'
            : 'Remover este ponto de retomada sem conversa?'),
        detail: [entry.text, entry.nextStep, ...(entry.upcomingSteps ?? [])].filter(Boolean).join('\n'),
        buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Remover')],
        defaultId: 0, cancelId: 0, noLink: true,
      })
      if (response !== 1 || closingStage || !authorized(event))
        return { ok: false, code: 'cancelled' }
      if (active || updatingHistory)
        return { ok: false, code: 'unavailable' }
      return await memory.removeUnreachable(id, updatedAt, await history.memoryContexts())
    }
    catch { return { ok: false, code: 'unavailable' } }
    finally { confirmingMemoryClear = false }
  })
  ipcMain.handle(stageMemoryMutate, async (event, request: LiaMemoryMutation, kind: unknown, expectedConversation: unknown) => {
    const owner = window
    if (!owner || closingStage || !authorized(event) || active || updatingHistory || confirmingMemoryClear)
      return { ok: false, code: 'unavailable' }
    const clear = request?.action === 'clear' && request.confirmed === true
    const removeArchived = request?.action === 'remove-archived-step'
    const removePoint = request?.action === 'remove' && request.updatedAt !== undefined
    if (!clear && !removeArchived && !removePoint) {
      updatingHistory = true
      try {
        const context = await history.memoryContext()
        if (!authorized(event) || expectedConversation !== context.conversationId)
          return { ok: false, code: 'unavailable' }
        let scope: LiaMemoryScope | undefined
        if (request?.action === 'save' && request.id === undefined && kind !== undefined) {
          if (kind === 'global')
            scope = { kind }
          else if (kind === 'project' && context.projectId)
            scope = { kind, projectId: context.projectId }
          else if (kind === 'conversation')
            scope = { kind, conversationId: context.conversationId, ...(context.projectId ? { projectId: context.projectId } : {}) }
          else
            return { ok: false, code: 'invalid' }
        }
        else if (kind !== undefined)
          return { ok: false, code: 'invalid' }
        if (request?.action === 'save-project-resume' || request?.action === 'remove'
          || request?.action === 'complete-project-step' || request?.action === 'reopen-project-step'
          || request?.action === 'advance-project-step' || request?.action === 'advance-planned-step')
          projectSearch?.abort()
        projectSuggestion?.controller.abort()
        return await memory.mutate(request, context, scope)
      }
      catch { return { ok: false, code: 'unavailable' } }
      finally { updatingHistory = false }
    }
    confirmingMemoryClear = true
    try {
      let context: LiaMemoryContext | undefined
      let prompt = 'Apagar todas as notas salvas?'
      let detail = 'Esta ação apaga as notas, os pontos de retomada e o histórico de passos deste perfil. O histórico das conversas será mantido.'
      let action = 'Apagar notas'
      if (!clear && (removeArchived || removePoint)) {
        context = await history.memoryContext()
        if (kind !== undefined || !context.projectId || expectedConversation !== context.conversationId)
          return { ok: false, code: 'invalid' }
        if (typeof request.id !== 'string' || request.id.length !== 36 || typeof request.updatedAt !== 'string'
          || request.updatedAt.length > 40 || (removeArchived && (typeof request.archivedId !== 'string' || request.archivedId.length !== 36)))
          return { ok: false, code: 'invalid' }
        const snapshot = await memory.get(context)
        const point = snapshot.ok && snapshot.value.entries.find(entry => entry.projectResume && entry.id === request.id
          && entry.updatedAt === request.updatedAt)
        if (!point)
          return { ok: false, code: 'missing' }
        if (removeArchived) {
          const archived = point.archivedSteps?.find(step => step.id === request.archivedId)
          if (!archived)
            return { ok: false, code: 'missing' }
          prompt = 'Remover este passo e seu resultado do histórico do projeto?'
          detail = archived.text
        }
        else {
          prompt = point.archivedSteps?.length ? 'Remover o ponto de retomada e o histórico de passos deste projeto?'
            : 'Remover o ponto de retomada deste projeto?'
          detail = point.text
        }
        action = 'Remover'
      }
      const locale = await readLocale()
      if (closingStage || !authorized(event))
        return { ok: false, code: 'cancelled' }
      const { response } = await dialog.showMessageBox(owner, {
        type: 'warning', title: 'Lia',
        message: stageText(locale, prompt),
        detail: clear ? stageText(locale, detail) : detail,
        buttons: [stageText(locale, 'Cancelar'), stageText(locale, action)],
        defaultId: 0, cancelId: 0, noLink: true,
      })
      if (response !== 1 || closingStage || !authorized(event))
        return { ok: false, code: 'cancelled' }
      projectSuggestion?.controller.abort()
      projectSearch?.abort()
      if (active || updatingHistory)
        return { ok: false, code: 'unavailable' }
      return await memory.mutate(clear ? { action: 'clear', confirmed: true } : request, context)
    }
    catch {
      return { ok: false, code: 'unavailable' }
    }
    finally {
      confirmingMemoryClear = false
    }
  })
  ipcMain.handle(stagePresenceOpen, (event, bytes: unknown) => Boolean(authorized(event)) && presence.open(bytes))
  ipcMain.handle(stagePresenceReplace, (event, bytes: unknown) => authorized(event) ? presence.replace(bytes) : 'failed')
  ipcMain.handle(stagePresenceClose, (event) => {
    if (authorized(event))
      presence.close()
  })
  ipcMain.handle(stagePresenceCommand, (event, action: unknown) => Boolean(authorized(event)) && presence.command(action))
  ipcMain.handle(stagePresenceDisplays, event => authorized(event) ? presence.displays() : undefined)
  ipcMain.handle(stagePresenceRead, presence.takeAsset)
  function openStageFromPresence(event: Electron.IpcMainInvokeEvent, action: PresenceAction, args: unknown[]) {
    const chat = window
    if (args.length || closingStage || !chat || chat.isDestroyed() || !presence.canOpenStage(event, action))
      return undefined
    if (chat.isMinimized())
      chat.restore()
    chat.show()
    chat.focus()
    return chat.webContents
  }
  ipcMain.handle(stagePresenceReturnToChat, (event, ...args: unknown[]) => Boolean(openStageFromPresence(event, 'chat', args)))
  ipcMain.handle(stagePresenceOpenProjects, (event, ...args: unknown[]) => {
    const contents = openStageFromPresence(event, 'projects', args)
    if (!contents || contents.isDestroyed())
      return false
    contents.send(stagePendingProjectsRequested)
    return true
  })
  ipcMain.on(stagePresenceRendered, presence.reportRender)
  ipcMain.handle(stageLanguageGet, event => (authorized(event) || presence.ownsOverlay(event) || presence.ownsAction(event)) ? readLocale() : undefined)
  ipcMain.handle(stageHistoryGet, async event => {
    if (!authorized(event))
      return undefined
    return history.get().catch(() => undefined)
  })
  ipcMain.handle(stageHistoryDraft, async (event, id: unknown, input: unknown) => {
    if (closingStage || !authorized(event) || updatingHistory || active || typeof id !== 'string' || id.length > 36
      || (input !== undefined && input !== null && !isStageDraftText(input)))
      return undefined
    updatingHistory = true
    try {
      if (input === undefined) {
        const draft = await history.readDraft(id)
        return !closingStage && authorized(event) ? draft : undefined
      }
      writingDraft = history.updateDraft(id, input)
      return await writingDraft
    }
    catch {
      return undefined
    }
    finally {
      writingDraft = undefined
      updatingHistory = false
    }
  })
  ipcMain.handle(stageHistoryRemoveMessage, async (event, id: unknown, revision: unknown, index: unknown, side: unknown) => {
    const owner = window
    if (!owner || !authorized(event) || updatingHistory || active
      || typeof id !== 'string' || id.length > 36 || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)
      || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= 24
      || (side !== 'user' && side !== 'assistant'))
      return { status: 'unavailable' }
    updatingHistory = true
    try {
      const locale = await readLocale()
      if (!authorized(event))
        return { status: 'cancelled' }
      const { response } = await dialog.showMessageBox(owner, {
        type: 'warning', title: 'Lia',
        message: stageText(locale, 'Apagar esta mensagem?'),
        detail: stageText(locale, 'Somente esta mensagem será apagada. O restante da conversa será preservado.'),
        buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Apagar mensagem')],
        defaultId: 0, cancelId: 0, noLink: true,
      })
      if (response !== 1 || !authorized(event))
        return { status: 'cancelled' }
      const state = await history.removeMessage(id, revision, index, side)
      if (!state)
        return { status: 'unavailable' }
      updateAnswer()
      send.clearContext()
      return { status: 'removed', state }
    }
    catch {
      return { status: 'unavailable' }
    }
    finally {
      updatingHistory = false
    }
  })
  ipcMain.handle(stagePersonaGet, async (event) => {
    if (!authorized(event))
      return undefined
    try {
      const config = await readProduct()
      const active = config.status === 'ok' ? config.value.persona?.activeCardId : undefined
      if (!active || active === 'lia' || active === 'lia-default')
        return { name: 'Lia', traits: defaultTraits }
      const selected = await persona.read(active)
      return { name: selected?.name, traits: selected?.traits ?? defaultTraits }
    }
    catch {
      return undefined
    }
  })
  ipcMain.handle(stagePersonaChange, async (event, input: unknown) => {
    if (!authorized(event) || updatingHistory || active)
      return undefined
    updatingHistory = true
    try {
      const card = input === null ? { id: 'lia', name: 'Lia' }
        : typeof input === 'string' || input instanceof Uint8Array ? await persona.import(input)
          : await persona.customize(input)
      const result = await updateLiaProductConfig(paths.productConfigFile, { persona: { activeCardId: card.id } })
      if (result.status !== 'ok')
        return undefined
      updateAnswer()
      send.clearContext()
      return card.name
    }
    catch {
      return undefined
    }
    finally {
      updatingHistory = false
    }
  })
  ipcMain.handle(stageConversationChange, async (event, action: unknown, id: unknown) => {
    if (!authorized(event) || updatingHistory || active || confirmingMemoryClear)
      return undefined
    if (action !== 'create' && action !== 'create-project' && action !== 'select' && action !== 'delete')
      return undefined
    if (action === 'select' || action === 'create-project' ? typeof id !== 'string' || id.length > 60 : id !== undefined)
      return undefined
    updatingHistory = true
    try {
      clearMarkdownContext()
      projectSuggestion?.controller.abort()
      const state = await history.changeConversation(action, typeof id === 'string' ? id : undefined)
      if (state) {
        updateAnswer()
        send.clearContext()
      }
      return state
    }
    catch {
      return undefined
    }
    finally {
      updatingHistory = false
    }
  })
  ipcMain.handle(stageHistoryImport, async (event, input: unknown) => {
    if (!authorized(event) || updatingHistory || active)
      return undefined
    updatingHistory = true
    try {
      return await history.importLegacy(input)
    }
    catch {
      return undefined
    }
    finally {
      updatingHistory = false
    }
  })
  let exportingHistory = false
  ipcMain.handle(stageHistoryExport, async (event, id: unknown) => {
    const owner = window
    if (!owner || closingStage || !authorized(event) || exportingHistory || typeof id !== 'string' || id.length > 36)
      return { ok: false, code: 'unavailable' }
    exportingHistory = true
    try {
      // Sem mensagem guardada não se abre o diálogo: escolher outro arquivo não resolveria.
      if (!(await history.savedMessages(id))?.length)
        return { ok: false, code: 'empty' }
      const locale = await readLocale()
      if (!authorized(event))
        return { ok: false, code: 'cancelled' }
      const result = await dialog.showSaveDialog(owner, {
        title: stageText(locale, 'Exportar conversa'),
        defaultPath: 'lia-conversa.txt',
        filters: [{ name: stageText(locale, 'Texto'), extensions: ['txt'] }],
      })
      if (result.canceled || !result.filePath || !authorized(event))
        return { ok: false, code: 'cancelled' }
      // Se a conversa mudou enquanto o diálogo estava aberto, nada é gravado.
      const saved = await history.savedMessages(id)
      if (!saved?.length || !authorized(event))
        return { ok: false, code: 'unavailable' }
      const text = saved.map(item => `${item.speaker === 'user' ? stageText(locale, 'Você') : 'Lia'}:\n${item.text}\n`).join('\n')
      await writeFile(result.filePath, text, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      return { ok: true }
    }
    catch { return { ok: false, code: 'unavailable' } }
    finally { exportingHistory = false }
  })
  ipcMain.handle(stageHistoryChange, async (event, action: unknown) => {
    if (!authorized(event) || updatingHistory || active || (action !== 'enable' && action !== 'disable' && action !== 'clear'))
      return false
    updatingHistory = true
    try {
      if (action === 'clear')
        await history.clear()
      else
        await history.setEnabled(action === 'enable')
      if (action !== 'enable') {
        updateAnswer()
        send.clearContext()
      }
      return true
    }
    catch {
      return false
    }
    finally {
      updatingHistory = false
    }
  })

  ipcMain.handle(stageChatSend, async (event, input: unknown, image?: unknown, allowClock?: unknown, selectedNote?: unknown) => {
    if (closingStage || !authorized(event))
      return { ok: false, code: 'invalid' }
    if (active || projectSuggestion || imageCopy || updatingHistory)
      return { ok: false, code: 'busy' }
    const controller = new AbortController()
    active = controller
    try {
      const skillPrompt = typeof input === 'string' && /^\/skill-context(?:\s|$)/.test(input)
        ? input.slice('/skill-context'.length).trim() : undefined
      if (skillPrompt !== undefined) {
        if (!skillPrompt || image !== undefined || (allowClock !== undefined && allowClock !== false) || selectedNote !== undefined)
          return { ok: false, code: 'invalid' }
        const owner = window
        const allowed = () => !controller.signal.aborted && !closingStage && authorized(event)
        const scope = (await history.memoryContext()).conversationId
        if (!owner || !allowed())
          return { ok: false, code: 'cancelled' }
        const turn = hubTurn.take(scope)
        if (!turn)
          return { ok: false, code: 'skill-context-unavailable' }
        const result = await send(skillPrompt, controller.signal, undefined, undefined, undefined, undefined, async signal => {
          if (!allowed() || (await history.memoryContext()).conversationId !== scope)
            throw new StageSkillContextError('skill-context-unavailable')
          return turn.prepare(signal)
        })
        if (result.ok)
          updateAnswer(result)
        return result
      }
      const query = readMarkdownCommand(input)
      if (query !== undefined) {
        send.clearProposal()
        if (image !== undefined)
          return { ok: false, code: 'markdown-text-only' }
        const context = await history.memoryContext()
        if (!context.projectId)
          return { ok: false, code: 'markdown-no-project' }
        const source = await markdown.propose(context.projectId, query)
        if (controller.signal.aborted || closingStage || !authorized(event))
          return { ok: false, code: 'cancelled' }
        if (source === 'connected' || source === 'disconnected')
          return { ok: false, code: 'markdown-suggested', query, conversationId: context.conversationId, connected: source === 'connected' }
        return { ok: false, code: source === 'unavailable' ? 'markdown-unavailable' : 'markdown-invalid' }
      }
      const owner = window
      const intent = allowClock === true ? { capability: 'local-clock', mode: 'request' } : allowClock
      const result = await send(input, controller.signal, image, intent, async () => {
        const locale = await readLocale()
        if (!owner || controller.signal.aborted || !authorized(event))
          return false
        const { response } = await dialog.showMessageBox(owner, {
          type: 'question', title: 'Lia',
          message: stageText(locale, 'Consultar a data e a hora deste computador nesta mensagem?'),
          buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Consultar')],
          defaultId: 0, cancelId: 0, noLink: true,
          signal: controller.signal,
        })
        return response === 1 && !controller.signal.aborted && Boolean(authorized(event))
      }, selectedNote)
      if (result.ok)
        updateAnswer(result)
      return result
    }
    catch {
      return { ok: false, code: controller.signal.aborted ? 'cancelled' : 'unavailable' }
    }
    finally {
      active = undefined
    }
  })
  ipcMain.handle(stageChatCancel, (event) => {
    if (authorized(event))
      cancel()
  })
  async function runProjectSuggestion(event: Electron.IpcMainInvokeEvent, kind: 'step' | 'query' | 'plan', args: unknown[]) {
    if (closingStage || !authorized(event) || args.length !== 1)
      return { ok: false, code: 'invalid' }
    if (projectSuggestion || active || updatingHistory || confirmingMemoryClear || voiceBlockedForRecording() || (kind === 'query' && projectSearch))
      return { ok: false, code: 'busy' }
    const controller = new AbortController()
    projectSuggestion = { kind, controller }
    try {
      const suggest = kind === 'step' ? send.suggestProjectStep : kind === 'plan' ? send.suggestProjectPlan : send.suggestProjectQuery
      const result = await suggest(args[0], controller.signal)
      return controller.signal.aborted || !authorized(event) ? { ok: false, code: 'cancelled' } : result
    }
    finally { projectSuggestion = undefined }
  }
  ipcMain.handle(stageProjectSuggest, (event, ...args: unknown[]) => runProjectSuggestion(event, 'step', args))
  ipcMain.handle(stageProjectSuggestPlan, (event, ...args: unknown[]) => runProjectSuggestion(event, 'plan', args))
  ipcMain.handle(stageProjectSuggestQuery, (event, ...args: unknown[]) => runProjectSuggestion(event, 'query', args))
  ipcMain.handle(stageProjectCancelSuggestion, (event, ...extra: unknown[]) => {
    if (authorized(event) && !extra.length && projectSuggestion && projectSuggestion.kind !== 'query')
      projectSuggestion.controller.abort()
  })
  ipcMain.handle(stageProjectCancelQuery, (event, ...extra: unknown[]) => {
    if (authorized(event) && !extra.length && projectSuggestion?.kind === 'query')
      projectSuggestion.controller.abort()
  })
  ipcMain.handle(stageChatDismissClock, (event, id: unknown) => {
    if (authorized(event) && typeof id === 'string' && id.length === 36)
      send.clearProposal(id)
  })
  ipcMain.handle(stageChatSpeak, async (event, request: unknown) => {
    if (!authorized(event) || voiceBlockedForRecording())
      return { ok: false, code: 'unavailable' }
    if (request === undefined || request === true) {
      if (interruptedSpeech) {
        const revision = speechRevision
        await interruptedSpeech
        if (revision !== speechRevision || !authorized(event) || voiceBlockedForRecording())
          return { ok: false, code: 'cancelled' }
      }
      return voice.speak(lastAnswer?.text, lastAnswer?.localVoiceOnly, request === true)
    }
    if (typeof request === 'string' && request.length === 36)
      return voice.continueSpeech(request)
    return { ok: false, code: 'unavailable' }
  })
  ipcMain.handle(stageChatAuthorizePlayback, async (event, token: unknown) => {
    return authorized(event) && !voiceBlockedForRecording() && typeof token === 'string' && token.length === 36
      && await voice.authorizePlayback(token) && Boolean(authorized(event)) && !voiceBlockedForRecording()
  })
  ipcMain.handle(stageChatStopSpeech, async (event) => {
    if (authorized(event))
      await stopSpeech()
  })
  ipcMain.handle(stageVoiceAutoPlay, async (event, enabled: unknown) => {
    if (!authorized(event) || (enabled !== undefined && typeof enabled !== 'boolean'))
      return undefined
    const result = enabled === undefined
      ? await readProduct()
      : await updateLiaProductConfig(paths.productConfigFile, { voice: { autoPlay: enabled } })
    if (result.status === 'missing' && enabled === undefined)
      return false
    return result.status === 'ok' ? result.value.voice?.autoPlay === true : undefined
  })
  ipcMain.handle(stageTranscribe, async (event, bytes: unknown, mimeType: unknown) => {
    const owner = window
    if (!owner || !authorized(event) || recording)
      return { ok: false, code: 'configuration' }
    const controller = new AbortController()
    const settled = Promise.withResolvers<void>()
    microphoneUntil = 0
    recording = controller
    recordingSettled = settled.promise
    try {
      return await transcribe(bytes, mimeType, controller.signal, async (providerId, destination, signal) => {
        const locale = await readLocale()
        if (signal.aborted || owner.isDestroyed())
          return false
        const { response } = await dialog.showMessageBox(owner, {
          type: 'question',
          title: 'Lia',
          message: stageText(locale, 'Enviar esta gravação para transcrição?'),
          detail: `${stageText(locale, 'O áudio será enviado a')} ${providerId} (\n${destination}\n).`,
          buttons: [stageText(locale, 'Cancelar'), stageText(locale, 'Enviar gravação')],
          cancelId: 0,
          defaultId: 0,
          noLink: true,
          signal,
        })
        return response === 1 && !signal.aborted && !owner.isDestroyed()
      })
    }
    finally {
      recording = undefined
      recordingSettled = undefined
      releaseMicrophone()
      settled.resolve()
    }
  })
  ipcMain.handle(stageTranscriptionCancel, async (event) => {
    if (authorized(event)) {
      releaseMicrophone()
      recording?.abort()
      await recordingSettled
    }
  })
  ipcMain.handle(stageMicrophoneArm, (event) => {
    if (!authorized(event) || voiceBlockedForRecording() || projectSuggestion)
      return false
    microphoneUntil = Date.now() + 15_000
    void stopSpeech()
    return true
  })
  const host = createStageHost({
    createWindow: async () => {
      const stageWindow = new BrowserWindow({
        width: 480,
        height: 640,
        show: false,
        title: 'Lia',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
        },
      })
      window = stageWindow
      const ownsMicrophoneRequest = (owner: Electron.WebContents | null, isMainFrame: boolean, requestingUrl?: string) =>
        !stageWindow.isDestroyed() && owner === stageWindow.webContents && isMainFrame
        && requestingUrl === owner.getURL() && Date.now() < microphoneUntil
      const stageSession = stageWindow.webContents.session
      stageSession.setPermissionCheckHandler((owner, permission, _origin, details) =>
        permission === 'media' && details.mediaType === 'audio'
        && ownsMicrophoneRequest(owner, details.isMainFrame, details.requestingUrl))
      stageSession.setPermissionRequestHandler((owner, permission, reply, details) => {
        const allowed = permission === 'media' && 'mediaTypes' in details
          && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'
          && ownsMicrophoneRequest(owner, details.isMainFrame, details.requestingUrl)
        if (allowed) {
          microphoneUntil = 0
          microphoneGranted = true
        }
        reply(allowed)
      })
      stageWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      stageWindow.webContents.on('will-navigate', event => event.preventDefault())
      stageWindow.webContents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument)
          cancelOperations()
      })
      stageWindow.webContents.on('render-process-gone', cancelOperations)
      stageWindow.once('closed', cancelOperations)
      stageWindow.once('closed', presence.close)
      try {
        const devUrl = import.meta.env.DEV && process.env.ELECTRON_RENDERER_URL
        if (devUrl)
          await stageWindow.loadURL(devUrl)
        else
          await stageWindow.loadFile(fileURLToPath(new URL('../renderer/index.html', import.meta.url)))
      }
      catch {
        if (!stageWindow.isDestroyed())
          stageWindow.destroy()
        throw new Error('Falha ao carregar a janela do Stage')
      }
      return {
        show: () => stageWindow.show(),
        close: async () => {
          if (!stageWindow.isDestroyed())
            stageWindow.destroy()
        },
      }
    },
    terminate: async () => { app.quit() },
    nextPid: () => process.pid,
    onLog: line => console.log(`[lia-stage] ${line}`),
  })

  app.on('window-all-closed', () => {
    closingStage = true
    void host.stop().finally(() => app.quit())
  })
  let cleaned = false
  let cleanup: Promise<unknown> | undefined
  app.on('before-quit', (event) => {
    if (cleaned)
      return
    event.preventDefault()
    closingStage = true
    cleanup ??= (async () => {
      const hubCancellation = waitForHubCancellation(cancelOperations())
      await Promise.allSettled([runtimeService?.stop(), voice.stop(), hubCancellation, writingDraft])
      cleaned = true
      app.quit()
    })()
  })
  const snapshot = await host.start()
  if (snapshot.phase !== 'running') {
    app.exit(1)
    return
  }

  // Standalone development windows do not replace the Launcher's runtime record.
  const stateDir = process.env.LIA_RUNTIME_STATE_DIR?.trim()
  if (process.env.LIA_MANAGED === '1' && stateDir) {
    const result = await startLiaRuntimeService({
      stateDir,
      appVersion: app.getVersion(),
      startedBy: 'launcher',
      requestExit: () => host.stop(),
      forceExit: code => app.exit(code),
      status: () => ({ windows: BrowserWindow.getAllWindows().length }),
    })
    if (!result.ok) {
      await host.stop()
      return
    }
    runtimeService = result.service
  }
}

void main().catch(() => app.exit(1))
