<script setup lang="ts">
import { nextTick, useTemplateRef } from 'vue';

/**
 * The box that marks a ticket for a bulk action (ADR-0084 §7), in a row of the inbox table or on a card of the board: named for assistive technology with the ticket's number. A
 * press asks for the mark (`toggle`), with `range` when Shift was held (the range from the last ticket pressed). The box shows `checked` and nothing else: when the selection does
 * not take the mark (the cap of 100), it goes back. `disabled` while a bulk action applies, still named. Whoever shows it lifts it above the link that covers the row or the card, so a press marks the ticket and never opens it. The input
 * sits in a label, the target: at least 24 px, and whoever shows it may stretch the label's `::after` over its own cell (the rows of the inbox do).
 */
const props = withDefaults(defineProps<{ number: string; checked: boolean; disabled?: boolean }>(), { disabled: false });
const emit = defineEmits<{ toggle: [range: boolean] }>();
const { t } = useI18n();

const box = useTemplateRef<HTMLInputElement>('box');

function press(range: boolean): void {
  emit('toggle', range);
  void nextTick(() => {
    if (box.value !== null) box.value.checked = props.checked;
  });
}

/** Chromium does not pass a Shift+click on a label on to its input when it extends a text selection, so the target asks for the range itself; any other press on it reaches the box the usual way. */
function onTargetClick(event: MouseEvent): void {
  if (!event.shiftKey || event.target !== event.currentTarget) return;
  event.preventDefault();
  if (!props.disabled) press(true);
}
</script>

<template>
  <label
    class="ticket-check"
    @click="onTargetClick"
  >
    <input
      ref="box"
      type="checkbox"
      class="ticket-check__box"
      data-part="select"
      :checked="checked"
      :disabled="disabled || undefined"
      :aria-label="t('inbox.selection.check', { number })"
      @click="press(($event as MouseEvent).shiftKey)"
    >
  </label>
</template>

<style scoped>
.ticket-check {
  display: inline-grid;
  place-items: center;
  min-width: 1.5rem;
  min-height: 1.5rem;
  cursor: pointer;
  user-select: none; /* Shift+click marks a range; it does not extend a text selection */
}

.ticket-check:has(:disabled) {
  cursor: default;
}

/* Above whatever stretches the target, so a press on the box itself reaches it directly. */
.ticket-check__box {
  position: relative;
  z-index: 1;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
  accent-color: var(--color-action);
  cursor: inherit;
}
</style>
