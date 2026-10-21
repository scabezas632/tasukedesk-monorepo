<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { AgentTicketView, RelatedTicket, TicketList } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { problemCode, problemReason } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import { relatedMark, relatedTicketsUrl, relationCandidateQuery, relationCandidates, relationErrorKey } from '../../utils/ticket-relations';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import RelateTicketDialog from './RelateTicketDialog.vue';
import type { RelationCandidate } from './RelateTicketDialog.vue';
import StatusSeal from './StatusSeal.vue';

/**
 * The tickets related with the open one (ADR-0076 §1, §8), for its owner help desk: each one links to its ticket, with its subject and status; a closed or discarded one stays listed,
 * marked with why it takes no reply. The help desk removes a relation here, after a confirmation, and relates another ticket from the dialog «Relacionar con otro ticket», which the
 * ticket's actions open (`openRelate`). Nobody else reads the list (the API would refuse it). A ticket without related tickets shows nothing. It tells its parent how many there are
 * (`count`, for «Responder a los relacionados») and when a change was made (`changed`: the history has a new fact).
 */
const props = defineProps<{ ticket: AgentTicketView; lookup: Lookup; ownerHelpDesk: boolean }>();
const emit = defineEmits<{ count: [count: number]; changed: [] }>();
const { t, te } = useI18n();
const api = useApi();
const headingId = useId();

const items = ref<RelatedTicket[]>([]);
const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const error = ref<unknown>();
let generation = 0;

async function load(ticketId: string): Promise<void> {
  const mine = ++generation;
  if (!props.ownerHelpDesk) {
    items.value = [];
    status.value = 'idle';
    emit('count', 0);
    return;
  }
  if (status.value !== 'ready') status.value = 'loading';
  try {
    const answer = await api<{ items?: RelatedTicket[] } | undefined>(relatedTicketsUrl(ticketId));
    if (mine !== generation) return;
    items.value = answer?.items ?? [];
    status.value = 'ready';
    emit('count', items.value.length);
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    status.value = 'error';
    emit('count', 0);
  }
}

const statusName = (ticket: RelatedTicket): string => props.lookup.statusName(ticket.statusId) ?? t(`tickets.category.${ticket.statusCategory}`);

/** The relation the help desk asked to remove, waiting for the confirmation; a refusal is said in the same dialog. */
const unrelating = ref<RelatedTicket>();
const unrelateBusy = ref(false);
const unrelateError = ref<string>();
function askUnrelate(ticket: RelatedTicket): void {
  unrelateError.value = undefined;
  unrelating.value = ticket;
}
async function unrelate(): Promise<void> {
  const asked = unrelating.value;
  const ticketId = props.ticket.id;
  if (asked === undefined || unrelateBusy.value) return;
  unrelateBusy.value = true;
  unrelateError.value = undefined;
  try {
    const answer = await api<{ unrelated?: boolean } | undefined>(relatedTicketsUrl(ticketId, asked.id), { method: 'DELETE' });
    if (ticketId !== props.ticket.id) return;
    unrelating.value = undefined;
    pushToast({ kind: 'success', message: t(answer?.unrelated === false ? 'tickets.related.toast.alreadyUnrelated' : 'tickets.related.toast.unrelated') });
    emit('changed');
    await load(ticketId);
  } catch (failure) {
    if (ticketId === props.ticket.id) unrelateError.value = relationErrorKey(problemCode(failure), problemReason(failure), (key) => te(key));
  } finally {
    unrelateBusy.value = false;
  }
}

/** «Relacionar con otro ticket»: the candidates are read when the dialog opens, and again for a number the agent typed. */
const relating = ref(false);
const candidateStatus = ref<'loading' | 'ready' | 'error'>('loading');
const listed = ref<TicketList['items']>([]);
const relateBusy = ref(false);
const relateError = ref<string>();
let candidateGeneration = 0;
const candidates = computed<RelationCandidate[]>(() =>
  relationCandidates(props.ticket.id, items.value, listed.value).map((item) => ({
    id: item.id,
    number: item.number,
    subject: item.subject,
    statusCategory: item.statusCategory,
    statusName: props.lookup.statusName(item.statusId) ?? t(`tickets.category.${item.statusCategory}`),
  })),
);

async function search(number?: string): Promise<void> {
  const mine = ++candidateGeneration;
  candidateStatus.value = 'loading';
  try {
    const page = await api<TicketList>('/api/tickets', { query: relationCandidateQuery(props.ticket, number) });
    if (mine !== candidateGeneration) return;
    listed.value = page.items;
    candidateStatus.value = 'ready';
  } catch {
    if (mine !== candidateGeneration) return;
    candidateStatus.value = 'error';
  }
}

async function openRelate(): Promise<void> {
  relateError.value = undefined;
  listed.value = [];
  relating.value = true;
  await search();
}

async function relate(relatedTicketId: string): Promise<void> {
  const ticketId = props.ticket.id;
  if (relateBusy.value) return;
  relateBusy.value = true;
  relateError.value = undefined;
  try {
    const answer = await api<{ related?: boolean } | undefined>(relatedTicketsUrl(ticketId), { method: 'POST', body: { relatedTicketId } });
    if (ticketId !== props.ticket.id) return;
    relating.value = false;
    pushToast({ kind: 'success', message: t(answer?.related === false ? 'tickets.related.toast.alreadyRelated' : 'tickets.related.toast.related') });
    emit('changed');
    await load(ticketId);
  } catch (failure) {
    if (ticketId === props.ticket.id) relateError.value = relationErrorKey(problemCode(failure), problemReason(failure), (key) => te(key));
  } finally {
    relateBusy.value = false;
  }
}

// Another ticket (j, k, a swipe) drops what belonged to the one before: its list and count (nothing may announce the previous ticket's related tickets while the next ones are
// read), a confirmation waiting, the relate dialog.
watch(
  () => [props.ticket.id, props.ownerHelpDesk] as const,
  ([ticketId]) => {
    items.value = [];
    emit('count', 0);
    status.value = 'idle';
    unrelating.value = undefined;
    relating.value = false;
    void load(ticketId);
  },
  { immediate: true },
);

/** The ticket's actions open the dialog; the common reply reads the list the section holds (the origin ticket and its related ones). */
defineExpose({ openRelate, items, reload: () => load(props.ticket.id) });
</script>

<template>
  <section
    v-if="status === 'error' || items.length > 0"
    class="related"
    data-part="related-tickets"
    :aria-labelledby="headingId"
  >
    <h3
      :id="headingId"
      class="related__title"
    >
      {{ t('tickets.related.title') }}
      <span class="related__count">{{ t('tickets.related.count', { count: items.length }, items.length) }}</span>
    </h3>
    <UiState
      v-if="status === 'error'"
      kind="error"
      :title="t('tickets.related.loadError')"
      :code="problemCode(error)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="load(ticket.id)"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <ul
      v-else
      class="related__list"
    >
      <li
        v-for="item in items"
        :key="item.id"
        class="related__item"
        :class="{ 'related__item--out': relatedMark(item) !== undefined }"
        :data-related-ticket="item.id"
      >
        <NuxtLink
          class="related__number"
          :to="`/inbox/${item.id}`"
          :aria-label="t('tickets.related.open', { number: item.number })"
        >
          {{ item.number }}
        </NuxtLink>
        <span class="related__subject">{{ item.subject ?? t('tickets.related.noSubject') }}</span>
        <StatusSeal
          :category="item.statusCategory"
          :name="statusName(item)"
        />
        <span
          v-if="relatedMark(item)"
          class="related__mark"
          data-part="related-mark"
        >{{ t(`tickets.related.mark.${relatedMark(item)}`) }}</span>
        <UiButton
          variant="quiet"
          class="related__unrelate"
          data-part="unrelate"
          :aria-label="t('tickets.related.unrelate.label', { number: item.number })"
          @click="askUnrelate(item)"
        >
          {{ t('tickets.related.unrelate.action') }}
        </UiButton>
      </li>
    </ul>
  </section>
  <ConfigDialog
    v-if="unrelating !== undefined"
    open
    :title="t('tickets.related.unrelate.title')"
    :submit-label="t('tickets.related.unrelate.submit')"
    :busy="unrelateBusy"
    @submit="unrelate"
    @close="unrelating = undefined"
  >
    <p>{{ t('tickets.related.unrelate.confirm', { number: unrelating.number }) }}</p>
    <p
      v-if="unrelateError"
      class="related__error"
      role="alert"
      data-part="unrelate-error"
    >
      {{ t(unrelateError) }}
    </p>
  </ConfigDialog>
  <RelateTicketDialog
    v-if="relating"
    open
    :status="candidateStatus"
    :candidates="candidates"
    :busy="relateBusy"
    :error-key="relateError"
    @search="search"
    @submit="relate"
    @close="relating = false"
  />
</template>

<style scoped>
.related {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-line);
}

.related__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  font-size: var(--text-md);
}

.related__count {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-weight: 600;
}

.related__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* One flat row per ticket (the Flat Row Rule): the number that opens it, the subject that gives way, the seal, and the removal at the end. */
.related__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-height: var(--tap);
  border-bottom: 1px solid var(--color-line);
}

.related__item:last-child {
  border-bottom: 0;
}

.related__number {
  flex: none;
  font-weight: 700;
}

.related__subject {
  flex: 1 1 8rem;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-ink-muted);
}

/* A related ticket that takes no reply: the blocked ground, a dashed edge and a sentence, never colour alone (DESIGN.md). */
.related__mark {
  padding: 0 var(--space-1);
  background: var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
}

.related__unrelate {
  margin-inline-start: auto;
}

.related__error {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
