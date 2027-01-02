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
import { emailHistoryOf, type HistoryMessage } from '../../utils/email-history';
import { mergeTimeline } from '../../utils/ticket-activity';
import { listAvatarOf } from '../../utils/agent-avatar';
import { agentMark, type SelectMark } from '../../utils/select-marks';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';
import ActivityFact from './ActivityFact.vue';
import EmailHistory from './EmailHistory.vue';
import EmailTable from './EmailTable.vue';
import EmailText from './EmailText.vue';
import InternalNote from './InternalNote.vue';
import LinkedText from './LinkedText.vue';
import MessageAttachments from './MessageAttachments.vue';
import TicketLinkMarks from './TicketLinkMarks.vue';
import ThreadEntry from './ThreadEntry.vue';
import { messageLinkMarks } from '../../utils/ticket-links';
import MessageMarkdown from './MessageMarkdown.vue';

/**
 * The conversation. What the customer can read (a public message) and what only the team reads (an internal note) are drawn so that they cannot be mistaken for each other: a note
 * is a pale amber card pinned by an amber tape that says it does not reach the customer; a public message is a plain white one.
 * Who wrote each message reads at a glance (ADR-0158): the customer's side on the leading lane, the help desk on the trailing one, the author's mark outside the card,
 * and who, which side and when in the card's head. In «Todo» (ADR-0067 §1) the facts of the history are lines between the lanes, each where it happened.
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
/** ADR-0160 §2: the marks of a reply that left and of one that did not, so the two are never told apart by green and red alone. */
const DELIVERY_MARKS: Partial<Record<NonNullable<Message['reply']>['status'], IconName>> = { SENT: 'check', FAILED: 'triangle-alert' };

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
/**
 * ADR-0158 §6: «Enviada» is said for a few seconds when a reply leaves while the conversation is open; afterwards a sent reply says nothing of its delivery, it is
 * assumed sent. Only a change seen here counts: the statuses of the first read are taken as they are, never announced.
 */
const SENT_NOTICE_MS = 5000;
const justSent = ref<ReadonlySet<string>>(new Set());
const seenStatus = new Map<string, string>();
const sentTimers = new Map<string, ReturnType<typeof setTimeout>>();
function forgetSent(messageId: string): void {
  sentTimers.delete(messageId);
  justSent.value = new Set([...justSent.value].filter((id) => id !== messageId));
}
watch(
  () => props.messages.map((message) => `${message.id}:${message.reply?.status ?? ''}`).join(','),
  () => {
    for (const message of props.messages) {
      const status = message.reply?.status;
      if (status === undefined) continue;
      const before = seenStatus.get(message.id);
      seenStatus.set(message.id, status);
      if (status !== 'SENT' || before === undefined || before === 'SENT') continue;
      clearTimeout(sentTimers.get(message.id));
      justSent.value = new Set([...justSent.value, message.id]);
      sentTimers.set(
        message.id,
        setTimeout(() => forgetSent(message.id), SENT_NOTICE_MS),
      );
    }
  },
  { immediate: true },
);
/** A sent reply whose moment has passed: it shows no state. */
const quietSent = (message: Message): boolean => message.reply?.status === 'SENT' && !justSent.value.has(message.id);
/** Whether a reply still has something to say of its delivery: its state unless it is a quiet sent one, and the marks and the delay, which always stay. */
const showsDelivery = (message: Message): boolean => {
  const { reply } = message;
  if (reply == null) return false;
  return !quietSent(message) || reply.commonReplyId != null || reply.requestMissingFields === true || reply.deliveryDelayedAt != null;
};
onBeforeUnmount(() => {
  alive = false;
  for (const timer of sentTimers.values()) clearTimeout(timer);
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
 * folded as before. A message without e-mail offsets is all text. ADR-0167 §6: when the messages of the quote were told apart, they are the `history` above the
 * message, and the parts are those of its own text.
 */
interface MessageBody { readonly text: readonly BodyRun[]; readonly signature: readonly BodyRun[]; readonly quote: readonly BodyRun[]; readonly history: readonly HistoryMessage[] }
const bodyOf = (message: Message): MessageBody => {
  const { messages: history, ownEnd } = emailHistoryOf(message);
  const own = message.body.slice(0, ownEnd);
  const parts = splitEmailBody(own, { signatureStart: message.email?.signatureStart, quoteStart: message.email?.quoteStart });
  const images = message.email?.inlineImages ?? [];
  // ADR-0108 §4-§5: the link marks of an e-mail or an imported message, in every part; the quote keeps its image markers as text, as before.
  const links = message.links ?? [];
  // ADR-0137 §5-§6: the data tables of an e-mail, in every part; each is drawn apart in a fixed-width font.
  const tables = message.tables ?? [];
  return {
    text: bodyRuns(parts.text, 0, images, message.attachments, links, tables),
    signature: parts.signature === '' ? [] : bodyRuns(parts.signature, parts.signatureStart, images, message.attachments, links, tables),
    quote: parts.quote === '' ? [] : bodyRuns(parts.quote, own.length - parts.quote.length, [], message.attachments, links, tables),
    history,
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
const fileUnscannableOf = (message: Message) => (attachmentId: string): boolean => fileOf(message, attachmentId)?.scanStatus === 'UNSCANNABLE';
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
/** ADR-0158 §1: what the customer's side wrote leads; the help desk, its automations and its notes trail. */
const laneOf = (message: Message): 'start' | 'end' => (message.author.type === 'CONTACT' ? 'start' : 'end');
/** An agent of the origin product writing as the requester of an INTERNAL ticket (ADR-0110 §5); a copy of the origin's customer (ADR-0125 §1) is that customer. */
const requesterAgentOf = (message: Message): string | undefined => (message.author.type === 'CONTACT' && message.authorName === undefined ? message.writtenByAgentId : undefined);
/** ADR-0158 §3: the side a public message speaks for, said after its author. */
const sideOf = (message: Message): string => {
  if (message.author.type !== 'CONTACT') return t('tickets.message.side.DESK');
  return t(requesterAgentOf(message) === undefined ? 'tickets.message.side.CUSTOMER' : 'tickets.message.side.REQUESTER');
};
/**
 * ADR-0158 §2: the mark beside a message. An agent wears theirs (their image from the directory, or their initials in the tone of their id), and so does an agent
 * writing as the requester; the customer and an imported author their initials in the neutral tone; an automation or an integration, which is nobody, a plain disc,
 * and so is an agent the directory does not know (named «—»): a tone without a name would point at somebody nobody can tell.
 */
const markOf = (message: Message, name: string): SelectMark => {
  const { author: by } = message;
  if (by.type === 'AUTOMATION' || by.type === 'INTEGRATION') return { kind: 'initials', initials: '' };
  if (by.type === 'AGENT' && props.lookup.agentName(by.id) === undefined) return { kind: 'initials', initials: '' };
  const agentId = by.type === 'AGENT' ? by.id : requesterAgentOf(message);
  if (agentId === undefined) return agentMark(name);
  const agent = props.lookup.agent(agentId);
  return agentMark(name, { agentId, src: agent === undefined ? undefined : listAvatarOf(agent) });
};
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
    <template v-else>
    <EmailHistory
      v-if="bodyText(item.message).history.length > 0"
      class="thread__item"
      :ticket-id="ticketId"
      :messages="bodyText(item.message).history"
      :opening="item.message.id === messages[0]?.id"
    />
    <ThreadEntry
      class="thread__item"
      :lane="laneOf(item.message)"
      :mark="markOf(item.message, author(item.message, contactName, lookup))"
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
            :file-unscannable="fileUnscannableOf(item.message)"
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
        :data-delivery="item.message.reply?.status"
        :aria-label="t(item.message.author.type === 'CONTACT' ? 'tickets.message.customerOf' : 'tickets.message.replyOf', { author: author(item.message, contactName, lookup) })"
      >
        <header class="message__head">
          <span
            class="message__author"
            data-part="author"
          >{{ author(item.message, contactName, lookup) }}</span>
          <span
            class="message__side"
            data-part="side"
          >{{ sideOf(item.message) }}</span>
          <!-- ADR-0153 §8: the agent's AI assistant wrote this reply; shown to agents only. -->
          <span
            v-if="item.message.reply?.viaMcpClient"
            class="message__side"
            data-part="via-mcp-client"
          >{{ t('tickets.message.viaClient', { client: aiAssistantText(t, te, item.message.reply.viaMcpClient, 'name') }) }}</span>
          <time
            class="message__time"
            :datetime="item.message.createdAt"
          >{{ formatDateTime(item.message.createdAt, locale) }}</time>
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
            :file-unscannable="fileUnscannableOf(item.message)"
          />
        </div>
        <p
          v-else-if="bodyText(item.message).history.length > 0 && bodyText(item.message).text.length === 0"
          class="message__note"
          data-part="body"
        >
          {{ t('tickets.email.history.only') }}
        </p>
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
          v-else-if="item.message.reply && showsDelivery(item.message)"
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
          <span
            v-if="!quietSent(item.message)"
            class="delivery__state"
          ><UiIcon
            v-if="DELIVERY_MARKS[item.message.reply.status]"
            :name="DELIVERY_MARKS[item.message.reply.status]!"
            :size="16"
          />{{ deliveryText(item.message.reply, now) }}</span>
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
        <footer
          v-if="canSplit && item.message.author.type === 'CONTACT'"
          class="message__foot"
        >
          <UiButton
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
    </ThreadEntry>
    </template>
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

/* A fact of the history among the messages: a quiet line on the canvas, not a card, centred between two rules because it belongs to no side (ADR-0158 §1). */
.thread__item--fact {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.thread__item--fact::before,
.thread__item--fact::after {
  content: '';
  flex: 1 1 var(--space-5);
  border-block-start: 1px solid var(--color-line-strong);
}

.thread__item--fact > * {
  flex: 0 1 auto;
  max-inline-size: 75%;
}

/* A message is a raised surface on the canvas; the corner towards its author's mark is square, like a speech bubble (ADR-0158 §4). */
.message {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.thread [data-lane='start'] .message {
  border-start-start-radius: var(--radius-sm);
}

.thread [data-lane='end'] .message {
  border-start-end-radius: var(--radius-sm);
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
.delivery--sent .delivery__state { color: var(--color-success-ink); }
.delivery--failed .delivery__state { color: var(--color-error-line); }
.delivery--cancelled { color: var(--color-ink-muted); }

.delivery__wait {
  color: var(--color-ink-muted);
}

.delivery__state {
  font-weight: 600;
}

.delivery__state .icon {
  margin-inline-end: var(--space-1);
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

/* Who, which side and when, before the words (ADR-0158 §3). */
.message__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
}

.message__author {
  font-weight: 700;
}

.message__side {
  color: var(--color-ink-muted);
}

.message__time {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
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
