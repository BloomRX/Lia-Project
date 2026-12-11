<script setup lang="ts">
/** Faixa inferior do Início (concept 01): só o que a conversa já faz. */
import { computed } from 'vue'

import ConceptIcon from './ConceptIcon.vue'

const props = defineProps<{ english: boolean }>()

const t = computed(() => props.english
  ? {
      cards: [
        { icon: 'chat', title: 'Talk naturally', text: 'Ask for help, clear up a doubt or just chat.' },
        { icon: 'eye', title: 'Show an image', text: 'Attach it in the conversation. It depends on the model.' },
        { icon: 'mic', title: 'Use your voice', text: 'Speak and listen once voice is set up.' },
        { icon: 'heart', title: 'Made with care', text: 'A companion that stays on your desktop.' },
      ],
      quote: 'Technology can be company too.',
    }
  : {
      cards: [
        { icon: 'chat', title: 'Converse naturalmente', text: 'Peça ajuda, tire dúvidas ou só coloque o papo em dia.' },
        { icon: 'eye', title: 'Mostre uma imagem', text: 'Anexe na conversa. Depende do modelo escolhido.' },
        { icon: 'mic', title: 'Use a sua voz', text: 'Fale e ouça depois de configurar a voz.' },
        { icon: 'heart', title: 'Feita com carinho', text: 'Uma companhia que fica no seu computador.' },
      ],
      quote: 'Tecnologia também pode ser companhia.',
    })
</script>

<template>
  <div class="home-highlights">
    <ul>
      <li v-for="card in t.cards" :key="card.icon" class="lc-card">
        <ConceptIcon :name="card.icon" />
        <div><strong>{{ card.title }}</strong><p>{{ card.text }}</p></div>
      </li>
    </ul>
    <p class="lc-card home-quote">
      <q>{{ t.quote }}</q><span aria-hidden="true">♥ Lia</span>
    </p>
  </div>
</template>

<style scoped>
.home-highlights { display: grid; gap: var(--lia-space-2); min-width: 0; }
ul { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--lia-space-3); margin: 0; padding: 0; list-style: none; }
li { display: flex; gap: var(--lia-space-3); padding: var(--lia-space-3); min-width: 0; }
li .concept-icon { inline-size: 30px; block-size: 30px; color: var(--lc-pink); filter: drop-shadow(0 0 8px var(--lc-edge-strong)); }
li strong { font-size: var(--lia-text-md); }
li p { margin: var(--lia-space-1) 0 0; font-size: var(--lia-text-xs); line-height: 1.45; color: var(--lc-muted); }
.home-quote { display: flex; align-items: center; justify-content: space-between; gap: var(--lia-space-3); margin: 0; padding: var(--lia-space-3) var(--lia-space-5); border-inline-start: 4px solid var(--lc-pink); font-style: italic; color: var(--lc-pink-soft); }
.home-quote span { font-style: normal; font-size: var(--lia-text-sm); }
@media (max-width: 1099px) { ul { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
