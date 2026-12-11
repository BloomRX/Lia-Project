<script setup lang="ts">
import portrait from '../../../../../../assets/character/LiaHeroImage.png'
import LiaGlyph from '../lia/LiaGlyph.vue'

defineProps<{
  icon: string
  title: string
  subtitle: string
  titleId: string
  showPortrait?: boolean
}>()
</script>

<template>
  <header class="editorial-heading">
    <div class="editorial-heading__copy">
      <LiaGlyph :name="icon" class="editorial-heading__icon" />
      <div>
        <h2 :id="titleId">{{ title }}</h2>
        <p>{{ subtitle }}</p>
      </div>
    </div>
    <slot />
    <span v-if="showPortrait" class="editorial-heading__portrait" aria-hidden="true">
      <img :src="portrait" alt="">
    </span>
  </header>
</template>
