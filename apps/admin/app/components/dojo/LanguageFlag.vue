<script setup lang="ts">
import { computed } from 'vue';
import { ARTICLE_LANGUAGES } from '@tasuke/sdk';
import type { ArticleLanguage } from '@tasuke/sdk';

/** ADR-0172 §3: the flag beside the name of a language. It is of a country and not of a language, so it never goes without the name, and says nothing to assistive technology. */
const props = defineProps<{ language: ArticleLanguage }>();
const shapes = computed(() => ARTICLE_LANGUAGES.find(({ language }) => language === props.language)?.flag ?? []);
</script>

<template>
  <svg
    class="flag"
    viewBox="0 0 20 14"
    width="20"
    height="14"
    aria-hidden="true"
    focusable="false"
  >
    <rect
      v-for="(shape, at) in shapes"
      :key="at"
      v-bind="shape"
    />
  </svg>
</template>

<style scoped>
/* Its own edge: the white of a flag is lost on a white surface. */
.flag {
  flex: none;
  border-radius: 2px;
  outline: 1px solid var(--color-line);
}
</style>
