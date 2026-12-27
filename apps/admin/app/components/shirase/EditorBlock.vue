<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';
import UiIcon from '../ui/UiIcon.vue';

/**
 * One question of the editor of a bulletin, with its number. In the short version of a phone it has none: it is `BARE` (what is in it speaks for itself), a `CARD` of its own, or a card
 * that waits `FOLDED` (`v-model:open`) until its title is pressed.
 */
withDefaults(defineProps<{ number: number; title: string; look?: 'NUMBERED' | 'BARE' | 'CARD' | 'FOLDED' }>(), { look: 'NUMBERED' });
const open = defineModel<boolean>('open', { default: true });
const id = useId();
const head = useTemplateRef<HTMLElement>('head');
defineExpose({ focus: () => head.value?.focus() });
</script>

<template>
  <section
    class="block"
    :class="{ 'cfg-card': look === 'CARD' || look === 'FOLDED', 'block--bare': look === 'BARE' }"
  >
    <div class="block__head">
      <h2
        ref="head"
        class="block__title"
        :class="{ 'sr-only': look === 'BARE' }"
        tabindex="-1"
      >
        <button
          v-if="look === 'FOLDED'"
          type="button"
          class="block__toggle"
          data-part="more-options"
          :aria-expanded="open"
          :aria-controls="id"
          @click="open = !open"
        >
          {{ title }}<UiIcon :name="open ? 'chevron-up' : 'chevron-down'" />
        </button>
        <template v-else>
          <span
            v-if="look === 'NUMBERED'"
            class="block__number"
            aria-hidden="true"
          >{{ number }}</span>{{ title }}
        </template>
      </h2>
      <slot name="actions" />
    </div>
    <div
      v-show="look !== 'FOLDED' || open"
      :id="id"
      class="block__body"
      :class="{ 'block__body--numbered': look === 'NUMBERED' }"
    >
      <slot />
    </div>
  </section>
</template>

<style scoped>
.block {
  display: grid;
  gap: var(--space-3);
}

.block--bare {
  gap: 0;
}

.block__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.block__title {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  font-size: var(--text-md);
}

.cfg-card .block__title {
  font-size: var(--text-base);
}

/* The whole line of the title folds and unfolds what is under it. */
.block__title:has(.block__toggle) {
  flex: 1;
}

.block__toggle {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  min-height: var(--tap);
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.block__number {
  display: grid;
  flex: none;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  font-size: var(--text-sm);
  color: var(--color-action-ink);
  background: var(--color-action);
  border-radius: 50%;
}

.block__body {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.block__body--numbered {
  padding-inline-start: calc(1.75rem + var(--space-3));
}

@media (max-width: 47.99rem) {
  .block__body--numbered {
    padding-inline-start: 0;
  }
}
</style>
