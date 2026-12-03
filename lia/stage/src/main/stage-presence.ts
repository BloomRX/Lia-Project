import type { ExpressionPhase } from '../shared/expression-phase.ts'
import type { PresenceAction } from '../shared/presence-action.ts'

import type { PresenceConfig } from '../../../core/src/presence/index.ts'

import { fileURLToPath } from 'node:url'

import { BrowserWindow, screen } from 'electron'

import { defaultPresence } from '../../../core/src/presence/index.ts'
import { createPresenceService } from '../../../core/src/presence/service.ts'
import { isPresenceAvatarBytes, stageExpressionChanged, stagePresenceAvatarChanged, stagePresenceVisibility } from '../shared/chat-ipc.ts'
import { containsPresencePoint, presenceActionAt, presenceActionBounds, presenceActionSize } from '../shared/presence-action.ts'

export function createStagePresence(options: {
  isHostFullscreen: () => boolean
  onClosed: () => void
  loadConfig: () => Promise<PresenceConfig | undefined>
  saveConfig: (value: PresenceConfig) => Promise<void>
}) {
  let window: BrowserWindow | undefined
  let actionWindow: BrowserWindow | undefined
  let service: ReturnType<typeof createPresenceService> | undefined
  let asset: Uint8Array | undefined
  let settleRender: ((rendered: boolean) => void) | undefined
  let replacement: { id: number, settle: (rendered: boolean) => void } | undefined
  let nextReplacementId = 0
  let opening = false
  let expression: ExpressionPhase = 'idle'
  let generation = 0

  function close() {
    generation++
    window?.destroy()
  }

  function owns(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent, owner?: BrowserWindow) {
    return owner && !owner.isDestroyed() && event.sender === owner.webContents && event.senderFrame === owner.webContents.mainFrame
  }

  function isActionPoint(point: { x: number, y: number }) {
    const action = actionWindow
    return Boolean(action && !action.isDestroyed() && containsPresencePoint(action.getBounds(), point))
  }

  async function attachAction(overlay: BrowserWindow) {
    const action = new BrowserWindow({
      parent: overlay, ...presenceActionSize, frame: false, transparent: true,
      focusable: false, skipTaskbar: true, show: false, hasShadow: false, resizable: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
        preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)) },
    })
    actionWindow = action
    const align = () => {
      if (overlay.isDestroyed() || action.isDestroyed())
        return
      const bounds = presenceActionBounds(overlay.getBounds())
      if (bounds)
        action.setBounds(bounds)
      if (bounds && overlay.isVisible() && overlay.getOpacity() > 0) {
        if (!action.isVisible())
          action.showInactive()
      }
      else {
        action.hide()
      }
    }
    action.once('closed', () => {
      if (actionWindow === action)
        actionWindow = undefined
      overlay.removeListener('move', align)
      overlay.removeListener('resize', align)
      overlay.removeListener('show', align)
      overlay.removeListener('hide', align)
    })
    action.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    action.webContents.on('will-navigate', event => event.preventDefault())
    action.webContents.once('render-process-gone', () => {
      if (actionWindow === action)
        close()
    })
    try {
      await action.loadFile(fileURLToPath(new URL('../renderer/presence-action.html', import.meta.url)))
      if (!overlay.isDestroyed() && !action.isDestroyed()) {
        overlay.on('move', align)
        overlay.on('resize', align)
        overlay.on('show', align)
        overlay.on('hide', align)
        return align
      }
    }
    catch {
      if (!action.isDestroyed())
        action.destroy()
    }
  }

  async function open(input: unknown) {
    if (opening || window || !isPresenceAvatarBytes(input))
      return false
    opening = true
    const request = generation
    try {
      const config = await options.loadConfig() ?? defaultPresence
      if (request !== generation)
        return false
      const overlay = new BrowserWindow({
        width: 240,
        height: 360,
        frame: false,
        transparent: true,
        skipTaskbar: true,
        focusable: false,
        show: false,
        hasShadow: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
        },
      })
      window = overlay
      asset = input
      const rendered = new Promise<boolean>((resolve) => { settleRender = resolve })
      let alignAction: (() => void) | undefined
      const controller = createPresenceService({
        window: overlay,
        isActionPoint,
        onVisibilityChange(visible) {
          if (!overlay.isDestroyed() && !overlay.webContents.isDestroyed())
            overlay.webContents.send(stagePresenceVisibility, visible)
          alignAction?.()
        },
        isHostFullscreen: options.isHostFullscreen,
        screen: {
          getAllDisplays: () => screen.getAllDisplays(),
          getCursorScreenPoint: () => screen.getCursorScreenPoint(),
          on: (event, listener) => {
            if (event === 'display-added')
              screen.on(event, listener)
            else if (event === 'display-removed')
              screen.on(event, listener)
            else
              screen.on(event, listener)
          },
          removeListener: (event, listener) => {
            if (event === 'display-added')
              screen.removeListener(event, listener)
            else if (event === 'display-removed')
              screen.removeListener(event, listener)
            else
              screen.removeListener(event, listener)
          },
        },
        initial: { ...config, mode: 'free' },
        save: value => options.saveConfig({ ...value, mode: config.mode }),
      })
      service = controller
      overlay.once('closed', () => {
        if (actionWindow && !actionWindow.isDestroyed())
          actionWindow.destroy()
        settleRender?.(false)
        settleRender = undefined
        replacement?.settle(false)
        controller.dispose()
        window = undefined
        service = undefined
        asset = undefined
        options.onClosed()
      })
      overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      overlay.webContents.on('will-navigate', event => event.preventDefault())
      overlay.webContents.once('render-process-gone', close)
      const watchdog = setTimeout(close, 15_000)
      try {
        await overlay.loadFile(fileURLToPath(new URL('../renderer/presence.html', import.meta.url)))
        if (!await rendered || overlay.isDestroyed()) {
          close()
          return false
        }
        alignAction = await attachAction(overlay)
        if (!alignAction || overlay.isDestroyed()) {
          close()
          return false
        }
      }
      finally {
        clearTimeout(watchdog)
        settleRender = undefined
      }
      overlay.setIgnoreMouseEvents(true)
      controller.setActive(true)
      overlay.showInactive()
      return true
    }
    catch {
      close()
      return false
    }
    finally {
      opening = false
    }
  }

  function ownsOverlay(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
    return owns(event, window)
  }

  async function replace(input: unknown) {
    const overlay = window
    if (!overlay || overlay.isDestroyed() || overlay.webContents.isDestroyed())
      return 'closed'
    if (opening || replacement || !isPresenceAvatarBytes(input))
      return 'failed'

    const id = ++nextReplacementId
    const rendered = new Promise<boolean>((settle) => { replacement = { id, settle } })
    // Closing an unresponsive overlay also cancels its pending parse.
    const watchdog = setTimeout(() => {
      if (window === overlay)
        close()
    }, 15_000)
    try {
      overlay.webContents.send(stagePresenceAvatarChanged, id, input)
      const success = await rendered
      if (overlay.isDestroyed())
        return 'closed'
      return success ? 'updated' : 'failed'
    }
    catch {
      return 'failed'
    }
    finally {
      clearTimeout(watchdog)
      replacement = undefined
    }
  }

  return {
    open,
    replace,
    close,
    ownsOverlay,
    ownsAction: (event: Electron.IpcMainInvokeEvent) => owns(event, actionWindow),
    canOpenStage(event: Electron.IpcMainInvokeEvent, action: PresenceAction) {
      const overlay = window
      const control = actionWindow
      const state = service?.get()
      return Boolean(overlay && !overlay.isDestroyed() && !opening && control && owns(event, control) && control.isVisible()
        && overlay.isVisible() && overlay.getOpacity() > 0
        && state?.ok && state.state.active && !(state.state.config.pauseOnFullscreen && state.state.fullscreen)
        && presenceActionAt(control.getBounds(), screen.getCursorScreenPoint()) === action)
    },
    expression: () => expression,
    setExpression(phase: ExpressionPhase) {
      if (expression === phase)
        return
      expression = phase
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send(stageExpressionChanged, phase)
    },
    displays() {
      const result = service?.get()
      if (!result?.ok)
        return undefined
      const { config, displays } = result.state
      const { monitorId, allMonitors, scale, paused, pinned, hideOnHover, alwaysOnTop, pauseOnFullscreen } = config
      return { displays, monitorId, allMonitors, scale, paused, pinned, hideOnHover, alwaysOnTop, pauseOnFullscreen }
    },
    takeAsset(event: Electron.IpcMainInvokeEvent) {
      if (!ownsOverlay(event))
        return undefined
      const bytes = asset
      asset = undefined
      return bytes
    },
    reportRender(event: Electron.IpcMainEvent, rendered: unknown, id: unknown) {
      if (!ownsOverlay(event) || typeof rendered !== 'boolean')
        return
      if (id === undefined)
        settleRender?.(rendered)
      else if (replacement && id === replacement.id)
        replacement.settle(rendered)
    },
    async command(action: unknown) {
      const current = service
      const result = current?.get()
      if (!current || !result?.ok)
        return false
      if (action === 'home' || action === 'set-home')
        return (await current.action({ action })).ok
      if (action && typeof action === 'object' && 'monitor' in action && Object.keys(action).length === 1) {
        const monitor = action.monitor
        if (monitor !== 'all' && monitor !== null && !result.state.displays.some(display => display.id === monitor))
          return false
        const monitorId = typeof monitor === 'number' ? monitor : null
        return (await current.set({ ...result.state.config, monitorId, allMonitors: monitor === 'all' })).ok
      }
      if (action && typeof action === 'object' && 'scale' in action && Object.keys(action).length === 1) {
        const scale = action.scale
        // The product config rejects values outside its own range.
        return typeof scale === 'number' && (await current.set({ ...result.state.config, scale })).ok
      }
      if (action !== 'paused' && action !== 'pinned' && action !== 'hideOnHover' && action !== 'alwaysOnTop' && action !== 'pauseOnFullscreen')
        return false
      return (await current.set({ ...result.state.config, [action]: !result.state.config[action] })).ok
    },
  }
}
