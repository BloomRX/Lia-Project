<script setup lang="ts">
import type { FirstRunChoice } from './home-vm'

/**
 * The Lia Home page (Phase 8.0A-3): character-first, simple, built on the
 * 8.0A-1 tokens + primitives inside the 8.0A-2 shell.
 *
 * The VIEW is declarative only: readiness facts come from the launcher's
 * existing sources (home status prop + the shell's voice readiness,
 * handed down by App.vue - never a second state model), labels from the
 * pure `home-vm`; conversation controls use the existing start/stop methods.
 * No preparation logic, no invented data.
 */
import { computed, ref } from 'vue'

import liaHero from '../../../../../assets/character/LiaHeroImage.png'
import HomeAside from '../components/concept/HomeAside.vue'
import HomeHighlights from '../components/concept/HomeHighlights.vue'
import PageHeading from '../components/concept/PageHeading.vue'
import LiaButton from '../components/lia/LiaButton.vue'
import LiaPanel from '../components/lia/LiaPanel.vue'
import LiaGlyph from '../components/lia/LiaGlyph.vue'
import LiaStatusChip from '../components/lia/LiaStatusChip.vue'

import { voiceStatusChipVariant, voiceStatusChipVm } from '../components/voice-engine-card.vm'
import {
  firstRunChoicePayload,
  firstRunPanelVisible,
  homeAiChipVm,
  homeBlockerHintVm,
  homeConversationLabelVm,
  homeConversationStartingVm,
  homeConversationStopMessagesVm,
  homeConversationStoppingVm,
  homeConversationStopVisibleVm,
} from './home-vm'

const props = defineProps<{
  api: any
  status: any
  /** Shell-provided voice readiness (7.9H source of truth). */
  readiness?: any
  /** Shell-provided language preference (pt-BR default). */
  language?: string
  /** Shell-provided first-run marker (canonical product config). */
  setup?: { completed?: boolean }
  statusFailed?: boolean
  statusPending?: boolean
}>()
const emit = defineEmits<{ (e: 'refresh' | 'open-ai' | 'open-diagnostics' | 'open-voice'): void }>()

const busy = ref(false)
const error = ref<string | undefined>(undefined)
const stopBusy = ref(false)
const stopFeedback = ref<string | undefined>(undefined)
// Phase 8.0A-5: the first-run choice has its OWN busy flag, so choosing
// never touches the Conversar action; success hides the panel locally.
const firstRunBusy = ref(false)
const firstRunDone = ref(false)

const firstRunCopy = computed(() => props.language?.startsWith('en')
  ? {
      title: 'How would you like to start?',
      complete: 'Text and voice',
      completeNote: 'Conversation and voice. Lia prepares the voice automatically.',
      textOnly: 'Text only',
      textOnlyNote: 'Conversation without voice. You can turn it on later.',
    }
  : {
      title: 'Como você quer começar?',
      complete: 'Texto e voz',
      completeNote: 'Conversa e voz. A Lia prepara a voz automaticamente.',
      textOnly: 'Somente texto',
      textOnlyNote: 'Conversa sem voz. Você pode ativá-la depois.',
    })
const aiChip = computed(() => homeAiChipVm(props.status, props.language))
const blockerHint = computed(() => homeBlockerHintVm(props.status, props.language))
const conversationLabel = computed(() => homeConversationLabelVm(props.status, props.language))
const readinessKnown = computed(() => typeof props.status?.ai?.ready === 'boolean')
const readinessCopy = computed(() => props.language?.startsWith('en')
  ? { checking: 'Checking readiness…', failure: 'Could not check readiness.', retry: 'Retry status', diagnostics: 'Open Diagnostics', talk: 'Talk to Lia' }
  : { checking: 'Verificando prontidão…', failure: 'Não foi possível verificar a prontidão.', retry: 'Tentar de novo', diagnostics: 'Abrir Diagnósticos', talk: 'Conversar com Lia' })
const conversationStarting = computed(() => homeConversationStartingVm(props.status))
const conversationStopping = computed(() => homeConversationStoppingVm(props.status))
const stopVisible = computed(() => homeConversationStopVisibleVm(props.status))
const stopMessages = computed(() => homeConversationStopMessagesVm(props.language))

const voiceChip = computed(() => voiceStatusChipVm(props.readiness, props.language))
const voiceVariant = computed(() => voiceStatusChipVariant(voiceChip.value.tone))

function startBlockedMessage(code: unknown): string {
  const messages: Record<string, { en: string, pt: string }> = {
    'configuration-unsafe': {
      en: 'The AI service is not ready. Check AI Settings and try again.',
      pt: 'O serviço de IA não está pronto. Confira as Configurações de IA e tente novamente.',
    },
    'connection-disabled': {
      en: 'The AI service is disabled. Review AI Settings before starting a conversation.',
      pt: 'O serviço de IA está desativado. Confira as Configurações de IA antes de conversar.',
    },
    'connection-inconsistent': {
      en: 'The AI connection could not be verified. Reload AI Settings and review the connection.',
      pt: 'Não foi possível verificar a conexão de IA. Recarregue as Configurações de IA e confira a conexão.',
    },
    'connection-missing': {
      en: 'Finish setting up the AI service in AI Settings before starting a conversation.',
      pt: 'Finalize a configuração do serviço de IA nas Configurações de IA antes de conversar.',
    },
    'credential-missing': {
      en: 'The AI service needs a credential. Add it in AI Settings and try again.',
      pt: 'Falta uma credencial do serviço de IA. Adicione-a nas Configurações de IA e tente novamente.',
    },
    'credential-read-failed': {
      en: 'The AI credential could not be checked. Review AI Settings and try again.',
      pt: 'Não foi possível verificar a credencial de IA. Confira as Configurações de IA e tente novamente.',
    },
    'model-missing': {
      en: 'Choose a model in AI Settings before starting a conversation.',
      pt: 'Escolha um modelo nas Configurações de IA antes de conversar.',
    },
    'provider-unavailable': {
      en: 'The selected AI service is unavailable. Choose another service in AI Settings.',
      pt: 'O serviço de IA selecionado está indisponível. Escolha outro nas Configurações de IA.',
    },
    'selection-invalid': {
      en: 'The saved AI selection is invalid. Review AI Settings and try again.',
      pt: 'A seleção de IA salva é inválida. Confira as Configurações de IA e tente novamente.',
    },
    'selection-missing': {
      en: 'Choose an AI service and model in AI Settings to start a conversation.',
      pt: 'Escolha um serviço de IA e um modelo nas Configurações de IA para conversar.',
    },
    'selection-read-failed': {
      en: 'The saved AI selection could not be checked. Reload AI Settings and try again.',
      pt: 'Não foi possível verificar a seleção de IA salva. Recarregue as Configurações de IA e tente novamente.',
    },
    'transport-read-failed': {
      en: 'The AI connection could not be checked. Reload AI Settings and try again.',
      pt: 'Não foi possível verificar a conexão de IA. Recarregue as Configurações de IA e tente novamente.',
    },
  }
  const message = messages[String(code)]
  if (!message)
    return props.language?.startsWith('en') ? 'The AI service is not ready. Open AI Settings and try again.' : 'O serviço de IA não está pronto. Abra as Configurações de IA e tente novamente.'
  return props.language?.startsWith('en') ? message.en : message.pt
}

/**
 * Phase 8.0A-5: the minimal first-run choice shows until the canonical
 * marker says done. NON-BLOCKING: nothing else on Home depends on it.
 */
const firstRunVisible = computed(() => !firstRunDone.value && firstRunPanelVisible(props.setup))

/**
 * ONE canonical config update per choice. The voice-on choice naturally
 * lets the launcher's automatic voice preparation run; the voice-off
 * choice keeps it switched off. Home never starts anything itself and
 * never leaves the page.
 */
async function chooseFirstRun(choice: FirstRunChoice) {
  firstRunBusy.value = true
  error.value = undefined
  try {
    const result = await props.api?.updateConfig(firstRunChoicePayload(choice))
    if (result?.status === 'ok') {
      firstRunDone.value = true
      emit('refresh')
    }
    else {
      error.value = props.language?.startsWith('en') ? 'Could not save your choice. Please try again.' : 'Não foi possível salvar sua escolha. Tente novamente.'
    }
  }
  catch {
    error.value = props.language?.startsWith('en') ? 'Could not save your choice. Please try again.' : 'Não foi possível salvar sua escolha. Tente novamente.'
  }
  finally {
    firstRunBusy.value = false
  }
}

async function conversar() {
  if (busy.value || conversationStarting.value || conversationStopping.value || !readinessKnown.value || props.statusFailed)
    return
  if (!stopVisible.value && props.status.ai.ready === false) {
    emit('open-ai')
    return
  }
  busy.value = true
  error.value = undefined
  stopFeedback.value = undefined
  try {
    const result = await props.api.conversar()
    if (result?.ok === false)
      error.value = startBlockedMessage(result.code)
  }
  catch {
    error.value = props.language?.startsWith('en') ? 'Could not start the conversation. Try again or open Diagnostics.' : 'Não foi possível iniciar a conversa. Tente novamente ou abra Diagnósticos.'
  }
  finally {
    busy.value = false
    emit('refresh')
  }
}

async function encerrarConversa() {
  if (busy.value || conversationStopping.value || !stopVisible.value)
    return
  busy.value = true
  stopBusy.value = true
  error.value = undefined
  stopFeedback.value = undefined
  try {
    const result = await props.api.stopStage()
    if (result?.phase === 'stopped')
      stopFeedback.value = stopMessages.value.success
    else
      error.value = stopMessages.value.error
  }
  catch {
    error.value = stopMessages.value.error
  }
  finally {
    busy.value = false
    stopBusy.value = false
    emit('refresh')
  }
}
</script>

<template>
  <section class="home" aria-labelledby="home-page-title">
    <PageHeading
      class="home-heading"
      icon="home"
      :title="language?.startsWith('en') ? 'Home' : 'Início'"
      :subtitle="language?.startsWith('en') ? 'Talk to Lia and check the app’s status.' : 'Converse com a Lia e veja o estado do aplicativo.'"
      title-id="home-page-title"
    />
    <div class="home-composition">
      <div class="home-hero-visual" aria-hidden="true">
        <img :src="liaHero" alt="" class="home-hero-image">
      </div>
      <div class="home-narrative">
        <p class="home-greeting">
          {{ language?.startsWith('en') ? "Hi, I’m" : 'Oi, eu sou a' }}
        </p>
        <p class="home-title">
          Lia <LiaGlyph name="heart" class="home-heart" />
        </p>
        <p class="home-subtitle">
          {{ language?.startsWith('en') ? 'your desktop companion' : 'sua companhia de desktop' }}
        </p>
        <!-- B. Primary action: the SAME launch path, untouched behavior. -->
        <LiaButton
          class="home-action"
          variant="primary"
          :disabled="busy || conversationStarting || conversationStopping || !readinessKnown || statusFailed"
          :aria-busy="busy || conversationStarting || conversationStopping || statusPending"
          :aria-describedby="blockerHint && !statusFailed ? 'home-readiness-hint' : undefined"
          @click="conversar"
        >
          <LiaGlyph name="chat" />
          {{ statusFailed ? readinessCopy.talk : conversationLabel }}
        </LiaButton>
        <LiaButton
          v-if="stopVisible || stopBusy"
          class="home-stop-action"
          :disabled="busy || conversationStopping"
          @click="encerrarConversa"
        >
          {{ stopBusy || conversationStopping ? stopMessages.stopping : stopMessages.label }}
        </LiaButton>
        <p v-if="stopFeedback" class="home-feedback" role="status">
          {{ stopFeedback }}
        </p>
        <p v-if="error" class="home-error" role="alert">
          {{ error }}
        </p>
        <section class="home-status" aria-labelledby="home-status-title">
          <h2 id="home-status-title" class="home-status-title">
            {{ language?.startsWith('en') ? 'Readiness' : 'Prontidão' }}
          </h2>
          <div class="home-status-row" role="status" aria-atomic="true">
            <LiaStatusChip :variant="statusFailed ? 'error' : readinessKnown ? aiChip.variant : 'neutral'">
              {{ statusFailed ? readinessCopy.failure : readinessKnown ? aiChip.label : readinessCopy.checking }}
            </LiaStatusChip>
            <LiaStatusChip :variant="voiceVariant">
              {{ language?.startsWith('en') ? 'voice' : 'voz' }}: {{ voiceChip.label }}
            </LiaStatusChip>
          </div>
          <div v-if="statusFailed" class="home-recovery">
            <LiaButton :disabled="statusPending" @click="emit('refresh')">
              {{ readinessCopy.retry }}
            </LiaButton>
            <LiaButton @click="emit('open-diagnostics')">
              {{ readinessCopy.diagnostics }}
            </LiaButton>
          </div>
          <p v-else-if="blockerHint" id="home-readiness-hint" class="home-hint">
            {{ blockerHint }}
          </p>
        </section>
        <LiaPanel v-if="firstRunVisible" class="home-first-run">
          <h2 class="home-first-run-title">
            {{ firstRunCopy.title }}
          </h2>
          <div class="home-first-run-choices">
            <div class="home-first-run-choice">
              <LiaButton
                :disabled="firstRunBusy"
                aria-describedby="home-first-run-voice"
                @click="chooseFirstRun('complete')"
              >
                {{ firstRunCopy.complete }}
              </LiaButton>
              <p id="home-first-run-voice" class="home-first-run-note">
                {{ firstRunCopy.completeNote }}
              </p>
            </div>
            <div class="home-first-run-choice">
              <LiaButton
                :disabled="firstRunBusy"
                aria-describedby="home-first-run-text"
                @click="chooseFirstRun('textOnly')"
              >
                {{ firstRunCopy.textOnly }}
              </LiaButton>
              <p id="home-first-run-text" class="home-first-run-note">
                {{ firstRunCopy.textOnlyNote }}
              </p>
            </div>
          </div>
        </LiaPanel>
      </div>
    </div>
    <HomeAside
      :english="!!language?.startsWith('en')"
      :ai="statusFailed || !readinessKnown ? undefined : status?.ai?.ready"
      :stage="statusFailed ? undefined : status?.stage?.state?.phase"
      :voice="{ label: voiceChip.label, ready: voiceChip.tone === 'ok' }"
      @open-ai="emit('open-ai')"
      @open-voice="emit('open-voice')"
      @open-diagnostics="emit('open-diagnostics')"
    />
    <HomeHighlights class="home-bottom" :english="!!language?.startsWith('en')" />
  </section>
</template>

<style scoped>
.home {
  container-type: inline-size;
  display: grid;
  gap: var(--lia-space-3);
  align-content: start;
  min-block-size: 100%;
  min-width: 0;
}

.home-composition {
  position: relative;
  isolation: isolate;
  display: grid;
  align-items: center;
  min-width: 0;
  background:
    radial-gradient(ellipse at 63% 48%, var(--lia-editorial-glow-subtle), transparent 66%),
    var(--lia-bg-app);
}

.home-hero-visual {
  position: absolute;
  z-index: -1;
  inset: 0 0 auto;
  height: clamp(256px, 73cqi, 360px);
  overflow: hidden;
  mask-image: linear-gradient(to bottom, var(--lia-editorial-mask) 47%, transparent);
}

.home-hero-visual::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, var(--lia-editorial-shadow), transparent 22%);
}

.home-hero-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 46% 42%;
}

.home-narrative {
  min-width: 0;
  color: var(--lia-text-primary);
  overflow-wrap: anywhere;
  padding: round(nearest, clamp(220px, 63cqi, 300px), var(--lia-space-1)) var(--lia-space-6) var(--lia-space-8);
}

.home-greeting {
  margin: 0 0 var(--lia-space-2);
  color: var(--lia-accent-soft);
  font-size: var(--lia-text-xl);
  font-weight: var(--lia-font-medium);
  text-shadow: 0 1px 5px var(--lia-editorial-shadow);
}

.home-title {
  display: flex;
  align-items: baseline;
  gap: .12em;
  width: fit-content;
  margin: 0;
  background: var(--lia-editorial-title-ink);
  background-clip: text;
  color: transparent;
  font-size: var(--lia-text-display);
  font-weight: var(--lia-font-bold);
  line-height: 0.92;
  letter-spacing: -0.065em;
  filter: drop-shadow(0 4px 10px var(--lia-editorial-shadow));
}

.home-heart {
  color: var(--lia-accent);
  inline-size: .34em;
  block-size: .34em;
  align-self: center;
  filter: drop-shadow(0 0 12px var(--lia-editorial-glow));
}

.home-subtitle {
  margin: var(--lia-space-3) 0 0;
  color: var(--lia-text-primary);
  font-size: var(--lia-text-lg);
  line-height: 1.35;
  text-shadow: 0 1px 5px var(--lia-editorial-shadow);
}

.home-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--lia-space-3);
  min-block-size: 56px;
  inline-size: min(100%, 17rem);
  margin-block-start: var(--lia-space-6);
  padding-inline: var(--lia-space-4);
  font-size: var(--lia-text-lg);
  box-shadow: 0 6px 24px var(--lia-editorial-glow-subtle);
}

.home-action:disabled {
  background: var(--lia-bg-surface-raised);
  color: var(--lia-text-secondary);
  box-shadow: none;
  opacity: 1;
}

.home-narrative :deep(.lia-button:focus-visible) {
  outline: 2px solid var(--lia-foundation-focus);
  outline-offset: 4px;
}

.home-stop-action {
  display: block;
  margin-block-start: var(--lia-space-3);
}

.home-status,
.home-first-run {
  margin-block-start: var(--lia-space-4);
}

.home-status {
  width: fit-content;
  max-inline-size: 100%;
  padding-block-start: var(--lia-space-3);
  border-block-start: 1px solid var(--lia-border-subtle);
}

.home-status-title {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.home-status-row,
.home-recovery {
  display: flex;
  flex-wrap: wrap;
  gap: var(--lia-space-2);
}

.home-status-row :deep(.lia-status-chip) {
  box-sizing: border-box;
  max-inline-size: 100%;
  background: color-mix(in srgb, var(--lia-bg-app) 92%, transparent);
  font-size: var(--lia-text-sm);
}

.home-status-row :deep(.lia-status-chip__dot) {
  flex-shrink: 0;
}

.home-status-row :deep(.lia-status-chip--disabled) {
  opacity: 1;
}

.home-recovery {
  margin-block-start: var(--lia-space-3);
}

.home-hint,
.home-error,
.home-feedback,
.home-first-run-note {
  margin: var(--lia-space-2) 0 0;
  font-size: var(--lia-text-md);
  line-height: 1.45;
}

.home-hint {
  max-inline-size: 36ch;
  color: var(--lia-status-warning);
}

.home-error {
  padding: var(--lia-space-2) var(--lia-space-3);
  border-inline-start: 2px solid var(--lia-status-error);
  background: color-mix(in srgb, var(--lia-bg-app) 94%, transparent);
  color: var(--lia-status-error);
}

.home-feedback,
.home-first-run-note {
  color: var(--lia-text-secondary);
}

.home-first-run {
  max-inline-size: 27rem;
  padding: var(--lia-space-3);
  background: var(--lia-editorial-panel);
  box-shadow: var(--lia-editorial-depth);
}

.home-first-run-title {
  margin: 0 0 var(--lia-space-3);
  font-size: var(--lia-text-md);
  font-weight: var(--lia-font-bold);
}

.home-first-run-choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 6rem), 1fr));
  gap: var(--lia-space-2) var(--lia-space-3);
}

.home-first-run-choice {
  display: grid;
  grid-row: span 2;
  grid-template-rows: subgrid;
  min-width: 0;
}

.home-first-run-choice :deep(.lia-button) {
  min-block-size: 44px;
  padding-inline: var(--lia-space-2);
}

.home-first-run-note {
  margin: 0;
  font-size: var(--lia-text-sm);
}

@container (min-width: 550px) {
  .home-hero-visual {
    inset: 0 0 0 auto;
    width: 79%;
    height: auto;
    mask-image: linear-gradient(90deg, transparent 4%, var(--lia-editorial-mask) 55%);
  }

  .home-hero-image {
    object-position: 33% 48%;
  }

  .home-narrative {
    max-width: 45%;
    padding: var(--lia-space-6) 0 var(--lia-space-6) var(--lia-space-8);
  }
}

@container (min-width: 900px) {
  .home-composition {
    grid-template-columns: minmax(0, 56fr) minmax(0, 44fr);
  }

  .home-composition::after {
    content: '';
    position: absolute;
    z-index: -1;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      90deg,
      transparent 43%,
      color-mix(in srgb, var(--lia-bg-app) 64%, transparent) 58%,
      transparent 91%
    );
  }

  .home-hero-visual {
    inset: 0 auto 0 0;
    width: 84%;
    mask-image: linear-gradient(90deg, var(--lia-editorial-mask) 50%, transparent 97%);
  }

  .home-hero-image {
    object-position: 45% 47%;
  }

  .home-narrative {
    grid-column: 2;
    max-width: 29rem;
    padding: var(--lia-space-8) var(--lia-space-6) var(--lia-space-8) var(--lia-space-3);
  }

  .home-action {
    min-block-size: 60px;
    inline-size: min(100%, 18rem);
    margin-block-start: var(--lia-space-8);
  }

  .home-subtitle { font-size: var(--lia-text-xl); }
}

@media (prefers-reduced-motion: no-preference) {
  .home-action {
    transition: transform var(--lia-transition-fast) ease, box-shadow var(--lia-transition-fast) ease;
  }

  .home-action:hover:not(:disabled):not(:focus-visible) {
    transform: translateY(-1px);
    box-shadow: 0 8px 28px var(--lia-editorial-glow-subtle);
  }

  .home-action:active:not(:disabled):not(:focus-visible) {
    transform: translateY(1px);
  }
}

/* O herói e a coluna de estado ficam lado a lado na janela ampla. */
@media (min-width: 1100px) {
  .home { grid-template-columns: minmax(0, 1fr) 316px; grid-template-rows: auto minmax(440px, 1fr) auto; align-content: stretch; }
  .home-heading, .home-bottom { grid-column: 1 / -1; }
  .home-composition .home-narrative { padding: var(--lia-space-4) var(--lia-space-3) var(--lia-space-4) 0; }
  .home-composition .home-action { min-block-size: 56px; margin-block-start: var(--lia-space-6); }
}
@media (max-width: 1099px) {
  .home > .home-aside { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (forced-colors: active) {
  .home-composition {
    grid-template-columns: minmax(0, 1fr);
  }

  .home-composition::after,
  .home-hero-visual {
    display: none;
  }

  .home-narrative {
    grid-column: 1;
    width: min(100%, 32rem);
    max-width: none;
    margin-inline: auto;
    padding: var(--lia-space-8) var(--lia-space-6);
  }

  .home-title {
    background: none;
    color: CanvasText;
  }

  .home-narrative :deep(.lia-button:focus-visible) {
    outline-color: Highlight;
  }
}
</style>
