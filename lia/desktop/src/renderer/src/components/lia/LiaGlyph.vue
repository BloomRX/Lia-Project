<script setup lang="ts">
defineProps<{ name: string }>()
</script>

<template>
  <svg class="lia-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path v-if="name === 'home'" d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" />
    <path v-else-if="name === 'ai'" d="M12 6a3 3 0 0 0-5.8-1.1 4 4 0 0 0-2.3 6.7 4 4 0 0 0 2.4 6.4A3 3 0 0 0 12 19V6Zm0 0a3 3 0 0 1 5.8-1.1 4 4 0 0 1 2.3 6.7 4 4 0 0 1-2.4 6.4A3 3 0 0 1 12 19M6.2 4.9c0 2 1 3 2 3M17.8 4.9c0 2-1 3-2 3M3.9 11.6a3 3 0 0 1 3.9-.2m12.3.2a3 3 0 0 0-3.9-.2" />
    <path v-else-if="name === 'voice'" d="M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4" />
    <path v-else-if="name === 'diagnostics'" d="M4 4h16v16H4zM7 14h2l2-5 2 7 2-4h2" />
    <path v-else-if="name === 'chat'" d="M20.5 11.3a8.5 7.3 0 0 1-8.5 7.3H9l-4 2v-4a7 7 0 0 1-2-5.3A8.5 7.3 0 0 1 11.8 4c4.7 0 8.7 3.2 8.7 7.3Z" />
    <path v-else-if="name === 'settings'" d="M4 6h16M4 12h16M4 18h16M9 4v4m6 2v4m-6 2v4" />
    <path v-else d="M12 20 4 12a4.4 4.4 0 1 1 8-4 4.4 4.4 0 1 1 8 4z" />
  </svg>
</template>

<style scoped>
.lia-glyph { inline-size: 22px; block-size: 22px; flex: 0 0 auto; }
</style>
