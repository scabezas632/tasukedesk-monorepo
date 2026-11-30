<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { LinearTicketIssue, LinearTicketIssueState } from '@tasuke/sdk';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * The ticket's Linear issue in the ticket pane (ADR-0124 §2, §8): the issue a move detached from the ticket this one came from («Issue anterior: INF-123 (desvinculado)», its three parts in a row) and, below it, the
 * ticket's own issue, each linked to Linear by its identifier. «Crear issue en Linear» appears while the API says the ticket can have one (`creatable`) and only for an agent who works it
 * (`canCreate`: a read-only VIEWER never sees it); asking again never makes a second issue. A refusal is said in words. Nothing shows for a ticket with no issue that cannot have one.
 */
const props = defineProps<{ ticketId: string; canCreate: boolean }>();
const { t, te } = useI18n();
const api = useApi();
const headingId = useId();

const state = ref<LinearTicketIssueState>();
const failure = ref<string>();
let generation = 0;
const url = (ticketId: string): string => `/api/tickets/${encodeURIComponent(ticketId)}/linear-issue`;

async function load(ticketId: string): Promise<void> {
  const mine = ++generation;
  state.value = undefined;
  failure.value = undefined;
  try {
    const answer = await api<LinearTicketIssueState>(url(ticketId));
    if (mine === generation) state.value = answer;
  } catch {
    // The issue is a courtesy of the pane: the ticket works without it, so a failed read shows nothing.
    if (mine === generation) state.value = undefined;
  }
}
watch(() => props.ticketId, (ticketId) => void load(ticketId), { immediate: true });

const issue = computed<LinearTicketIssue | null>(() => state.value?.issue ?? null);
const previous = computed<LinearTicketIssue | null>(() => state.value?.previous ?? null);
const offersCreation = computed(() => props.canCreate && state.value?.linked === false && state.value.creatable);
const shown = computed(() => issue.value !== null || previous.value !== null || offersCreation.value);

const creating = ref(false);
async function create(): Promise<void> {
  const forTicket = props.ticketId;
  creating.value = true;
  failure.value = undefined;
  try {
    const answer = await api<LinearTicketIssueState>(url(forTicket), { method: 'POST' });
    if (forTicket !== props.ticketId) return;
    state.value = answer;
    pushToast({ kind: 'success', message: t('linear.ticket.created') });
  } catch (error) {
    if (forTicket === props.ticketId) failure.value = problemMessageKey(problemCode(error), (key) => te(key));
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <section
    v-if="shown"
    class="ticket-linear"
    data-part="ticket-linear"
    :aria-labelledby="headingId"
  >
    <h3
      :id="headingId"
      class="ticket-linear__title"
    >
      {{ t('linear.ticket.title') }}
    </h3>
    <p
      v-if="previous"
      class="ticket-linear__previous"
      data-part="linear-previous"
    >
      <span>{{ t('linear.ticket.previousLabel') }}</span>
      <a
        :href="previous.url"
        target="_blank"
        rel="noopener noreferrer"
      >{{ previous.identifier }}</a>
      <span>{{ t('linear.ticket.detached') }}</span>
    </p>
    <p
      v-if="issue"
      class="ticket-linear__issue"
      data-part="linear-issue"
    >
      <span class="ticket-linear__label">{{ t('linear.ticket.issue') }}</span>
      <a
        :href="issue.url"
        target="_blank"
        rel="noopener noreferrer"
      >{{ issue.identifier }}<span class="sr-only"> {{ t('linear.ticket.opensInLinear') }}</span></a>
    </p>
    <template v-if="offersCreation">
      <UiButton
        variant="secondary"
        data-part="linear-create"
        :busy="creating"
        @click="create"
      >
        {{ t('linear.ticket.create') }}
      </UiButton>
      <UiNotice
        v-if="failure"
        tone="error"
        compact
        data-part="linear-error"
      >
        {{ t(failure) }}
      </UiNotice>
    </template>
  </section>
</template>

<style scoped>
.ticket-linear {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

.ticket-linear__title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.ticket-linear__previous,
.ticket-linear__issue {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap);
  margin: 0;
}

.ticket-linear__previous {
  color: var(--color-ink-muted);
}

.ticket-linear__label {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.ticket-linear a {
  font-weight: 600;
}

.ticket-linear a:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
</style>
