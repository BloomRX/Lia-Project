<script setup lang="ts">
/** Coluna direita do Início (concept 01): estado real e atalhos para destinos que existem. */
import { computed } from 'vue'

import ConceptIcon from './ConceptIcon.vue'

const props = defineProps<{
  english: boolean
  ai: boolean | undefined
  stage: string | undefined
  voice: { label: string, ready: boolean }
}>()
defineEmits<{ openAi: [], openVoice: [], openDiagnostics: [] }>()

const t = computed(() => props.english
  ? { title: 'System status', details: 'See details', ai: 'Conversation AI', aiOn: 'Ready', aiOff: 'Needs setup', none: 'No reading', stage: 'Stage', open: 'Open', stopped: 'Stopped', other: 'Changing', voiceRow: 'Voice', myVoice: 'Her voice', voiceHint: 'Choose how Lia speaks with you.', voiceAction: 'Set up voice', brain: 'Her brain', brainHint: 'Choose the service and model that talk with you.', brainAction: 'See AI & Resources' }
  : { title: 'Status do sistema', details: 'Ver detalhes', ai: 'IA da conversa', aiOn: 'Pronta', aiOff: 'Precisa configurar', none: 'Sem leitura', stage: 'Stage', open: 'Aberto', stopped: 'Parado', other: 'Mudando', voiceRow: 'Voz', myVoice: 'Minha voz', voiceHint: 'Escolha como a Lia fala com você.', voiceAction: 'Configurar voz', brain: 'Meu cérebro', brainHint: 'Escolha o serviço e o modelo que conversam com você.', brainAction: 'Ver IA & Recursos' })

const rows = computed(() => [
  { icon: 'brain', name: t.value.ai, value: props.ai === undefined ? t.value.none : props.ai ? t.value.aiOn : t.value.aiOff, on: props.ai === true },
  { icon: 'monitor', name: t.value.stage, value: props.stage === 'running' ? t.value.open : props.stage === 'stopped' ? t.value.stopped : props.stage ? t.value.other : t.value.none, on: props.stage === 'running' },
  { icon: 'wave', name: t.value.voiceRow, value: props.voice.label, on: props.voice.ready },
])
</script>

<template>
  <aside class="home-aside" :aria-label="t.title">
    <section class="lc-card aside-card">
      <header class="aside-head">
        <h2>{{ t.title }}</h2>
        <button type="button" class="lc-link" @click="$emit('openDiagnostics')">
          {{ t.details }}<ConceptIcon name="chevron" />
        </button>
      </header>
      <dl class="aside-rows">
        <div v-for="row in rows" :key="row.icon" :class="{ on: row.on }">
          <dt><ConceptIcon :name="row.icon" />{{ row.name }}</dt>
          <dd>{{ row.value }}</dd>
        </div>
      </dl>
    </section>
    <section class="lc-card aside-card aside-card--action">
      <span class="lc-orb lc-orb--small" aria-hidden="true"><ConceptIcon name="wave" /></span>
      <div>
        <h2>{{ t.myVoice }}</h2>
        <p>{{ t.voiceHint }}</p>
        <button type="button" class="lc-button lc-button--small" @click="$emit('openVoice')">
          {{ t.voiceAction }}<ConceptIcon name="chevron" />
        </button>
      </div>
    </section>
    <section class="lc-card aside-card aside-card--action">
      <span class="lc-orb lc-orb--small" aria-hidden="true"><ConceptIcon name="brain" /></span>
      <div>
        <h2>{{ t.brain }}</h2>
        <p>{{ t.brainHint }}</p>
        <button type="button" class="lc-button lc-button--small" @click="$emit('openAi')">
          {{ t.brainAction }}<ConceptIcon name="chevron" />
        </button>
      </div>
    </section>
  </aside>
</template>

<style scoped>
.home-aside { display: grid; gap: var(--lia-space-3); align-content: start; min-width: 0; }
.aside-card { padding: var(--home-aside-padding, var(--lia-space-4)); min-width: 0; }
.aside-head { display: flex; align-items: center; justify-content: space-between; gap: var(--lia-space-2); margin-block-end: var(--lia-space-1); }
.home-aside h2 { margin: 0; font-size: var(--lia-text-lg); }
.aside-rows { margin: 0; }
.aside-rows div { display: flex; align-items: center; justify-content: space-between; gap: var(--lia-space-2); padding-block: var(--home-aside-row-padding, var(--lia-space-2)); font-size: var(--lia-text-sm); }
.aside-rows div + div { border-block-start: 1px solid var(--lc-edge); }
.aside-rows dt { display: flex; align-items: center; gap: var(--lia-space-2); }
.aside-rows dt .concept-icon { inline-size: 17px; block-size: 17px; color: var(--lc-pink); }
.aside-rows dd { margin: 0; text-align: end; color: var(--lc-muted); }
.aside-rows .on dd { color: var(--lc-ok); }
.aside-card--action { display: flex; align-items: center; gap: var(--lia-space-3); }
.aside-card--action > div { display: grid; gap: var(--lia-space-1); justify-items: start; min-width: 0; }
.aside-card--action p { margin: 0; font-size: var(--lia-text-xs); line-height: 1.4; color: var(--lc-muted); }
@media (max-width: 1099px) {
  .aside-card { padding: var(--lia-space-3); }
  .aside-head { flex-wrap: wrap; margin: 0; }
  .aside-rows div { padding-block: var(--lia-space-1); }
  .aside-card--action { gap: var(--lia-space-2); }
  .aside-card--action .lc-orb { display: none; }
  .aside-card--action { align-items: flex-start; }
}
</style>
