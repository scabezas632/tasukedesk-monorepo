<script setup lang="ts">
import { computed } from 'vue';
import type { TicketDependency } from '@tasuke/sdk';
import { dependencyStateKey } from '../../utils/internal-requests';
import { formatDateTime } from '../../utils/format';
import { ticketPath } from '../../utils/ticket-links';
import { waitSince } from '../../utils/triage';
import LinkedText from '../tickets/LinkedText.vue';
import MessageMarkdown from '../tickets/MessageMarkdown.vue';
import InternalRequestComposer from './InternalRequestComposer.vue';

/**
 * One request to another product, as the origin ticket shows it (ADR-0110 §4, §5): the product, the number and subject of its ticket, its state by category («Esperando tu respuesta»
 * when it waits on this side), who opened it and when, its PUBLIC conversation (never its internal notes, golden rule 2) and who answers it now: the current interlocutor, the
 * assignee of this ticket. Only the interlocutor (`canReply`) gets the composer, which writes to the other product and never to the customer of this ticket. An agent who cannot read
 * the dependent ticket sees its number and product alone. Presentational: `send` performs the message, the parent reads the dependencies again.
 */
const props = withDefaults(defineProps<{ dependency: TicketDependency; openerName: string; customerName: string; now: number; send: (body: string) => Promise<boolean>; busy?: boolean; headingLevel?: 3 | 4 }>(), {
  busy: false,
  headingLevel: 4,
});
const { t, locale } = useI18n();

const readable = computed(() => props.dependency.subject !== null || props.dependency.statusCategory !== null || props.dependency.messages.length > 0);
const stateKey = computed(() => dependencyStateKey(props.dependency));
const opened = computed(() => {
  const wait = waitSince(props.dependency.openedAt, props.now);
  return t('internalRequests.card.opened', { name: props.openerName, time: t(`tickets.tape.waited.${wait.unit}`, { n: wait.count }, wait.count) });
});
const product = computed(() => props.dependency.productName);
const noImage = (): undefined => undefined;
</script>

<template>
  <article
    class="request"
    :data-dependency-id="dependency.ticketId"
    :data-state="stateKey === undefined ? 'unknown' : dependency.statusCategory ?? 'unknown'"
    :aria-label="t('internalRequests.card.label', { number: dependency.number, product })"
  >
    <header class="request__head">
      <span
        class="request__product"
        data-part="request-product"
      >{{ product }}</span>
      <component
        :is="`h${headingLevel}`"
        class="request__title"
      >
        <NuxtLink
          v-if="readable"
          class="request__number"
          data-part="request-number"
          :to="ticketPath(dependency.ticketId)"
        >
          {{ dependency.number }}
        </NuxtLink>
        <span
          v-else
          class="request__number"
          data-part="request-number"
        >{{ dependency.number }}</span>
        <span
          v-if="dependency.subject"
          class="request__subject"
          data-part="request-subject"
        >{{ dependency.subject }}</span>
      </component>
      <span
        v-if="stateKey"
        class="request__state"
        data-part="request-state"
        :data-waiting="dependency.statusCategory === 'WAITING_CUSTOMER' && !dependency.discarded ? 'true' : undefined"
      >{{ t(stateKey) }}</span>
    </header>
    <p
      class="request__meta"
      data-part="request-opened"
      :title="formatDateTime(dependency.openedAt, locale)"
    >
      {{ opened }}
    </p>
    <template v-if="readable">
      <section
        class="request__thread"
        :aria-label="t('internalRequests.card.thread', { product })"
      >
        <p class="request__thread-title">
          {{ t('internalRequests.card.thread', { product }) }}
        </p>
        <p class="request__note">
          {{ t('internalRequests.card.notesHidden', { product }) }}
        </p>
        <p
          v-if="dependency.earlierMessagesOmitted"
          class="request__note"
          data-part="request-omitted"
        >
          {{ t('internalRequests.card.earlierOmitted') }}
        </p>
        <ol
          v-if="dependency.messages.length > 0"
          class="request__messages"
        >
          <li
            v-for="message in dependency.messages"
            :key="message.id"
            class="request__message"
            :data-author="message.author.kind"
            data-part="request-message"
          >
            <p class="request__author">
              <span data-part="request-author">{{ message.author.displayName }}</span>
              <time
                class="request__time"
                :datetime="message.createdAt"
              >{{ formatDateTime(message.createdAt, locale) }}</time>
            </p>
            <MessageMarkdown
              v-if="message.bodyFormat === 'MARKDOWN'"
              :body="message.body"
              :image-source="noImage"
            />
            <p
              v-else
              class="request__body"
            >
              <LinkedText :text="message.body" />
            </p>
          </li>
        </ol>
        <p
          v-else
          class="request__note"
          data-part="request-empty"
        >
          {{ t('internalRequests.card.noMessages') }}
        </p>
      </section>
      <p
        class="request__interlocutor"
        data-part="request-interlocutor"
      >
        {{ t('internalRequests.card.interlocutor', { product, number: dependency.number, name: dependency.interlocutor.displayName }) }}
      </p>
      <InternalRequestComposer
        v-if="dependency.canReply"
        :product-name="product"
        :customer-name="customerName"
        :busy="busy"
        :send="send"
      />
    </template>
  </article>
</template>

<style scoped>
.request {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
}

.request__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

/* The product of the dependency, a badge: its name in words, set apart from the number by its edge. */
.request__product {
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.request__title {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  font-size: var(--text-md);
}

.request__number {
  font-weight: 600;
}

a.request__number {
  color: var(--color-link);
  text-decoration: underline;
}

.request__subject {
  overflow-wrap: anywhere;
}

/* The state in words in a box; waiting on this side is washed too, never by color alone. */
.request__state {
  margin-inline-start: auto;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.request__state[data-waiting='true'] {
  background: var(--color-warning-bg);
}

.request__meta,
.request__note,
.request__interlocutor {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.request__thread {
  display: grid;
  gap: var(--space-1);
}

.request__thread-title {
  margin: 0;
  font-weight: 600;
}

.request__messages {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.request__message {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2);
  border-inline-start: 3px solid var(--color-line);
}

.request__message[data-author='PRODUCT'] {
  border-inline-start-color: var(--color-line-strong);
}

.request__author {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.request__time {
  font-weight: 400;
  color: var(--color-ink-muted);
}

.request__body {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
