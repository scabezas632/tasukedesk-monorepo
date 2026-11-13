<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from 'vue';
import UiButton from '../ui/UiButton.vue';

/**
 * «Mensaje a <producto> · el cliente no lo ve» (ADR-0110 §5): what the interlocutor writes to the other product, in the tab of its request and apart from the ticket's own reply and
 * note composers (golden rule 1: it is a message of the requester in the dependent ticket, never a reply to the customer). The frame of the composer editor: the text on top and a
 * 44 px bar with the send at its end; the shortcut and why this agent answers (they have `originNumber` assigned) under it. `send` performs it and says whether it went through:
 * the text clears then, and stays when it was refused (the parent says why). The draft lives here, so a tab kept mounted keeps it. Ctrl+Enter or Cmd+Enter sends.
 */
const props = withDefaults(defineProps<{ productName: string; originNumber: string; send: (body: string) => Promise<boolean>; busy?: boolean }>(), { busy: false });
const { t } = useI18n();
const id = useId();

const text = ref('');
const sending = ref(false);
const ready = computed(() => text.value.trim() !== '' && !props.busy && !sending.value);
const field = useTemplateRef<HTMLTextAreaElement>('field');

async function submit(): Promise<void> {
  if (!ready.value) return;
  sending.value = true;
  try {
    if (await props.send(text.value.trim())) {
      text.value = '';
      field.value?.focus();
    }
  } catch {
    // A send that failed outright did not go through: the text stays to try again.
  } finally {
    sending.value = false;
  }
}
function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  void submit();
}
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <form
    class="request-composer"
    data-part="internal-request-composer"
    :aria-labelledby="`${id}-label`"
    @submit.prevent="submit"
  >
    <label
      :id="`${id}-label`"
      class="request-composer__label"
      :for="`${id}-text`"
    >{{ t('internalRequests.composer.label', { product: productName }) }}</label>
    <div class="request-composer__frame">
      <textarea
        :id="`${id}-text`"
        ref="field"
        v-model="text"
        class="request-composer__text"
        data-part="internal-request-text"
        rows="3"
        maxlength="20000"
        :aria-describedby="`${id}-hint`"
        @keydown="onKey"
      />
      <div class="request-composer__bar">
        <UiButton
          type="submit"
          variant="action"
          data-part="internal-request-send"
          :busy="busy || sending"
          :disabled="text.trim() === ''"
        >
          {{ t('internalRequests.composer.send', { product: productName }) }}
        </UiButton>
      </div>
    </div>
    <p
      :id="`${id}-hint`"
      class="request-composer__hint"
    >
      <span>{{ t('escalations.composer.shortcut') }}</span>
      <span data-part="internal-request-you">{{ t('internalRequests.composer.you', { number: originNumber }) }}</span>
    </p>
  </form>
</template>

<style scoped>
.request-composer {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.request-composer__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

/* The composer editor's frame: the frame, not the field, wears the control edge, so the bar reads as part of what is written. */
.request-composer__frame {
  display: grid;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.request-composer__frame:focus-within {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}

.request-composer__text {
  min-block-size: 5.5rem;
  padding: var(--space-3);
  font: inherit;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md) var(--radius-md) 0 0;
  resize: vertical;
}

.request-composer__text:focus {
  outline: none;
}

/* One 44 px row behind a 1 px line, the send at its end. */
.request-composer__bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-block-size: var(--tap);
  border-block-start: 1px solid var(--color-line);
}

.request-composer__hint {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 var(--space-3);
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
