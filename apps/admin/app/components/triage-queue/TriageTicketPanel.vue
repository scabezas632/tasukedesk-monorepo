<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TriageProductList, TriageTicketView } from '@tasuke/sdk';
import { type BodyRun, bodyRuns } from '../../utils/email-message';
import { formatDateTime } from '../../utils/format';
import { ticketLinkMarks } from '../../utils/ticket-links';
import EmailTable from '../tickets/EmailTable.vue';
import LinkedText from '../tickets/LinkedText.vue';
import TicketLinkMarks from '../tickets/TicketLinkMarks.vue';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';
import { isFrozen } from '../../utils/frozen-data';
import { ticketTitle } from '../../utils/ticket-people';
import FrozenNotice from '../privacy/FrozenNotice.vue';

const REASONS = ['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const;
type Reason = (typeof REASONS)[number];

/**
 * A ticket in triage (ADR-0018) as the triage team works it: what it is about, the conversation, and the two ways out of the queue: «Asignar» to a product (its help desk takes it over,
 * the `TRI-` number stays) or «Descartar» for a reason (ADR-0024). There is no reply to the customer here: the ticket has no help desk yet (golden rule 1). Presentational: the page sends
 * what the agent chose and shows the outcome. A bare web address of a message is a link through `/redirect` (ADR-0108 §2, `LinkedText`); a data table of an e-mail is drawn
 * apart, in columns, as in the ticket (ADR-0137 §6, `EmailTable`).
 */
const props = defineProps<{ ticket: TriageTicketView; products: TriageProductList['items']; classifying: boolean; discarding: boolean; error?: string }>();
const emit = defineEmits<{ classify: [productId: string]; discard: [reason: Reason] }>();
const { t, locale } = useI18n();

const productId = ref('');
const reason = ref('');
const productOptions = computed(() => props.products.map((product) => ({ value: product.id, label: `${product.name} (${product.prefix})` })));
const reasonOptions = computed(() => REASONS.map((value) => ({ value, label: t(`tickets.discard.reason.${value}`) })));
const busy = computed(() => props.classifying || props.discarding);
const isReason = (value: string): value is Reason => (REASONS as readonly string[]).includes(value);
const authorOf = (message: TriageTicketView['messages'][number]): string =>
  message.visibility === 'INTERNAL' ? t('triageQueue.messages.note') : t(message.author.type === 'CONTACT' ? 'triageQueue.messages.customer' : 'triageQueue.messages.agent');

type TriageMessage = TriageTicketView['messages'][number];
/** ADR-0137 §6: each message as the runs triage draws, split once at its table marks; a message with none is drawn as it always was, as one paragraph. */
const runsById = computed(() => new Map(props.ticket.messages.map((message) => [message.id, bodyRuns(message.body, 0, [], [], [], message.tables ?? [])])));
const runsOf = (message: TriageMessage): BodyRun[] => runsById.value.get(message.id) ?? [];
const hasTable = (message: TriageMessage): boolean => runsOf(message).some((run) => run.kind === 'table');
/** The words between two tables: triage passes no image or link marks, so every segment is text, drawn as `LinkedText` draws any body. */
const textOf = (run: Extract<BodyRun, { kind: 'inline' }>): string => run.segments.map((segment) => (segment.kind === 'text' ? segment.text : '')).join('');

function classify(): void {
  if (productId.value !== '') emit('classify', productId.value);
}
function discard(): void {
  if (isReason(reason.value)) emit('discard', reason.value);
}
</script>

<template>
  <article
    class="ticket"
    data-part="triage-ticket"
  >
    <header class="ticket__head">
      <p class="ticket__number">
        {{ ticket.number }}
      </p>
      <h1 class="ticket__subject">
        {{ ticketTitle(ticket, t) }}
      </h1>
      <!-- ADR-0115 §4: the ticket of an inactive product this one answers, a link only when the agent may open it. -->
      <TicketLinkMarks
        class="ticket__muted"
        :marks="ticketLinkMarks(ticket)"
        :label="t('tickets.links.label')"
      />
      <p class="ticket__muted">
        {{ t('triageQueue.requester') }}: {{ ticket.contentWithheld ? t('tickets.frozen.person') : ticket.contact.displayName }} · {{ t('triageQueue.received', { date: formatDateTime(ticket.createdAt, locale) }) }}
      </p>
      <p
        v-if="ticket.discard"
        class="ticket__stamp"
        data-part="discarded"
      >
        {{ t('triageQueue.discard.stamp', { reason: t(`tickets.discard.reason.${ticket.discard.reason}`) }) }}
      </p>
    </header>
    <FrozenNotice
      :mark="ticket"
      of="ticket"
    />

    <section
      v-if="!ticket.discard && !isFrozen(ticket)"
      class="ticket__actions"
    >
      <form
        class="ticket__action"
        data-part="classify"
        @submit.prevent="classify"
      >
        <h2>{{ t('triageQueue.classify.title') }}</h2>
        <UiSelect
          v-model="productId"
          :label="t('triageQueue.classify.product')"
          :placeholder="t('triageQueue.classify.placeholder')"
          :options="productOptions"
        />
        <p class="ticket__muted">
          {{ t('triageQueue.classify.hint', { number: ticket.number }) }}
        </p>
        <UiButton
          type="submit"
          :busy="classifying"
          :disabled="productId === '' || busy"
        >
          {{ t('triageQueue.classify.action') }}
        </UiButton>
      </form>
      <form
        class="ticket__action"
        data-part="discard"
        @submit.prevent="discard"
      >
        <h2>{{ t('triageQueue.discard.title') }}</h2>
        <UiSelect
          v-model="reason"
          :label="t('triageQueue.discard.reason')"
          :placeholder="t('triageQueue.discard.placeholder')"
          :options="reasonOptions"
        />
        <UiButton
          type="submit"
          variant="secondary"
          :busy="discarding"
          :disabled="reason === '' || busy"
        >
          {{ t('triageQueue.discard.action') }}
        </UiButton>
      </form>
      <p
        v-if="error"
        class="ticket__error"
        role="alert"
      >
        {{ error }}
      </p>
    </section>

    <section
      v-if="!ticket.contentWithheld"
      class="ticket__thread"
    >
      <h2>{{ t('triageQueue.messages.title') }}</h2>
      <ol class="ticket__messages">
        <li
          v-for="message in ticket.messages"
          :key="message.id"
          class="ticket__message"
          :class="{ 'ticket__message--note': message.visibility === 'INTERNAL' }"
        >
          <p class="ticket__muted">
            {{ authorOf(message) }} · {{ formatDateTime(message.createdAt, locale) }}
          </p>
          <p
            v-if="!hasTable(message)"
            class="ticket__body"
          >
            <LinkedText :text="message.body" />
          </p>
          <div
            v-else
            class="ticket__body"
          >
            <template
              v-for="(run, index) in runsOf(message)"
              :key="index"
            >
              <span
                v-if="run.kind === 'inline'"
                class="ticket__run"
              ><LinkedText :text="textOf(run)" /></span>
              <EmailTable
                v-else
                :text="run.text"
              />
            </template>
          </div>
        </li>
      </ol>
    </section>
  </article>
</template>

<style scoped>
.ticket {
  display: grid;
  gap: var(--space-5);
}

.ticket__head {
  display: grid;
  gap: var(--space-1);
}

.ticket__number {
  margin: 0;
  font-weight: 700;
}

.ticket__subject {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-xl);
}

.ticket__muted {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.ticket__stamp {
  justify-self: start;
  margin: 0;
  padding: var(--space-1) var(--space-2);
  border: 2px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-weight: 700;
}

.ticket__actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: var(--space-4);
}

.ticket__action {
  display: grid;
  gap: var(--space-2);
  align-content: start;
  padding: var(--space-4);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.ticket__action h2,
.ticket__thread h2 {
  margin: 0;
  font-size: var(--text-lg);
}

.ticket__error {
  grid-column: 1 / -1;
  margin: 0;
}

.ticket__thread {
  display: grid;
  gap: var(--space-3);
}

.ticket__messages {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.ticket__message {
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.ticket__message--note {
  background: var(--color-surface-sunken);
}

.ticket__body {
  margin: var(--space-2) 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ticket__run {
  display: block;
}
</style>
