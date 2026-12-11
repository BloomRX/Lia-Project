<script setup lang="ts">
/** Iconografia própria da Lia, desenhada a partir dos concepts originais: traço cheio e magenta. */
defineProps<{ name: string }>()
</script>

<template>
  <svg class="concept-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <g v-if="name === 'brain'" fill="currentColor" stroke="none">
      <path d="M11 3.5C11 2.4 10 1.6 8.8 1.7 7.6 1.9 6.7 2.8 6.7 4c-1.7 0-2.9 1.4-2.7 3-1.4.6-2.2 1.8-2 3.3.1.8.4 1.4 1 1.9-.8.7-1.1 1.7-.9 2.8.3 1.5 1.4 2.4 2.8 2.6-.1 1.8 1.2 3.2 3 3.2.4 1 1.3 1.6 2.1 1.6.7 0 1-.6 1-1.4v-4.9c-.9.1-1.6.6-2 1.3-.5 1-2 .2-1.4-.8.7-1.3 2-2.1 3.4-2.1V9.6c-.6.7-1.4 1.2-2.4 1.2-1.1 0-1.1-1.6 0-1.6 1.4 0 2.4-1 2.4-2.4z" />
      <path d="M13 3.500c0-1.100 1-1.900 2.200-1.800C16.400 1.900 17.300 2.800 17.300 4c1.700 0 2.900 1.400 2.700 3 1.400.6 2.2 1.8 2 3.300-.1.800-.4 1.400-1 1.900.8.7 1.100 1.700.9 2.800-.3 1.500-1.400 2.400-2.800 2.600.1 1.800-1.200 3.200-3 3.200-.4 1-1.300 1.600-2.100 1.600-.7 0-1-.6-1-1.400v-4.900c.9.1 1.6.6 2 1.3.5 1 2 .2 1.4-.8-.7-1.3-2-2.1-3.400-2.1V9.600c.6.7 1.400 1.2 2.4 1.2 1.100 0 1.100-1.600 0-1.600-1.400 0-2.400-1-2.4-2.4z" />
    </g>
    <g v-else-if="name === 'eye'"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" stroke-width="2.3" /><circle cx="12" cy="12" r="3.4" fill="currentColor" /></g>
    <g v-else-if="name === 'mic'"><rect x="8.5" y="2" width="7" height="12" rx="3.5" stroke-width="2.2" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8.5 22h7" /></g>
    <path v-else-if="name === 'wave'" stroke-width="2.4" d="M2 10v4M5.5 7v10M9 3v18M12.5 8v8M16 5v14M19.5 9v6M22.5 11v2" />
    <path v-else-if="name === 'wrench'" stroke-width="2.4" d="M14.5 6.5a4.2 4.2 0 0 0 5.3 5.3l-2.3.6-9 9a2.3 2.3 0 0 1-3.2-3.2l9-9 .2-2.7ZM14.5 6.5a4.2 4.2 0 0 1 4.6-3.6M3 3l5.5 5.5M3 3l3 .8.8 2.4" />
    <path v-else-if="name === 'file'" d="M6 2h9l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM14.5 2v5.5H20M9 12h7M9 16h5" />
    <g v-else-if="name === 'monitor'"><rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M9 21h6M12 17v4" /></g>
    <g v-else-if="name === 'globe'"><circle cx="12" cy="12" r="9.5" /><path d="M2.5 12h19M12 2.5c3 3 3 16 0 19M12 2.5c-3 3-3 16 0 19" /></g>
    <path v-else-if="name === 'gamepad'" fill="currentColor" stroke="none" fill-rule="evenodd" d="M7.5 6h9c3.6 0 5.5 4 5.5 9 0 2.2-1 3.5-2.5 3.5S17 17 15.5 15h-7C7 17 6 18.5 4.500 18.500S2 17.200 2 15c0-5 1.900-9 5.500-9ZM7 8.500v2H5v2h2v2h2v-2h2v-2H9v-2Zm9 1a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600Zm2.500 2.500a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600Z" />
    <path v-else-if="name === 'chat'" d="M21 11.5c0 4.1-4 7.5-9 7.5-1 0-2-.1-2.9-.4L4 21l1.3-4.2C3.9 15.4 3 13.5 3 11.5 3 7.4 7 4 12 4s9 3.4 9 7.5Z" />
    <path v-else-if="name === 'heart'" fill="currentColor" stroke="none" d="M12 21 3.600 12.600a5.200 5.200 0 0 1 7.400-7.400l1 1 1-1a5.200 5.200 0 0 1 7.400 7.400Z" />
    <path v-else-if="name === 'chevron'" d="m9 5 7 7-7 7" />
    <path v-else-if="name === 'back'" d="m15 5-7 7 7 7" />
    <g v-else-if="name === 'check'"><circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" /><path class="concept-icon__ink" d="m7 12.500 3.300 3.200L17 9" stroke-width="2.600" /></g>
    <g v-else-if="name === 'dash'"><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></g>
    <path v-else-if="name === 'home'" fill="currentColor" stroke="none" d="M12 2.500 1.500 11.200 4 12v9.500h6V15h4v6.500h6V12l2.500-.8Z" />
    <path v-else-if="name === 'diagnostics'" d="M5 3h13a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 8h7M8 12h7M8 16h4M2.500 7h3M2.500 12h3M2.500 17h3" />
    <g v-else-if="name === 'settings'"><circle cx="12" cy="12" r="3.2" /><circle cx="12" cy="12" r="7" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" /></g>
    <path v-else fill="currentColor" stroke="none" d="M12 1c.9 6.5 4.5 10.1 11 11-6.5.9-10.1 4.5-11 11-.9-6.5-4.5-10.1-11-11C7.500 11.100 11.100 7.500 12 1Z" />
  </svg>
</template>

<style scoped>
.concept-icon { inline-size: 24px; block-size: 24px; flex: 0 0 auto; }
.concept-icon__ink { stroke: var(--lc-ink-on-ok); }
</style>
