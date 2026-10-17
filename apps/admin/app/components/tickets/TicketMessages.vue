<script setup lang="ts">
import type { AgentTicketView } from '@tasuke/sdk';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { bounceReasonKey, secondsUntil } from '../../utils/delivery';
import { formatDateTime } from '../../utils/format';
import { formatBytes } from '../../utils/attachments';
import { splitQuote } from '../../utils/email-message';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import InternalNote from './InternalNote.vue';
import MessageAttachments from './MessageAttachments.vue';

/**
 * The conversation. What the customer can read (a public message) and what only the team reads (an internal note) are drawn so that they cannot be mistaken for each other: a note
 * is a pale amber card pinned by an amber tape that says it does not reach the customer; a public message is a plain white one that says it is public.
 */
withDefaults(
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
  }>(),
  { splitting: undefined, now: () => Date.now(), meId: undefined, canReply: false, replyBusy: undefined },
);
defineEmits<{ split: [messageId: string]; undo: [messageId: string]; resend: [messageId: string] }>();
const { t, locale } = useI18n();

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
  const seconds = secondsUntil(reply.sendAt, now);
  return seconds === 0 ? t('tickets.delivery.SCHEDULED_DUE') : t('tickets.delivery.SCHEDULED', { seconds });
};
const author = (message: Message, contactName: string, lookup: Lookup): string => (message.author.type === 'CONTACT' ? contactName : cellText(message.author.id, lookup.agentName(message.author.id)));
</script>

<template>
  <ol
    class="thread"
    :aria-label="t('tickets.message.conversation')"
  >
    <li
      v-for="message in messages"
      :key="message.id"
      class="thread__item"
    >
      <InternalNote
        v-if="message.visibility === 'INTERNAL'"
        :author="author(message, contactName, lookup)"
        :created-at="message.createdAt"
        :body="message.body"
      />
      <MessageAttachments
        v-if="message.visibility === 'INTERNAL'"
        :ticket-id="ticketId"
        :attachments="message.attachments"
      />
      <article
        v-else
        class="message"
        :class="message.author.type === 'CONTACT' ? 'message--customer' : 'message--reply'"
        :aria-label="t(message.author.type === 'CONTACT' ? 'tickets.message.customerOf' : 'tickets.message.replyOf', { author: author(message, contactName, lookup) })"
      >
        <header class="message__head">
          <span
            class="message__label"
            data-part="label"
          >{{ t(message.author.type === 'CONTACT' ? 'tickets.message.customer' : 'tickets.message.reply') }}</span>
          <span
            class="message__visibility"
            data-part="visibility"
          >{{ t('tickets.message.public') }}</span>
        </header>
        <p
          v-if="message.email && !message.email.senderAuthenticated"
          class="message__unverified"
          data-part="unverified-sender"
          :title="t('tickets.email.unverifiedHint')"
        >
          {{ t('tickets.email.unverified') }}
        </p>
        <p
          class="message__body"
          data-part="body"
        >{{ splitQuote(message.body, message.email?.quoteStart).visible }}</p>
        <details
          v-if="splitQuote(message.body, message.email?.quoteStart).quoted !== ''"
          class="message__quote"
          data-part="quoted"
        >
          <summary>{{ t('tickets.email.showQuoted') }}</summary>
          <p class="message__body">{{ splitQuote(message.body, message.email?.quoteStart).quoted }}</p>
        </details>
        <p
          v-if="message.email?.truncated"
          class="message__note"
          data-part="truncated"
        >
          {{ t('tickets.email.truncated') }}
        </p>
        <ul
          v-if="message.email && message.email.rejectedAttachments.length > 0"
          class="message__note"
          data-part="rejected-attachments"
        >
          <li
            v-for="(file, index) in message.email.rejectedAttachments"
            :key="index"
          >
            {{ t('tickets.email.rejected', { name: file.filename, size: formatBytes(file.size, locale), reason: t(`tickets.email.rejectedReason.${file.reason}`) }) }}
          </li>
        </ul>
        <MessageAttachments
          :ticket-id="ticketId"
          :attachments="message.attachments"
        />
        <p
          v-if="message.reply?.signature"
          class="message__signature"
          data-part="signature"
          :aria-label="t('tickets.delivery.signature')"
        >{{ message.reply.signature }}</p>
        <div
          v-if="message.reply"
          class="delivery"
          :class="`delivery--${message.reply.status.toLowerCase()}`"
          data-part="delivery"
          :data-status="message.reply.status"
          :data-waiting="message.reply.status === 'SENDING' && message.reply.waitingForChannelSince ? 'channel' : undefined"
          :data-bounced="isBounced(message.reply) ? 'true' : undefined"
          role="status"
        >
          <span class="delivery__state">{{ deliveryText(message.reply, now) }}</span>
          <span
            v-if="message.reply.status === 'SENT' && message.reply.deliveryDelayedAt"
            class="delivery__wait"
            data-part="delivery-delayed"
          >{{ t('tickets.delivery.delayed', { at: formatDateTime(message.reply.deliveryDelayedAt, locale) }) }}</span>
          <span
            v-if="message.reply.status === 'SENDING' && message.reply.waitingForChannelSince"
            class="delivery__wait"
            data-part="channel-wait"
          >{{ t('tickets.delivery.waitingForChannel', { since: formatDateTime(message.reply.waitingForChannelSince, locale) }) }}</span>
          <UiButton
            v-if="message.reply.status === 'SCHEDULED' && message.author.id === meId && secondsUntil(message.reply.sendAt, now) > 0"
            variant="quiet"
            data-part="undo"
            :busy="replyBusy === message.id"
            @click="$emit('undo', message.id)"
          >
            {{ t('tickets.delivery.undo') }}
          </UiButton>
          <UiButton
            v-if="message.reply.status === 'FAILED' && canReply"
            variant="quiet"
            data-part="resend"
            :busy="replyBusy === message.id"
            @click="$emit('resend', message.id)"
          >
            {{ t('tickets.delivery.resend') }}
          </UiButton>
        </div>
        <footer class="message__foot">
          <span data-part="author">{{ author(message, contactName, lookup) }}</span>
          <time :datetime="message.createdAt">{{ formatDateTime(message.createdAt, locale) }}</time>
          <UiButton
            v-if="canSplit && message.author.type === 'CONTACT'"
            class="message__split"
            variant="quiet"
            data-part="split"
            :busy="splitting === message.id"
            @click="$emit('split', message.id)"
          >
            <UiIcon
              name="split"
              :size="16"
            />
            {{ t('tickets.message.split') }}
          </UiButton>
        </footer>
      </article>
    </li>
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
  border-inline-start: 3px solid var(--color-line-strong);
  font-size: var(--text-sm);
}

.delivery--scheduled { border-color: var(--seal-waiting); }
.delivery--sending { border-color: var(--seal-open); }
.delivery--sent { border-color: var(--seal-solved); }
.delivery--failed { border-color: var(--triage-urgent); }
.delivery--cancelled { border-color: var(--color-line); color: var(--color-ink-muted); }

.delivery__wait {
  color: var(--color-ink-muted);
}

.delivery__state {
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

.message__quote summary,
.message__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.message__quote > .message__body {
  color: var(--color-ink-muted);
}
</style>
