<script setup lang="ts">
import { nextTick } from 'vue';

/**
 * The box that marks a ticket for a bulk action (ADR-0084 §7), in a row of the inbox table or on a card of the board: named for assistive technology with the ticket's number. A
 * press asks for the mark (`toggle`), with `range` when Shift was held (the range from the last ticket pressed). The box shows `checked` and nothing else: when the selection does
 * not take the mark (the cap of 100), it goes back. `disabled` while a bulk action applies, still named. Whoever shows it lifts it above the link that covers the row or the card, so a press marks the ticket and never opens it.
 */
const props = withDefaults(defineProps<{ number: string; checked: boolean; disabled?: boolean }>(), { disabled: false });
const emit = defineEmits<{ toggle: [range: boolean] }>();
const { t } = useI18n();

function onClick(event: MouseEvent): void {
  const box = event.currentTarget as HTMLInputElement;
  emit('toggle', event.shiftKey);
  void nextTick(() => {
    box.checked = props.checked;
  });
}
</script>

<template>
  <input
    type="checkbox"
    class="ticket-check"
    data-part="select"
    :checked="checked"
    :disabled="disabled || undefined"
    :aria-label="t('inbox.selection.check', { number })"
    @click="onClick"
  >
</template>

<style scoped>
.ticket-check {
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
  accent-color: var(--color-action);
  cursor: pointer;
}
</style>
