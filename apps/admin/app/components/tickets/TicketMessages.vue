<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { AgentTicketView, CommonReply, TicketActivityEntry } from '@tasuke/sdk';
import { usePolling } from '../../composables/usePolling';
import { aiAssistantText } from '../../utils/ai-assistants';
import { commonReplyUrl } from '../../utils/common-replies';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { bounceReasonKey, secondsUntil } from '../../utils/delivery';
import { formatDateTime, zoneOption } from '../../utils/format';
import { attachmentUrl, formatBytes, isDownloadable, isExpired, isPreviewable } from '../../utils/attachments';
import { signatureFileUrl } from '../../utils/reply-settings';
import { inlineAttachmentIds } from '../../utils/rich-text';
import { type BodyRun, bodyRuns, splitEmailBody } from '../../utils/email-message';
import type { BodySegment } from '../../utils/email-message';
import { mergeTimeline } from '../../utils/ticket-activity';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import ActivityFact from './ActivityFact.vue';
import EmailTable from './EmailTable.vue';
import EmailText from './EmailText.vue';
import InternalNote from './InternalNote.vue';
import LinkedText from './LinkedText.vue';
import MessageAttachments from './MessageAttachments.vue';
import TicketLinkMarks from './TicketLinkMarks.vue';
import { messageLinkMarks } from '../../utils/ticket-links';
import MessageMarkdown from './MessageMarkdown.vue';

/**
 * The conversation. What the customer can read (a public message) and what only the team reads (an internal note) are drawn so that they cannot be mistaken for each other: a note
 * is a pale amber card pinned by an amber tape that says it does not reach the customer; a public message is a plain white one that says it is public.
 * In «Todo» (ADR-0067 §1) the facts of the history are lines among the messages, each where it happened.
 */
const props = withDefaults(
  defineProps<{
    /** For the download routes of the files of each message (ADR-0049). */
    ticketId: string;
    messages: AgentTicketView['messages'];
    contactName: string;
    lookup: Lookup;
    canSplit: boolean;
    splitting?: string;
    /** For the countdown of a scheduled reply (ADR-0008): the time it is now, in milliseconds. */
    now?: number;
    /** The agent at the panel: only the author of a scheduled reply undoes it. */
    meId?: string;
    /** May the agent resend a failed reply (the owner team, golden rule 1)? */
    canReply?: boolean;
    /** The reply being undone or resent. */
    replyBusy?: string;
    /** «Todo»: the facts of the history to place among the messages, in the order the API gave them; none in «Conversación». */
    facts?: readonly TicketActivityEntry[];
    automationRuleName?: (id: string) => string | undefined;
    /** ADR-0118 §3: the labels of the custom fields a fact of «Todo» names. */
    customFieldLabel?: (fieldId: string) => string | undefined;
    /** ADR-0143 §4: how the files of a FILE field are named in a fact of «Todo», from the agent view. */
    fileNamesOf?: (fieldId: string) => ((attachmentId: string) => string | undefined) | undefined;
    /** ADR-0095 section 5: the number of another ticket a fact of «Todo» names. */
    ticketNumber?: (id: string) => string | undefined;
    /** ADR-0110 §5: the name of an agent of the origin product who wrote as the requester of an INTERNAL ticket, when this product's directory does not know them. */
    requesterAgentName?: (agentId: string) => string | undefined;
    /** The customer of the ticket, to name them in a fact. */
    contactId?: string;
    /** The product of the ticket: a reply's signature shows the images of that product's signature (ADR-0087 §5); without it they show their words. */
    productId?: string;
  }>(),
  { splitting: undefined, now: () => Date.now(), meId: undefined, canReply: false, replyBusy: undefined, facts: () => [], contactId: '', productId: undefined },
);
defineEmits<{ split: [messageId: string]; undo: [messageId: string]; resend: [messageId: string] }>();
const { t, te, locale } = useI18n();
const { productList } = useWorkspace();
/** A ticket leaves triage to any product of the agent (ADR-0067 §2): its name, from the products the agent works in. */
const productName = (id: string): string | undefined => productList.value.find((product) => product.id === id)?.name;

type Message = AgentTicketView['messages'][number];
const isBounced = (reply: NonNullable<Message['reply']>): boolean => reply.status === 'FAILED' && reply.failureReason === 'BOUNCED';
/** The words of a delivery state; a scheduled reply whose time has come is already being sent, whatever the last read said. */
const deliveryText = (reply: NonNullable<Message['reply']>, now: number): string => {
  if (isBounced(reply)) {
    // ADR-0061 §4: the reply left and did not arrive, which is not «could not be sent»; the reason is the bounce code, worded here.
    const reason = bounceReasonKey(reply.bounceCode);
    return reason === undefined ? t('tickets.delivery.BOUNCED') : `${t('tickets.delivery.BOUNCED')}: ${t(reason)}`;
  }
  if (reply.status === 'FAILED' && reply.failureReason) return `${t('tickets.delivery.FAILED')}: ${t(`tickets.delivery.failure.${reply.failureReason}`)}`;
  if (reply.status !== 'SCHEDULED') return t(`tickets.delivery.${reply.status}`);
  if (reply.commonReplyId) return heldText(reply.commonReplyId);
  const seconds = secondsUntil(reply.sendAt, now);
  return seconds === 0 ? t('tickets.delivery.SCHEDULED_DUE') : t('tickets.delivery.SCHEDULED', { seconds });
};

/**
 * A reply of a common reply (ADR-0076 §5) leaves with the others and is undone only from the common reply: no undo of its own and no countdown, which would count
 * the hour-long hold. While SCHEDULED it says where the common reply is, read from it on every change of the reply and, while it is being prepared, at the cadence
 * the conversation is read (every two seconds): being prepared, then the shared instant once released. When it cannot be read (who is not of its help desk), it
 * says that the reply leaves with the others, and it is not asked again until the reply changes.
 */
const api = useApi();
const commonReplies = ref<Record<string, Pick<CommonReply, 'status' | 'sendAt'>>>({});
const heldScheduled = computed(() => [
  ...new Set(props.messages.flatMap((message) => (message.reply?.status === 'SCHEDULED' && message.reply.commonReplyId ? [`${message.reply.commonReplyId} ${message.reply.sendAt}`] : []))),
]);
const heldIds = computed(() => [...new Set(heldScheduled.value.map((key) => key.split(' ')[0] as string))]);
const reading = new Set<string>();
let alive = true;
function readCommonReply(id: string): void {
  if (reading.has(id)) return;
  reading.add(id);
  api<CommonReply>(commonReplyUrl(id))
    .then((found) => {
      if (alive) commonReplies.value = { ...commonReplies.value, [id]: { status: found.status, sendAt: found.sendAt } };
    })
    .catch(() => undefined) // the reply still says what it said: it leaves with the others, or the last state read
    .finally(() => reading.delete(id));
}
watch(
  () => heldScheduled.value.join(','),
  () => heldIds.value.forEach(readCommonReply),
  { immediate: true },
);
usePolling(() => {
  for (const id of heldIds.value) if (commonReplies.value[id]?.status === 'PREPARING') readCommonReply(id);
}, 2000);
onBeforeUnmount(() => {
  alive = false;
});
function heldText(commonReplyId: string): string {
  const found = commonReplies.value[commonReplyId];
  if (found?.status === 'PREPARING') return t('tickets.delivery.commonReply.preparing');
  if (found?.status === 'RELEASED' && found.sendAt !== null) return t('tickets.delivery.commonReply.at', { time: new Intl.DateTimeFormat(locale.value, { timeStyle: 'medium', ...zoneOption() }).format(new Date(found.sendAt)) });
  return t('tickets.delivery.commonReply.together');
}
const timeline = computed(() => mergeTimeline(props.messages, props.facts));
/**
 * The body of a public message in its parts (ADR-0048 §6, ADR-0073 §1-§2): the text with its inline images, the signature folded behind «Firma» and the quote
 * folded as before. A message without e-mail offsets is all text.
 */
interface MessageBody { readonly text: readonly BodyRun[]; readonly signature: readonly BodyRun[]; readonly quote: readonly BodyRun[] }
const bodyOf = (message: Message): MessageBody => {
  const parts = splitEmailBody(message.body, { signatureStart: message.email?.signatureStart, quoteStart: message.email?.quoteStart });
  const images = message.email?.inlineImages ?? [];
  // ADR-0108 §4-§5: the link marks of an e-mail or an imported message, in every part; the quote keeps its image markers as text, as before.
  const links = message.links ?? [];
  // ADR-0137 §5-§6: the data tables of an e-mail, in every part; each is drawn apart in a fixed-width font.
  const tables = message.tables ?? [];
  return {
    text: bodyRuns(parts.text, 0, images, message.attachments, links, tables),
    signature: parts.signature === '' ? [] : bodyRuns(parts.signature, parts.signatureStart, images, message.attachments, links, tables),
    quote: parts.quote === '' ? [] : bodyRuns(parts.quote, message.body.length - parts.quote.length, [], message.attachments, links, tables),
  };
};
const hasTable = (runs: readonly BodyRun[]): boolean => runs.some((run) => run.kind === 'table');
/** A part with no table is drawn as one paragraph of segments, as it always was. */
const segmentsOf = (runs: readonly BodyRun[]): readonly BodySegment[] => runs.flatMap((run) => (run.kind === 'inline' ? run.segments : []));
const bodies = computed(() => new Map(props.messages.map((message) => [message.id, bodyOf(message)])));
const bodyText = (message: Message): MessageBody => bodies.value.get(message.id) ?? bodyOf(message);
/**
 * ADR-0087 §8: what an agent wrote in the subset (`MARKDOWN`) is drawn by `MessageMarkdown`, its reply's signature too (A7: in the format of the body); a PLAIN
 * message, including an agent's from before, keeps the path it had. An inline image shows through the preview route of the message's own file and an inline
 * file is its download chip, while the file can be shown; the files the text shows in its place are not listed again under it.
 */
const isMarkdown = (message: Message): boolean => message.bodyFormat === 'MARKDOWN';
const fileOf = (message: Message, attachmentId: string) => message.attachments.find((attachment) => attachment.id === attachmentId);
const imageSourceOf = (message: Message) => (attachmentId: string): string | undefined => {
  const file = fileOf(message, attachmentId);
  return file !== undefined && !isExpired(file) && isPreviewable(file) ? attachmentUrl(props.ticketId, attachmentId, true) : undefined;
};
const fileHrefOf = (message: Message) => (attachmentId: string): string | undefined => {
  const file = fileOf(message, attachmentId);
  return file !== undefined && !isExpired(file) && isDownloadable(file) ? attachmentUrl(props.ticketId, attachmentId) : undefined;
};
/**
 * A signature's images are files of the product's signature, never of the ticket (ADR-0087 §5): shown inline through the product's route, which any agent of the
 * product may read; a file the scanner holds back or removed since shows its words (`MessageMarkdown` falls back on a broken image).
 */
const signatureImageSource = (attachmentId: string): string | undefined => (props.productId === undefined || props.productId === '' ? undefined : signatureFileUrl(props.productId, attachmentId, true));
const inlineIds = computed(() => new Map(props.messages.map((message) => [message.id, isMarkdown(message) ? inlineAttachmentIds(message.body) : new Set<string>()])));
const listedAttachments = (message: Message): Message['attachments'] => {
  const inline = inlineIds.value.get(message.id);
  return inline === undefined || inline.size === 0 ? message.attachments : message.attachments.filter((attachment) => !inline.has(attachment.id));
};
// ADR-0078 §4: an author imported from another help desk is only the name it had there, never an agent of the directory.
const author = (message: Message, contactName: string, lookup: Lookup): string => {
  const { author: by } = message;
  if (by.type === 'IMPORTED') return by.displayName;
  if (by.type === 'AUTOMATION') {
    const name = props.automationRuleName?.(by.id);
    return name === undefined ? t('tickets.activity.actor.AUTOMATION') : t('tickets.activity.actor.automationRule', { name });
  }
  // ADR-0126 §3: the note an integration left (Linear, the only one today) is said by its name, never as an agent nor by the connection's id.
  if (by.type === 'INTEGRATION') return t('tickets.activity.actor.INTEGRATION');
  if (by.type !== 'CONTACT') return cellText(by.id, lookup.agentName(by.id));
  // ADR-0125 §1: a copy an internal request took of the origin's customer carries that customer's name (never their address); this ticket's contact is the requester.
  if (message.authorName !== undefined) return message.authorName;
  // ADR-0110 §5: on an INTERNAL ticket an agent of the origin product writes as the requester; the directory of this product may not know them, the origin of the request may.
  const writer = message.writtenByAgentId;
  return writer === undefined ? contactName : (lookup.agentName(writer) ?? props.requesterAgentName?.(writer) ?? contactName);
};
/** Whether the agent reading wrote the message: only an agent by id can be (an imported author never is). */
const writtenByMe = (message: Message, meId: string | undefined): boolean => message.author.type === 'AGENT' && message.author.id === meId;
</script>

<template>
  <ol
    class="thread"
    :aria-label="t(facts.length > 0 ? 'tickets.activity.allLabel' : 'tickets.message.conversation')"
  >
    <template
      v-for="item in timeline"
      :key="item.kind === 'fact' ? `fact-${item.fact.id}` : item.message.id"
    >
    <li
      v-if="item.kind === 'fact'"
      class="thread__item thread__item--fact"
    >
      <ActivityFact
        :entry="item.fact"
        :lookup="lookup"
        :contact-id="contactId"
        :contact-name="contactName"
        :product-name="productName"
        :automation-rule-name="automationRuleName"
        :ticket-number="ticketNumber"
        :custom-field-label="customFieldLabel"
        :file-names-of="fileNamesOf"
      />
    </li>
    <li
      v-else
      class="thread__item"
    >
      <InternalNote
        v-if="item.message.visibility === 'INTERNAL'"
        :author="author(item.message, contactName, lookup)"
        :created-at="item.message.createdAt"
        :body="item.message.body"
        :links="item.message.links"
        :via-mcp-client="item.message.viaMcpClient"
      >
        <template
          v-if="isMarkdown(item.message)"
          #default
        >
          <MessageMarkdown
            :body="item.message.body"
            :image-source="imageSourceOf(item.message)"
            :file-href="fileHrefOf(item.message)"
          />
        </template>
      </InternalNote>
      <MessageAttachments
        v-if="item.message.visibility === 'INTERNAL'"
        :ticket-id="ticketId"
        :attachments="listedAttachments(item.message)"
      />
      <article
        v-else
        class="message"
        :class="item.message.author.type === 'CONTACT' ? 'message--customer' : 'message--reply'"
        :aria-label="t(item.message.author.type === 'CONTACT' ? 'tickets.message.customerOf' : 'tickets.message.replyOf', { author: author(item.message, contactName, lookup) })"
      >
        <header class="message__head">
          <span
            class="message__label"
            data-part="label"
          >{{ t(item.message.author.type === 'CONTACT' ? 'tickets.message.customer' : 'tickets.message.reply') }}</span>
          <span
            class="message__visibility"
            data-part="visibility"
          >{{ t('tickets.message.public') }}</span>
        </header>
        <p
          v-if="item.message.email && !item.message.email.senderAuthenticated"
          class="message__unverified"
          data-part="unverified-sender"
          :title="t('tickets.email.unverifiedHint')"
        >
          {{ t('tickets.email.unverified') }}
        </p>
        <div
          v-if="isMarkdown(item.message)"
          class="message__body message__body--rich"
          data-part="body"
        >
          <MessageMarkdown
            :body="item.message.body"
            :image-source="imageSourceOf(item.message)"
            :file-href="fileHrefOf(item.message)"
          />
        </div>
        <p
          v-else-if="!hasTable(bodyText(item.message).text)"
          class="message__body"
          data-part="body"
        ><EmailText
          :ticket-id="ticketId"
          :segments="segmentsOf(bodyText(item.message).text)"
        /></p>
        <div
          v-else
          class="message__body message__body--tabled"
          data-part="body"
        >
          <template
            v-for="(run, index) in bodyText(item.message).text"
            :key="index"
          >
            <span
              v-if="run.kind === 'inline'"
              class="message__run"
            ><EmailText
              :ticket-id="ticketId"
              :segments="run.segments"
            /></span>
            <EmailTable
              v-else
              :text="run.text"
            />
          </template>
        </div>
        <details
          v-if="bodyText(item.message).signature.length > 0"
          class="message__quote"
          data-part="customer-signature"
        >
          <summary>{{ t('tickets.email.signature') }}</summary>
          <p
            v-if="!hasTable(bodyText(item.message).signature)"
            class="message__body"
          ><EmailText
            :ticket-id="ticketId"
            :segments="segmentsOf(bodyText(item.message).signature)"
            compact
          /></p>
          <div
            v-else
            class="message__body message__body--tabled"
          >
            <template
              v-for="(run, index) in bodyText(item.message).signature"
              :key="index"
            >
              <span
                v-if="run.kind === 'inline'"
                class="message__run"
              ><EmailText
                :ticket-id="ticketId"
                :segments="run.segments"
                compact
              /></span>
              <EmailTable
                v-else
                :text="run.text"
              />
            </template>
          </div>
        </details>
        <details
          v-if="bodyText(item.message).quote.length > 0"
          class="message__quote"
          data-part="quoted"
        >
          <summary>{{ t('tickets.email.showQuoted') }}</summary>
          <p
            v-if="!hasTable(bodyText(item.message).quote)"
            class="message__body"
          ><EmailText
            :ticket-id="ticketId"
            :segments="segmentsOf(bodyText(item.message).quote)"
          /></p>
          <div
            v-else
            class="message__body message__body--tabled"
          >
            <template
              v-for="(run, index) in bodyText(item.message).quote"
              :key="index"
            >
              <span
                v-if="run.kind === 'inline'"
                class="message__run"
              ><EmailText
                :ticket-id="ticketId"
                :segments="run.segments"
              /></span>
              <EmailTable
                v-else
                :text="run.text"
              />
            </template>
          </div>
        </details>
        <p
          v-if="item.message.email?.truncated"
          class="message__note"
          data-part="truncated"
        >
          {{ t('tickets.email.truncated') }}
        </p>
        <ul
          v-if="item.message.email && item.message.email.rejectedAttachments.length > 0"
          class="message__note"
          data-part="rejected-attachments"
        >
          <li
            v-for="(file, index) in item.message.email.rejectedAttachments"
            :key="index"
          >
            {{ t('tickets.email.rejected', { name: file.filename, size: formatBytes(file.size, locale), reason: t(`tickets.email.rejectedReason.${file.reason}`) }) }}
          </li>
        </ul>
        <MessageAttachments
          :ticket-id="ticketId"
          :attachments="listedAttachments(item.message)"
          :field-label-of="customFieldLabel"
        />
        <div
          v-if="item.message.reply?.signature && isMarkdown(item.message)"
          class="message__signature message__signature--rich"
          data-part="signature"
          :aria-label="t('tickets.delivery.signature')"
        >
          <MessageMarkdown
            :body="item.message.reply.signature"
            :image-source="signatureImageSource"
            compact
          />
        </div>
        <p
          v-else-if="item.message.reply?.signature"
          class="message__signature"
          data-part="signature"
          :aria-label="t('tickets.delivery.signature')"
        ><LinkedText :text="item.message.reply.signature" /></p>
        <!-- ADR-0150 §5: the agent's own e-mail, recorded as an answer already sent: Tasuke sent nothing, so no delivery state and no resend or undo. -->
        <div
          v-if="item.message.reply?.fromAgentEmail"
          class="delivery delivery--sent"
          data-part="agent-email"
          role="status"
        >{{ t('tickets.delivery.fromAgentEmail') }}</div>
        <div
          v-else-if="item.message.reply"
          class="delivery"
          :class="`delivery--${item.message.reply.status.toLowerCase()}`"
          data-part="delivery"
          :data-status="item.message.reply.status"
          :data-waiting="item.message.reply.status === 'SENDING' && item.message.reply.waitingForChannelSince ? 'channel' : undefined"
          :data-bounced="isBounced(item.message.reply) ? 'true' : undefined"
          role="status"
        >
          <span
            v-if="item.message.reply.commonReplyId"
            class="delivery__mark"
            data-part="common-reply-mark"
          >{{ t('tickets.delivery.commonReply.mark') }}</span>
          <span
            v-if="item.message.reply.requestMissingFields"
            class="delivery__mark"
            data-part="fields-link-mark"
          >{{ t('tickets.delivery.fieldsLink') }}</span>
          <span class="delivery__state">{{ deliveryText(item.message.reply, now) }}</span>
          <span
            v-if="item.message.reply.status === 'SENT' && item.message.reply.deliveryDelayedAt"
            class="delivery__wait"
            data-part="delivery-delayed"
          >{{ t('tickets.delivery.delayed', { at: formatDateTime(item.message.reply.deliveryDelayedAt, locale) }) }}</span>
          <span
            v-if="item.message.reply.status === 'SENDING' && item.message.reply.waitingForChannelSince"
            class="delivery__wait"
            data-part="channel-wait"
          >{{ t('tickets.delivery.waitingForChannel', { since: formatDateTime(item.message.reply.waitingForChannelSince, locale) }) }}</span>
          <UiButton
            v-if="item.message.reply.status === 'SCHEDULED' && !item.message.reply.commonReplyId && writtenByMe(item.message, meId) && secondsUntil(item.message.reply.sendAt, now) > 0"
            variant="quiet"
            data-part="undo"
            :busy="replyBusy === item.message.id"
            @click="$emit('undo', item.message.id)"
          >
            {{ t('tickets.delivery.undo') }}
          </UiButton>
          <UiButton
            v-if="item.message.reply.status === 'FAILED' && canReply"
            variant="quiet"
            data-part="resend"
            :busy="replyBusy === item.message.id"
            @click="$emit('resend', item.message.id)"
          >
            {{ t('tickets.delivery.resend') }}
          </UiButton>
        </div>
        <TicketLinkMarks
          part="message-links"
          :marks="messageLinkMarks(item.message)"
        />
        <footer class="message__foot">
          <span data-part="author">{{ author(item.message, contactName, lookup) }}</span>
          <!-- ADR-0153 §8: the agent's AI assistant wrote this reply; shown to agents only. -->
          <span
            v-if="item.message.reply?.viaMcpClient"
            data-part="via-mcp-client"
          >{{ t('tickets.message.viaClient', { client: aiAssistantText(t, te, item.message.reply.viaMcpClient, 'name') }) }}</span>
          <time :datetime="item.message.createdAt">{{ formatDateTime(item.message.createdAt, locale) }}</time>
          <UiButton
            v-if="canSplit && item.message.author.type === 'CONTACT'"
            class="message__split"
            variant="quiet"
            data-part="split"
            :busy="splitting === item.message.id"
            @click="$emit('split', item.message.id)"
          >
            <UiIcon
              name="split"
              :size="16"
            />
            {{ t('tickets.message.split') }}
          </UiButton>
        </footer>
      </article>
      <TicketLinkMarks
        v-if="item.message.visibility === 'INTERNAL'"
        part="message-links"
        :marks="messageLinkMarks(item.message)"
      />
    </li>
    </template>
  </ol>
</template>

<style scoped>
.thread {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A fact of the history among the messages: a quiet line on the canvas, not a card. */
.thread__item--fact {
  border-inline-start: 2px solid var(--color-line-strong);
}

.message {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

/* The signature that leaves with a reply (ADR-0048 §8), set apart from what the agent wrote. */
.message__signature {
  margin-block-start: var(--space-2);
  padding-block-start: var(--space-2);
  border-block-start: 1px dashed var(--color-line);
  white-space: pre-wrap;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* Where a reply is on its way to the customer: a state with its colour and, while it can be, the undo or the resend. */
.delivery {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-block-start: var(--space-2);
  padding-inline-start: var(--space-2);
  font-size: var(--text-sm);
}

.delivery--scheduled .delivery__state { color: var(--seal-waiting); }
.delivery--sending .delivery__state { color: var(--seal-open); }
.delivery--sent .delivery__state { color: var(--seal-solved); }
.delivery--failed .delivery__state { color: var(--triage-urgent); }
.delivery--cancelled { color: var(--color-ink-muted); }

.delivery__wait {
  color: var(--color-ink-muted);
}

.delivery__state {
  font-weight: 600;
}

/* A reply of a common reply: a chip with its words (sunken ground, small radius, label type), never colour alone. */
.delivery__mark {
  padding: 0 var(--space-1);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
}

/* What the help desk said to the customer is set a little in, so the two voices have their own column. */
.message--reply {
  margin-inline-start: var(--space-5);
}

.message__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
}

.message__label {
  font-weight: 700;
}

.message__visibility {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  border: 1px solid var(--color-ink);
  border-radius: var(--radius-sm);
}

.message__body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

/* ADR-0137 §6: a body with a data table leaves the width to each table (`EmailTable`), which scrolls on its own; its words keep the measure of the rest. */
.message__body--tabled {
  max-inline-size: none;
}

.message__run {
  display: block;
  max-inline-size: 70ch;
}

.message__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  margin-top: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.message__split {
  margin-inline-start: auto;
  min-height: 2.25rem;
}

.message__unverified {
  margin: 0 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--triage-urgent-ink);
}

/* A drawn markdown body or signature keeps its own paragraphs and lists. */
.message__body--rich,
.message__signature--rich {
  white-space: normal;
}

.message__quote summary,
.message__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.message__quote > .message__body {
  color: var(--color-ink-muted);
}
</style>
