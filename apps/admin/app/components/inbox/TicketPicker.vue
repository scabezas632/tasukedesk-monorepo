<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from 'vue';
import type { LayerMenuHandle } from '../../utils/context-menu';
import UiMenu from '../ui/UiMenu.vue';

/**
 * The shell of a picker of a ticket in the inbox list (the status seal and the assignee of a row or a card): a quiet button that wears what the cell shows (`trigger`) and opens, right
 * there, a menu of choices over the page (`UiMenu`'s `layer`, so no table or card clips it). The focus goes into it, the arrows, Home, End and Escape work, and it goes back to the
 * button when the menu closes; a choice goes through `choose`, given to the default slot, which closes the menu first. The button stays above the link that covers the row or the card,
 * so a press on it opens the picker, not the ticket; the right click, the long press and Shift+F10 still reach the row, which opens the ticket menu. `ready` says whether the choices
 * are in the panel (until then it shows a note in words); it is asked only while the picker is open, so a closed one reads nothing. When they arrive in an open picker, the menu
 * moves back inside the window and the focus goes to the first one, unless the user already put it somewhere else; a picker closed before they arrived stays closed.
 */
const props = defineProps<{ label: string; part: string; ready: () => boolean }>();
const emit = defineEmits<{ open: [] }>();
const menu = useTemplateRef<LayerMenuHandle & { $el: HTMLElement }>('menu');
const open = ref(false);

/** The choices arrived in an open picker: fit it to them, and give the first one the focus if it is still on the button, on the page or on the note (the user did not move it). */
async function settle(): Promise<void> {
  await nextTick();
  if (!open.value) return;
  await menu.value?.fit();
  const root = menu.value?.$el;
  const panel = root?.querySelector<HTMLElement>('[data-part="menu-panel"]');
  if (root == null || panel == null || !open.value) return;
  const at = document.activeElement;
  const moved = at !== null && at !== document.body && (!root.contains(at) || (panel.contains(at) && at !== panel));
  if (!moved) panel.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
}
/** Only a picker that opened without its choices and now has them settles: one that opened with them already has the focus on the first (`focus-on-open`). */
watch(
  () => (open.value ? props.ready() : undefined),
  (ready, was) => {
    if (ready === true && was === false) void settle();
  },
);

const onOpenChange = (next: boolean): void => {
  open.value = next;
  if (next) emit('open');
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
