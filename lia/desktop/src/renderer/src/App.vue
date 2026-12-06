<script setup lang="ts">
/**
 * The Lia app shell (Phase 8.0A-2, over the Phase 7 launcher): a stable
 * persistent frame built on the 8.0A-1 design tokens + primitives.
 *
 *   sidebar (brand once / nav / settings footer) │ context bar
 *                                                │ content stage
 *                                                │ functional log footer
 *
 * Shell/layout ONLY: view switching, provisioning, voice readiness, Stage
 * launch and every product behavior are carried over untouched. Pages are
 * NOT redesigned in this phase; the brand appears exactly ONCE (top-left),
 * global settings live in the sidebar footer (LIA-UI-DESIGN-SYSTEM §6-7),
 * and the top area keeps ONE useful global status - the voice readiness,
 * rendered with LiaStatusChip from the SAME provisioning source of truth
 * the Voice page uses (§8 contextual priority, no technical-chip rows).
 */
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'

import D02Icon from './components/d02/D02Icon.vue'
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

type Page = 'config' | 'diagnostics' | 'home' | 'voice' | 'ai'

const page = ref<Page>('home')
const content = ref<HTMLElement>()
const status = ref<any>(undefined)
const statusFailed = ref(false)
const statusPending = ref(false)
// Phase 7.9H-B2: the voice chip reads the SAME provisioning readiness
// state the Voice page shows (7.9H source of truth - one state model).
const readiness = ref<any>(undefined)
const language = ref<string | undefined>(undefined)
// Phase 8.0A-5: the canonical first-run marker, read from the SAME product
// config snapshot the shell already fetches (no second source, no direct
// file reads). Home decides what to show with it; nothing is gated by it.
const setup = ref<{ completed?: boolean } | undefined>(undefined)
const logLines = reactive<string[]>([])

const api = computed(() => (window as any).liaApi)
const text = computed(() => pickVoiceEngineLocale(language.value) === 'en-US'
  ? { home: 'Home', ai: 'AI & Resources', voice: 'Voice', diagnostics: 'Diagnostics', settings: 'Settings', voicePrefix: 'voice', log: 'Log', emptyLog: 'quiet here', statusFailed: 'Could not refresh the status.', skip: 'Skip to content', navigation: 'Launcher navigation' }
  : { home: 'Início', ai: 'IA & Recursos', voice: 'Voz', diagnostics: 'Diagnósticos', settings: 'Configuração', voicePrefix: 'voz', log: 'Log', emptyLog: 'silêncio por aqui', statusFailed: 'Não foi possível atualizar o estado.', skip: 'Ir para o conteúdo', navigation: 'Navegação do Launcher' })
let unsubscribe: (() => void) | undefined
let configRequest = 0
let statusRequest = 0

async function refreshConfig() {
  const request = ++configRequest
  try {
    const config = await api.value?.productConfig?.()
    if (request !== configRequest || config?.status !== 'ok')
      return
    language.value = config?.snapshot?.preferences?.language
    setup.value = config?.snapshot?.setup
  }
  catch {
    // Preserve the last saved locale if the document cannot be read.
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

// D02: os três estados do topo do concept, cada um com a própria fonte real.
const stagePhase = ref<string>()
async function refreshStage() {
  try {
    stagePhase.value = (await api.value?.stageState?.())?.phase
  }
  catch {
    stagePhase.value = undefined
  }
}
const d02Chips = computed(() => {
  const en = pickVoiceEngineLocale(language.value) === 'en-US'
  const ai = statusPending.value ? undefined : status.value?.ai?.ready
  return [
    { id: 'ai', on: ai === true, label: ai === true ? (en ? 'Lia ready' : 'Lia pronta') : ai === false ? (en ? 'AI not ready' : 'IA não pronta') : (en ? 'Checking AI' : 'Conferindo IA') },
    { id: 'stage', on: stagePhase.value === 'running', label: stagePhase.value === 'running' ? (en ? 'Stage open' : 'Stage aberto') : stagePhase.value === 'stopped' ? (en ? 'Stage stopped' : 'Stage parado') : (en ? 'Stage: no reading' : 'Stage: sem leitura') },
  ]
})
const d02Icons: Record<Page, string> = { home: 'home', ai: 'brain', voice: 'wave', diagnostics: 'diagnostics', config: 'settings' }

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

function openContent(destination: Page) {
  page.value = destination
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
    if (payload.event !== 'lia-app.stage-log')
      void refresh()
  })
  void refreshConfig()
})

onUnmounted(() => unsubscribe?.())

watch(page, (destination) => {
  if (content.value)
    content.value.scrollTop = 0
  if (destination === 'home')
    void refresh()
  if (destination === 'ai')
    void refreshStage()
})
</script>

<template>
  <div class="shell" :class="{ 'shell--d02': page === 'ai' }">
    <a class="skip-link" href="#lia-content" @click.prevent="content?.focus()">{{ text.skip }}</a>
    <header class="lia-titlebar">
      <div class="sidebar-brand">
        <img :src="brandIcon" class="brand-mark" alt="">
        <span><strong class="brand-name">Lia</strong><small>{{ language?.startsWith('en') ? 'Your desktop companion' : 'Sua companhia de desktop' }}</small></span>
      </div>
      <div class="d02-status">
        <span v-if="page === 'ai'" class="d02-chip" :class="{ on: d02Chips[0].on }"><i aria-hidden="true" />{{ d02Chips[0].label }}</span>
        <div v-if="page === 'ai' || page === 'config'" class="contextbar">
          <LiaStatusChip :variant="voiceVariant">{{ text.voicePrefix }}: {{ voiceChip.label }}</LiaStatusChip>
        </div>
        <span v-if="page === 'ai'" class="d02-chip" :class="{ on: d02Chips[1].on }"><i aria-hidden="true" />{{ d02Chips[1].label }}</span>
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
          @click="page = item.id"
        >
          <D02Icon v-if="page === 'ai'" :name="d02Icons[item.id]" class="nav-icon" />
          <template v-else><LiaGlyph :name="item.id" class="nav-icon" /></template>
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
          @click="page = 'config'"
        >
          <D02Icon v-if="page === 'ai'" name="settings" class="nav-icon" />
          <LiaGlyph v-else name="settings" class="nav-icon" />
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
          :language="language"
          v-bind="page === 'home' ? { language, readiness, setup, statusFailed, statusPending } : page === 'ai' ? { statusPending } : {}"
          :voice-state="page === 'ai' ? { label: voiceChip.label, ready: voiceChip.tone === 'ok' } : undefined"
          @refresh="refresh"
          @open-ai="openContent('ai')"
          @open-diagnostics="openContent('diagnostics')"
          @open-voice="openContent('voice')"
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
  padding: var(--lia-space-4) var(--lia-space-3);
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
  flex: 0 0 36px;
  height: 36px;
  object-fit: contain;
  width: 36px;
}
.brand-name {
  font-size: var(--lia-text-xl);
  font-weight: var(--lia-font-bold);
  letter-spacing: 0.5px;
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
.nav-item:focus-visible {
  box-shadow: var(--lia-focus-ring);
  outline: none;
}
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

/* Context bar: status-oriented, minimal by design (§8). */
.contextbar {
  align-items: center;
  background: var(--lia-bg-surface);
  border-bottom: 1px solid var(--lia-border-subtle);
  display: flex;
  justify-content: flex-end;
  padding: var(--lia-space-2) var(--lia-space-6);
}

/* Content stage: consistent token spacing, independent scroll. */
.stage {
  position: relative;
  isolation: isolate;
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: var(--lia-space-6);
}

.stage--home { padding: 0; }
.lia-titlebar {
  grid-area: title;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 max(24px, calc(100vw - env(titlebar-area-width, 100vw) + 18px)) 0 24px;
  background: var(--lia-editorial-titlebar);
  border-bottom: 1px solid var(--lia-border-subtle);
  -webkit-app-region: drag;
}
.lia-titlebar small { display: block; color: var(--lia-text-secondary); }
.lia-titlebar .contextbar { -webkit-app-region: no-drag; padding: 0; background: transparent; border: 0; }
.brand-mark { width: 44px; height: 44px; flex-basis: 44px; }
.sidebar { background: var(--lia-editorial-sidebar); }
.sidebar-nav { gap: 8px; }
.nav-item { border: 1px solid transparent; min-height: 46px; }
.nav-icon { color: var(--lia-accent-soft); width: 22px; }
.nav-item.active { background: var(--lia-editorial-active); box-shadow: inset 0 0 16px var(--lia-editorial-glow-subtle); }
.nav-item.active .nav-icon { color: var(--lia-accent); }
.editorial-art {
  position: absolute;
  inset: 0 0 auto auto;
  width: 49%;
  height: 100%;
  z-index: -1;
  pointer-events: none;
  overflow: hidden;
  mask-image: linear-gradient(90deg, transparent, var(--lia-editorial-mask) 35%);
}
.editorial-art img { width: 100%; height: 100%; object-fit: cover; object-position: 44% center; }
.stage--ai .editorial-art {
  height: clamp(290px, 58vh, 530px);
  width: 45%;
  mask-image: linear-gradient(115deg, transparent 0 18%, var(--lia-editorial-mask) 55%, transparent 97%);
}
.stage--ai .editorial-art img { object-position: 38% 38%; }
.stage--voice .editorial-art {
  mask-image: linear-gradient(105deg, transparent 12%, var(--lia-editorial-mask) 58%);
}
.stage--voice .editorial-art img { object-position: 48% center; }
.stage--diagnostics { padding-block-end: var(--lia-space-4); }
.skip-link {
  position: absolute;
  z-index: 2;
  left: 12px;
  top: 12px;
  padding: 10px 14px;
  transform: translateY(-180%);
  background: var(--lia-bg-surface);
  border-radius: var(--lia-radius-sm);
}
.skip-link:focus { transform: none; }
.main > .stage:focus-visible { outline-offset: -4px; }
:is(.stage--ai, .stage--voice) { padding-right: clamp(280px, 33vw, 470px); }
@media (max-width: 1080px) {
  .shell { grid-template-columns: 161px minmax(0, 1fr); }
  :is(.stage--ai, .stage--voice) { padding-right: clamp(150px, 24vw, 234px); }
  .editorial-art { width: 54%; mask-image: linear-gradient(90deg, transparent 8%, var(--lia-editorial-mask) 61%); }
  .editorial-art img { object-position: 32% center; }
  .stage--ai .editorial-art { width: 53%; }
  .stage--voice .editorial-art img { object-position: 32% center; }
  .nav-item { gap: 8px; padding-inline: 10px; }
}
@media (max-width: 760px) {
  .shell { grid-template-columns: 64px minmax(0, 1fr); grid-template-rows: 64px minmax(0, 1fr); }
  .nav-label { display: none; }
  .sidebar { padding: 12px 8px; }
  .nav-item { justify-content: center; padding-inline: 0; }
  :is(.stage--ai, .stage--voice) { padding-right: var(--lia-space-6); }
  .editorial-art { width: 68%; height: 310px; opacity: .34; mask-image: linear-gradient(125deg, transparent, var(--lia-editorial-mask) 64%, transparent); }
}
@media (max-width: 530px) {
  .lia-titlebar small { display: none; }
}


/* Functional footer: the bounded never-secret event log strip. */
.logbar {
  background: var(--lia-bg-surface);
  border-top: 1px solid var(--lia-border-subtle);
  display: flex;
  gap: var(--lia-space-4);
  max-height: 120px;
  padding: var(--lia-space-2) var(--lia-space-6);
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
  max-block-size: 86px;
}
.log-empty {
  font-style: italic;
}

/* ---- Window safety ------------------------------------------------------
   Narrower launcher widths collapse the sidebar to an icon rail (labels
   stay reachable through aria-labels). This is layout tolerance only -
   NOT a mobile navigation system. */
@media (max-width: 640px) {
  .sidebar {
    padding: var(--lia-space-3) var(--lia-space-2);
    width: 56px;
  }
  .brand-name,
  .nav-label {
    display: none;
  }
  .sidebar-brand {
    justify-content: center;
    padding-left: 0;
    padding-right: 0;
  }
  .nav-item {
    justify-content: center;
    padding-left: var(--lia-space-2);
    padding-right: var(--lia-space-2);
  }
}
</style>
