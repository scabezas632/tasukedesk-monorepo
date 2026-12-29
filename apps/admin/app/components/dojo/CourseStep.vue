<script setup lang="ts">
/** One step of a course being built: its circle at the left, joined to the next one by a line, and beside it what it is. Without a `mark` the line only passes by. `last` ends the line. */
withDefaults(defineProps<{ as?: 'li' | 'div'; last?: boolean }>(), { as: 'div' });
</script>

<template>
  <component
    :is="as"
    class="course-step"
    :class="{ 'course-step--last': last }"
  >
    <div class="course-step__rail">
      <span
        v-if="$slots.mark"
        class="course-step__mark"
        aria-hidden="true"
      >
        <slot name="mark" />
      </span>
    </div>
    <div class="course-step__body">
      <slot />
    </div>
  </component>
</template>

<style scoped>
.course-step {
  display: grid;
  grid-template-columns: 2rem minmax(0, 1fr);
  gap: var(--space-4);
}

.course-step__rail {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.course-step__rail::after {
  content: '';
  flex: 1;
  border-inline-start: 2px solid var(--color-line-strong);
  opacity: 0.45;
}

.course-step--last > .course-step__rail::after {
  content: none;
}

.course-step__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2rem;
  height: 2rem;
  font-size: var(--text-xs);
  font-weight: 700;
  background: var(--color-surface);
  border: 1.5px solid var(--color-line-strong);
  border-radius: 50%;
}

.course-step__body {
  min-width: 0;
  padding-block-end: var(--space-2);
}

/* The card of a step. */
.course-step__body :deep(.course-step__card) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-height: 3.5rem;
  padding: var(--space-1) var(--space-2) var(--space-1) var(--space-4);
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

@media (max-width: 47.99rem) {
  .course-step {
    gap: var(--space-2);
  }
}
</style>
