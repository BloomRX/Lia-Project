<script setup lang="ts">
/**
 * Visão geral da D02 conforme o concept original: Cérebro, Percepção, Voz e Ferramentas.
 * Só apresentação: cada estado chega pronto da view; nada é afirmado sem fonte.
 */
import { computed } from 'vue'

import ConceptIcon from '../../components/concept/ConceptIcon.vue'

const props = defineProps<{
  english: boolean
  brain: { model?: string, source?: string, local: boolean, connectionSaved: boolean, keyStored: boolean, readiness: boolean | undefined }
  hearing: boolean | undefined
  voice?: { label: string, ready: boolean }
  canConfigure: boolean
  busy: boolean
}>()
defineEmits<{ configure: [], openVoice: [] }>()

const t = computed(() => props.english
  ? {
      brain: 'Lia’s brain', brainHint: 'The main model that thinks and talks with you.', configure: 'Configure', none: 'No model yet', noneHint: 'Connect an AI service so Lia can talk.',
      selected: 'Selected', text: 'Text conversation', canDo: 'Can do', connection: 'Connection', clock: 'Local time, with confirmation', saved: 'Connection saved', key: 'Key protected on this computer', noKey: 'No key needed', ready: 'Ready to chat', notReady: 'Check the connection', unknown: 'Not checked yet',
      perception: 'Perception', perceptionHint: 'How Lia perceives your surroundings.', see: 'See', seeTag: 'In the chat', seeText: 'Attach an image in the conversation. It depends on the chosen model.',
      hear: 'Hear', hearOn: 'Configured', hearOff: 'Not configured', hearUnknown: 'No reading', hearText: 'Turns what you say into text.', openVoice: 'Set up hearing',
      voice: 'Voice', voiceHint: 'How Lia speaks to you.', speak: 'Speak', voiceReady: 'Ready', setupVoice: 'Set up voice',
      toolsTitle: 'Tools', toolsHint: 'What Lia can do on your computer.', unavailable: 'Not available yet',
      files: 'Files', filesText: 'Read and organise files.', computer: 'Computer', computerText: 'Use mouse and keyboard.', browser: 'Browser', browserText: 'Open and search pages.', games: 'Games', gamesText: 'Use game controls.',
    }
  : {
      brain: 'Cérebro da Lia', brainHint: 'Modelo principal que pensa e conversa com você.', configure: 'Configurar', none: 'Nenhum modelo ainda', noneHint: 'Conecte um serviço de IA para a Lia conversar.',
      selected: 'Selecionado', text: 'Conversa de texto', canDo: 'Sabe fazer', connection: 'Conexão', clock: 'Hora local, com confirmação', saved: 'Conexão salva', key: 'Chave protegida neste computador', noKey: 'Não precisa de chave', ready: 'Pronta para conversar', notReady: 'Confira a conexão', unknown: 'Ainda não conferida',
      perception: 'Percepção', perceptionHint: 'Como a Lia percebe o seu ambiente.', see: 'Ver', seeTag: 'Na conversa', seeText: 'Anexe uma imagem na conversa. Depende do modelo escolhido.',
      hear: 'Ouvir', hearOn: 'Configurado', hearOff: 'Não configurado', hearUnknown: 'Sem leitura', hearText: 'Transforma o que você fala em texto.', openVoice: 'Configurar escuta',
      voice: 'Voz', voiceHint: 'Como a Lia fala com você.', speak: 'Falar', voiceReady: 'Pronto', setupVoice: 'Configurar voz',
      toolsTitle: 'Ferramentas', toolsHint: 'O que a Lia pode fazer no seu computador.', unavailable: 'Ainda não disponível',
      files: 'Arquivos', filesText: 'Ler e organizar arquivos.', computer: 'Computador', computerText: 'Usar mouse e teclado.', browser: 'Navegador', browserText: 'Abrir e pesquisar páginas.', games: 'Jogos', gamesText: 'Usar controles de jogo.',
    })

const facts = computed(() => !props.brain.model
  ? []
  : [
      { label: t.value.saved, on: props.brain.connectionSaved },
      { label: props.brain.local ? t.value.noKey : t.value.key, on: props.brain.local || props.brain.keyStored },
      { label: props.brain.readiness === false ? t.value.notReady : props.brain.readiness ? t.value.ready : t.value.unknown, on: props.brain.readiness === true },
    ])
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
            <span v-if="brain.model" class="lc-pill lc-pill--ok"><ConceptIcon name="check" />{{ t.selected }}</span>
          </p>
          <p class="brain-source">{{ brain.model ? brain.source : t.noneHint }}</p>
          <ul v-if="brain.model" class="ov-chips" :aria-label="t.canDo">
            <li><ConceptIcon name="chat" />{{ t.text }}</li>
            <li v-if="!brain.local"><ConceptIcon name="wrench" />{{ t.clock }}</li>
          </ul>
        </div>
        <ul v-if="facts.length" class="brain-facts" :aria-label="t.connection">
          <li class="brain-facts__title" aria-hidden="true">{{ t.connection }}</li>
          <li v-for="fact in facts" :key="fact.label" :class="{ off: !fact.on }">
            <ConceptIcon :name="fact.on ? 'check' : 'dash'" />{{ fact.label }}
          </li>
        </ul>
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
          <span class="lc-orb lc-orb--small" aria-hidden="true"><ConceptIcon name="wave" /></span>
          <div class="speak-text">
            <p class="sense-line">
              <strong>{{ t.speak }}</strong>
              <span v-if="voice?.ready" class="lc-pill lc-pill--ok">{{ t.voiceReady }}</span>
            </p>
            <p v-if="voice">{{ voice.label }}</p>
            <button type="button" class="lc-button lc-button--small" @click="$emit('openVoice')">{{ t.setupVoice }}<ConceptIcon name="chevron" /></button>
          </div>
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
.ov { display: grid; gap: 12px; container-type: inline-size; }
.ov p, .ov h3, .ov ul { margin: 0; }
.ov ul { padding: 0; list-style: none; }

.brain-card { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 18px; margin-block-start: 12px; padding: 14px 16px; }
.brain-card--empty { grid-template-columns: auto minmax(0, 1fr); }
.brain-main { display: grid; gap: 7px; min-width: 0; }
.brain-line, .sense-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.brain-model { font-size: clamp(18px, 2.8cqi, 22px); font-weight: 700; overflow-wrap: anywhere; letter-spacing: -.02em; }
.brain-source { color: var(--lc-muted); font-size: 13px; }
.ov .ov-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.ov-chips li { display: flex; align-items: center; gap: 6px; padding: 4px 10px; font-size: 12px; border-radius: 8px; background: var(--lc-tint); }
.ov-chips .concept-icon { inline-size: 15px; block-size: 15px; color: var(--lc-pink); }
.ov .brain-facts { display: grid; gap: 5px; padding-inline-start: 18px; border-inline-start: 1px solid var(--lc-edge); font-size: 12.5px; max-inline-size: 200px; }
.brain-facts li { display: flex; align-items: center; gap: 8px; line-height: 1.25; }
.brain-facts__title { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--lc-muted); }
.brain-facts .concept-icon { inline-size: 15px; block-size: 15px; color: var(--lc-ok); }
.brain-facts .off, .brain-facts .off .concept-icon { color: var(--lc-muted); }

.ov-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.sense { display: grid; grid-template-columns: auto minmax(0, 1fr) clamp(56px, 22%, 96px); align-items: center; gap: 12px; padding: 14px; min-height: 112px; }
.sense-icon { inline-size: 36px; block-size: 36px; color: var(--lc-pink); filter: drop-shadow(0 0 8px var(--lc-edge-strong)); }
.sense-text { display: grid; gap: 6px; align-content: start; min-width: 0; font-size: 12.5px; line-height: 1.4; color: var(--lc-muted); }
.sense-text strong, .speak-text strong { color: var(--lc-text); font-size: 14px; }
.sense-art { inline-size: 100%; fill: none; stroke: var(--lc-pink); stroke-width: 2.4; stroke-linecap: round; filter: drop-shadow(0 0 7px var(--lc-edge-strong)); opacity: .85; }
.sense-art--image { opacity: .55; }
.sense-art--image rect { fill: var(--lc-tint); }
.sense-art--image circle, .sense-art--image .solid { fill: var(--lc-pink); stroke: none; }

.ov-bottom { display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 7fr); gap: 12px; }
.ov-bottom > section { display: flex; flex-direction: column; }
.speak-card { position: relative; flex: 1; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 10px; padding: 12px; text-align: center; overflow: hidden; }
.speak-text { position: relative; z-index: 1; display: grid; justify-items: center; gap: 6px; min-width: 0; font-size: 12.5px; color: var(--lc-muted); }
.speak-text .sense-line { justify-content: center; }
.speak-art { position: absolute; inset: auto 0 0; inline-size: 100%; block-size: 42%; fill: none; stroke: var(--lc-pink); stroke-width: .6; opacity: .28; }
.ov .tool-grid { flex: 1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 1fr; gap: 8px; }
.tool { display: flex; align-items: center; gap: 10px; padding: 10px; min-width: 0; }
.tool-icon { color: var(--lc-muted); inline-size: 28px; block-size: 28px; }
.tool-text { display: grid; justify-items: start; gap: 3px; min-width: 0; }
.tool strong { font-size: 13px; }
.tool p { font-size: 12px; line-height: 1.35; color: var(--lc-muted); }
.tool small { font-size: 11.5px; line-height: 1.3; color: var(--lc-muted); padding: 2px 8px; border: 1px solid color-mix(in srgb, var(--lc-text) 12%, transparent); border-radius: 99px; }

@container (max-width: 660px) {
  .brain-card { grid-template-columns: auto minmax(0, 1fr) auto; }
  .speak-card .lc-orb { display: none; }
}
@container (max-width: 520px) {
  .ov-pair, .ov-bottom { grid-template-columns: minmax(0, 1fr); }
  .brain-card { grid-template-columns: auto minmax(0, 1fr); }
  .ov .brain-facts { grid-column: 1 / -1; max-inline-size: none; border: 0; padding: 0; }
}
@media (max-width: 1080px) {
  .ov { gap: 6px; }
  .ov .ov-panel.lc-panel { padding: 7px 12px; }
  .brain-card { margin-block-start: 6px; padding: 8px 12px; gap: 12px; }
  .brain-card .lc-orb { inline-size: 56px; block-size: 56px; }
  .brain-card .lc-orb .concept-icon { inline-size: 32px; block-size: 32px; }
  .lc-head__icon--big { inline-size: 30px; block-size: 30px; }
  .lc-head--inline { margin-block-end: 6px; }
  .ov .brain-facts { gap: 2px; font-size: 11.5px; padding-inline-start: 12px; }
  .brain-facts__title { display: none; }
  .brain-main { gap: 3px; }
  .sense { min-height: 0; padding: 6px 10px; gap: 8px; }
  .sense-text { gap: 3px; font-size: 12px; }
  .tool { padding: 5px 8px; }
  .tool p { display: none; }
  .tool-icon { inline-size: 22px; block-size: 22px; }
  .ov-bottom .lc-head p { display: none; }
  .ov-bottom .lc-head--inline { margin-block-end: 6px; }
  .speak-card { gap: 4px; padding: 6px; }
  .speak-card .lc-orb { display: none; }
  .speak-text { gap: 3px; }
  .ov .tool-grid { gap: 6px; }
  .tool strong { font-size: 12.5px; }
  .tool small { font-size: 11px; padding-block: 0; }
}
@media (forced-colors: active) {
  .sense-art, .speak-art { display: none; }
}
</style>
