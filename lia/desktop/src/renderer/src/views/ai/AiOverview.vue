<script setup lang="ts">
/**
 * Visão geral da D02 conforme o concept original: Cérebro, Percepção, Voz e Ferramentas.
 * Só apresentação: cada estado chega pronto da view; nada é afirmado sem fonte.
 */
import { computed } from 'vue'

import D02Icon from '../../components/d02/D02Icon.vue'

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
      selected: 'Selected', chat: 'Conversation', tools: 'Tools', text: 'Text conversation', saved: 'Connection saved', key: 'Key protected on this computer', noKey: 'Runs without a key', ready: 'Ready to chat', notReady: 'Check the connection', unknown: 'Not checked yet',
      perception: 'Perception', perceptionHint: 'How Lia perceives your surroundings.', see: 'See', seeTag: 'In the chat', seeText: 'Attach an image in the conversation. It depends on the chosen model.',
      hear: 'Hear', hearOn: 'Configured', hearOff: 'Not configured', hearUnknown: 'No reading', hearText: 'Turns what you say into text.', openVoice: 'Set up hearing',
      voice: 'Voice', voiceHint: 'How Lia speaks to you.', speak: 'Speak', voiceReady: 'Ready', voiceCheck: 'See status', setupVoice: 'Set up voice',
      toolsTitle: 'Tools', toolsHint: 'What Lia can do on your computer.', unavailable: 'Not available yet',
      files: 'Files', filesText: 'Read and organise files.', computer: 'Computer', computerText: 'Use mouse and keyboard.', browser: 'Browser', browserText: 'Open and search pages.', games: 'Games', gamesText: 'Use game controls.',
    }
  : {
      brain: 'Cérebro da Lia', brainHint: 'Modelo principal que pensa e conversa com você.', configure: 'Configurar', none: 'Nenhum modelo ainda', noneHint: 'Conecte um serviço de IA para a Lia conversar.',
      selected: 'Selecionado', chat: 'Conversa', tools: 'Ferramentas', text: 'Conversa de texto', saved: 'Conexão salva', key: 'Chave protegida neste computador', noKey: 'Funciona sem chave', ready: 'Pronta para conversar', notReady: 'Confira a conexão', unknown: 'Ainda não conferida',
      perception: 'Percepção', perceptionHint: 'Como a Lia percebe o seu ambiente.', see: 'Ver', seeTag: 'Na conversa', seeText: 'Anexe uma imagem na conversa. Depende do modelo escolhido.',
      hear: 'Ouvir', hearOn: 'Configurado', hearOff: 'Não configurado', hearUnknown: 'Sem leitura', hearText: 'Transforma o que você fala em texto.', openVoice: 'Configurar escuta',
      voice: 'Voz', voiceHint: 'Como a Lia fala com você.', speak: 'Falar', voiceReady: 'Pronto', voiceCheck: 'Ver estado', setupVoice: 'Configurar voz',
      toolsTitle: 'Ferramentas', toolsHint: 'O que a Lia pode fazer no seu computador.', unavailable: 'Ainda não disponível',
      files: 'Arquivos', filesText: 'Ler e organizar arquivos.', computer: 'Computador', computerText: 'Usar mouse e teclado.', browser: 'Navegador', browserText: 'Abrir e pesquisar páginas.', games: 'Jogos', gamesText: 'Usar controles de jogo.',
    })

const facts = computed(() => !props.brain.model
  ? []
  : [
      { label: t.value.text, on: true },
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
    <section class="lia-panel ov-panel brain" aria-labelledby="ov-brain">
      <header class="ov-head">
        <D02Icon name="brain" class="ov-head__icon ov-head__icon--big" />
        <div class="ov-head__text">
          <h3 id="ov-brain" class="ov-title--big">{{ t.brain }}</h3>
          <p>{{ t.brainHint }}</p>
        </div>
        <button v-if="canConfigure" type="button" class="ov-button" :disabled="busy" @click="$emit('configure')">
          {{ t.configure }}<D02Icon name="chevron" />
        </button>
      </header>
      <div class="ov-card brain-card" :class="{ 'brain-card--empty': !brain.model }">
        <span class="ov-orb" aria-hidden="true"><D02Icon name="spark" /></span>
        <div class="brain-main">
          <p class="brain-line">
            <strong class="brain-model">{{ brain.model || t.none }}</strong>
            <span v-if="brain.model" class="ov-pill ov-pill--ok"><D02Icon name="check" />{{ t.selected }}</span>
          </p>
          <p class="brain-source">{{ brain.model ? brain.source : t.noneHint }}</p>
          <ul v-if="brain.model" class="ov-chips">
            <li><D02Icon name="chat" />{{ t.chat }}</li>
            <li v-if="!brain.local"><D02Icon name="wrench" />{{ t.tools }}</li>
          </ul>
        </div>
        <ul v-if="facts.length" class="brain-facts">
          <li v-for="fact in facts" :key="fact.label" :class="{ off: !fact.on }">
            <D02Icon :name="fact.on ? 'check' : 'dash'" />{{ fact.label }}
          </li>
        </ul>
      </div>
    </section>

    <section class="lia-panel ov-panel" aria-labelledby="ov-perception">
      <header class="ov-head ov-head--inline">
        <D02Icon name="eye" class="ov-head__icon" />
        <h3 id="ov-perception">{{ t.perception }}</h3>
        <p>{{ t.perceptionHint }}</p>
      </header>
      <div class="ov-pair">
        <article class="ov-card sense">
          <D02Icon name="eye" class="sense-icon" />
          <div class="sense-text">
            <p class="sense-line"><strong>{{ t.see }}</strong><span class="ov-pill">{{ t.seeTag }}</span></p>
            <p>{{ t.seeText }}</p>
          </div>
          <svg class="sense-art sense-art--image" viewBox="0 0 120 90" aria-hidden="true">
            <path d="M8 20V8h14M98 8h14v12M112 70v12H98M22 82H8V70" />
            <rect x="24" y="20" width="72" height="52" rx="7" />
            <circle cx="45" cy="36" r="6" /><path class="solid" d="m30 66 20-19 12 12 12-17 18 24z" />
          </svg>
        </article>
        <article class="ov-card sense">
          <D02Icon name="mic" class="sense-icon" />
          <div class="sense-text">
            <p class="sense-line">
              <strong>{{ t.hear }}</strong>
              <span class="ov-pill" :class="{ 'ov-pill--ok': hearing }">{{ hearing === undefined ? t.hearUnknown : hearing ? t.hearOn : t.hearOff }}</span>
            </p>
            <p>{{ t.hearText }}</p>
            <button type="button" class="ov-link" @click="$emit('openVoice')">{{ t.openVoice }}<D02Icon name="chevron" /></button>
          </div>
          <svg class="sense-art" viewBox="0 0 120 90" aria-hidden="true">
            <path d="M6 42v6M13 36v18M20 40v10M27 26v38M34 34v22M41 14v62M48 30v30M55 6v78M62 24v42M69 36v18M76 20v50M83 33v24M90 27v36M97 40v10M104 35v20M111 42v6" />
          </svg>
        </article>
      </div>
    </section>

    <div class="ov-bottom">
      <section class="lia-panel ov-panel" aria-labelledby="ov-voice">
        <header class="ov-head ov-head--inline">
          <D02Icon name="wave" class="ov-head__icon" />
          <h3 id="ov-voice">{{ t.voice }}</h3>
          <p>{{ t.voiceHint }}</p>
        </header>
        <div class="ov-card speak-card">
          <span class="ov-orb ov-orb--small" aria-hidden="true"><D02Icon name="wave" /></span>
          <div class="speak-text">
            <p class="sense-line">
              <strong>{{ t.speak }}</strong>
              <span class="ov-pill ov-pill--soft">{{ voice?.ready ? t.voiceReady : t.voiceCheck }}</span>
            </p>
            <p v-if="voice">{{ voice.label }}</p>
            <button type="button" class="ov-button ov-button--small" @click="$emit('openVoice')">{{ t.setupVoice }}<D02Icon name="chevron" /></button>
          </div>
          <svg class="speak-art" viewBox="0 0 140 90" preserveAspectRatio="none" aria-hidden="true">
            <path v-for="line in 9" :key="line" :d="`M0 ${72 - line * 2} C 40 ${70 - line * 7}, 80 ${20 + line * 8}, 140 ${8 + line * 4}`" />
          </svg>
        </div>
      </section>

      <section class="lia-panel ov-panel" aria-labelledby="ov-tools">
        <header class="ov-head ov-head--inline">
          <D02Icon name="wrench" class="ov-head__icon" />
          <h3 id="ov-tools">{{ t.toolsTitle }}</h3>
          <p>{{ t.toolsHint }}</p>
        </header>
        <ul class="tool-grid">
          <li v-for="tool in tools" :key="tool.icon" class="ov-card tool">
            <span class="tool-top"><D02Icon :name="tool.icon" /><span class="tool-switch" aria-hidden="true" /></span>
            <strong>{{ tool.name }}</strong>
            <p>{{ tool.text }}</p>
            <small>{{ t.unavailable }}</small>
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
.lia-panel.ov-panel { background: var(--d02-panel); border: 1px solid var(--d02-edge); border-radius: 14px; padding: 14px 16px; min-width: 0; box-shadow: inset 0 1px 0 #ffffff08, 0 14px 34px #05020899; }
.ov-card { background: var(--d02-card); border: 1px solid var(--d02-edge); border-radius: 11px; }
.ov-head { display: flex; align-items: center; gap: 14px; min-width: 0; }
.ov-head h3 { font-size: 16px; font-weight: 700; letter-spacing: -.01em; }
.ov-head p { color: var(--d02-muted); font-size: 12.5px; line-height: 1.4; }
.ov-head__icon { color: var(--d02-pink); inline-size: 27px; block-size: 27px; filter: drop-shadow(0 0 7px #ff2fa099); }
.ov-head__icon--big { inline-size: 42px; block-size: 42px; align-self: flex-start; }
.ov-head__text { flex: 1; min-width: 0; }
.ov-head .ov-title--big { font-size: 19px; }
.ov-head--inline { margin-block-end: 10px; flex-wrap: wrap; column-gap: 12px; row-gap: 2px; }

.ov-button { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 14px 0 18px; font: inherit; font-size: 13px; color: var(--d02-text); background: #ff2fa012; border: 1px solid var(--d02-edge-strong); border-radius: 9px; cursor: pointer; white-space: nowrap; }
.ov-button .d02-icon, .ov-link .d02-icon { inline-size: 14px; block-size: 14px; }
.ov-button:hover:not(:disabled) { background: #ff2fa026; box-shadow: var(--d02-glow); }
.ov-button--small { min-height: 30px; font-size: 12px; margin-block-start: 6px; }
.ov-link { display: inline-flex; align-items: center; gap: 4px; justify-self: start; min-height: 24px; padding: 0; font: inherit; font-size: 12px; color: var(--d02-pink-soft); background: none; border: 0; cursor: pointer; }
.ov-button:focus-visible, .ov-link:focus-visible { outline: 2px solid var(--d02-pink-soft); outline-offset: 3px; }

.brain-card { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 18px; margin-block-start: 12px; padding: 14px 16px; }
.brain-card--empty { grid-template-columns: auto minmax(0, 1fr); }
.ov-orb { display: grid; place-items: center; inline-size: 96px; block-size: 96px; border-radius: 16px; border: 1px solid var(--d02-edge-strong); background: radial-gradient(circle at 50% 45%, #5a1f68cc, #22102fcc 70%); box-shadow: var(--d02-glow), inset 0 0 22px #b44dff33; color: #e9c8ff; }
.ov-orb .d02-icon { inline-size: 48px; block-size: 48px; filter: drop-shadow(0 0 10px #c76bffcc); }
.ov-orb--small { inline-size: 70px; block-size: 70px; border-radius: 12px; color: var(--d02-pink); flex: 0 0 auto; }
.ov-orb--small .d02-icon { inline-size: 36px; block-size: 36px; }
.brain-main { display: grid; gap: 7px; min-width: 0; }
.brain-line, .sense-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.brain-model { font-size: clamp(18px, 2.8cqi, 22px); font-weight: 700; overflow-wrap: anywhere; letter-spacing: -.02em; }
.brain-source { color: var(--d02-muted); font-size: 12.5px; }
.ov-pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 99px; font-size: 11.5px; color: var(--d02-muted); background: #ffffff0a; border: 1px solid #ffffff1a; }
.ov-pill .d02-icon { inline-size: 13px; block-size: 13px; }
.ov-pill--ok { color: var(--d02-ok); background: var(--d02-ok-bg); border-color: #2fe6a040; }
.ov-pill--soft { color: var(--d02-pink-soft); background: #ff2fa01f; border-color: #ff2fa033; }
.ov-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.ov-chips li { display: flex; align-items: center; gap: 6px; padding: 5px 10px; font-size: 12px; border: 1px solid var(--d02-edge-strong); border-radius: 8px; background: #ff2fa00d; }
.ov-chips .d02-icon { inline-size: 15px; block-size: 15px; color: var(--d02-pink); }
.ov .brain-facts { display: grid; gap: 6px; padding-inline-start: 18px; border-inline-start: 1px solid var(--d02-edge); font-size: 12px; max-inline-size: 190px; }
.brain-facts li { display: flex; align-items: center; gap: 8px; line-height: 1.25; }
.brain-facts .d02-icon { inline-size: 15px; block-size: 15px; color: var(--d02-ok); }
.brain-facts .off, .brain-facts .off .d02-icon { color: var(--d02-muted); }

.ov-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.sense { position: relative; display: flex; gap: 14px; padding: 14px; min-height: 112px; overflow: hidden; }
.sense-icon { inline-size: 36px; block-size: 36px; color: var(--d02-pink); filter: drop-shadow(0 0 8px #ff2fa0aa); }
.sense-text { position: relative; z-index: 1; display: grid; gap: 6px; align-content: start; min-width: 0; max-inline-size: 64%; font-size: 12px; line-height: 1.4; color: var(--d02-muted); }
.sense-text strong, .speak-text strong { color: var(--d02-text); font-size: 14px; }
.sense-art { position: absolute; inset-inline-end: 8px; inset-block-start: 50%; translate: 0 -50%; inline-size: 26%; max-inline-size: 112px; fill: none; stroke: var(--d02-pink); stroke-width: 2.4; stroke-linecap: round; filter: drop-shadow(0 0 7px #ff2fa0cc); opacity: .85; }
.sense-art--image rect { fill: #ff2fa026; }
.sense-art--image circle, .sense-art--image .solid { fill: var(--d02-pink); stroke: none; }

.ov-bottom { display: grid; grid-template-columns: minmax(0, 10fr) minmax(0, 13fr); gap: 12px; }
.ov-bottom > section { display: flex; flex-direction: column; }
.speak-card { position: relative; flex: 1; display: flex; gap: 14px; align-items: center; padding: 12px; overflow: hidden; }
.speak-text { position: relative; z-index: 1; display: grid; justify-items: start; gap: 4px; min-width: 0; font-size: 12px; color: var(--d02-muted); }
.speak-art { position: absolute; inset: 0 0 auto auto; inline-size: 45%; block-size: 100%; fill: none; stroke: var(--d02-pink); stroke-width: .7; opacity: .4; }
.ov .tool-grid { flex: 1; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.tool { display: flex; flex-direction: column; gap: 5px; padding: 10px 8px; min-width: 0; }
.tool-top { display: flex; justify-content: space-between; align-items: center; }
.tool-top .d02-icon { color: var(--d02-pink); inline-size: 25px; block-size: 25px; filter: drop-shadow(0 0 6px #ff2fa099); }
.tool-switch { position: relative; inline-size: 30px; block-size: 17px; border-radius: 99px; background: #ffffff14; border: 1px solid #ffffff1f; }
.tool-switch::after { content: ''; position: absolute; inset: 2px auto 2px 2px; inline-size: 11px; border-radius: 50%; background: #8d7a9c; }
.tool strong { font-size: 12px; }
.tool p { font-size: 11px; line-height: 1.35; color: var(--d02-muted); }
.tool small { margin-block-start: auto; font-size: 10.5px; line-height: 1.3; color: var(--d02-pink-soft); }

@container (max-width: 660px) {
  .ov-bottom { grid-template-columns: minmax(0, 1fr); }
  .brain-card { grid-template-columns: auto minmax(0, 1fr); }
  .ov .brain-facts { grid-column: 1 / -1; grid-template-columns: repeat(2, minmax(0, 1fr)); max-inline-size: none; border: 0; padding: 0; }
  .ov-orb { inline-size: 72px; block-size: 72px; }
  .ov-orb--small { inline-size: 60px; block-size: 60px; }
}
@container (max-width: 520px) {
  .ov-pair { grid-template-columns: minmax(0, 1fr); }
  .ov .tool-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (forced-colors: active) {
  .ov-card, .ov-orb, .ov-pill { border: 1px solid CanvasText; }
  .sense-art, .speak-art { display: none; }
}
</style>
