<script setup lang="ts">
/**
 * Visão geral da D02 conforme o concept original: Cérebro, Percepção, Voz e Ferramentas.
 * Só apresentação: cada estado chega pronto da view; nada é afirmado sem fonte.
 */
import { computed } from 'vue'

import ConceptIcon from '../../components/concept/ConceptIcon.vue'

const props = defineProps<{
  english: boolean
  brain: { model?: string, source?: string, noKeyRequired: boolean, connectionSaved?: boolean, keyStored?: boolean, readiness?: boolean }
  hearing: boolean | undefined
  voice?: { label: string, ready: boolean }
  canConfigure: boolean
  busy: boolean
}>()
defineEmits<{ configure: [], openVoice: [] }>()

const t = computed(() => props.english
  ? {
      brain: 'Lia’s brain', brainHint: 'The model Lia uses for conversations.', configure: 'Configure', none: 'No model yet', noneHint: 'Connect an AI service so Lia can talk.',
      selected: 'Selected', text: 'Text conversation', capabilities: 'What the model does', connection: 'Connection',
      saved: 'Connection saved', unsaved: 'Connection not saved', unknownConnection: 'No connection reading',
      key: 'Key protected on this computer', keyMissing: 'No key saved', keyUnknown: 'No key reading', noKey: 'No key needed',
      ready: 'Ready to chat', notReady: 'Check the connection', unknown: 'No readiness reading',
      perception: 'Perception', perceptionHint: 'How Lia perceives your surroundings.', see: 'See', seeTag: 'In the chat', seeText: 'Attach an image in the conversation. It depends on the chosen model.',
      hear: 'Hear', hearOn: 'Configured', hearOff: 'Not configured', hearUnknown: 'No reading', hearText: 'Turns what you say into text.', openVoice: 'Set up hearing',
      voice: 'Voice', voiceHint: 'How Lia speaks to you.', speak: 'Speak', setupVoice: 'Set up voice',
      toolsTitle: 'Tools', toolsHint: 'None of these work yet.', unavailable: 'Not available yet',
      files: 'Files', filesText: 'Read and organize files.', computer: 'Computer', computerText: 'Use mouse and keyboard.', browser: 'Browser', browserText: 'Open and search pages.', games: 'Games', gamesText: 'Use game controls.',
    }
  : {
      brain: 'Cérebro da Lia', brainHint: 'Modelo usado nas conversas com a Lia.', configure: 'Configurar', none: 'Nenhum modelo ainda', noneHint: 'Conecte um serviço de IA para a Lia conversar.',
      selected: 'Selecionado', text: 'Conversa de texto', capabilities: 'O que o modelo faz', connection: 'Conexão',
      saved: 'Conexão salva', unsaved: 'Conexão não salva', unknownConnection: 'Conexão sem leitura',
      key: 'Chave protegida neste computador', keyMissing: 'Nenhuma chave salva', keyUnknown: 'Chave sem leitura', noKey: 'Não precisa de chave',
      ready: 'Pronta para conversar', notReady: 'Confira a conexão', unknown: 'Prontidão sem leitura',
      perception: 'Percepção', perceptionHint: 'Como a Lia percebe o seu ambiente.', see: 'Ver', seeTag: 'Na conversa', seeText: 'Anexe uma imagem na conversa. Depende do modelo escolhido.',
      hear: 'Ouvir', hearOn: 'Configurado', hearOff: 'Não configurado', hearUnknown: 'Sem leitura', hearText: 'Transforma o que você fala em texto.', openVoice: 'Configurar escuta',
      voice: 'Voz', voiceHint: 'Como a Lia fala com você.', speak: 'Falar', setupVoice: 'Configurar voz',
      toolsTitle: 'Ferramentas', toolsHint: 'Nenhuma funciona ainda.', unavailable: 'Ainda não disponível',
      files: 'Arquivos', filesText: 'Ler e organizar arquivos.', computer: 'Computador', computerText: 'Usar mouse e teclado.', browser: 'Navegador', browserText: 'Abrir e pesquisar páginas.', games: 'Jogos', gamesText: 'Usar controles de jogo.',
    })

const facts = computed(() => {
  const { connectionSaved, keyStored, noKeyRequired, readiness } = props.brain
  return [
    { id: 'saved', state: connectionSaved, label: connectionSaved === undefined ? t.value.unknownConnection : connectionSaved ? t.value.saved : t.value.unsaved },
    { id: 'key', state: noKeyRequired || keyStored, label: noKeyRequired ? t.value.noKey : keyStored === undefined ? t.value.keyUnknown : keyStored ? t.value.key : t.value.keyMissing },
    { id: 'ready', state: readiness, label: readiness === undefined ? t.value.unknown : readiness ? t.value.ready : t.value.notReady },
  ]
})
const tools = computed(() => [
  { icon: 'file', name: t.value.files, text: t.value.filesText },
  { icon: 'monitor', name: t.value.computer, text: t.value.computerText },
  { icon: 'globe', name: t.value.browser, text: t.value.browserText },
  { icon: 'gamepad', name: t.value.games, text: t.value.gamesText },
])
</script>

<template>
  <div class="ov">
    <section class="lia-panel lc-panel ov-panel brain" aria-labelledby="ov-brain">
      <header class="lc-head">
        <ConceptIcon name="brain" class="lc-head__icon lc-head__icon--big" />
        <div class="lc-head__text">
          <h3 id="ov-brain" class="lc-title--big">{{ t.brain }}</h3>
          <p>{{ t.brainHint }}</p>
        </div>
        <button v-if="canConfigure" type="button" class="lc-button" :disabled="busy" @click="$emit('configure')">
          {{ t.configure }}<ConceptIcon name="chevron" />
        </button>
      </header>
      <div class="lc-card brain-card" :class="{ 'brain-card--empty': !brain.model }">
        <span class="lc-orb" aria-hidden="true"><ConceptIcon name="spark" /></span>
        <div class="brain-main">
          <p class="brain-line">
            <strong class="brain-model" :class="{ 'lia-ai-model': brain.model }">{{ brain.model || t.none }}</strong>
            <span v-if="brain.model" class="lc-pill">{{ t.selected }}</span>
          </p>
          <p class="brain-source">{{ brain.model ? brain.source : t.noneHint }}</p>
          <div v-if="brain.model" class="brain-capabilities" role="group" aria-labelledby="ov-capabilities-title">
            <p id="ov-capabilities-title" class="brain-group-title">{{ t.capabilities }}</p>
            <ul>
              <li><ConceptIcon name="chat" />{{ t.text }}</li>
            </ul>
          </div>
        </div>
        <div v-if="brain.model" class="brain-facts" role="group" aria-labelledby="ov-connection-title">
          <p id="ov-connection-title" class="brain-group-title">{{ t.connection }}</p>
          <ul>
            <li v-for="fact in facts" :key="fact.id" :class="{ 'brain-fact--ready': fact.state === true, 'brain-fact--attention': fact.state === false }">
              <ConceptIcon :name="fact.state === true ? 'check' : 'dash'" />{{ fact.label }}
            </li>
          </ul>
        </div>
      </div>
    </section>

    <section class="lia-panel lc-panel ov-panel" aria-labelledby="ov-perception">
      <header class="lc-head lc-head--inline">
        <ConceptIcon name="eye" class="lc-head__icon" />
        <h3 id="ov-perception">{{ t.perception }}</h3>
        <p>{{ t.perceptionHint }}</p>
      </header>
      <div class="ov-pair">
        <article class="lc-card sense">
          <ConceptIcon name="eye" class="sense-icon" />
          <div class="sense-text">
            <p class="sense-line"><strong>{{ t.see }}</strong><span class="lc-pill">{{ t.seeTag }}</span></p>
            <p>{{ t.seeText }}</p>
          </div>
          <svg class="sense-art sense-art--image" viewBox="0 0 120 90" aria-hidden="true">
            <path d="M8 20V8h14M98 8h14v12M112 70v12H98M22 82H8V70" />
            <rect x="24" y="20" width="72" height="52" rx="7" />
            <circle cx="45" cy="36" r="6" /><path class="solid" d="m30 66 20-19 12 12 12-17 18 24z" />
          </svg>
        </article>
        <article class="lc-card sense">
          <ConceptIcon name="mic" class="sense-icon" />
          <div class="sense-text">
            <p class="sense-line">
              <strong>{{ t.hear }}</strong>
              <span class="lc-pill" :class="{ 'lc-pill--ok': hearing }">{{ hearing === undefined ? t.hearUnknown : hearing ? t.hearOn : t.hearOff }}</span>
            </p>
            <p>{{ t.hearText }}</p>
            <button type="button" class="lc-link" @click="$emit('openVoice')">{{ t.openVoice }}<ConceptIcon name="chevron" /></button>
          </div>
          <svg class="sense-art" viewBox="0 0 120 90" aria-hidden="true">
            <path d="M6 42v6M13 36v18M20 40v10M27 26v38M34 34v22M41 14v62M48 30v30M55 6v78M62 24v42M69 36v18M76 20v50M83 33v24M90 27v36M97 40v10M104 35v20M111 42v6" />
          </svg>
        </article>
      </div>
    </section>

    <div class="ov-bottom">
      <section class="lia-panel lc-panel ov-panel" aria-labelledby="ov-voice">
        <header class="lc-head lc-head--inline">
          <ConceptIcon name="wave" class="lc-head__icon" />
          <h3 id="ov-voice">{{ t.voice }}</h3>
          <p>{{ t.voiceHint }}</p>
        </header>
        <div class="lc-card speak-card">
          <div class="speak-summary">
            <span class="lc-orb lc-orb--small" aria-hidden="true"><ConceptIcon name="wave" /></span>
            <div class="speak-text">
              <strong>{{ t.speak }}</strong>
              <p v-if="voice" class="lc-pill" :class="{ 'lc-pill--ok': voice.ready }">{{ voice.label }}</p>
            </div>
          </div>
          <button type="button" class="lc-button lc-button--small" @click="$emit('openVoice')">{{ t.setupVoice }}<ConceptIcon name="chevron" /></button>
          <svg class="speak-art" viewBox="0 0 140 90" preserveAspectRatio="none" focusable="false" aria-hidden="true">
            <path v-for="line in 9" :key="line" :d="`M0 ${72 - line * 2} C 40 ${70 - line * 7}, 80 ${20 + line * 8}, 140 ${8 + line * 4}`" />
          </svg>
        </div>
      </section>

      <section class="lia-panel lc-panel ov-panel" aria-labelledby="ov-tools">
        <header class="lc-head lc-head--inline">
          <ConceptIcon name="wrench" class="lc-head__icon" />
          <h3 id="ov-tools">{{ t.toolsTitle }}</h3>
          <p>{{ t.toolsHint }}</p>
        </header>
        <ul class="tool-grid">
          <li v-for="tool in tools" :key="tool.icon" class="lc-card tool">
            <ConceptIcon :name="tool.icon" class="tool-icon" />
            <div class="tool-text">
              <strong>{{ tool.name }}</strong>
              <p>{{ tool.text }}</p>
              <small>{{ t.unavailable }}</small>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.ov { display: grid; gap: var(--lia-space-3); container-type: inline-size; }
.ov p, .ov h3, .ov ul { margin: 0; }
.ov ul { padding: 0; list-style: none; }

.brain-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) minmax(0, max-content);
  align-items: center;
  gap: var(--lia-space-4);
  margin-block-start: var(--lia-space-3);
  padding: var(--lia-space-3) var(--lia-space-4);
}
.brain-card--empty { grid-template-columns: auto minmax(0, 1fr); }
.brain-main { display: grid; gap: var(--lia-space-1); min-width: 0; }
.brain-line, .sense-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--lia-space-1) var(--lia-space-2); }
.brain-model { font-size: var(--lia-text-xl); font-weight: var(--lia-font-bold); overflow-wrap: anywhere; letter-spacing: -.02em; }
.brain-source { color: var(--lc-muted); font-size: var(--lia-text-sm); overflow-wrap: anywhere; }
.brain-capabilities, .brain-facts { display: grid; gap: var(--lia-space-1); }
.brain-group-title { font-size: var(--lia-text-2xs); font-weight: var(--lia-font-medium); letter-spacing: .03em; color: var(--lc-muted); }
.brain-capabilities ul { display: flex; flex-wrap: wrap; gap: var(--lia-space-2); }
.brain-capabilities li {
  display: flex;
  align-items: center;
  gap: var(--lia-space-1);
  padding: var(--lia-space-1) var(--lia-space-2);
  font-size: var(--lia-text-xs);
  border-radius: var(--lia-radius-pill);
  color: var(--lc-text);
  background: var(--lia-bg-surface-raised);
}
.brain-capabilities .concept-icon, .brain-facts .concept-icon { inline-size: 16px; block-size: 16px; }
.brain-facts {
  padding-inline-start: var(--lia-space-4);
  border-inline-start: 1px solid var(--lc-edge);
  font-size: var(--lia-text-xs);
  max-inline-size: 208px;
}
.brain-facts ul { display: grid; gap: var(--lia-space-1); }
.brain-facts li { display: flex; align-items: center; gap: var(--lia-space-2); line-height: 1.25; color: var(--lc-muted); }
.brain-facts .brain-fact--ready { color: var(--lc-text); }
.brain-fact--ready .concept-icon { color: var(--lc-ok); }
.brain-facts .brain-fact--attention { color: var(--lia-status-warning); }

.ov-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--lia-space-3); }
.sense {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) clamp(56px, 22%, 96px);
  align-items: center;
  gap: var(--lia-space-3);
  padding: var(--lia-space-3);
  min-block-size: 104px;
}
.sense-icon { inline-size: 36px; block-size: 36px; color: var(--lc-pink); filter: drop-shadow(0 0 8px var(--lc-edge-strong)); }
.sense-text { display: grid; gap: var(--lia-space-1); min-width: 0; font-size: var(--lia-text-xs); line-height: 1.4; color: var(--lc-muted); }
.sense-text strong, .speak-text strong { color: var(--lc-text); font-size: var(--lia-text-md); }
.sense-art { inline-size: 100%; fill: none; stroke: var(--lc-pink); stroke-width: 2.4; stroke-linecap: round; filter: drop-shadow(0 0 8px var(--lc-edge-strong)); opacity: .85; }
.sense-art--image { opacity: .55; }
.sense-art--image rect { fill: var(--lc-tint); }
.sense-art--image circle, .sense-art--image .solid { fill: var(--lc-pink); stroke: none; }

.ov-bottom { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: var(--lia-space-3); }
.ov-bottom > section { display: flex; flex-direction: column; }
.speak-card {
  position: relative;
  isolation: isolate;
  flex: 1;
  display: grid;
  align-content: center;
  justify-items: start;
  gap: var(--lia-space-4);
  padding: var(--lia-space-4);
}
.speak-summary { display: flex; align-items: center; gap: var(--lia-space-4); min-width: 0; }
.speak-summary .lc-orb { inline-size: 72px; block-size: 72px; }
.speak-text { display: grid; justify-items: start; gap: var(--lia-space-1); min-width: 0; overflow-wrap: anywhere; }
.speak-card button { max-inline-size: 100%; white-space: normal; }
.speak-art { position: absolute; z-index: -1; inset: auto 0 0; inline-size: 100%; block-size: 48%; fill: none; stroke: var(--lc-pink); stroke-width: .6; opacity: .28; }
.ov .tool-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--lia-space-2); }
.tool { display: flex; align-items: center; gap: var(--lia-space-2); padding: var(--lia-space-3); min-width: 0; }
.tool-icon { color: var(--lc-muted); inline-size: 24px; block-size: 24px; }
.tool-text { display: grid; justify-items: start; gap: var(--lia-space-1); min-width: 0; overflow-wrap: anywhere; }
.tool strong { font-size: var(--lia-text-md); line-height: 1rem; }
.tool p { font-size: var(--lia-text-xs); line-height: 1rem; color: var(--lc-muted); }
.tool small { font-size: var(--lia-text-2xs); line-height: .875rem; color: var(--lc-muted); padding-inline: var(--lia-space-2); border: 1px solid color-mix(in srgb, var(--lc-text) 12%, transparent); border-radius: var(--lia-radius-pill); }

@media (max-width: 1080px) {
  .ov { --ov-panel-padding: 6px var(--lia-space-3); gap: 6px; }
  .brain-card { margin-block-start: var(--lia-space-1); padding: var(--lia-space-2) var(--lia-space-3); gap: var(--lia-space-3); }
  .brain-card .lc-orb { inline-size: 56px; block-size: 56px; }
  .brain-card .lc-orb .concept-icon { inline-size: 32px; block-size: 32px; }
  .brain-model { font-size: var(--lia-text-heading-sm); }
  .brain-facts { padding-inline-start: var(--lia-space-3); }
  .brain-facts ul { gap: 0; }
  .lc-head .lc-head__icon--big { inline-size: 32px; block-size: 32px; }
  .lc-head--inline { margin-block-end: var(--lia-space-1); }
  .sense { min-block-size: 0; padding: var(--lia-space-2); gap: var(--lia-space-2); }
}
@container (width > 748px) {
  .speak-card {
    grid-template-rows: 1fr auto;
    align-items: center;
    gap: var(--lia-space-3);
    padding-block-end: var(--lia-space-2);
  }
}
@container (max-width: 748px) {
  .ov-bottom .lc-head p, .tool p { display: none; }
  .speak-card { gap: var(--lia-space-2); padding: var(--lia-space-2) var(--lia-space-3); }
  .speak-card button { min-block-size: 32px; }
  .speak-summary { gap: var(--lia-space-2); }
  .speak-summary .lc-orb { inline-size: 40px; block-size: 40px; }
  .speak-summary .lc-orb .concept-icon { inline-size: 24px; block-size: 24px; }
  .tool { padding: var(--lia-space-2); }
  .tool strong { font-size: var(--lia-text-xs); }
}
@container (max-width: 588px) {
  .sense { grid-template-columns: auto minmax(0, 1fr); }
  .sense-art { display: none; }
}
@container (max-width: 520px) {
  .ov-pair, .ov-bottom { grid-template-columns: minmax(0, 1fr); }
  .brain-card { grid-template-columns: auto minmax(0, 1fr); }
  .brain-facts { grid-column: 1 / -1; max-inline-size: none; border: 0; padding: 0; }
}
@media (forced-colors: active) {
  .sense { grid-template-columns: auto minmax(0, 1fr); }
  .sense-art, .speak-art { display: none; }
  .brain-capabilities li { border: 1px solid CanvasText; }
  .brain-facts .concept-icon { forced-color-adjust: none; color: CanvasText; }
}
</style>
