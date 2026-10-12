<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TriagedTicket, TriageProductList, TriageTicketView } from '@tasuke/sdk';
import TriageTicketPanel from '../../components/triage-queue/TriageTicketPanel.vue';
import UiState from '../../components/ui/UiState.vue';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * A ticket of the triage queue (ADR-0018): the triage team sends it to a product (`TriageTicket`) or discards it (ADR-0024). Either way it leaves the queue, and the panel goes back to it.
 * The version read is sent with the classification, so a ticket that changed meanwhile is refused instead of classified on what was on screen.
 */
const { t, te } = useI18n();
const route = useRoute();
const api = useApi();
const summary = useTriageSummary();
const id = computed(() => String(route.params.id));

const ticket = useAsyncData(`triage-ticket:${id.value}`, () => api<TriageTicketView>(`/api/triage/tickets/${id.value}`));
const products = useAsyncData('triage-products', () => api<TriageProductList>('/api/triage/products'));
useHead({ title: () => ticket.data.value?.number ?? t('triageQueue.title') });

const classifying = ref(false);
const discarding = ref(false);
const failure = ref<string>();
const messageOf = (code: string): string => t(problemMessageKey(code, (key) => te(key)));

/**
 * Why an action was refused stays on screen, in the page and not in the panel, whatever the ticket became. A 409 says it: somebody else assigned it to another product
 * (`TICKET_NOT_IN_TRIAGE`) or changed it since it was read (`CONCURRENT_MODIFICATION`). Only the second is read again, for its new version: a ticket that left triage
 * would only read as "not found" and hide the reason.
 */
async function refused(error: unknown): Promise<void> {
  const code = problemCode(error);
  failure.value = messageOf(code);
  if (code === 'CONCURRENT_MODIFICATION') await ticket.refresh();
}

async function leave(message: string): Promise<void> {
  pushToast({ kind: 'success', message });
  await summary.refresh();
  await navigateTo('/triage');
}

async function classify(productId: string): Promise<void> {
  const current = ticket.data.value;
  if (current === null || current === undefined) return;
  classifying.value = true;
  failure.value = undefined;
  try {
    const triaged = await api<TriagedTicket>(`/api/triage/tickets/${current.id}/classification`, { method: 'POST', body: { productId, expectedVersion: current.version } });
    const product = products.data.value?.items.find((item) => item.id === triaged.productId)?.name ?? '';
    await leave(t('triageQueue.classify.done', { number: current.number, product }));
  } catch (error) {
    await refused(error);
  } finally {
    classifying.value = false;
  }
}

async function discard(reason: 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT'): Promise<void> {
  const current = ticket.data.value;
  if (current === null || current === undefined) return;
  discarding.value = true;
  failure.value = undefined;
  try {
    await api(`/api/tickets/${current.id}/discard`, { method: 'POST', body: { reason } });
    await leave(t('triageQueue.discard.done', { number: current.number }));
  } catch (error) {
    await refused(error);
  } finally {
    discarding.value = false;
  }
}

const code = computed(() => (ticket.error.value ? problemCode(ticket.error.value) : products.error.value ? problemCode(products.error.value) : undefined));
</script>

<template>
  <section class="triage-ticket">
    <NuxtLink
      class="triage-ticket__back"
      to="/triage"
      data-part="back"
    >
      {{ t('triageQueue.back') }}
    </NuxtLink>
    <p
      v-if="failure"
      class="triage-ticket__failure"
      role="alert"
      data-part="failure"
    >
      {{ failure }}
    </p>
    <UiState
      v-if="code !== undefined"
      kind="error"
      :code="code"
    />
    <UiState
      v-else-if="!ticket.data.value || !products.data.value"
      kind="loading"
      :title="t('common.loading')"
    />
    <TriageTicketPanel
      v-else
      :ticket="ticket.data.value"
      :products="products.data.value.items"
      :classifying="classifying"
      :discarding="discarding"
      @classify="classify"
      @discard="discard"
    />
  </section>
</template>

<style scoped>
.triage-ticket {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-5);
  max-width: 60rem;
}

.triage-ticket__failure {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  border: 2px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.triage-ticket__back {
  justify-self: start;
  color: var(--color-ink);
}
</style>
