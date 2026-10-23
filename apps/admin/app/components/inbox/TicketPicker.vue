<script setup lang="ts">
import { nextTick, useTemplateRef } from 'vue';
import type { LayerMenuHandle } from '../../utils/context-menu';
import UiMenu from '../ui/UiMenu.vue';

/**
 * The shell of a picker of a ticket in the inbox list (the status seal and the assignee of a row or a card): a quiet button that wears what the cell shows (`trigger`) and opens, right
 * there, a menu of choices over the page (`UiMenu`'s `layer`, so no table or card clips it). The focus goes into it, the arrows, Home, End and Escape work, and it goes back to the
 * button when the menu closes; a choice goes through `choose`, given to the default slot, which closes the menu first. The button stays above the link that covers the row or the card,
 * so a press on it opens the picker, not the ticket; the right click, the long press and Shift+F10 still reach the row, which opens the ticket menu. `refit` moves the menu back inside
 * the window after its choices arrived, and puts the focus on the first one if it was not in the menu yet.
 */
defineProps<{ label: string; part: string }>();
const emit = defineEmits<{ open: [] }>();
const menu = useTemplateRef<LayerMenuHandle & { $el: HTMLElement }>('menu');

async function refit(): Promise<void> {
  await nextTick();
  await menu.value?.fit();
  const panel = menu.value?.$el.querySelector<HTMLElement>('[data-part="menu-panel"]');
  if (panel == null || panel.contains(document.activeElement)) return;
  panel.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
}
defineExpose({ refit });

const onOpenChange = (open: boolean): void => {
  if (open) emit('open');
};
</script>

<template>
  <UiMenu
    ref="menu"
    class="picker"
    variant="quiet"
    trigger-class="picker__trigger"
    panel-class="picker__panel"
    panel-role="menu"
    haspopup="menu"
    layer
    align="start"
    focus-on-open
    :part="part"
    :label="label"
    @update:open="onOpenChange"
  >
    <template #trigger>
      <slot name="trigger" />
    </template>
    <template #default="{ choose }">
      <slot :choose="choose" />
    </template>
  </UiMenu>
</template>

<style scoped>
/* Above the link that covers the row or the card; as narrow as what it wears, so the cell keeps its width. */
.picker {
  z-index: 1;
  display: inline-flex;
  min-inline-size: 0;
  max-inline-size: 100%;
  vertical-align: middle;
}

/* One line, the text at its start: what the cell showed, now pressable. The padding hangs into the cell's own, so the text stays where it was. */
.picker :deep(.picker__trigger) {
  flex-direction: row;
  justify-content: flex-start;
  min-inline-size: 0;
  max-inline-size: calc(100% + 2 * var(--space-1)); /* the picker's width and the padding that hangs out of it */
  min-block-size: 1.75rem;
  padding: 0 var(--space-1);
  margin-inline: calc(-1 * var(--space-1));
  color: inherit;
  font-weight: inherit;
  text-align: start;
}

.picker :deep(.picker__trigger .btn__label) {
  min-inline-size: 0;
}

.picker :deep(.picker__panel) {
  display: grid;
  min-inline-size: 12rem;
  max-inline-size: min(18rem, calc(100vw - 2 * var(--space-2)));
  max-block-size: min(24rem, calc(100vh - 2 * var(--space-2)));
  overflow-y: auto;
  padding-block: var(--space-1);
}

.picker :deep(.picker__item) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-block-size: 2.25rem;
  padding: var(--space-1) var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  text-align: start;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.picker :deep(.picker__item:hover:not(:disabled)),
.picker :deep(.picker__item:focus-visible) {
  background: var(--color-surface-sunken);
}

.picker :deep(.picker__item:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.picker :deep(.picker__item:disabled) {
  color: var(--color-ink-muted);
  cursor: not-allowed;
}

/* The current one: a check at the end of its line (its state is `aria-checked`, the mark is decoration). */
.picker :deep(.picker__item[aria-checked='true'])::after {
  content: '✓';
  color: var(--color-ink-muted);
}

.picker :deep(.picker__note) {
  max-inline-size: 16rem;
  padding: var(--space-1) var(--space-3);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  white-space: normal;
}

/* A finger needs the whole tap size. */
@media (pointer: coarse) {
  .picker :deep(.picker__item) {
    min-block-size: var(--tap);
  }
}
</style>
