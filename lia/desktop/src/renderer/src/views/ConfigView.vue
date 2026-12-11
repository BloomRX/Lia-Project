<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'

import AccountPanel from '../components/AccountPanel.vue'
import LiaButton from '../components/lia/LiaButton.vue'
import LiaGlyph from '../components/lia/LiaGlyph.vue'
import LiaPanel from '../components/lia/LiaPanel.vue'
import { pickVoiceEngineLocale } from '../voice-engine-strings'

/**
 * Configuration (Phase 7.1, item 5): the four product domains - IA,
 * Personalidade, Voz e Aparência - EDITABLE, persisting into the ONE
 * canonical product document through the Lia Core writer. Secrets ride a
 * separate rail: the typed key goes to the encrypted vault and never to
 * the JSON (item L), and no AIRI-private file is ever touched.
 */
const props = defineProps<{ api: any, status: any, language?: string }>()
const emit = defineEmits<{ 'open-ai': [], 'open-voice': [] }>()

const config = ref<{ filePath: string, snapshot: any, status: string } | undefined>(undefined)
const form = reactive({
  activeCardId: '',
  apiKey: '',
  language: '',
  modelId: '',
  providerId: '',
  voiceId: '',
  voiceProviderId: '',
})
const saving = ref(false)
// The product is translated to these. A value saved earlier outside them stays visible and unchanged until another one is saved.
const translatedLanguages = ['', 'pt-BR', 'en-US']
const savedLanguage = ref('')
const untranslatedLanguage = computed(() => translatedLanguages.includes(savedLanguage.value) ? '' : savedLanguage.value)
// The Stage only accepts the default card or the id of a card it imported; any other text stops every conversation.
const defaultCards = ['', 'lia', 'lia-default']
const savedCard = ref('')
const defaultCard = computed(() => defaultCards.includes(savedCard.value) ? savedCard.value : 'lia-default')
const importedCard = computed(() => /^card-[a-f0-9]{64}$/.test(savedCard.value) ? savedCard.value : '')
const unknownCard = computed(() => defaultCards.includes(savedCard.value) || importedCard.value ? '' : savedCard.value)
const feedback = ref<'saved' | 'savedReadFailed' | 'failed' | 'loadFailed' | 'managedSelection' | 'staleSelection' | 'selectionReadFailed' | ''>('')
const loading = ref(true)
const readable = computed(() => config.value?.status === 'missing' || (config.value?.status === 'ok' && !!config.value.snapshot && typeof config.value.snapshot === 'object' && !Array.isArray(config.value.snapshot)))
const text = computed(() => pickVoiceEngineLocale(props.language ?? config.value?.snapshot?.preferences?.language) === 'en-US'
  ? {
      title: 'Settings',
      general: 'General preferences',
      intro: 'Set the interface language and Lia’s personality.',
      connections: 'Connections and voice',
      openAi: 'Manage AI',
      openVoice: 'Manage voice',
      aiNote: 'Choose the service and model Lia uses to talk.',
      voiceNote: 'Choose how Lia speaks and listens.',
      advanced: 'Advanced compatibility settings',
      advancedNote: 'Edit service identifiers for existing manual setups.',
      document: 'Configuration file location',
      ai: 'AI',
      service: 'AI service',
      servicePlaceholder: 'service identifier',
      model: 'Model',
      modelPlaceholder: 'e.g. a model offered by the service',
      key: 'API key',
      keyPlaceholder: 'enter to replace; stored only in the vault',
      keyNote: 'The key is never written to the file — it stays encrypted in the system vault.',
      personality: 'Personality',
      activeCard: 'Active card',
      cardDefault: 'Lia (default)',
      cardImported: 'Card imported in the conversation',
      cardUnknown: 'not recognised',
      cardUnknownNote: 'This value is not a card, and conversations do not work with it. Choose Lia (default) and save.',
      cardNote: 'Import or edit cards in the conversation, under Personality.',
      voice: 'Voice',
      voiceService: 'Preferred voice service',
      voiceServicePlaceholder: 'voice service identifier',
      voiceId: 'Voice identifier',
      voicePlaceholder: 'e.g. the identifier of an imported voice',
      language: 'Product language',
      defaultLanguage: 'Default (Portuguese)',
      languageNote: 'Choose the language used by the Launcher. Some error messages may still appear in Portuguese.',
      untranslated: 'no translation',
      untranslatedNote: 'Lia has no translation for this language, and the local voice may read answers with its pronunciation. Choose Português or English and save.',
      save: 'Save configuration',
      saving: 'Saving…',
      saved: 'Configuration saved. New conversations will use these settings.',
      savedReadFailed: 'Settings were saved. Reload this screen to check them.',
      failed: 'Could not save the configuration. Try again.',
      managedSelection: 'This AI service is managed by AI Settings. Open AI Settings to change it.',
      staleSelection: 'The AI selection changed while this screen was open. Reload before saving.',
      selectionReadFailed: 'The saved AI selection could not be checked. Reload and try again.',
      loadFailed: 'Could not load the configuration. Try again.',
      loading: 'Loading configuration…',
      retry: 'Try again',
    }
  : {
      title: 'Configuração',
      general: 'Preferências gerais',
      intro: 'Ajuste o idioma da interface e a personalidade da Lia.',
      connections: 'Conexões e voz',
      openAi: 'Gerenciar IA',
      openVoice: 'Gerenciar voz',
      aiNote: 'Escolha o serviço e o modelo que a Lia usa para conversar.',
      voiceNote: 'Escolha como a Lia fala e ouve.',
      advanced: 'Opções avançadas de compatibilidade',
      advancedNote: 'Edite identificadores de serviços para configurações manuais existentes.',
      document: 'Local do arquivo de configuração',
      ai: 'IA',
      service: 'Serviço de IA',
      servicePlaceholder: 'identificador do serviço',
      model: 'Modelo',
      modelPlaceholder: 'ex.: modelo oferecido pelo serviço',
      key: 'Chave de API',
      keyPlaceholder: 'digite para trocar; fica só no cofre',
      keyNote: 'A chave nunca vai para o arquivo — ela fica criptografada no cofre do sistema.',
      personality: 'Personalidade',
      activeCard: 'Cartão ativo',
      cardDefault: 'Lia (padrão)',
      cardImported: 'Cartão importado na conversa',
      cardUnknown: 'não reconhecido',
      cardUnknownNote: 'Este valor não é um cartão, e a conversa não funciona com ele. Escolha Lia (padrão) e salve.',
      cardNote: 'Importe ou edite cartões na conversa, em Personalidade.',
      voice: 'Voz',
      voiceService: 'Serviço de voz preferido',
      voiceServicePlaceholder: 'identificador do serviço de voz',
      voiceId: 'Identificador da voz',
      voicePlaceholder: 'ex.: identificador da voz importada',
      language: 'Idioma do produto',
      defaultLanguage: 'Padrão (Português)',
      languageNote: 'Escolha o idioma usado pelo Launcher. Algumas mensagens de erro ainda podem aparecer em português.',
      untranslated: 'sem tradução',
      untranslatedNote: 'A Lia não tem tradução para este idioma, e a voz local pode ler as respostas com a pronúncia dele. Escolha Português ou English e salve.',
      save: 'Salvar configuração',
      saving: 'Salvando…',
      saved: 'Configuração salva. Novas conversas usarão estes valores.',
      savedReadFailed: 'As preferências foram salvas. Recarregue esta tela para conferi-las.',
      failed: 'Não foi possível salvar a configuração. Tente novamente.',
      managedSelection: 'Este serviço de IA é gerenciado pelas Configurações de IA. Abra essa tela para alterá-lo.',
      staleSelection: 'A seleção de IA mudou enquanto esta tela estava aberta. Recarregue antes de salvar.',
      selectionReadFailed: 'Não foi possível verificar a seleção de IA salva. Recarregue e tente novamente.',
      loadFailed: 'Não foi possível carregar a configuração. Tente novamente.',
      loading: 'Carregando configuração…',
      retry: 'Tentar novamente',
    })

async function reload() {
  const loaded = await props.api?.productConfig?.()
  if (loaded?.status === 'missing') {
    // A new profile may explicitly create its first configuration.
    config.value = { ...loaded, snapshot: {} }
  }
  else {
    if (loaded?.status !== 'ok' || !loaded.snapshot || typeof loaded.snapshot !== 'object' || Array.isArray(loaded.snapshot)) {
      throw new Error('Configuration unavailable')
    }
    config.value = loaded
  }
  const snapshot = config.value?.snapshot ?? {}
  form.providerId = snapshot?.provider?.chat?.preferred?.providerId ?? ''
  form.modelId = snapshot?.provider?.chat?.preferred?.modelId ?? ''
  form.apiKey = ''
  form.activeCardId = snapshot?.persona?.activeCardId ?? ''
  savedCard.value = form.activeCardId
  form.voiceProviderId = snapshot?.voice?.tts?.preferred?.providerId ?? ''
  form.voiceId = snapshot?.voice?.tts?.preferred?.voiceId ?? ''
  form.language = snapshot?.preferences?.language ?? ''
  savedLanguage.value = form.language
  feedback.value = ''
}

async function load() {
  loading.value = true
  try {
    await reload()
  }
  catch {
    feedback.value = 'loadFailed'
  }
  finally {
    loading.value = false
  }
}

onMounted(load)

async function save() {
  if (!readable.value || loading.value || saving.value)
    return
  const focusBefore = document.activeElement
  saving.value = true
  feedback.value = ''
  try {
    const snapshot = config.value?.snapshot
    const preferred = snapshot?.provider?.chat?.preferred
    const providerTouched = !!form.providerId
      && (form.providerId !== (preferred?.providerId ?? '') || form.modelId !== (preferred?.modelId ?? ''))
    const savedKey = form.apiKey.trim()
    const secretTouched = !!savedKey && !!form.providerId
    const expectedPreferred = preferred?.providerId
      ? {
          providerId: preferred.providerId,
          ...(typeof preferred.modelId === 'string' ? { modelId: preferred.modelId } : {}),
        }
      : null
    // The writer replaces a voice target. Only send it when edited, and keep
    // its model when the destination stays on the same service.
    const currentVoice = snapshot?.voice?.tts?.preferred
    const voiceTouched = !!form.voiceProviderId
      && (form.voiceProviderId !== (currentVoice?.providerId ?? '') || form.voiceId !== (currentVoice?.voiceId ?? ''))
    const keptModel = currentVoice?.providerId === form.voiceProviderId && currentVoice?.modelId
      ? { modelId: currentVoice.modelId }
      : {}
    const result = await props.api.updateConfig({
      ...(providerTouched || secretTouched ? { expectedPreferred } : {}),
      secrets: secretTouched ? [{ key: 'apiKey', scope: form.providerId, value: savedKey }] : [],
      update: {
        ...(form.activeCardId && form.activeCardId !== savedCard.value ? { persona: { activeCardId: form.activeCardId } } : {}),
        ...(form.language !== savedLanguage.value || config.value?.status === 'missing'
          ? { preferences: { language: form.language || 'pt-BR' } }
          : {}),
        ...(providerTouched ? { provider: { chat: { preferred: { modelId: form.modelId || undefined, providerId: form.providerId } } } } : {}),
        ...(voiceTouched ? { voice: { tts: { preferred: { providerId: form.voiceProviderId, ...keptModel, voiceId: form.voiceId || undefined } } } } : {}),
      },
    })
    if (result?.status === 'ok') {
      form.apiKey = ''
      try {
        await reload()
        feedback.value = 'saved'
      }
      catch {
        feedback.value = 'savedReadFailed'
      }
    }
    else if (result?.status === 'selection-owned-by-launcher' || result?.status === 'managed-credential-owned-by-ai-settings') {
      feedback.value = 'managedSelection'
    }
    else if (result?.status === 'stale-selection') {
      feedback.value = 'staleSelection'
    }
    else if (result?.status === 'selection-read-failed') {
      feedback.value = 'selectionReadFailed'
    }
    else {
      feedback.value = 'failed'
    }
  }
  catch {
    feedback.value = readable.value ? 'failed' : 'loadFailed'
  }
  finally {
    saving.value = false
    void nextTick(() => {
      if (focusBefore instanceof HTMLElement && focusBefore.isConnected && document.activeElement === document.body)
        focusBefore.focus({ preventScroll: true })
    })
  }
}
</script>

<template>
  <section class="config" aria-labelledby="configuration-title">
    <header class="editorial-heading settings-heading">
      <LiaGlyph name="settings" />
      <div>
        <h2 id="configuration-title">{{ text.title }}</h2>
        <p>{{ text.intro }}</p>
      </div>
    </header>
    <p v-if="loading" role="status">
      {{ text.loading }}
    </p>
    <LiaPanel v-else-if="!readable">
      <p role="alert">
        {{ text.loadFailed }}
      </p>
      <LiaButton type="button" @click="load">
        {{ text.retry }}
      </LiaButton>
    </LiaPanel>

    <form v-if="!loading && readable" class="cards" :aria-busy="saving" @submit.prevent="save">
      <LiaPanel aria-labelledby="configuration-general-title">
        <h3 id="configuration-general-title">
          {{ text.general }}
        </h3>
        <label class="field">
          {{ text.language }}
          <select :disabled="saving" v-model="form.language" name="language">
            <option value="">
              {{ text.defaultLanguage }}
            </option>
            <option value="pt-BR">
              Português (Brasil)
            </option>
            <option value="en-US">
              English (US)
            </option>
            <option v-if="untranslatedLanguage" :value="untranslatedLanguage">
              {{ untranslatedLanguage }} ({{ text.untranslated }})
            </option>
          </select>
        </label>
        <p v-if="untranslatedLanguage && form.language === untranslatedLanguage" class="field-note" role="status">
          {{ text.untranslatedNote }}
        </p>
        <p class="dim field-note">
          {{ text.languageNote }}
        </p>
      </LiaPanel>

      <LiaPanel aria-labelledby="configuration-personality-title">
        <h3 id="configuration-personality-title">
          {{ text.personality }}
        </h3>
        <label class="field">
          {{ text.activeCard }}
          <select :disabled="saving" v-model="form.activeCardId" name="activeCard">
            <option :value="defaultCard">
              {{ text.cardDefault }}
            </option>
            <option v-if="importedCard" :value="importedCard">
              {{ text.cardImported }} ({{ importedCard.slice(0, 13) }}…)
            </option>
            <option v-if="unknownCard" :value="unknownCard">
              {{ unknownCard }} ({{ text.cardUnknown }})
            </option>
          </select>
        </label>
        <p v-if="unknownCard && form.activeCardId === unknownCard" class="field-note" role="status">
          {{ text.cardUnknownNote }}
        </p>
        <p class="dim field-note">
          {{ text.cardNote }}
        </p>
      </LiaPanel>

      <section class="connections" aria-labelledby="configuration-connections-title">
        <h3 id="configuration-connections-title">{{ text.connections }}</h3>
        <div class="connection-links">
          <button type="button" class="settings-link" :disabled="saving" @click="emit('open-ai')">
            <LiaGlyph name="ai" />
            <span><strong>{{ text.openAi }}</strong><small>{{ text.aiNote }}</small></span>
          </button>
          <button type="button" class="settings-link" :disabled="saving" @click="emit('open-voice')">
            <LiaGlyph name="voice" />
            <span><strong>{{ text.openVoice }}</strong><small>{{ text.voiceNote }}</small></span>
          </button>
        </div>
      </section>

      <details class="compatibility">
        <summary>{{ text.advanced }}</summary>
        <p class="dim field-note">{{ text.advancedNote }}</p>
        <div class="compatibility-fields">
          <LiaPanel aria-labelledby="configuration-ai-title">
            <h3 id="configuration-ai-title">
              {{ text.ai }}
            </h3>
            <label class="field">
              {{ text.service }}
              <input :disabled="saving" v-model="form.providerId" :placeholder="text.servicePlaceholder" spellcheck="false">
            </label>
            <label class="field">
              {{ text.model }}
              <input :disabled="saving" v-model="form.modelId" :placeholder="text.modelPlaceholder" spellcheck="false">
            </label>
            <label class="field">
              {{ text.key }}
              <input v-model.trim="form.apiKey" autocomplete="off" :placeholder="text.keyPlaceholder" type="password">
            </label>
            <p class="dim field-note">
              {{ text.keyNote }}
            </p>
          </LiaPanel>
          <LiaPanel aria-labelledby="configuration-voice-title">
            <h3 id="configuration-voice-title">
              {{ text.voice }}
            </h3>
            <label class="field">
              {{ text.voiceService }}
              <input :disabled="saving" v-model="form.voiceProviderId" :placeholder="text.voiceServicePlaceholder" spellcheck="false">
            </label>
            <label class="field">
              {{ text.voiceId }}
              <input :disabled="saving" v-model="form.voiceId" :placeholder="text.voicePlaceholder" spellcheck="false">
            </label>
          </LiaPanel>
        </div>
      </details>

      <div class="actions">
        <LiaButton variant="primary" :disabled="saving" type="submit">
          {{ saving ? text.saving : text.save }}
        </LiaButton>
        <span v-if="feedback" class="feedback" :role="feedback === 'saved' ? 'status' : 'alert'">{{ text[feedback] }}</span>
      </div>

    </form>
    <details v-if="readable && config?.filePath" class="document">
      <summary>{{ text.document }}</summary>
      <p><code>{{ config.filePath }}</code></p>
    </details>
    <AccountPanel :api="api" :language="language" />
  </section>
</template>

<style scoped>
.config { container-type: inline-size; display: flex; flex-direction: column; gap: var(--lia-space-4); max-width: 960px; }
.settings-heading { margin-block-end: var(--lia-space-2); }
.settings-heading p { color: var(--lia-text-secondary); }
h3 { margin: 0 0 var(--lia-space-3); font-size: var(--lia-text-lg); }
.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--lia-space-4);
}
.cards > * { min-width: 0; }
@container (max-width: 575px) {
  .cards { grid-template-columns: minmax(0, 1fr); }
}
.connections, .compatibility { grid-column: 1 / -1; }
.connections { padding-block-start: var(--lia-space-4); border-top: 1px solid var(--lia-border-subtle); }
.connection-links, .compatibility-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 245px), 1fr));
  gap: var(--lia-space-3);
}
.settings-link {
  display: flex; align-items: flex-start; text-align: start;
  gap: var(--lia-space-3); padding: var(--lia-space-4);
  min-width: 0; background: var(--lia-editorial-panel); color: var(--lia-text-primary);
}
.settings-link svg { color: var(--lia-accent-soft); }
.settings-link strong, .settings-link small { display: block; line-height: 1.42; }
.settings-link small { margin-block-start: 4px; color: var(--lia-text-secondary); }
.compatibility {
  border: 1px solid var(--lia-border-subtle); padding: var(--lia-space-3) var(--lia-space-4);
  border-radius: var(--lia-radius-lg); background: var(--lia-bg-surface);
}
.compatibility > p { margin-block: var(--lia-space-3); }
.dim { color: var(--lia-text-secondary); }
code { color: var(--lia-accent-soft); overflow-wrap: anywhere; }
.field {
  display: flex;
  flex-direction: column;
  font-size: var(--lia-text-sm);
  gap: var(--lia-space-2);
  margin-bottom: var(--lia-space-3);
}
.field input, .field select {
  background: var(--lia-bg-surface-raised);
  border: 1px solid var(--lia-border-subtle);
  border-radius: var(--lia-radius-sm);
  color: inherit;
  min-height: 40px;
  min-width: 0;
  padding: var(--lia-space-2) var(--lia-space-3);
  width: 100%;
}
.field-note { font-size: var(--lia-text-sm); line-height: 1.5; margin: 0; }
.field-note + .field-note { margin-top: var(--lia-space-2); }
.actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--lia-space-3); grid-column: 1 / -1; }
.feedback { font-size: var(--lia-text-sm); }
.document { border-top: 1px solid var(--lia-border-subtle); padding-block: var(--lia-space-3); }
summary { cursor: pointer; width: fit-content; }
</style>
