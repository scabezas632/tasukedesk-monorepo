<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import type { CannedResponseAttachment, ContactAddressBounce, RenderedCannedResponse } from '@tasuke/sdk';
import { useQuickReplyDraft } from '../../composables/useQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import UiButton from '../ui/UiButton.vue';
import { MAX_OUTBOUND_MESSAGE_BYTES } from '../../utils/attachments';
import AttachmentPicker from './AttachmentPicker.vue';
import AddressBounceNotice from './AddressBounceNotice.vue';

/**
 * Where a reply to the customer is written (ADR-0008). It is drawn like a public message, never like the amber internal note, and says next to the field that the customer
 * will read it and that it can be undone for a few seconds. The parent empties it with `clear()` once the reply was scheduled, and puts an undone reply back with `restore()`.
 */
/**
 * `locked`: the ticket's mailbox is READ_ONLY (decision of 2026-10-12): the composer stays visible, disabled, and says why. `offerAwaitMark`: the ticket has open escalations, so the
 * composer offers «Esperar respuesta del cliente» (ADR-0058 §3): the customer's SLA clock pauses from the delivery of the marked reply until the customer writes again.
 * `addressBounce`: an earlier e-mail to the contact bounced (ADR-0061 §8): the composer says so, and sending stays as it is.
 */
const props = defineProps<{ busy: boolean; ticketId: string; locked?: boolean; offerAwaitMark?: boolean; addressBounce?: ContactAddressBounce }>();
/** The text, the files that go with it (ADR-0049: with a file, the text may be empty) and whether the reply waits for the customer (never without the offer). */
const emit = defineEmits<{ submit: [body: string, attachmentIds: string[], awaitCustomerReply: boolean] }>();
const { t } = useI18n();

const id = useId();
const body = ref('');
const field = useTemplateRef<HTMLTextAreaElement>('field');
const picker = useTemplateRef<{ clear: () => void; seed: (copies: readonly CannedResponseAttachment[]) => void }>('picker');
const quickReplies = useTemplateRef<QuickReplyPickerHandle>('quickReplies');
const files = ref<{ ids: string[]; uploading: boolean }>({ ids: [], uploading: false });
/** The quick replies of a reply to the customer (ADR-0080 §6): only those the API offers for this composer, never an INTERNAL_ONLY one. */
const quickTarget = computed(() => ({ composer: 'CUSTOMER_REPLY' as const, ticketId: props.ticketId }));
const quickListId = `${id}-quick-replies`;
const { mode: quickMode, query: quickQuery, skipped, highlighted, track, toggle, close, onKey: quickKey, insert, reset } = useQuickReplyDraft(body, field, quickReplies);
/** A chosen reply: its text at the caret, and the pending copies of its files among the draft's. */
function onInsert(rendered: RenderedCannedResponse): void {
  insert(rendered);
  picker.value?.seed(rendered.attachments);
}
/** The mark of this reply; each reply starts without it. */
const awaitMark = ref(false);
/** Nothing to send: no text and no file, or a file still on its way. */
const blank = computed(() => (body.value.trim() === '' && files.value.ids.length === 0) || files.value.uploading);

/** As in the note composer: set from the moment a reply is sent until the attempt is over or the text changes, so two Ctrl+Enter never send it twice. */
const sent = ref(false);
watch(() => props.busy, (busy) => {
  if (!busy) sent.value = false;
});
// A change of the mark is a new attempt too: after a refusal of the mark (REPLY_MARK_NOT_APPLICABLE) the agent unchecks it and sends the same text again.
watch([body, files, awaitMark], () => (sent.value = false));

function send(): void {
  if (blank.value || props.busy || sent.value || props.locked === true) return;
  sent.value = true;
  emit('submit', body.value.trim(), [...files.value.ids], props.offerAwaitMark === true && awaitMark.value);
}

function onKey(event: KeyboardEvent): void {
  if (quickKey(event)) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
  }
}

defineExpose({
  clear: (): void => {
    body.value = '';
    sent.value = false;
    awaitMark.value = false;
    picker.value?.clear();
    reset();
  },
  /** An undone reply comes back here, to be edited and sent again. */
  restore: (text: string): void => {
    body.value = text;
    sent.value = false;
    field.value?.focus();
  },
  /** The parent opened the composer: the agent writes at once. */
  focus: (): void => field.value?.focus(),
});
</script>

<template>
  <form
    class="reply"
    data-part="reply-composer"
    @submit.prevent="send"
  >
    <label
      class="reply__label"
      :for="id"
    >{{ t('tickets.replyComposer.heading') }}</label>
    <AddressBounceNotice
      v-if="addressBounce"
      :bounce="addressBounce"
    />
    <textarea
      :id="id"
      ref="field"
      v-model="body"
      class="reply__field"
      rows="4"
      maxlength="20000"
      :disabled="locked"
      :aria-describedby="`${id}-hint`"
      aria-autocomplete="list"
      :aria-controls="quickMode === 'shortcut' ? quickListId : undefined"
      :aria-activedescendant="quickMode === 'shortcut' ? highlighted : undefined"
      @keydown="onKey"
      @input="track"
      @click="track"
      @keyup="track"
    />
    <div class="reply__tools">
      <UiButton
        variant="quiet"
        data-part="open-quick-replies"
        :aria-expanded="quickMode === 'menu' ? 'true' : 'false'"
        :disabled="busy || locked"
        @click="toggle"
      >
        {{ t('tickets.quickReplies.open') }}
      </UiButton>
      <span class="reply__hint">{{ t('tickets.quickReplies.openHint') }}</span>
    </div>
    <QuickReplyPicker
      v-if="quickMode !== undefined && !locked"
      ref="quickReplies"
      :target="quickTarget"
      :query="quickQuery"
      :list-id="quickListId"
      @insert="onInsert"
      @close="close"
      @highlight="highlighted = $event"
    />
    <QuickReplySkipped
      :items="skipped"
      @dismiss="skipped = []"
    />
    <AttachmentPicker
      ref="picker"
      :ticket-id="ticketId"
      :disabled="busy || locked"
      :max-total-bytes="MAX_OUTBOUND_MESSAGE_BYTES"
      @change="files = $event"
    />
    <div
      v-if="offerAwaitMark"
      class="reply__mark"
      data-part="await-customer-reply"
    >
      <input
        :id="`${id}-await`"
        v-model="awaitMark"
        type="checkbox"
        :disabled="locked"
        :aria-describedby="`${id}-await-hint`"
      >
      <label :for="`${id}-await`">{{ t('tickets.replyComposer.awaitCustomerReply') }}</label>
      <p
        :id="`${id}-await-hint`"
        class="reply__hint reply__mark-hint"
      >
        {{ t('tickets.replyComposer.awaitCustomerReplyHint') }}
      </p>
    </div>
    <div class="reply__foot">
      <p
        :id="`${id}-hint`"
        class="reply__hint"
      >
        {{ locked ? t('tickets.replyComposer.locked') : t('tickets.replyComposer.hint') }}
      </p>
      <UiButton
        type="submit"
        data-part="send-reply"
        :busy="busy"
        :disabled="blank || locked"
      >
        {{ t('tickets.replyComposer.submit') }}
      </UiButton>
    </div>
  </form>
</template>

<style scoped>
/* A public message in the making: the white card of a reply, set in like the replies of the thread. */
.reply {
  display: grid;
  gap: var(--space-2);
  margin-inline-start: var(--space-5);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.reply__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

.reply__field {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  resize: vertical;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.reply__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.reply__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.reply__mark {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-2);
  min-height: var(--tap);
  font-size: var(--text-sm);
}

.reply__mark-hint {
  flex: 1 1 100%;
  padding-inline-start: var(--space-5);
}

.reply__hint {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
