<script setup lang="ts">
import type { AiSource, FirstRunProgress } from './views/home-vm'

import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'

import portrait from '../../../../assets/character/LiaHeroImage.png'
import brandIcon from '../../../../assets/icons/IconAppToolBar.png'
import LiaGlyph from './components/lia/LiaGlyph.vue'
import LiaStatusChip from './components/lia/LiaStatusChip.vue'
import AiResourcesView from './views/AiResourcesView.vue'
import ConfigView from './views/ConfigView.vue'
import DiagnosticsView from './views/DiagnosticsView.vue'
import HomeView from './views/HomeView.vue'
import VoiceView from './views/VoiceView.vue'

import { LIA_VOICE_READINESS_EVENT, voiceStatusChipVariant, voiceStatusChipVm } from './components/voice-engine-card.vm'
import { pickVoiceEngineLocale } from './voice-engine-strings'
import { firstRunFromSavedConnections, firstRunPanelVisible, firstRunStep, offersLocalAi, readFirstRunProgress, writeFirstRunProgress } from './views/home-vm'

type Page = 'config' | 'diagnostics' | 'home' | 'voice' | 'ai'

const page = ref<Page>('home')
const content = ref<HTMLElement>()
const status = ref<any>(undefined)
const statusFailed = ref(false)
const statusPending = ref(false)
const stageEventPhase = ref<string>()
// Phase 7.9H-B2: the voice chip reads the SAME provisioning readiness
// state the Voice page shows (7.9H source of truth - one state model).
const readiness = ref<any>(undefined)
const language = ref<string | undefined>(undefined)
// Phase 8.0A-5: the canonical first-run marker, read from the SAME product
// config snapshot the shell already fetches (no second source, no direct
// file reads). Home decides what to show with it; nothing is gated by it.
const setup = ref<{ completed?: boolean } | undefined>(undefined)
const setupPending = ref(true)
const hasChatModel = ref(false)
const progress = ref<FirstRunProgress>()
try {
  progress.value = readFirstRunProgress(window.localStorage)
}
catch { /* The Launcher is still usable if profile storage is unavailable. */ }
const firstRunOpen = ref(!progress.value)
const progressFailed = ref(false)
const aiEntry = ref<Extract<FirstRunProgress, { step: 1 }>>()
const localAiAvailable = ref(false)
const logLines = reactive<string[]>([])

const api = computed(() => (window as any).liaApi)
const locale = computed(() => pickVoiceEngineLocale(language.value))
const text = computed(() => locale.value === 'en-US'
  ? {
      home: 'Home', ai: 'AI & Resources', voice: 'Voice', diagnostics: 'Diagnostics', settings: 'Settings', companion: 'Your desktop companion',
      log: 'Log', emptyLog: 'quiet here', statusFailed: 'Could not refresh the status.', skip: 'Skip to content', navigation: 'Launcher navigation',
      aiReady: 'AI ready', aiNotReady: 'AI not ready', aiChecking: 'Checking AI', aiUnknown: 'AI: no reading',
      stage: { running: 'Stage open', stopped: 'Stage stopped', starting: 'Stage opening', stopping: 'Stage closing', error: 'Stage error', unknown: 'Stage: no reading' },
    }
  : {
      home: 'Início', ai: 'IA & Recursos', voice: 'Voz', diagnostics: 'Diagnósticos', settings: 'Configuração', companion: 'Sua companhia de desktop',
      log: 'Log', emptyLog: 'silêncio por aqui', statusFailed: 'Não foi possível atualizar o estado.', skip: 'Ir para o conteúdo', navigation: 'Navegação do Launcher',
      aiReady: 'IA pronta', aiNotReady: 'IA não pronta', aiChecking: 'Conferindo IA', aiUnknown: 'IA: sem leitura',
      stage: { running: 'Stage aberto', stopped: 'Stage parado', starting: 'Stage abrindo', stopping: 'Stage encerrando', error: 'Stage com erro', unknown: 'Stage: sem leitura' },
    })
let unsubscribe: (() => void) | undefined
let configRequest = 0
let statusRequest = 0

async function refreshConfig() {
  const request = ++configRequest
  try {
    const config = await api.value?.productConfig?.()
    if (request !== configRequest || (config?.status !== 'ok' && config?.status !== 'missing'))
      return
    if (config.status === 'ok') {
      language.value = config?.snapshot?.preferences?.language
      setup.value = config?.snapshot?.setup
    }
    hasChatModel.value = !!config?.snapshot?.provider?.chat?.preferred?.modelId
  }
  catch {
    // Preserve the last saved locale if the document cannot be read.
  }
}

const step = computed(() => firstRunStep(progress.value, hasChatModel.value || status.value?.ai?.ready === true))
const settingUpIntelligence = computed(() => !setupPending.value && firstRunPanelVisible(setup.value) && (progress.value?.step ?? 1) === 1)

function rememberProgress(value?: FirstRunProgress) {
  progress.value = value
  try {
    writeFirstRunProgress(window.localStorage, value)
    progressFailed.value = false
  }
  catch {
    progressFailed.value = true
  }
}

function finishFirstRun() {
  setup.value = { completed: true }
  rememberProgress()
}

function openAiForSetup(source: AiSource, providerId?: string) {
  const entry: FirstRunProgress = { step: 1, source, providerId }
  rememberProgress(entry)
  firstRunOpen.value = false
  openContent('ai')
  aiEntry.value = entry
}

function resumeSetup() {
  const saved = progress.value
  if (step.value === 1 && saved?.step === 1 && saved.source) {
    openAiForSetup(saved.source, saved.providerId)
    return
  }
  firstRunOpen.value = true
}

function deferSetup() {
  if (firstRunPanelVisible(setup.value)) {
    rememberProgress(progress.value?.step === step.value ? progress.value : { step: step.value })
    firstRunOpen.value = false
  }
  if (page.value === 'ai')
    openContent('home')
}

function rememberAiChoice(source?: AiSource, providerId?: string) {
  if (!settingUpIntelligence.value)
    return
  rememberProgress({ step: 1, source, providerId })
  firstRunOpen.value = false
}

function continueToVoice() {
  rememberProgress({ step: 2 })
  firstRunOpen.value = true
  openContent('home', false)
  void nextTick(() => content.value?.querySelector<HTMLElement>('.home-first-run-title')?.focus())
}

function refreshAfterAiSave() {
  void refresh()
  void refreshConfig()
}

async function initializeSetup() {
  await refreshConfig()
  try {
    if (!firstRunPanelVisible(setup.value))
      return
    const catalog = await api.value?.aiProviders?.()
    localAiAvailable.value = offersLocalAi(catalog)
    if (progress.value)
      return
    if (hasChatModel.value) {
      progress.value = { step: 2 }
      firstRunOpen.value = false
      return
    }
    if (!Array.isArray(catalog))
      return
    // Older profiles can have an address saved with no model or checkpoint.
    // Inspect only the non-secret metadata exposed by the existing bridge.
    const saved = await Promise.allSettled(catalog.filter(provider => provider.availability === 'ready').map(async (provider) => {
      const connection = await api.value.aiConnectionGet(provider.definitionId)
      return connection?.connectionId && !connection.modelId ? provider : undefined
    }))
    const unfinished = firstRunFromSavedConnections(saved.flatMap(row => row.status === 'fulfilled' && row.value ? [row.value] : []))
    if (!progress.value && unfinished) {
      progress.value = unfinished
      firstRunOpen.value = false
    }
  }
  catch { /* The AI page can retry the catalog read. */ }
  finally {
    setupPending.value = false
  }
}

async function refresh() {
  if (!api.value)
    return
  const request = ++statusRequest
  statusPending.value = true
  try {
    const nextStatus = await api.value.homeStatus()
    if (request === statusRequest) {
      status.value = nextStatus
      statusFailed.value = nextStatus?.config?.status === 'read-error'
      stageEventPhase.value = undefined
    }
  }
  catch {
    if (request === statusRequest) {
      statusFailed.value = true
      push(text.value.statusFailed)
    }
  }
  finally {
    if (request === statusRequest)
      statusPending.value = false
  }
}

async function refreshVoiceReadiness() {
  if (!api.value)
    return
  try {
    readiness.value = await api.value.voiceProvisioningState?.()
  }
  catch {
    // The chip degrades to its honest unknown face; the next rail event
    // or refresh retries.
  }
}

function push(line: string) {
  logLines.push(`[${new Date().toLocaleTimeString(pickVoiceEngineLocale(language.value))}] ${line}`)
  if (logLines.length > 200)
    logLines.splice(0, logLines.length - 200)
}

const voiceChip = computed(() => voiceStatusChipVm(readiness.value, language.value))

/** Chip tone -> the LiaStatusChip semantic variant (the shared mapping). */
const voiceVariant = computed(() => voiceStatusChipVariant(voiceChip.value.tone))

const aiChip = computed(() => {
  if (statusFailed.value)
    return { label: text.value.aiUnknown, variant: 'neutral' } as const
  if (status.value?.ai?.ready === true)
    return { label: text.value.aiReady, variant: 'ready' } as const
  if (status.value?.ai?.ready === false)
    return { label: text.value.aiNotReady, variant: 'neutral' } as const
  return { label: statusPending.value ? text.value.aiChecking : text.value.aiUnknown, variant: 'neutral' } as const
})
const stageChip = computed(() => {
  const labels = text.value.stage
  switch (stageEventPhase.value ?? status.value?.stage?.state?.phase) {
    case 'running': return { label: labels.running, variant: 'ready' } as const
    case 'error': return { label: labels.error, variant: 'error' } as const
    case 'starting': return { label: labels.starting, variant: 'neutral' } as const
    case 'stopping': return { label: labels.stopping, variant: 'neutral' } as const
    case 'stopped': return { label: labels.stopped, variant: 'neutral' } as const
    default: return { label: labels.unknown, variant: 'neutral' } as const
  }
})

/**
 * The persistent middle navigation. Global settings intentionally live in
 * the sidebar FOOTER gear (§7) - every destination stays reachable.
 */
const nav = computed<{ id: Page, label: string }[]>(() => [
  { id: 'home', label: text.value.home },
  { id: 'ai', label: text.value.ai },
  { id: 'voice', label: text.value.voice },
  { id: 'diagnostics', label: text.value.diagnostics },
])

function navigate(destination: Page) {
  if (page.value === destination)
    return
  aiEntry.value = undefined
  page.value = destination
}

function openContent(destination: Page, focusMain = true) {
  navigate(destination)
  if (focusMain)
    void nextTick(() => content.value?.focus())
}

const current = computed(() => {
  switch (page.value) {
    case 'ai': return AiResourcesView
    case 'config': return ConfigView
    case 'diagnostics': return DiagnosticsView
    case 'voice': return VoiceView
    default: return HomeView
  }
})

onMounted(() => {
  void refresh()
  void refreshVoiceReadiness()
  unsubscribe = api.value?.onLiaEvent?.((payload: { detail?: string, event: string }) => {
    push(`${payload.event}${payload.detail ? ` ${payload.detail}` : ''}`)
    // A log line changes the diagnostic feed, not product state. Avoid a
    // product-document read for every chunk of Stage stdout.
    if (payload.event === LIA_VOICE_READINESS_EVENT)
      void refreshVoiceReadiness()
    if (payload.event === 'lia-app.config-updated')
      void refreshConfig()
    if (payload.event === 'lia-app.stage-state' && payload.detail)
      stageEventPhase.value = payload.detail
    if (payload.event !== 'lia-app.stage-log')
      void refresh()
  })
  void initializeSetup()
})

onUnmounted(() => unsubscribe?.())

watch(locale, (value) => {
  document.documentElement.lang = value
}, { immediate: true })

watch(page, (destination) => {
  if (content.value)
    content.value.scrollTop = 0
  if (destination === 'home')
    void refresh()
})
</script>

<template>
  <div class="shell shell--concept">
    <a class="skip-link" href="#lia-content" @click.prevent="content?.focus()">{{ text.skip }}</a>
    <header class="lia-titlebar">
      <div class="sidebar-brand">
        <img :src="brandIcon" class="brand-mark" alt="">
        <span class="brand-copy"><strong class="brand-name">Lia</strong><small>{{ text.companion }}</small></span>
      </div>
      <div class="lc-status">
        <LiaStatusChip :variant="aiChip.variant">{{ aiChip.label }}</LiaStatusChip>
        <LiaStatusChip :variant="voiceVariant">{{ text.voice }}: {{ voiceChip.label }}</LiaStatusChip>
        <LiaStatusChip :variant="stageChip.variant">{{ stageChip.label }}</LiaStatusChip>
      </div>
    </header>
    <!-- Persistent sidebar: brand ONCE (top), nav (middle), settings (footer). -->
    <aside class="sidebar">

      <nav class="sidebar-nav" :aria-label="text.navigation">
        <button
          v-for="item in nav"
          :key="item.id"
          class="nav-item"
          :class="{ active: page === item.id }"
          :aria-current="page === item.id ? 'page' : undefined"
          :aria-label="item.label"
          :title="item.label"
          @click="navigate(item.id)"
        >
          <LiaGlyph :name="item.id" class="nav-icon" />
          <span class="nav-label">{{ item.label }}</span>
        </button>
      </nav>

      <!-- Functional footer: global settings belong here (§7), never in the
           top status area. No duplicated branding, no version invention. -->
      <div class="sidebar-footer">
        <button
          class="nav-item settings"
          :class="{ active: page === 'config' }"
          :aria-label="text.settings"
          :title="text.settings"
          :aria-current="page === 'config' ? 'page' : undefined"
          @click="navigate('config')"
        >
          <LiaGlyph name="settings" class="nav-icon" />
          <span class="nav-label">{{ text.settings }}</span>
        </button>
      </div>
    </aside>

    <div class="main">
      <main id="lia-content" ref="content" tabindex="-1" class="stage" :class="'stage--' + page">
        <div v-if="page === 'ai' || page === 'voice'" class="editorial-art" aria-hidden="true">
          <img :src="portrait" alt="">
        </div>
        <!-- Home additionally consumes the shell's readiness facts (same
             source of truth - never a second state model); other views are
             untouched and receive nothing extra. -->
        <component
          :is="current"
          :status="status"
          :api="api"
          :language="language === undefined ? undefined : locale"
          v-bind="page === 'home'
            ? { readiness, setup, setupPending, statusFailed, statusPending, step, firstRunOpen, progress, progressFailed, localAiAvailable }
            : page === 'ai' ? { statusPending, aiEntry, settingUpIntelligence } : {}"
          :voice-state="page === 'ai' ? { label: voiceChip.label, ready: voiceChip.tone === 'ok' } : undefined"
          @refresh="page === 'ai' ? refreshAfterAiSave() : refresh()"
          @open-ai="openContent('ai')"
          @open-ai-setup="openAiForSetup"
          @open-diagnostics="openContent('diagnostics')"
          @open-voice="openContent('voice')"
          @resume-setup="resumeSetup"
          @defer-setup="deferSetup"
          @voice-chosen="rememberProgress({ step: 3 })"
          @finish-setup="finishFirstRun"
          @choose-ai-source="rememberAiChoice"
          @continue-to-voice="continueToVoice"
        />
      </main>

      <footer v-if="page === 'diagnostics'" class="logbar">
        <details class="log-details">
          <summary class="log-title">{{ text.log }}</summary>
          <div class="log-lines">
            <div v-for="(line, i) in logLines.slice(-6)" :key="i">
              {{ line }}
            </div>
            <div v-if="!logLines.length" class="log-empty">
              {{ text.emptyLog }}
            </div>
          </div>
        </details>
      </footer>
    </div>
  </div>
</template>

<style scoped>
/* The persistent frame: a fixed sidebar column + a fluid main column.
   Everything below consumes 8.0A-1 semantic tokens - no raw colors. */
.shell {
  background: var(--lia-bg-app);
  color: var(--lia-text-primary);
  display: grid;
  grid-template: 'title title' 76px 'nav view' minmax(0, 1fr) / 192px minmax(0, 1fr);
  height: 100vh;
  overflow: hidden;
}

/* ---- Sidebar ---------------------------------------------------------- */
.sidebar {
  background: var(--lia-bg-surface);
  border-right: 1px solid var(--lia-border-subtle);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  grid-area: nav;
  width: auto;
}

/* The ONE brand surface (§6): compact mark + name, top-left, never repeated. */
.sidebar-brand {
  align-items: center;
  display: flex;
  gap: var(--lia-space-3);
  padding: 0;
}
.brand-mark {
  display: block;
  flex: 0 0 40px;
  height: 40px;
  object-fit: contain;
  width: 40px;
}
.brand-name {
  font-size: var(--lia-text-xl);
  font-weight: var(--lia-font-bold);
}

.sidebar-nav {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--lia-space-1);
}

.sidebar-footer {
  border-top: 1px solid var(--lia-border-subtle);
  padding-top: var(--lia-space-3);
}

.nav-item {
  align-items: center;
  background: transparent;
  border: none;
  border-radius: var(--lia-radius-md);
  color: var(--lia-text-primary);
  display: flex;
  font-size: var(--lia-text-md);
  gap: var(--lia-space-3);
  padding: var(--lia-space-2) var(--lia-space-3);
  text-align: left;
  transition: background var(--lia-transition-fast) ease, border-color var(--lia-transition-fast) ease;
}
.nav-item:hover {
  background: var(--lia-bg-surface-raised);
}
.nav-item.active {
  background: var(--lia-bg-surface-raised);
  border: 1px solid var(--lia-border-accent);
}
.nav-item:focus-visible { box-shadow: var(--lia-focus-ring); }
.nav-icon {
  width: 18px;
}

/* ---- Main column ------------------------------------------------------- */
.main {
  grid-area: view;
  min-height: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

/* Content stage: consistent token spacing, independent scroll. */
.stage {
  position: relative;
  isolation: isolate;
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: var(--page-inset);
}

.lia-titlebar {
  grid-area: title;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--lia-space-3);
  padding-inline: var(--lia-space-6) max(var(--lia-space-6), calc(100vw - env(titlebar-area-width, 100vw) + var(--lia-space-4)));
  border-bottom: 1px solid var(--lia-border-subtle);
  -webkit-app-region: drag;
}
.lia-titlebar small { display: block; color: var(--lia-text-secondary); font-size: var(--lia-text-sm); }
.nav-item { border: 1px solid transparent; }
.editorial-art {
  position: absolute;
  inset: 0 0 auto auto;
  width: 49%;
  height: 100%;
  z-index: -1;
  pointer-events: none;
  overflow: hidden;
}
.skip-link {
  position: absolute;
  z-index: 2;
  inset: var(--lia-space-3) auto auto var(--lia-space-3);
  padding: var(--lia-space-2) var(--lia-space-3);
  transform: translateY(-180%);
  background: var(--lia-bg-surface);
  border-radius: var(--lia-radius-sm);
}
.skip-link:focus { transform: none; }
.main > .stage:focus-visible { outline-offset: -4px; }
@media (max-width: 760px) {
  .nav-label { display: none; }
}
@media (max-width: 640px) {
  .lia-titlebar { gap: var(--lia-space-2); padding-block: var(--lia-space-1); padding-inline-start: var(--lia-space-2); }
  .brand-copy { display: none; }
}

/* Functional footer: the bounded never-secret event log strip. */
.logbar {
  background: var(--lia-bg-surface);
  border-top: 1px solid var(--lia-border-subtle);
  display: flex;
  gap: var(--lia-space-4);
  max-height: 120px;
  padding: var(--lia-space-2) var(--page-inset);
}
.log-title {
  color: var(--lia-text-secondary);
  font-size: var(--lia-text-xs);
  text-transform: uppercase;
  cursor: pointer;
}
.log-details { width: 100%; min-width: 0; }
.log-lines {
  color: var(--lia-text-secondary);
  font-family: 'Consolas', monospace;
  font-size: var(--lia-text-xs);
  overflow-y: auto;
  max-block-size: 88px;
}
.log-empty {
  font-style: italic;
}

</style>
