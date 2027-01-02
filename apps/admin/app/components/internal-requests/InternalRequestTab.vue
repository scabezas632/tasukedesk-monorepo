<script setup lang="ts">
import { computed } from 'vue';
import type { TicketDependency } from '@tasuke/sdk';
import { internalRequestAttachmentUrl, isDownloadable, isExpired, isPreviewable } from '../../utils/attachments';
import { dependencyStateKey } from '../../utils/internal-requests';
import { inlineAttachmentIds } from '../../utils/rich-text';
import { formatDateTime } from '../../utils/format';
import { agentMark } from '../../utils/select-marks';
import { waitSince } from '../../utils/triage';
import LinkedText from '../tickets/LinkedText.vue';
import MessageAttachments from '../tickets/MessageAttachments.vue';
import MessageMarkdown from '../tickets/MessageMarkdown.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import ThreadEntry from '../tickets/ThreadEntry.vue';
import UiNotice from '../ui/UiNotice.vue';
import InternalRequestComposer from './InternalRequestComposer.vue';

/**
 * The tab of one request to another product, in the activity of the origin ticket (ADR-0110 §4, §5). An info band first (the product, the subject, who opened it and when, that the
 * customer never sees the tab, and the state of the dependent ticket as its seal), then its PUBLIC conversation as message cards on the canvas (never its internal notes, golden
 * rule 2) with their files (the images of a MARKDOWN message in place, the rest as download chips, all through the route of the request, which every reader of
 * `originTicketId` may use), then the composer for the interlocutor (`canReply`: the assignee of `originNumber`), or a line saying who answers. An agent who cannot read the dependent ticket sees its
 * number and product alone. Presentational: `send` performs a message and says whether it went through.
 * Who wrote each message reads at a glance (ADR-0158 §7): this ticket's side (the requester) on the trailing lane, the other product on the leading one, each author's
 * mark outside the card (an agent's initials in the tone of their id, a product's in the neutral tone) and the product of their side as a chip in the card's head.
 */
const props = withDefaults(
  defineProps<{ dependency: TicketDependency; openerName: string; originTicketId: string; originNumber: string; originProductName?: string; now: number; send: (body: string) => Promise<boolean> }>(),
  { originProductName: undefined },
);
const { t, locale } = useI18n();

const product = computed(() => props.dependency.productName);
const readable = computed(() => props.dependency.subject !== null || props.dependency.statusCategory !== null || props.dependency.messages.length > 0);
const stateKey = computed(() => dependencyStateKey(props.dependency));
const band = computed(() => {
  if (!readable.value) return t('internalRequests.tab.bandUnreadable', { number: props.dependency.number, product: product.value });
  const wait = waitSince(props.dependency.openedAt, props.now);
  const time = t(`tickets.tape.waited.${wait.unit}`, { n: wait.count }, wait.count);
  const subject = props.dependency.contentWithheld === true ? t('tickets.frozen.title') : props.dependency.subject; // ADR-0191 §5
  const params = { product: product.value, subject: subject ?? '', name: props.openerName, time };
  return t(subject === null ? 'internalRequests.tab.bandNoSubject' : 'internalRequests.tab.band', params);
});
type RequestMessage = TicketDependency['messages'][number];
/** Each side signs with its product: the requester's messages come from this ticket's product, the rest from the other one. */
const productOf = (message: RequestMessage): string | undefined => (message.author.kind === 'REQUESTER' ? props.originProductName : product.value);
const laneOf = (message: RequestMessage): 'start' | 'end' => (message.author.kind === 'REQUESTER' ? 'end' : 'start');
const markOf = (message: RequestMessage) => agentMark(message.author.displayName, message.author.agentId === null ? {} : { agentId: message.author.agentId });
const urlOf = (attachmentId: string, inline: boolean): string => internalRequestAttachmentUrl(props.originTicketId, props.dependency.ticketId, attachmentId, inline);
const fileOf = (message: RequestMessage, attachmentId: string) => message.attachments.find((attachment) => attachment.id === attachmentId);
/** The images a MARKDOWN message shows in place, while they can be shown; any other reference shows its words (`MessageMarkdown`). */
const imageSourceOf = (message: RequestMessage) => (attachmentId: string): string | undefined => {
  const file = fileOf(message, attachmentId);
  return file !== undefined && !isExpired(file) && isPreviewable(file) ? urlOf(attachmentId, true) : undefined;
};
const fileHrefOf = (message: RequestMessage) => (attachmentId: string): string | undefined => {
  const file = fileOf(message, attachmentId);
  return file !== undefined && !isExpired(file) && isDownloadable(file) ? urlOf(attachmentId, false) : undefined;
};
const fileUnscannableOf = (message: RequestMessage) => (attachmentId: string): boolean => fileOf(message, attachmentId)?.scanStatus === 'UNSCANNABLE';
/** The files the text does not already show in its place. */
const listedAttachments = (message: RequestMessage): RequestMessage['attachments'] => {
  if (message.bodyFormat !== 'MARKDOWN') return message.attachments;
  const inline = inlineAttachmentIds(message.body);
  return message.attachments.filter((attachment) => !inline.has(attachment.id));
};
</script>

<template>
  <div
    class="request-tab"
    :data-dependency-id="dependency.ticketId"
  >
    <UiNotice
      tone="info"
      flush
      silent
      data-part="request-band"
    >
      {{ band }}
      <template
        v-if="stateKey"
        #actions
      >
        <span
          class="request-tab__state"
          data-part="request-state"
        >
          <StatusSeal
            v-if="dependency.statusCategory !== null && !dependency.discarded"
            :category="dependency.statusCategory"
            :name="t(stateKey)"
          />
          <template v-else>{{ t(stateKey) }}</template>
        </span>
      </template>
    </UiNotice>
    <div
      v-if="readable"
      class="request-tab__body"
    >
      <section
        class="request-tab__thread"
        :aria-label="t('internalRequests.tab.thread', { product })"
      >
        <p
          v-if="dependency.earlierMessagesOmitted"
          class="request-tab__note"
          data-part="request-omitted"
        >
          {{ t('internalRequests.tab.earlierOmitted') }}
        </p>
        <ol
          v-if="dependency.messages.length > 0"
          class="request-tab__messages"
        >
          <ThreadEntry
            v-for="message in dependency.messages"
            :key="message.id"
            data-part="request-entry"
            :lane="laneOf(message)"
            :mark="markOf(message)"
          >
            <article
              class="request-tab__message"
              :data-author="message.author.kind"
              data-part="request-message"
            >
              <header class="request-tab__head">
                <span
                  class="request-tab__author"
                  data-part="request-author"
                >{{ message.author.displayName }}</span>
                <span
                  v-if="productOf(message) !== undefined"
                  class="request-tab__product"
                  data-part="request-product"
                >{{ productOf(message) }}</span>
                <time
                  class="request-tab__time"
                  :datetime="message.createdAt"
                >{{ formatDateTime(message.createdAt, locale) }}</time>
              </header>
              <MessageMarkdown
                v-if="message.bodyFormat === 'MARKDOWN'"
                class="request-tab__text"
                :body="message.body"
                :image-source="imageSourceOf(message)"
                :file-href="fileHrefOf(message)"
                :file-unscannable="fileUnscannableOf(message)"
              />
              <p
                v-else
                class="request-tab__text request-tab__text--plain"
              >
                <LinkedText :text="message.body" />
              </p>
              <MessageAttachments
                v-if="listedAttachments(message).length > 0"
                :ticket-id="dependency.ticketId"
                :attachments="listedAttachments(message)"
                :url-of="urlOf"
              />
            </article>
          </ThreadEntry>
        </ol>
        <p
          v-else
          class="request-tab__note"
          data-part="request-empty"
        >
          {{ t('internalRequests.tab.noMessages') }}
        </p>
        <p class="request-tab__note">
          {{ t('internalRequests.tab.notesHidden', { product }) }}
        </p>
      </section>
      <InternalRequestComposer
        v-if="dependency.canReply"
        :product-name="product"
        :origin-number="originNumber"
        :send="send"
      />
      <p
        v-else
        class="request-tab__note"
        data-part="request-interlocutor"
      >
        {{ t('internalRequests.tab.interlocutor', { product, number: originNumber, name: dependency.interlocutor.displayName }) }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.request-tab {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.request-tab__state {
  display: inline-flex;
  align-items: center;
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The conversation lies on the canvas, as the customer's does: the messages are white cards on it. */
.request-tab__body {
  display: grid;
  flex: 1;
  align-content: start;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--color-ground);
}

.request-tab__thread {
  display: grid;
  gap: var(--space-3);
}

.request-tab__messages {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* As in the ticket conversation (ADR-0158 §4): a raised surface whose corner towards its author's mark is square. */
.request-tab__message {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.request-tab__messages [data-lane='start'] .request-tab__message {
  border-start-start-radius: var(--radius-sm);
}

.request-tab__messages [data-lane='end'] .request-tab__message {
  border-start-end-radius: var(--radius-sm);
}

.request-tab__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  margin: 0 0 var(--space-2);
  font-size: var(--text-sm);
}

.request-tab__author {
  font-weight: 700;
}

/* The product of the side, a quiet sunken chip: a word, never a colour. */
.request-tab__product {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.request-tab__time {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
}

.request-tab__text {
  max-inline-size: 70ch;
  overflow-wrap: anywhere;
}

.request-tab__text--plain {
  margin: 0;
  white-space: pre-wrap;
}

.request-tab__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
