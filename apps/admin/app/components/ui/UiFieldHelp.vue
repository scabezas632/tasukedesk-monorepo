<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import UiIcon from './UiIcon.vue';

/**
 * A toggletip: an information button beside a field's label that SAYS something more when pressed (click, tap, Enter or Space; never by hovering, WCAG 1.4.13) and goes away with Escape or a
 * press anywhere else. The button has a name of its own and names the text it controls; the text sits in a live region so a screen reader reads it when it appears. Escape is taken only
 * while it is open, and does not reach a dialog around it. The text is part of the flow of the field's head: it takes a row of its own under the label and pushes the control down, so it never covers
 * the control it explains, is never clipped by a dialog or leaves a phone's screen. `word` draws the name beside the mark, for a toggletip that stands in a bar and not beside a label; on a phone
 * the mark alone stays, with the same name.
 */
defineProps<{ label: string; text: string; word?: boolean }>();
const open = ref(false);
const id = useId();
const root = useTemplateRef<HTMLElement>('root');
const trigger = useTemplateRef<HTMLButtonElement>('trigger');

/** The head of the field that holds this component must let its row wrap while the text is open, so the text can take a row of its own. Set on the element itself, not by a global selector. */
watch(open, async (isOpen) => {
  await nextTick();
  const head = root.value?.parentElement;
  if (head) head.style.flexWrap = isOpen ? 'wrap' : '';
});

const outside = (event: Event): void => {
  if (open.value && root.value !== null && !root.value.contains(event.target as Node)) open.value = false;
};
onMounted(() => document.addEventListener('pointerdown', outside));
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside);
  if (root.value?.parentElement) root.value.parentElement.style.flexWrap = '';
});

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !open.value) return;
  event.preventDefault();
  event.stopPropagation();
  open.value = false;
  trigger.value?.focus();
}
</script>

<template>
  <span
    ref="root"
    class="help"
    @keydown="onKeydown"
  >
    <button
      ref="trigger"
      class="help__button"
      :class="{ 'help__button--word': word }"
      type="button"
      :aria-label="label"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="id"
      @click="open = !open"
    >
      <UiIcon
        name="info"
        :size="18"
      />
      <span
        v-if="word"
        class="help__word"
        data-part="help-word"
      >{{ label }}</span>
    </button>
    <span
      :id="id"
      class="help__content"
      :class="{ 'help__content--open': open }"
      role="status"
      data-part="content"
    >{{ open ? text : '' }}</span>
  </span>
</template>

<style scoped>
/* No box of its own: the button and the text become items of the head of the field, so the text can take a row under the label. */
.help {
  display: contents;
}

.help__button {
  display: inline-grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  margin-block: calc(var(--space-2) * -1);
  padding: 0;
  color: var(--color-action-text);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.help__button--word {
  display: inline-flex;
  gap: var(--space-1);
  width: auto;
  padding-inline: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  white-space: nowrap;
}

.help__button:focus-visible {
  outline: var(--focus-ring);
}

@media (max-width: 47.99rem) {
  .help__button--word {
    justify-content: center;
    width: var(--tap);
    padding-inline: 0;
  }

  .help__word {
    display: none;
  }
}

.help__button[aria-expanded='true'] {
  background: var(--color-surface-sunken);
}

/* Nothing is drawn until it is open; then the text takes the full row under the label, as wide as the field. */
.help__content {
  display: none;
}

.help__content--open {
  display: block;
  order: 1; /* after whatever else its row holds */
  flex: 1 0 100%;
  margin-block: var(--space-2) var(--space-1);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}
</style>
