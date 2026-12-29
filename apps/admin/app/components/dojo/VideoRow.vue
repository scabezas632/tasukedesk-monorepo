<script setup lang="ts">
import { onBeforeUpdate, onUpdated, useTemplateRef } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import type { IconName } from '../ui/icons';
import UiIcon from '../ui/UiIcon.vue';

/**
 * What the video of an article has in one language, under it: its sound or its subtitles (ADR-0179 §5, §6). What it is, how it stands (the slot) and what may be done with it (`actions`).
 * `invalid`: the API does not take what there is.
 */
defineProps<{ icon: IconName; title: string; language: ArticleLanguage; invalid?: boolean }>();

const root = useTemplateRef<HTMLElement>('root');
/** What had the focus may go with what it was about: the row keeps it. */
let had = false;
onBeforeUpdate(() => (had = root.value?.contains(document.activeElement) === true));
onUpdated(() => {
  if (had && document.activeElement === document.body) root.value?.focus();
});
</script>

<template>
  <div
    ref="root"
    class="row"
    role="group"
    tabindex="-1"
    :aria-label="title"
    :data-invalid="invalid ? 'true' : undefined"
    :data-language="language"
  >
    <UiIcon
      class="row__mark"
      :name="icon"
      :size="20"
    />
    <div class="row__words">
      <strong class="row__title">{{ title }}</strong>
      <slot />
    </div>
    <div class="row__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-3) var(--space-4);
  border-block-start: 1px solid var(--color-line);
}

.row:focus:not(:focus-visible) {
  outline: none;
}

.row :slotted(p) {
  margin: 0;
}

.row :slotted([role='alert']) {
  font-weight: 600;
  color: var(--color-error-line);
}

.row__mark {
  flex: none;
  color: var(--color-action-text);
}

.row__words {
  flex: 1 1 12rem;
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.row__title {
  color: var(--color-ink);
}

.row__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
</style>
