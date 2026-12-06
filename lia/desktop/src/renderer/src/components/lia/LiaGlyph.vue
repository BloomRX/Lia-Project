<script setup lang="ts">
import ConceptIcon from '../concept/ConceptIcon.vue'

defineProps<{ name: string }>()
// Nomes de destino do Launcher -> desenho da biblioteca dos concepts.
const concept: Record<string, string> = { home: 'home', ai: 'brain', voice: 'wave', diagnostics: 'diagnostics', settings: 'settings', config: 'settings', chat: 'chat' }
</script>

<template>
  <ConceptIcon v-if="concept[name]" :name="concept[name]" class="lia-glyph" />
  <svg v-else class="lia-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 20 4 12a4.4 4.4 0 1 1 8-4 4.4 4.4 0 1 1 8 4z" />
  </svg>
</template>

<style scoped>
.lia-glyph { inline-size: 22px; block-size: 22px; flex: 0 0 auto; }
</style>
