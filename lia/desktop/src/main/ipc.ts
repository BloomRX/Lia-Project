import type { LiaHost } from './lia-host'
import type { LiaBootTimer } from './timing'

import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import process from 'node:process'

import { isPublicCredentialReference } from '@lia/contracts/credentials/owner-channel'
import { ipcMain } from 'electron'

import { readPublishedHubCatalog } from '../../../core/src/hub/published-catalog.ts'

import { sanitizeConfigUpdate } from './config-update-sanitizer'
import { AiStartBlockedError } from './lia-host'

/**
 * The launcher's IPC surface (Phase 7 + 7.1). Plain `ipcMain.handle`
 * channels, `lia:`-prefixed: no AIRI eventa, no shared framework - the
 * smallest stable contract (architecture item 6) between the launcher
 * window and the launcher process. The renderer never receives secret
 * VALUES: a boolean presence map only (item 17), and config writes ride a
 * separate `secrets` array straight to the vault (Phase 7.1, item 5).
 */

export interface LiaIpcExtras {
  /**
   * Opens the OS file picker for voice audio and returns absolute paths.
   * Injected by the Electron entry (needs a window); the picked paths are
   * remembered as the ONLY importable sources until the next pick.
   */
  pickVoiceFiles?: () => Promise<string[]>
  /**
   * Opens the OS DIRECTORY picker for the heavy runtime location (Phase
   * 7.4 Part J). The directory path may ONLY arrive here - never as a
   * renderer payload - so a compromised window cannot aim installs at
   * `C:\Windows`.
   */
  pickDirectory?: () => Promise<string | null>
  /** The renderer's "close Lia" button routes here (Phase 7.1, item 3). */
  requestQuit?: () => void
  /**
   * Phase 7.9G: the product Voice Engine surface (install state, ONE
   * install action). Owner: `voice-engine-service`; absent in unit tests
   * that do not exercise the Voice screen.
   */
  voiceEngine?: {
    install: () => Promise<unknown>
    state: () => Promise<unknown>
  }
  /**
   * Phase 7.9H: the automatic first-run voice provisioning surface. The
   * renderer READS this; provisioning itself starts from the launcher at
   * boot - ordinary users never click "install voice". The legacy install
   * action stays available as honest retry/recovery.
   */
  voiceProvisioning?: {
    /** Re-runs the readiness decision after a persisted config change. */
    reconcile: (reason: string) => void
    status: () => unknown
    retry: () => Promise<unknown>
  }
}

/** The voice-file allowlist, refreshed by every successful pick. */
let lastPickedVoicePaths: string[] = []

async function hasLocalHubCli(): Promise<boolean> {
  const cli = process.env.LIA_AGENTHUB_CLI
  // Match the Stage's local Hub context reader before checking the filesystem.
  if (!cli || !isAbsolute(cli) || /[\r\n\0]/.test(cli)
    || (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(cli) || !/\.exe$/i.test(cli))))
    return false
  return stat(cli).then(file => file.isFile(), () => false)
}

export function registerLiaIpc(host: LiaHost, timer: LiaBootTimer, extras: LiaIpcExtras = {}): void {
  ipcMain.handle('lia:home-status', async () => await host.homeStatus())
  ipcMain.handle('lia:product-config', async () => {
    const snapshot = await host.productSnapshot()
    return {
      filePath: host.paths.productConfigFile,
      snapshot,
      status: (await host.homeStatus()).config.status,
    }
  })
  ipcMain.handle('lia:voices:list', async () => await host.listVoices())
  ipcMain.handle('lia:runtime:state', async () => {
    // Engine-neutral answer from the home status (Phase 7.8C): the launcher
    // hosts no worker yet, so the strip reads the install phase honestly.
    const voice = (await host.homeStatus()).voice
    return {
      installed: voice.installed === true,
      state: { note: voice.error, phase: voice.phase, running: voice.running },
    }
  })
  ipcMain.handle('lia:bridge', async () => {
    // The stage adapter contract, rendered read-only for the diagnostics
    // tab. `hasSecret` is a function and cannot serialize; the renderer
    // receives the boolean map only.
    const bridge = await host.bridgeConfig()
    const safe: unknown = {
      ...bridge,
      secrets: { vaultFile: bridge.secrets.vaultFile },
    }
    return safe
  })
  ipcMain.handle('lia:secrets:presence', async (_event, providerId: string) => {
    if (typeof providerId !== 'string' || providerId.length === 0 || providerId.length > 64 || !isPublicCredentialReference(providerId, 'apiKey'))
      return false
    return host.vault.hasSecret(providerId, 'apiKey')
  })
  ipcMain.handle('lia:stage:state', () => host.stageStatus())
  // PROMPT-39: the AI Settings surface. The catalog is non-secret product
  // metadata; each operation is bound to ONE catalog definition explicitly,
  // so the renderer can never silently imply a provider.
  ipcMain.handle('lia:ai:providers', () => host.aiConnection.catalog())
  ipcMain.handle('lia:ai:connection:get', async (_event, providerId?: unknown) => {
    try {
      return await host.aiConnection.read(typeof providerId === 'string' ? providerId : undefined)
    }
    catch { return { ok: false, code: 'storage' } }
  })
  // The host owns the shared save/start interlock and checks Stage ownership
  // after acquiring it, including callers outside this IPC handler.
  ipcMain.handle('lia:ai:connection:save', (_event, input: unknown) => host.aiConnection.save(input))
  ipcMain.handle('lia:ai:connection:models', (_event, providerId: unknown) => host.aiConnection.discover(providerId))
  ipcMain.handle('lia:ai:connection:test', (_event, providerId: unknown) => host.aiConnection.probe(providerId))
  ipcMain.handle('lia:stage:start', async () => {
    try {
      return { ok: true as const, state: await host.conversar() }
    }
    catch (error) {
      if (error instanceof AiStartBlockedError)
        return { ok: false as const, code: error.code }
      throw error
    }
  })
  // Parada EXPLÍCITA do Runtime (D-04): cooperativa, com força só depois do
  // prazo. Fechar a janela do Launcher NÃO passa por aqui.
  ipcMain.handle('lia:stage:stop', async () => {
    const result = await host.runtimeControl.stop()
    return { ...await host.stageStatus(), runtime: result }
  })
  // O Runtime como processo independente: descoberta autenticada, sem PID.
  ipcMain.handle('lia:runtime:status', async () => {
    const discovery = await host.runtimeControl.discover()
    if (discovery.status === 'live') {
      return {
        status: 'live' as const,
        pid: discovery.record.pid,
        since: discovery.record.createdAt,
        startedBy: discovery.record.startedBy,
      }
    }
    return { status: discovery.status }
  })
  // "Sair de tudo": encerra o Runtime de forma coordenada e só então o
  // Launcher. É o único caminho que para tudo — o fechar normal não para nada.
  ipcMain.handle('lia:app:quit-all', async () => {
    const result = await host.runtimeControl.stop()
    extras.requestQuit?.()
    return result
  })
  ipcMain.handle('lia:timings', () => timer.marks())
  // Diagnostics: the same published, unsigned Hub index the Stage lists, read
  // in the launcher process. A listed capability grants nothing; the answer
  // carries names and types only, plus whether the Stage would find a local
  // Hub CLI (a yes/no, never the path).
  const readHubCatalog = async () => {
    const [catalog, cliConfigured] = await Promise.all([
      readPublishedHubCatalog(homedir(), process.env.LIA_AGENTHUB_HOME?.trim() || undefined),
      hasLocalHubCli(),
    ])
    return catalog.status === 'ready'
      ? { status: catalog.status, capabilities: catalog.capabilities.map(({ name, type }) => ({ name, type })), cliConfigured }
      : { status: catalog.status, cliConfigured }
  }
  let readingHubCatalog: ReturnType<typeof readHubCatalog> | undefined
  ipcMain.handle('lia:hub:catalog', () => {
    readingHubCatalog ??= readHubCatalog().finally(() => { readingHubCatalog = undefined })
    return readingHubCatalog
  })

  // ---- Phase 7.1 channels -------------------------------------------------

  ipcMain.handle('lia:config:update', async (_event, payload: unknown) => {
    const result = await host.updateConfig(sanitizeConfigUpdate(payload))
    // Phase 7.9H: a persisted voice change (enabled toggle, engine switch,
    // QA install-dir override) re-runs the readiness decision - the launcher
    // may need to start, stop-waiting, or re-check provisioning.
    extras.voiceProvisioning?.reconcile('config-update')
    return result
  })

  ipcMain.handle('lia:voices:import-available', async () => await host.voiceImportAvailable())

  ipcMain.handle('lia:voices:pick', async () => {
    if (!extras.pickVoiceFiles)
      return []
    lastPickedVoicePaths = await extras.pickVoiceFiles()
    return lastPickedVoicePaths
  })

  ipcMain.handle('lia:voices:import', async (_event, request: unknown) => {
    // The allowlist makes EVERY imported source provably dialog-picked: the
    // renderer cannot turn this channel into an arbitrary-file reader.
    const validated = sanitizeVoiceImport(request)
    return await host.importVoice(validated, new Set(lastPickedVoicePaths))
  })

  ipcMain.handle('lia:app:quit', () => {
    extras.requestQuit?.()
  })

  // ---- Phase 7.4 runtime location channels (Part G/J) --------------------
  // The renderer can ASK for a folder pick, but the path itself only ever
  // enters through the main-process dialog and only persists after the
  // core's validation - mirroring the voicesDir rule above.

  ipcMain.handle('lia:runtime-location:status', async () => await host.runtimeLocationStatus())

  ipcMain.handle('lia:runtime-location:pick', async () => {
    const chosen = extras.pickDirectory ? await extras.pickDirectory() : null
    return await host.applyRuntimeLocation(chosen)
  })

  ipcMain.handle('lia:runtime-location:clear', async () => await host.clearRuntimeLocation())

  // ---- Phase 7.9G voice-engine channels ----------------------------------
  // READ surface + ONE install action. Selection intentionally rides the
  // EXISTING `lia:config:update` writer (canonical seam) - no new write
  // channel exists for engines.

  ipcMain.handle('lia:voice-engine:state', async () => {
    if (!extras.voiceEngine)
      return { engines: [], phase: 'idle' }
    return await extras.voiceEngine.state()
  })

  ipcMain.handle('lia:voice-engine:install', async () => {
    if (!extras.voiceEngine)
      return { status: 'failed' }
    return await extras.voiceEngine.install()
  })

  // ---- Phase 7.9H voice-provisioning channels ----------------------------
  // READ the automatic first-run readiness state, or RETRY an honest
  // failure. Provisioning itself is launched by the launcher at boot; these
  // channels never START a fresh install for an ordinary user.
  ipcMain.handle('lia:voice-provisioning:state', () => {
    if (!extras.voiceProvisioning)
      return { state: 'disabled' }
    return extras.voiceProvisioning.status()
  })

  ipcMain.handle('lia:voice-provisioning:retry', async () => {
    if (!extras.voiceProvisioning)
      return { status: 'failed' }
    return await extras.voiceProvisioning.retry()
  })
}

/**
 * The renderer's save payload, whittled to its contract: strings, plain
 * objects, and the secrets array on its own rail. Oversized or mistyped
 * fields are DROPPED - the core writer below stays the final validator.
 */
/** The voice import request, whittled to name + engine + picked sources. */
function sanitizeVoiceImport(request: unknown): {
  engine?: string
  name: string
  sources: { path: string, role: string }[]
} {
  const source = (request !== null && typeof request === 'object' ? request : {}) as Record<string, unknown>
  const sources: { path: string, role: string }[] = []
  if (Array.isArray(source.sources)) {
    for (const entry of source.sources) {
      if (entry === null || typeof entry !== 'object')
        continue
      const { path, role } = entry as Record<string, unknown>
      if (typeof path !== 'string' || path.length === 0 || path.length > 1024)
        continue
      const safeRole = typeof role === 'string' && role.length > 0 && role.length <= 32 ? role : 'referenceAudio'
      sources.push({ path, role: safeRole })
    }
  }
  const name = typeof source.name === 'string' && source.name.trim().length > 0 ? source.name.trim().slice(0, 200) : 'Voz importada'
  // No default engine id: with no runnable engine registered (Phase 7.8D) an
  // import without one defers cleanly in the core instead of writing a fake id.
  const engine = typeof source.engine === 'string' && source.engine.trim().length > 0 ? source.engine.trim().slice(0, 64) : undefined
  return { ...(engine ? { engine } : {}), name, sources }
}
