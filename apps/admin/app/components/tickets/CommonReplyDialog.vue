<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import { zoneOption } from '../../utils/format';
import type { AgentMe, AgentTicketView, CommonReply, CommonReplySent, Escalation, RelatedTicket, ReplySettings } from '@tasuke/sdk';
import { startPolling } from '../../composables/usePolling';
import { useNow } from '../../composables/useNow';
import { COMMON_REPLIES_URL, canUndoCommonReply, commonReplyErrorKey, commonReplyUrl, defaultSelection, escalationRecipientsOf, isSelectable, isSettled, outcomeOf, recipientsOf, skipReasonKey } from '../../utils/common-replies';
import type { Recipient } from '../../utils/common-replies';
import { secondsUntil } from '../../utils/delivery';
import type { Lookup } from '../../utils/directory';
import { problemCode, problemReason } from '../../utils/problem';
import { attachmentUrl } from '../../utils/attachments';
import { previewSignature, signatureFileUrl } from '../../utils/reply-settings';
import { withKnownAttachments } from '../../utils/rich-text';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import { relatedTicketsUrl } from '../../utils/ticket-relations';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiState from '../ui/UiState.vue';
import RichTextEditor from '../editor/RichTextEditor.vue';
import UiNotice from '../ui/UiNotice.vue';
import AttachmentPicker from './AttachmentPicker.vue';
import MessageMarkdown from './MessageMarkdown.vue';

/**
 * «Responder a los relacionados» (ADR-0076 §3-5, §8): one public text for the open ticket and the tickets related directly with it. Before sending it lists EXACTLY who receives it: one
 * checkbox per ticket, a solved one unchecked with why, a closed or discarded one without a checkbox. The files are uploaded to the origin ticket, as the API expects; the preview shows
 * the product's signature and the dialog says each customer gets only their own copy. After sending it follows the progress of each ticket (`GET /v1/common-replies/:id`, every two
 * seconds until every ticket has its outcome) and offers ONE «Deshacer» while the shared window is open; a cancelled or failed common reply offers to send it again with the same text.
 * The API decides who may send it and which tickets take it.
 *
 * The text is written in the visual editor and sent as markdown of the subset (ADR-0087 §3); its pasted, dropped or inserted images and files are files of the origin
 * ticket, like the others. The signature preview is drawn from its markdown, with sample values as literal text and the images of the product's signature.
 *
 * With `escalation` instead of `origin` it is «Responder a todos los tickets» of the escalation page: the group is the tickets linked to the escalation, read again when it opens; the
 * first one is the origin ticket the files are uploaded to (the API's).
 */
const props = withDefaults(defineProps<{ open: boolean; origin?: AgentTicketView; escalation?: Escalation; me: AgentMe; lookup: Lookup; productName?: string }>(), {
  origin: undefined,
  escalation: undefined,
  productName: undefined,
});
/** `sent`: a common reply was sent from this ticket (its conversation has a new reply to read). */
/** `sent` after a send or an undo, with the common reply's id: the ticket it was written from follows it. */
const emit = defineEmits<{ close: []; sent: [commonReplyId: string] }>();
const { t, te, locale } = useI18n();
const api = useApi();
const id = useId();

/** What the group holds when the dialog opens: read fresh, so the list is the one the API will check. */
const status = ref<'loading' | 'ready' | 'error'>('loading');
const loadError = ref<unknown>();
const recipients = ref<Recipient[]>([]);
const selected = ref<string[]>([]);
const settings = ref<Pick<ReplySettings, 'signature' | 'undoWindowSeconds'>>();
const body = ref<RichTextState>({ markdown: '', length: 0, over: false, blank: true });
const files = ref<{ ids: string[]; uploading: boolean }>({ ids: [], uploading: false });
const picker = useTemplateRef<{ choose: () => void; add: (files: readonly File[]) => void; full: boolean; clear: () => void; upload: (file: File) => Promise<UploadedFile | undefined> }>('picker');
const field = useTemplateRef<{ clear: () => void; removeAttachment: (attachmentId: string) => void }>('field');
const busy = ref(false);
const errorKey = ref<string>();
/** The common reply on its way, once sent; `undefined` while the agent writes it. */
const record = ref<CommonReply>();
const phase = computed<'compose' | 'progress'>(() => (record.value === undefined ? 'compose' : 'progress'));
let generation = 0;

/** The first linked ticket of the escalation as last read: the API uploads the files there and the list labels it origin. */
const escalationOrigin = ref<string>();
/** The group the reply goes to, as the API names it, and what the dialog needs of it: its product, its help desk and the ticket the files are uploaded to. */
const source = computed(() => {
  const { escalation, origin } = props;
  if (escalation !== undefined) {
    const originTicketId = escalationOrigin.value ?? escalation.ticketIds[0] ?? '';
    return { group: { kind: 'ESCALATION' as const, escalationId: escalation.id }, productId: escalation.productId, ownerTeamId: escalation.ownerTeamId, originTicketId };
  }
  if (origin === undefined) throw new Error('CommonReplyDialog needs an origin ticket or an escalation');
  return { group: { kind: 'RELATED' as const, ticketId: origin.id }, productId: origin.productId, ownerTeamId: origin.ownerTeamId, originTicketId: origin.id };
});
/** An escalation without linked tickets has nobody to reply to and no ticket to upload files to: the dialog says so and offers neither. */
const hasGroup = computed(() => source.value.originTicketId !== '');
const copy = computed(() => (props.escalation === undefined ? 'tickets.commonReply' : 'tickets.commonReply.escalation'));

/** The tickets of the group, read now: the related tickets of the origin ticket, or the escalation again. */
async function readGroup(): Promise<Recipient[]> {
  const { escalation, origin } = props;
  if (escalation !== undefined) {
    const fresh = await api<Escalation>(`/api/escalations/${encodeURIComponent(escalation.id)}`);
    escalationOrigin.value = fresh.ticketIds[0] ?? '';
    return escalationRecipientsOf(fresh);
  }
  if (origin === undefined) return [];
  const related = await api<{ items?: RelatedTicket[] } | undefined>(relatedTicketsUrl(origin.id));
  return recipientsOf(origin, related?.items ?? []);
}

async function load(): Promise<void> {
  const mine = ++generation;
  status.value = 'loading';
  try {
    const [group, replySettings] = await Promise.all([
      readGroup(),
      api<ReplySettings>(`/api/products/${encodeURIComponent(source.value.productId)}/reply-settings`).catch(() => undefined), // the preview is a courtesy: the list still opens without it
    ]);
    if (mine !== generation) return;
    recipients.value = group;
    selected.value = defaultSelection(recipients.value);
    settings.value = replySettings;
    status.value = 'ready';
  } catch (failure) {
    if (mine !== generation) return;
    loadError.value = failure;
    status.value = 'error';
  }
}


const isChecked = (ticketId: string): boolean => selected.value.includes(ticketId);
function toggle(ticketId: string, checked: boolean): void {
  selected.value = checked ? [...new Set([...selected.value, ticketId])] : selected.value.filter((each) => each !== ticketId);
}
/** The tickets checked, in the order of the list. */
const chosen = computed(() => recipients.value.filter((recipient) => isSelectable(recipient) && selected.value.includes(recipient.id)).map((recipient) => recipient.id));
/** Nothing to send: no text and no file, a file still on its way, or a text over the limit of its markdown. */
const blank = computed(() => (body.value.blank && files.value.ids.length === 0) || files.value.uploading || body.value.over);
/** The files of the text are pending files of the origin ticket, shown through its preview route. */
const imageSource = (attachmentId: string): string => attachmentUrl(source.value.originTicketId, attachmentId, true);
const upload = (file: File): Promise<UploadedFile | undefined> => picker.value?.upload(file) ?? Promise.resolve(undefined);
const known = (attachmentId: string): boolean => files.value.ids.includes(attachmentId);
/** A signature's images are the product's signature files (ADR-0087 §5). */
const signatureImageSource = (attachmentId: string): string => signatureFileUrl(source.value.productId, attachmentId, true);
const canSend = computed(() => status.value === 'ready' && chosen.value.length > 0 && !blank.value && !busy.value);

const signaturePreview = computed(() => {
  const signature = settings.value?.signature ?? null;
  if (signature === null) return undefined;
  return previewSignature(signature, {
    'agent.displayName': props.me.displayName,
    'product.name': props.productName ?? '—',
    'team.name': props.lookup.teamName(source.value.ownerTeamId) ?? '—',
    'ticket.number': t('tickets.commonReply.eachNumber'),
  });
});

/**
 * The progress, read every two seconds until every ticket has its outcome; the countdown moves every second. A read answers late: it is applied only when nothing wrote the record
 * after it started (the send's or the undo's own answer is newer) and when it does not take an undone or failed send back to a moving one. After `MAX_FAILED_READS` failures in a
 * row it stops and says so, with a way to try again. Nothing is read once the dialog is closed or gone.
 */
const MAX_FAILED_READS = 5;
const now = useNow(1000);
let stopTimer: (() => void) | undefined;
let alive = true;
/** Bumped on every write of the record that is not a progress read: a read that started before it is stale. */
let writes = 0;
let failedReads = 0;
const progressLost = ref(false);
function stopPolling(): void {
  stopTimer?.();
  stopTimer = undefined;
}
function write(next: CommonReply | undefined): void {
  writes += 1;
  record.value = next;
}
const ENDED: ReadonlySet<CommonReply['status']> = new Set(['CANCELLED', 'FAILED']);
async function readProgress(): Promise<void> {
  const current = record.value;
  if (current === undefined) return;
  const startedAt = writes;
  try {
    const fresh = await api<CommonReply>(commonReplyUrl(current.id));
    if (!alive || startedAt !== writes || record.value?.id !== fresh.id) return;
    failedReads = 0;
    if (ENDED.has(record.value.status) && !ENDED.has(fresh.status)) return;
    record.value = fresh;
    if (isSettled(fresh)) stopPolling();
  } catch {
    // The next read tries again and the last progress stays on screen, up to a few failures in a row.
    if (!alive || startedAt !== writes) return;
    failedReads += 1;
    if (failedReads >= MAX_FAILED_READS) {
      stopPolling();
      progressLost.value = true;
    }
  }
}
function follow(): void {
  stopPolling();
  failedReads = 0;
  progressLost.value = false;
  if (!alive || !props.open || record.value === undefined || isSettled(record.value)) return;
  stopTimer = startPolling(() => void readProgress(), 2000);
}
/** «Reintentar» after the progress could not be read: one read at once, then every two seconds again. */
async function retryProgress(): Promise<void> {
  follow();
  await readProgress();
}
onBeforeUnmount(() => {
  alive = false;
  stopPolling();
});

async function send(): Promise<void> {
  if (!canSend.value) return;
  busy.value = true;
  errorKey.value = undefined;
  const text = withKnownAttachments(body.value.markdown, new Set(files.value.ids));
  const request = { group: source.value.group, ticketIds: chosen.value, body: text, ...(files.value.ids.length === 0 ? {} : { attachmentIds: [...files.value.ids] }) };
  try {
    const sent = await api<CommonReplySent>(COMMON_REPLIES_URL, { method: 'POST', body: request });
    pushToast({ kind: 'success', message: t('tickets.commonReply.toast.sent') });
    emit('sent', sent.id);
    if (!alive) return;
    write({ id: sent.id, status: 'PREPARING', group: request.group, authorId: props.me.id, body: request.body, bodyFormat: 'MARKDOWN', attachmentIds: request.attachmentIds ?? [], requestedAt: new Date().toISOString(), sendAt: null, tickets: chosen.value.map((ticketId) => ({ ticketId, status: 'PENDING', messageId: null, code: null, deliveryStatus: null })) });
    follow();
    await readProgress();
  } catch (failure) {
    if (alive) errorKey.value = commonReplyErrorKey(problemCode(failure), problemReason(failure), (key) => te(key));
  } finally {
    busy.value = false;
  }
}

const canUndo = computed(() => record.value !== undefined && record.value.authorId === props.me.id && canUndoCommonReply(record.value, now.value));
async function undo(): Promise<void> {
  const current = record.value;
  if (current === undefined || busy.value) return;
  busy.value = true;
  errorKey.value = undefined;
  try {
    const undone = await api<CommonReply>(commonReplyUrl(current.id, 'cancel'), { method: 'POST' });
    pushToast({ kind: 'success', message: t('tickets.commonReply.toast.cancelled') });
    emit('sent', undone.id);
    if (!alive || record.value?.id !== undone.id) return;
    write(undone);
    follow();
  } catch (failure) {
    if (alive) errorKey.value = commonReplyErrorKey(problemCode(failure), problemReason(failure), (key) => te(key));
  } finally {
    busy.value = false;
  }
}

/** A cancelled or failed common reply goes back to the composer with its text and files, and the group is read again. */
function sendAgain(): void {
  stopPolling();
  write(undefined);
  errorKey.value = undefined;
  void load();
}

// Each opening starts a new common reply: the group read again, an empty composer.
watch(
  () => props.open,
  (open) => {
    stopPolling();
    if (!open) return;
    write(undefined);
    errorKey.value = undefined;
    field.value?.clear();
    picker.value?.clear();
    void load();
  },
  { immediate: true },
);

const time = (iso: string): string => new Intl.DateTimeFormat(locale.value, { timeStyle: 'medium', ...zoneOption() }).format(new Date(iso));
const statusLine = computed(() => {
  const current = record.value;
  if (current === undefined) return '';
  if (current.status === 'RELEASED' && current.sendAt !== null) {
    const seconds = secondsUntil(current.sendAt, now.value);
    return seconds > 0 ? t('tickets.commonReply.status.RELEASED_COUNTDOWN', { time: time(current.sendAt), seconds }) : t('tickets.commonReply.status.RELEASED', { time: time(current.sendAt) });
  }
  return te(`tickets.commonReply.status.${current.status}`) ? t(`tickets.commonReply.status.${current.status}`) : '';
});
const canSendAgain = computed(() => record.value !== undefined && (record.value.status === 'CANCELLED' || record.value.status === 'FAILED'));

/** Each ticket of the progress by its number, as the list named it before sending. */
const numberOf = (ticketId: string): string => recipients.value.find((recipient) => recipient.id === ticketId)?.number ?? '—';
const outcomeText = (ticket: CommonReply['tickets'][number]): string => {
  const outcome = outcomeOf(ticket);
  if (outcome === 'SKIPPED') return t('tickets.commonReply.outcome.SKIPPED', { reason: t(skipReasonKey(ticket.code, (key) => te(key))) });
  return te(`tickets.commonReply.outcome.${outcome}`) ? t(`tickets.commonReply.outcome.${outcome}`) : '';
};
const recipientLabel = (recipient: Recipient): string =>
  `${recipient.number} · ${recipient.subject ?? t('tickets.commonReply.noSubject')}${recipient.origin ? ` (${t(`${copy.value}.origin`)})` : ''}`;
</script>

<template>
  <UiDialog
    :open="open"
    :title="t(`${copy}.title`)"
    @close="emit('close')"
  >
    <form
      v-show="phase === 'compose'"
      :id="`${id}-form`"
      class="common"
      novalidate
      @submit.prevent="send"
    >
      <p class="common__muted">
        {{ t(`${copy}.guidance`) }}
      </p>
      <UiState
        v-if="status === 'loading'"
        kind="loading"
        :title="t(`${copy}.loading`)"
      />
      <UiState
        v-else-if="status === 'error'"
        kind="error"
        :code="problemCode(loadError)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="!hasGroup"
        kind="empty"
        compact
        :title="t(`${copy}.empty`)"
      />
      <fieldset
        v-else
        class="common__recipients"
      >
        <legend class="common__legend">
          {{ t('tickets.commonReply.recipients') }}
        </legend>
        <div
          v-for="recipient in recipients"
          :key="recipient.id"
          class="common__recipient"
          :class="{ 'common__recipient--out': !isSelectable(recipient) }"
          :data-recipient="recipient.id"
        >
          <UiCheckbox
            v-if="isSelectable(recipient)"
            :label="recipientLabel(recipient)"
            :model-value="isChecked(recipient.id)"
            @update:model-value="(checked) => toggle(recipient.id, checked)"
          />
          <span
            v-else
            class="common__label"
          >{{ recipientLabel(recipient) }}</span>
          <span
            v-if="recipient.state !== 'open'"
            class="common__why"
          >{{ t(`tickets.commonReply.reason.${recipient.state}`) }}</span>
        </div>
      </fieldset>
      <template v-if="hasGroup">
      <span
        :id="`${id}-body`"
        class="common__field-label"
      >{{ t('tickets.commonReply.body') }}</span>
      <div data-part="common-reply-body">
        <RichTextEditor
          ref="field"
          :labelledby="`${id}-body`"
          :describedby="`${id}-hint`"
          :disabled="busy"
          :image-source="imageSource"
          :upload="upload"
          :attach="() => picker?.choose()"
          :attach-dropped="(dropped: File[]) => picker?.add(dropped)"
          :attach-blocked="picker?.full ? t('errors.TOO_MANY_ATTACHMENTS') : undefined"
          :known-attachment="known"
          @change="body = $event"
        >
          <template #attachments>
            <AttachmentPicker
              ref="picker"
              :ticket-id="source.originTicketId"
              :disabled="busy"
              @change="files = $event"
              @removed="field?.removeAttachment($event)"
            />
          </template>
        </RichTextEditor>
      </div>
      <p
        :id="`${id}-hint`"
        class="common__muted"
      >
        {{ t('tickets.commonReply.hint') }}
      </p>
      <section
        class="common__signature"
        data-part="common-reply-signature"
      >
        <p class="common__field-label">
          {{ t('tickets.commonReply.signature') }}
        </p>
        <MessageMarkdown
          v-if="signaturePreview"
          class="common__signature-text"
          :body="signaturePreview"
          :image-source="signatureImageSource"
          compact
        />
        <p
          v-else
          class="common__signature-text"
        >
          {{ t('tickets.commonReply.noSignature') }}
        </p>
      </section>
      <p
        class="common__muted"
        data-part="common-reply-privacy"
      >
        {{ t('tickets.commonReply.privacy') }}
      </p>
      <p
        v-if="settings?.undoWindowSeconds === 0"
        class="common__warning"
        data-part="common-reply-no-window"
      >
        {{ t('tickets.commonReply.noWindow') }}
      </p>
      </template>
    </form>

    <section
      v-if="phase === 'progress' && record"
      class="common"
      data-part="common-reply-progress"
    >
      <p
        class="common__status"
        role="status"
        data-part="common-reply-status"
      >
        {{ statusLine }}
      </p>
      <h3 class="common__legend">
        {{ t('tickets.commonReply.progress') }}
      </h3>
      <ul class="common__outcomes">
        <li
          v-for="ticket in record.tickets"
          :key="ticket.ticketId"
          class="common__outcome"
          :data-common-reply-ticket="ticket.ticketId"
          :data-outcome="outcomeOf(ticket)"
        >
          <span class="common__number">{{ numberOf(ticket.ticketId) }}</span>
          <span>{{ outcomeText(ticket) }}</span>
        </li>
      </ul>
    </section>

    <UiNotice
      v-if="progressLost && phase === 'progress'"
      tone="error"
      data-part="common-reply-error"
    >
      {{ t('tickets.commonReply.progressLost') }}
    </UiNotice>
    <UiNotice
      v-else-if="errorKey"
      tone="error"
      data-part="common-reply-error"
    >
      {{ t(errorKey) }}
    </UiNotice>

    <template #footer>
      <template v-if="phase === 'compose'">
        <UiButton
          variant="quiet"
          data-part="cancel"
          @click="emit('close')"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          v-if="hasGroup"
          type="submit"
          data-part="submit"
          :form="`${id}-form`"
          :busy="busy"
          :disabled="!canSend"
        >
          {{ t('tickets.commonReply.submit', { count: chosen.length }, chosen.length) }}
        </UiButton>
      </template>
      <template v-else>
        <UiButton
          v-if="canUndo"
          variant="secondary"
          data-part="common-undo"
          :busy="busy"
          @click="undo"
        >
          {{ t('tickets.commonReply.undo') }}
        </UiButton>
        <UiButton
          v-if="progressLost"
          variant="secondary"
          data-part="common-progress-retry"
          @click="retryProgress"
        >
          {{ t('common.retry') }}
        </UiButton>
        <UiButton
          v-if="canSendAgain"
          variant="secondary"
          data-part="common-send-again"
          @click="sendAgain"
        >
          {{ t('tickets.commonReply.sendAgain') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="common-close"
          @click="emit('close')"
        >
          {{ t('tickets.commonReply.close') }}
        </UiButton>
      </template>
    </template>
  </UiDialog>
</template>

<style scoped>
.common {
  display: grid;
  gap: var(--space-2);
}

.common__muted {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.common__recipients {
  display: grid;
  max-height: 16rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 0;
}

.common__legend {
  margin: 0 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

/* One flat row per ticket: the checkbox with the number and subject, and why when it is not checked by default or takes no reply. */
.common__recipient {
  display: grid;
  align-content: center;
  min-height: var(--tap);
  overflow-wrap: anywhere;
  border-bottom: 1px solid var(--color-line);
}

.common__recipient:last-child {
  border-bottom: 0;
}

/* A ticket that takes no reply: the blocked ground, a dashed edge and a sentence, never colour alone (DESIGN.md). */
.common__recipient--out {
  margin-block: var(--space-1);
  padding: var(--space-1) var(--space-2);
  background: var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.common__label {
  font-weight: 600;
}

.common__why {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.common__field-label {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.common__signature {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.common__signature-text {
  margin: 0;
  overflow-wrap: anywhere;
}

.common__warning {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.common__status {
  margin: 0;
  font-weight: 600;
}

.common__outcomes {
  display: grid;
  max-height: 18rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.common__outcome {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-height: var(--tap);
  border-bottom: 1px solid var(--color-line);
}

.common__number {
  font-weight: 700;
}
</style>
