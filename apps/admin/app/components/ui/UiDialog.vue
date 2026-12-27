<script setup lang="ts">
import UiIcon from './UiIcon.vue';
import { nextTick, onMounted, useId, useTemplateRef, watch } from 'vue';

/**
 * A modal dialog on the native element: it traps focus, Escape asks to close, and the page behind stays still. The parent owns `open`. When the browser closes the dialog by itself
 * (a repeated Escape, a form with method=dialog) the native `close` event asks the parent to close it too, so that it can be opened again; a parent that keeps it open gets it back.
 * A `sheet` is a list to go through rather than a question: its head and its foot stay in sight while its content scrolls, and on a phone it comes from the bottom of the screen, as wide as it.
 * `done` is for one that says something went well: the green check goes before its title.
 */
const props = withDefaults(defineProps<{ open: boolean; title: string; sheet?: boolean; done?: boolean }>(), { sheet: false, done: false });
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');

function sync(): void {
  const element = dialog.value;
  if (element === null) return;
  if (props.open && !element.open) element.showModal();
  else if (!props.open && element.open) element.close();
}

onMounted(sync);
watch(() => props.open, sync);

/** A browser delivers `close` a frame after the close. The dialog may be open again by then, and that one nobody closed. */
async function closed(): Promise<void> {
  if (!props.open || dialog.value?.open !== false) return;
  emit('close');
  await nextTick();
  sync();
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    :class="{ 'dialog--sheet': sheet }"
    :aria-labelledby="`${id}-title`"
    @cancel.prevent="emit('close')"
    @close="closed"
  >
    <div class="dialog__head">
      <h2 :id="`${id}-title`">
        <UiIcon
          v-if="done"
          name="check"
          class="dialog__done"
        />{{ title }}
      </h2>
      <button
        class="dialog__close"
        type="button"
        data-part="close"
        :aria-label="t('common.close')"
        @click="emit('close')"
      >
        <UiIcon name="x" />
      </button>
    </div>
    <div class="dialog__body">
      <slot />
    </div>
    <div class="dialog__foot">
      <slot name="footer" />
    </div>
  </dialog>
</template>

<style scoped>
.dialog {
  width: min(32rem, calc(100vw - 2rem));
  padding: 0;
  color: var(--color-ink);
  --color-surface: var(--color-surface-pop); /* what lies on this layer takes its surface too */
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

/* `::backdrop` does not inherit custom properties in older engines, where the token would be undefined: the fallback is made of a system color, no literal, and still dims the page. */
.dialog::backdrop {
  background: var(--color-scrim, color-mix(in srgb, CanvasText 50%, transparent));
}

.dialog__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-4);
  border-bottom: 1px solid var(--color-line);
}

.dialog__done {
  margin-inline-end: var(--space-2);
  vertical-align: -0.15em;
  color: var(--color-success-line);
}

.dialog__close {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.dialog__body {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-4);
}

.dialog__foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4) var(--space-4);
}

.dialog--sheet[open] {
  display: flex;
  flex-direction: column;
  max-height: min(44rem, calc(100dvh - 2rem));
  overflow: hidden;
}

.dialog--sheet .dialog__head,
.dialog--sheet .dialog__foot {
  flex: none;
}

.dialog--sheet .dialog__body {
  flex: 1 1 auto;
  align-content: start;
  min-height: 0;
  padding-block: 0;
  overflow-y: auto;
}

@media (max-width: 47.99rem) {
  .dialog--sheet {
    width: 100%;
    max-width: none;
    margin-block: auto 0;
    border-width: 1px 0 0;
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }

  .dialog--sheet[open] {
    max-height: calc(100dvh - 4rem);
  }
}
</style>
