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
const emit = defineEmits<{ (e: 'refresh' | 'open-ai' | 'open-diagnostics'): void }>()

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
  <section class="home" aria-labelledby="home-title">
    <div class="home-composition">
      <div class="home-hero-visual" aria-hidden="true">
        <img :src="liaHero" alt="" class="home-hero-image">
      </div>
      <div class="home-narrative">
        <p class="home-greeting">
          {{ language?.startsWith('en') ? "Hi, I’m" : 'Oi, eu sou a' }}
        </p>
        <h1 id="home-title" class="home-title">
          Lia <LiaGlyph name="heart" class="home-heart" />
        </h1>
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
              <LiaButton :disabled="firstRunBusy" @click="chooseFirstRun('complete')">
                {{ firstRunCopy.complete }}
              </LiaButton>
              <p class="home-first-run-note">
                {{ firstRunCopy.completeNote }}
              </p>
            </div>
            <div class="home-first-run-choice">
              <LiaButton :disabled="firstRunBusy" @click="chooseFirstRun('textOnly')">
                {{ firstRunCopy.textOnly }}
              </LiaButton>
              <p class="home-first-run-note">
                {{ firstRunCopy.textOnlyNote }}
              </p>
            </div>
          </div>
        </LiaPanel>
      </div>
    </div>
  </section>
</template>

<style scoped>
.home {
  container-type: inline-size;
  display: grid;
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
    radial-gradient(ellipse at 61% 64%, color-mix(in srgb, var(--lia-accent) 10%, transparent), transparent 63%),
    var(--lia-bg-app);
}

.home-hero-visual {
  position: absolute;
  z-index: -1;
  inset: 0 0 auto;
  height: clamp(252px, 73cqi, 355px);
  overflow: hidden;
  mask-image: linear-gradient(to bottom, black 52%, var(--lia-bg-app) 67%, transparent);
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
  padding: clamp(224px, 65cqi, 310px) var(--lia-space-6) var(--lia-space-8);
}

.home-greeting {
  margin: 0 0 var(--lia-space-1);
  color: var(--lia-accent-soft);
  font-size: var(--lia-text-xl);
  font-weight: var(--lia-font-medium);
}

.home-heart { color: var(--lia-accent); inline-size: .42em; block-size: .42em; vertical-align: .12em; filter: drop-shadow(0 0 12px var(--lia-editorial-glow)); }
.home-title {
  width: fit-content;
  background: var(--lia-editorial-title-ink);
  background-clip: text;
  color: transparent;
  margin: 0;
  font-size: clamp(70px, 10cqi, 112px);
  font-weight: var(--lia-font-bold);
  line-height: 0.95;
  letter-spacing: -0.075em;
  filter: drop-shadow(0 5px 13px var(--lia-editorial-shadow));
}

.home-subtitle {
  margin: var(--lia-space-3) 0 0;
  color: var(--lia-text-secondary);
  font-size: var(--lia-text-xl);
  line-height: 1.4;
}

.home-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--lia-space-2);
  min-block-size: 52px;
  max-inline-size: 100%;
  margin-block-start: var(--lia-space-6);
  padding-inline: var(--lia-space-6);
  font-size: var(--lia-text-lg);
}

.home-action:disabled {
  background: var(--lia-bg-surface-raised);
  color: var(--lia-text-secondary);
  opacity: 1;
}

.home-stop-action {
  display: block;
  margin-block-start: var(--lia-space-3);
}

.home-status,
.home-first-run {
  margin-block-start: var(--lia-space-4);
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
  background: color-mix(in srgb, var(--lia-bg-app) 82%, transparent);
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
  color: var(--lia-status-warning);
}

.home-error {
  color: var(--lia-status-error);
}

.home-feedback,
.home-first-run-note {
  color: var(--lia-text-secondary);
}

.home-first-run {
  padding: var(--lia-space-3);
  background: color-mix(in srgb, var(--lia-bg-surface) 91%, transparent);
}

.home-first-run-title {
  margin: 0 0 var(--lia-space-2);
  font-size: var(--lia-text-md);
  font-weight: var(--lia-font-bold);
}

.home-first-run-choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--lia-space-3);
}

.home-first-run-choice {
  flex: 1 1 105px;
  min-width: 0;
}

.home-first-run-note {
  font-size: var(--lia-text-sm);
}

@container (min-width: 550px) {
  .home-hero-visual {
    inset: 0 0 0 auto;
    width: 77%;
    height: auto;
    mask-image: linear-gradient(90deg, transparent, black 52%);
  }

  .home-hero-image {
    object-position: 35% 50%;
  }

  .home-narrative {
    max-width: 44%;
    padding: var(--lia-space-6) 0 var(--lia-space-6) var(--lia-space-8);
  }
}

@container (550px <= width < 900px) {
  .home-first-run-choices {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .home-first-run-choice {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
  }
}

@container (min-width: 900px) {
  .home-composition::after {
    content: '';
    position: absolute;
    z-index: -1;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(
      90deg,
      transparent 49%,
      color-mix(in srgb, var(--lia-bg-app) 46%, transparent) 62%,
      color-mix(in srgb, var(--lia-bg-app) 72%, transparent)
    );
  }

  .home-hero-visual {
    inset: 0 auto 0 0;
    width: 83%;
    mask-image: linear-gradient(90deg, black 58%, transparent);
  }

  .home-hero-image {
    object-position: 35% 49%;
  }

  .home-narrative {
    margin-inline-start: 53%;
    max-width: 455px;
    padding: var(--lia-space-8) var(--lia-space-6);
  }
}

@media (forced-colors: active) {
  .home-hero-visual {
    display: none;
  }
}
</style>
