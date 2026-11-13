<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * «Mensaje a <producto>» (ADR-0110 §5): what the interlocutor writes to the other product, inside the card of its dependency and apart from the ticket's own reply and note composers.
 * It says who receives it and that the customer of this ticket never does (golden rule 1: it is a message of the requester in the dependent ticket, never a reply to the customer).
 * `send` performs it and says whether it went through: the text clears then, and stays when it was refused (the parent says why). Ctrl+Enter or Cmd+Enter sends.
 */
const props = withDefaults(defineProps<{ productName: string; customerName: string; send: (body: string) => Promise<boolean>; busy?: boolean }>(), { busy: false });
const { t } = useI18n();

const text = ref('');
const sending = ref(false);
const ready = computed(() => text.value.trim() !== '' && !props.busy && !sending.value);
const input = useTemplateRef<{ control: HTMLInputElement | HTMLTextAreaElement | null }>('input');

async function submit(): Promise<void> {
  if (!ready.value) return;
  sending.value = true;
  try {
    if (await props.send(text.value.trim())) {
      text.value = '';
      input.value?.control?.focus();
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
</script>

<template>
  <form
    class="request-composer"
    data-part="internal-request-composer"
    :aria-label="t('internalRequests.composer.label', { product: productName })"
    @submit.prevent="submit"
  >
    <UiInput
      ref="input"
      v-model="text"
      data-part="internal-request-text"
      :label="t('internalRequests.composer.label', { product: productName })"
      :hint="t('internalRequests.composer.hint', { product: productName, customer: customerName })"
      :rows="3"
      :maxlength="20000"
      multiline
      @keydown="onKey"
    />
    <div class="request-composer__foot">
      <span class="request-composer__shortcut">{{ t('escalations.composer.shortcut') }}</span>
      <UiButton
        type="submit"
        variant="secondary"
        data-part="internal-request-send"
        :busy="busy || sending"
        :disabled="text.trim() === ''"
      >
        {{ t('internalRequests.composer.send', { product: productName }) }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
/* Apart from the ticket's composers: a sunken ground with the action's edge on its start, so it never reads as the reply to the customer or as an amber internal note. */
.request-composer {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-inline-start: 3px solid var(--color-action-text);
  border-radius: var(--radius-md);
}

.request-composer__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2) var(--space-3);
}

.request-composer__shortcut {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
