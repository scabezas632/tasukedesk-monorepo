<script setup lang="ts">
/** One figure, large (ADR-0192 §1): it opens the tickets it comes from. «—» with «Sin datos» when nothing was measured, which is not a zero. */
defineProps<{ text: string; detail: string; opens: boolean; label: string }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <div class="report-figure">
    <button
      v-if="opens"
      type="button"
      class="report-figure__value report-figure__value--opens"
      data-part="report-mark"
      :aria-label="label"
      @click="emit('open')"
    >
      {{ text }}
    </button>
    <p
      v-else
      class="report-figure__value"
    >
      {{ text }}
    </p>
    <p
      v-if="detail"
      class="report-figure__detail"
    >
      {{ detail }}
    </p>
  </div>
</template>

<style scoped>
.report-figure {
  display: grid;
  justify-items: start;
}

.report-figure__value {
  margin: 0;
  padding: 0;
  font: inherit;
  font-size: 2.5rem;
  font-weight: 600;
  line-height: 1.3; /* as tall as its digits: with less, the card would scroll by them */
  font-variant-numeric: proportional-nums;
  color: var(--color-ink);
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
}

.report-figure__value--opens {
  cursor: pointer;
}

.report-figure__value--opens:hover {
  color: var(--color-action-text);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.18em;
}

.report-figure__detail {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
