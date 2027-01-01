<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import type { ArticleLink, Attachment, CannedResponseAttachment, ContactAddressBounce, MessageBodyFormat, RenderedCannedResponse, ReplyCopyChange, TicketArticleReading, TicketParticipant } from '@tasuke/sdk';
import { useArticleLinks } from '../../composables/useArticleLinks';
import type { ArticleLinkSource } from '../../composables/useArticleLinks';
import { useRichQuickReplyDraft } from '../../composables/useRichQuickReplyDraft';
import type { RichTextHandle } from '../../composables/useRichQuickReplyDraft';
import type { QuickReplyPickerHandle } from '../../composables/useQuickReplyDraft';
import QuickReplyPicker from '../quick-replies/QuickReplyPicker.vue';
import QuickReplySkipped from '../quick-replies/QuickReplySkipped.vue';
import RichTextEditor from '../editor/RichTextEditor.vue';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import { addToCopyDraft, copyDraftRequest, effectiveCopies, removeFromCopyDraft } from '../../utils/copy-addresses';
import type { CopyDraft } from '../../utils/copy-addresses';
import CopyAddressField from './CopyAddressField.vue';
import { MAX_OUTBOUND_MESSAGE_BYTES, attachmentUrl } from '../../utils/attachments';
import { contentOfBody, withKnownAttachments } from '../../utils/rich-text';
import type { ReplyExtras } from '../../utils/ticket-detail-store';
import ArticlePicker from './ArticlePicker.vue';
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
 * `editableCopy` (ADR-0141 §3, §5): the «Cc» line is edited here, for the owner help desk on an e-mail ticket: each address has a button to take it out and a field «Agregar» adds one or several. The edits
 * stay in the composer and go with the reply as the changes of its copy (only what changed); `clear()` drops them, and an undone reply brings them back. «Incluir la conversación» is offered while the
 * resulting copy has an address added here or one that still waits for its first reply (`awaitingFirstReply`), unchecked, and goes with the reply only when checked.
 * `heading`: who reads the reply, when it is not a customer (decision of 2026-12-03: the requester of an internal request, ADR-0110 §5); without it, «Responder al cliente».
 * `articles` (ADR-0170 §4): whose articles the reply may link, given while the composer is open. With any, «Insertar artículo» puts a link with the title of one at the caret.
 * `readings`: what the customer of the ticket read, which its list marks.
 */
const props = defineProps<{
  busy: boolean;
  ticketId: string;
  locked?: boolean;
  offerAwaitMark?: boolean;
  addressBounce?: ContactAddressBounce;
  contactName?: string;
  copies?: readonly TicketParticipant[];
  editableCopy?: boolean;
  heading?: string;
  articles?: ArticleLinkSource;
  readings?: readonly TicketArticleReading[];
}>();
/**
 * The markdown, the files that go with it (ADR-0049: with a file, the text may be empty), whether the reply waits for the customer (never without the offer) and, only when the agent made them, the
 * changes of the copy, the conversation mark (ADR-0141) and the link to complete the missing fields (ADR-0145 §8).
 */
const emit = defineEmits<{ submit: [body: string, attachmentIds: string[], awaitCustomerReply: boolean, extras?: ReplyExtras] }>();
const { t } = useI18n();

const id = useId();
const text = ref<RichTextState>({ markdown: '', length: 0, over: false, blank: true });
const field = useTemplateRef<RichTextHandle & { clear: () => void; insertLink: (text: string, href: string) => void; setContent: (content: ReturnType<typeof contentOfBody>) => void; removeAttachment: (attachmentId: string) => void }>('field');
const picker = useTemplateRef<{ choose: () => void; add: (files: readonly File[]) => void; full: boolean; drawable: (attachmentId: string) => boolean; clear: () => void; seed: (copies: readonly CannedResponseAttachment[]) => void; upload: (file: File) => Promise<UploadedFile | undefined> }>('picker');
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
/** «Insertar artículo» (ADR-0170 §4) has no button while the product has nothing to link. It and the quick replies are never open at once. */
const linkable = useArticleLinks(() => props.articles);
const choosingArticle = ref(false);
watch([quickMode, () => props.articles === undefined], ([mode, left]) => {
  if (mode !== undefined || left) choosingArticle.value = false;
});
function toggleArticles(): void {
  if (choosingArticle.value) return closeArticles();
  close(false);
  choosingArticle.value = true;
}
function closeArticles(): void {
  choosingArticle.value = false;
  field.value?.focus();
}
/** The list floats over the composer: a click anywhere outside its head and itself puts it away, and takes the focus where it went. */
const head = useTemplateRef<HTMLElement>('head');
function onOutsidePress(event: Event): void {
  if (!head.value?.contains(event.target as Node)) choosingArticle.value = false;
}
const stopListening = (): void => document.removeEventListener('pointerdown', onOutsidePress, true);
watch(choosingArticle, (open) => (open ? document.addEventListener('pointerdown', onOutsidePress, true) : stopListening()));
onBeforeUnmount(stopListening);
function insertArticle({ title, url }: ArticleLink): void {
  choosingArticle.value = false;
  field.value?.insertLink(title, url);
}
/** The files of the draft show through the preview route of the ticket, as the agent's own pending uploads. */
const imageSource = (attachmentId: string): string | undefined => (picker.value?.drawable(attachmentId) === false ? undefined : attachmentUrl(props.ticketId, attachmentId, true));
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
/** ADR-0141 §3: the edits of the «Cc» line, local until the reply is sent; the line shows the copy as the reply will leave it. */
const copyDraft = ref<CopyDraft>({ add: [], remove: [] });
const includeConversation = ref(false);
const editable = computed(() => props.editableCopy === true);
const base = computed(() => props.copies ?? []);
const resulting = computed(() => (editable.value ? effectiveCopies(base.value, copyDraft.value) : [...base.value]));
/** ADR-0141 §5: someone who has not received a reply of the ticket is in the copy: an address added here, or one an agent added earlier that still waits for its first reply. */
const offersConversation = computed(() => editable.value && resulting.value.some((copy) => copyDraft.value.add.includes(copy.address) || copy.awaitingFirstReply === true));
watch(offersConversation, (offered) => {
  if (!offered) includeConversation.value = false;
});
const conversationHintId = `${id}-conversation-hint`;
const showRecipients = computed(() => copiesLine.value !== undefined || editable.value);
const copyField = useTemplateRef<{ reset: () => void }>('copyField');
function addCopies(addresses: string[]): void {
  copyDraft.value = addToCopyDraft(copyDraft.value, base.value, addresses);
  copyField.value?.reset();
}
const removeCopy = (address: string): void => void (copyDraft.value = removeFromCopyDraft(copyDraft.value, base.value, address.toLowerCase()));
/** The mark of this reply; each reply starts without it. */
const awaitMark = ref(false);
/**
 * ADR-0145 §8: the link to complete the missing fields, which the e-mail carries under the text. It is offered once the agent asked for them («Pedir al cliente»), on, and they may take it off; the agent
 * never sees the link. Each reply starts without it.
 */
const asksForFields = ref(false);
const fieldsLink = ref(false);
const setFieldsLink = (on: boolean): void => {
  asksForFields.value = on;
  fieldsLink.value = on;
};
/** Nothing to send: no text and no file, a file still on its way, or a text over the limit of its markdown. */
const blank = computed(() => (text.value.blank && files.value.ids.length === 0) || files.value.uploading || text.value.over);

/** As in the note composer: set from the moment a reply is sent until the attempt is over or the text changes, so two Ctrl+Enter never send it twice. */
const sent = ref(false);
watch(() => props.busy, (busy) => {
  if (!busy) sent.value = false;
});
// A change of a mark is a new attempt too: after a refusal of it (REPLY_MARK_NOT_APPLICABLE, FIELD_REQUEST_LINK_UNAVAILABLE) the agent unchecks it and sends the same text again.
watch([() => text.value.markdown, files, awaitMark, fieldsLink], () => (sent.value = false));

function send(): void {
  if (blank.value || props.busy || sent.value || props.locked === true) return;
  sent.value = true;
  const markdown = withKnownAttachments(text.value.markdown, new Set(files.value.ids));
  const mark = props.offerAwaitMark === true && awaitMark.value;
  const cc = editable.value ? copyDraftRequest(copyDraft.value) : undefined;
  const conversation = offersConversation.value && includeConversation.value;
  const extras: ReplyExtras = { ...(cc === undefined ? {} : { cc }), ...(conversation ? { includeConversation: true } : {}), ...(fieldsLink.value ? { requestMissingFields: true } : {}) };
  if (Object.keys(extras).length === 0) emit('submit', markdown, [...files.value.ids], mark);
  else emit('submit', markdown, [...files.value.ids], mark, extras);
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
    copyDraft.value = { add: [], remove: [] };
    includeConversation.value = false;
    setFieldsLink(false);
    copyField.value?.reset();
    picker.value?.clear();
    reset();
    choosingArticle.value = false;
  },
  /**
   * An undone reply comes back here, to be edited and sent again: a MARKDOWN one with its formatting, a PLAIN one as its literal text (ADR-0087 §4), and its files, pending
   * again, among the draft's. Its text is set once they are (the list says its ids a tick later), so its images and file references stay what they were; one the
   * list refused (over the count or the total of a message) comes back as its words. Its changes of the copy, its conversation mark (ADR-0141 §3) and its link to complete the
   * missing fields (ADR-0145 §8) come back with it.
   */
  restore: async (body: string, format: MessageBodyFormat = 'PLAIN', attachments: readonly Attachment[] = [], cc?: ReplyCopyChange, conversation = false, requestMissingFields = false): Promise<void> => {
    setFieldsLink(requestMissingFields);
    copyDraft.value = { add: [...(cc?.add ?? [])], remove: [...(cc?.remove ?? [])] };
    await nextTick(); // the mark is reset when no new address is offered: set it once the copy is back
    includeConversation.value = conversation;
    picker.value?.seed(attachments.map((file) => ({ id: file.id, fileName: file.filename ?? '', size: file.size, scanStatus: file.scanStatus })));
    await nextTick();
    field.value?.setContent(contentOfBody(body, format, new Set(files.value.ids)));
    sent.value = false;
    field.value?.focus();
  },
  /** ADR-0145 §8: «Pedir al cliente»: the suggested text (markdown) in an empty composer, never over a draft, and the link to complete the fields on. */
  askForFields: (suggested: string): void => {
    if (text.value.blank) field.value?.setContent(contentOfBody(suggested, 'MARKDOWN', new Set(files.value.ids)));
    setFieldsLink(true);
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
      ref="head"
      class="reply__anchor"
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
        <span class="reply__inserts">
          <UiButton
            v-if="linkable.length > 0"
            variant="quiet"
            data-part="open-articles"
            class="reply__articles-button"
            :aria-expanded="choosingArticle ? 'true' : 'false'"
            :disabled="busy || locked"
            @click="toggleArticles"
          >
            {{ t('tickets.articles.open') }}
          </UiButton>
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
        </span>
      </div>
      <div
        v-if="choosingArticle && articles && linkable.length > 0 && !locked"
        class="reply__popover"
      >
        <ArticlePicker
          :source="articles"
          :offered="linkable"
          :readings="readings"
          @insert="insertArticle"
          @close="closeArticles"
        />
      </div>
    </div>
    <AddressBounceNotice
      v-if="addressBounce"
      :bounce="addressBounce"
    />
    <dl
      v-if="showRecipients"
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
        <dd
          v-if="editable"
          class="reply__cc"
          data-part="reply-cc"
        >
          <ul
            class="reply__cc-list"
            data-part="reply-cc-list"
          >
            <li
              v-for="copy in resulting"
              :key="copy.address"
              data-part="reply-cc-person"
            >
              {{ copy.displayName ?? copy.address }}
              <UiButton
                variant="icon"
                data-part="reply-cc-remove"
                :disabled="locked"
                :aria-label="t('tickets.detail.removeFromCopyOf', { address: copy.address })"
                @click="removeCopy(copy.address)"
              >
                <UiIcon
                  name="x"
                  :size="14"
                />
              </UiButton>
            </li>
          </ul>
          <CopyAddressField
            ref="copyField"
            data-part="reply-cc-field"
            :label="t('tickets.detail.copyAdd')"
            @add="addCopies"
          />
        </dd>
        <dd
          v-else
          data-part="reply-cc"
        >
          {{ copiesLine }}
        </dd>
      </div>
    </dl>
    <RichTextEditor
      ref="field"
      :labelledby="`${id}-label`"
      :describedby="showRecipients ? `${recipientsId} ${id}-hint` : `${id}-hint`"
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
        <!-- A short «Enviar» and a plane keep the bar's room; the name stays «Enviar respuesta», its visible word first (WCAG 2.5.3). -->
        <UiButton
          type="submit"
          data-part="send-reply"
          :aria-label="t('tickets.replyComposer.submit')"
          :busy="busy"
          :disabled="blank || locked"
        >
          {{ t('tickets.replyComposer.send') }}
          <UiIcon
            name="send"
            :size="16"
          />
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
      @close="close()"
      @highlight="highlighted = $event"
    />
    <QuickReplySkipped
      :items="skipped"
      @dismiss="skipped = []"
    />
    <div
      v-if="offersConversation"
      class="reply__mark"
      data-part="include-conversation"
    >
      <input
        :id="`${id}-conversation`"
        v-model="includeConversation"
        type="checkbox"
        :disabled="locked"
        :aria-describedby="conversationHintId"
      >
      <label :for="`${id}-conversation`">{{ t('tickets.replyComposer.includeConversation') }}</label>
      <p
        :id="conversationHintId"
        class="reply__hint reply__mark-hint"
        data-part="include-conversation-hint"
      >
        {{ t('tickets.replyComposer.includeConversationHint') }}
      </p>
    </div>
    <div
      v-if="asksForFields"
      class="reply__mark"
      data-part="request-missing-fields"
    >
      <input
        :id="`${id}-fields-link`"
        v-model="fieldsLink"
        type="checkbox"
        :disabled="locked"
        :aria-describedby="`${id}-fields-link-hint`"
      >
      <label :for="`${id}-fields-link`">{{ t('tickets.replyComposer.requestMissingFields') }}</label>
      <p
        :id="`${id}-fields-link-hint`"
        class="reply__hint reply__mark-hint"
      >
        {{ t('tickets.replyComposer.requestMissingFieldsHint') }}
      </p>
    </div>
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

/* The label at the start, what can be inserted at the end of the same line. */
.reply__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-2);
}

/* The list of articles opens under its button, over the text, inside the composer. */
.reply__anchor {
  position: relative;
}

.reply__popover {
  position: absolute;
  inset-block-start: 100%;
  inset-inline: calc(-1 * var(--space-2));
  z-index: 2;
}

.reply__articles-button[aria-expanded='true'] {
  background: var(--color-selected);
}

.reply__inserts {
  display: flex;
  flex-wrap: wrap;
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

.reply__cc {
  display: grid;
  gap: var(--space-2);
}

.reply__cc-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.reply__cc-list li {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}

.reply__hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
