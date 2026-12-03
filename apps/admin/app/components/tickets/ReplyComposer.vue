<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { Attachment, CannedResponseAttachment, ContactAddressBounce, MessageBodyFormat, RenderedCannedResponse, TicketParticipant } from '@tasuke/sdk';
import { useRichQuickReplyDraft } from '../../composables/useRichQuickReplyDraft';
import type { RichTextHandle } from '../../composables/useRichQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import RichTextEditor from '../editor/RichTextEditor.vue';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import UiButton from '../ui/UiButton.vue';
import { MAX_OUTBOUND_MESSAGE_BYTES, attachmentUrl } from '../../utils/attachments';
import { contentOfBody, withKnownAttachments } from '../../utils/rich-text';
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
 * The text is written in the visual editor (ADR-0087 §4) and sent as markdown of the subset; its pasted, dropped or inserted images and files are files of the reply.
 * `copies` (ADR-0127 §2): who the reply goes in copy to, as the API sent them to the owner help desk. With any, the composer says between its title and the editor who the reply goes to,
 * as a mail client does: «Para» the contact (`contactName`), «Cc» the first ones and how many more. It only informs (nobody is added or taken out here, ADR-0048 §8); the editor refers to it
 * (`aria-describedby`) so a screen reader reads it on entering the field, and it is no live region: it does not change while the agent writes.
 * `heading`: who reads the reply, when it is not a customer (decision of 2026-12-03: the requester of an internal request, ADR-0110 §5); without it, «Responder al cliente».
 */
const props = defineProps<{
  busy: boolean;
  ticketId: string;
  locked?: boolean;
  offerAwaitMark?: boolean;
  addressBounce?: ContactAddressBounce;
  contactName?: string;
  copies?: readonly TicketParticipant[];
  heading?: string;
}>();
/** The markdown, the files that go with it (ADR-0049: with a file, the text may be empty) and whether the reply waits for the customer (never without the offer). */
const emit = defineEmits<{ submit: [body: string, attachmentIds: string[], awaitCustomerReply: boolean] }>();
const { t } = useI18n();

const id = useId();
const text = ref<RichTextState>({ markdown: '', length: 0, over: false, blank: true });
const field = useTemplateRef<RichTextHandle & { clear: () => void; setContent: (content: ReturnType<typeof contentOfBody>) => void; removeAttachment: (attachmentId: string) => void }>('field');
const picker = useTemplateRef<{ choose: () => void; add: (files: readonly File[]) => void; full: boolean; clear: () => void; seed: (copies: readonly CannedResponseAttachment[]) => void; upload: (file: File) => Promise<UploadedFile | undefined> }>('picker');
const quickReplies = useTemplateRef<QuickReplyPickerHandle>('quickReplies');
const files = ref<{ ids: string[]; uploading: boolean }>({ ids: [], uploading: false });
/** The quick replies of a reply to the customer (ADR-0080 §6): only those the API offers for this composer, never an INTERNAL_ONLY one. */
const quickTarget = computed(() => ({ composer: 'CUSTOMER_REPLY' as const, ticketId: props.ticketId }));
const quickListId = `${id}-quick-replies`;
const { mode: quickMode, query: quickQuery, skipped, highlighted, track, toggle, close, onKey: quickKey, insert, reset } = useRichQuickReplyDraft(field, quickReplies);
/** A chosen reply: its text at the caret, and the pending copies of its files among the draft's (its inline references already name the copies). */
function onInsert(rendered: RenderedCannedResponse): void {
  picker.value?.seed(rendered.attachments);
  insert(rendered);
}
/** The files of the draft show through the preview route of the ticket, as the agent's own pending uploads. */
const imageSource = (attachmentId: string): string => attachmentUrl(props.ticketId, attachmentId, true);
const upload = (file: File): Promise<UploadedFile | undefined> => picker.value?.upload(file) ?? Promise.resolve(undefined);
const known = (attachmentId: string): boolean => files.value.ids.includes(attachmentId);
/** ADR-0127 §2: the first people in copy by name (their address when they are no contact), and how many more. */
const COPIES_IN_LINE = 3;
const copiesLine = computed(() => {
  const copies = props.copies ?? [];
  if (copies.length === 0) return undefined;
  const named = copies.slice(0, COPIES_IN_LINE).map((copy) => copy.displayName ?? copy.address).join(', ');
  const more = copies.length - COPIES_IN_LINE;
  return more > 0 ? `${named} ${t('tickets.replyComposer.ccMore', { count: more })}` : named;
});
const recipientsId = `${id}-recipients`;
/** The mark of this reply; each reply starts without it. */
const awaitMark = ref(false);
/** Nothing to send: no text and no file, a file still on its way, or a text over the limit of its markdown. */
const blank = computed(() => (text.value.blank && files.value.ids.length === 0) || files.value.uploading || text.value.over);

/** As in the note composer: set from the moment a reply is sent until the attempt is over or the text changes, so two Ctrl+Enter never send it twice. */
const sent = ref(false);
watch(() => props.busy, (busy) => {
  if (!busy) sent.value = false;
});
// A change of the mark is a new attempt too: after a refusal of the mark (REPLY_MARK_NOT_APPLICABLE) the agent unchecks it and sends the same text again.
watch([() => text.value.markdown, files, awaitMark], () => (sent.value = false));

function send(): void {
  if (blank.value || props.busy || sent.value || props.locked === true) return;
  sent.value = true;
  emit('submit', withKnownAttachments(text.value.markdown, new Set(files.value.ids)), [...files.value.ids], props.offerAwaitMark === true && awaitMark.value);
}

function onKey(event: KeyboardEvent): boolean {
  if (quickKey(event)) return true;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    send();
    return true;
  }
  return false;
}

defineExpose({
  clear: (): void => {
    field.value?.clear();
    sent.value = false;
    awaitMark.value = false;
    picker.value?.clear();
    reset();
  },
  /**
   * An undone reply comes back here, to be edited and sent again: a MARKDOWN one with its formatting, a PLAIN one as its literal text (ADR-0087 §4), and its files, pending
   * again, among the draft's. Its text is set once they are (the list says its ids a tick later), so its images and file references stay what they were; one the
   * list refused (over the count or the total of a message) comes back as its words.
   */
  restore: async (body: string, format: MessageBodyFormat = 'PLAIN', attachments: readonly Attachment[] = []): Promise<void> => {
    picker.value?.seed(attachments.map((file) => ({ id: file.id, fileName: file.filename ?? '', size: file.size, scanStatus: file.scanStatus })));
    await nextTick();
    field.value?.setContent(contentOfBody(body, format, new Set(files.value.ids)));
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
    <div
      class="reply__head"
      data-part="reply-head"
    >
      <span
        :id="`${id}-label`"
        class="reply__label"
        data-part="reply-label"
        @click="field?.focus()"
      >{{ heading ?? t('tickets.replyComposer.heading') }}</span>
      <UiButton
        variant="quiet"
        data-part="open-quick-replies"
        :title="t('tickets.quickReplies.openHint')"
        :aria-expanded="quickMode === 'menu' ? 'true' : 'false'"
        :disabled="busy || locked"
        @click="toggle"
      >
        {{ t('tickets.quickReplies.open') }} <span aria-hidden="true">{{ t('tickets.quickReplies.shortcut') }}</span>
      </UiButton>
    </div>
    <AddressBounceNotice
      v-if="addressBounce"
      :bounce="addressBounce"
    />
    <dl
      v-if="copiesLine !== undefined"
      :id="recipientsId"
      class="reply__recipients"
      data-part="reply-recipients"
      :aria-label="t('tickets.replyComposer.recipients')"
    >
      <div v-if="contactName !== undefined">
        <dt>{{ t('tickets.replyComposer.to') }}</dt>
        <dd data-part="reply-to">
          {{ contactName }}
        </dd>
      </div>
      <div>
        <dt>{{ t('tickets.replyComposer.cc') }}</dt>
        <dd data-part="reply-cc">
          {{ copiesLine }}
        </dd>
      </div>
    </dl>
    <RichTextEditor
      ref="field"
      :labelledby="`${id}-label`"
      :describedby="copiesLine === undefined ? `${id}-hint` : `${recipientsId} ${id}-hint`"
      :disabled="locked"
      :image-source="imageSource"
      :upload="upload"
      :attach="() => picker?.choose()"
      :attach-dropped="(dropped: File[]) => picker?.add(dropped)"
      :attach-blocked="picker?.full ? t('errors.TOO_MANY_ATTACHMENTS') : undefined"
      :known-attachment="known"
      :keydown="onKey"
      :controls="quickMode === 'shortcut' ? quickListId : undefined"
      :active-descendant="quickMode === 'shortcut' ? highlighted : undefined"
      @change="text = $event"
      @caret="track"
    >
      <template #attachments>
        <AttachmentPicker
          ref="picker"
          :ticket-id="ticketId"
          :disabled="busy || locked"
          :max-total-bytes="MAX_OUTBOUND_MESSAGE_BYTES"
          @change="files = $event"
          @removed="field?.removeAttachment($event)"
        />
      </template>
      <template #send>
        <UiButton
          type="submit"
          data-part="send-reply"
          :busy="busy"
          :disabled="blank || locked"
        >
          {{ t('tickets.replyComposer.submit') }}
        </UiButton>
      </template>
    </RichTextEditor>
    <p
      :id="`${id}-hint`"
      class="reply__hint"
      data-part="reply-hint"
    >
      {{ locked ? t('tickets.replyComposer.locked') : t('tickets.replyComposer.hint') }}
    </p>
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

/* The label at the start, the quick replies at the end of the same line. */
.reply__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-2);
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

/* ADR-0127 §2: the recipients as an information notice (the info tone of UiNotice), one «Para»/«Cc» per line. */
.reply__recipients {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.reply__recipients div {
  display: flex;
  gap: var(--space-2);
}

.reply__recipients dt {
  flex: none;
  font-weight: 700;
}

.reply__recipients dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

.reply__hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
