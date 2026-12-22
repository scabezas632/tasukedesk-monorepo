<script setup lang="ts">
import { computed } from 'vue';

/** The face of one value of the longest scale of the survey, 1 the worst and 5 the best, drawn as the page of the API draws it (`satisfaction-survey-page.ts`). */
const props = defineProps<{ value: number }>();
const MOUTHS = ['M10.5 24Q16 14.5 21.5 24Z', 'M10.5 22.5Q16 17 21.5 22.5', 'M11 21h10', 'M10.5 19.5Q16 25 21.5 19.5', 'M10 18.5Q16 28.5 22 18.5Z'] as const;
const mouth = computed(() => MOUTHS[props.value - 1] ?? MOUTHS[2]);
</script>

<template>
  <svg
    class="face"
    viewBox="0 0 32 32"
    aria-hidden="true"
  >
    <circle
      cx="16"
      cy="16"
      r="13"
    />
    <path d="M11.5 11.5v2M20.5 11.5v2" />
    <path
      :class="{ 'face__open': mouth.endsWith('Z') }"
      :d="mouth"
    />
  </svg>
</template>

<style scoped>
.face {
  width: 2.1em;
  height: 2.1em;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}

.face__open {
  fill: currentColor;
}
</style>
