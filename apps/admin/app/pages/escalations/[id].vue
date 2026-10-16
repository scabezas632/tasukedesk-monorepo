<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Escalation } from '@tasuke/sdk';
import EscalationActionDialog from '../../components/escalations/EscalationActionDialog.vue';
import EscalationCard from '../../components/escalations/EscalationCard.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiIcon from '../../components/ui/UiIcon.vue';
import UiState from '../../components/ui/UiState.vue';
import { createEscalationRunner } from '../../utils/escalation-runner';
import { escalationTargets, pendingQuestion } from '../../utils/escalations';
import type { EscalationAction } from '../../utils/escalations';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * One escalation (ADR-0055), where its team works it: the escalation in full with the actions the agent may take, and the ticket it is about, which opens read only for the target
 * team (ADR-0055 §6). After a redirect the escalation is no longer this team's, so the agent goes back to the queue.
 */
const { t, te } = useI18n();
const route = useRoute();
const api = useApi();
const { agent } = useWorkspace();
const { lookup, ready } = useDirectory();
/** The time the SLA badge of the escalation reads (ADR-0058 §6). */
const now = useNow();
useHead({ title: () => t('escalations.queue.title') });

const id = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const escalation = ref<Escalation>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref<unknown>();
/** A quiet read after a change failed: the escalation stays in view with a notice that it may be out of date, never an error in its place (the change was made). */
const stale = ref(false);
/** The tickets of the escalation by id, as the escalation names them: their number and what they are about (the subject, or the excerpt), or `null` when it does not name one. */
const tickets = computed<Record<string, { number: string; subject: string | null } | null>>(() => {
  const found = escalation.value;
  if (found === undefined) return {};
  const named = new Map(found.tickets.map((ticket) => [ticket.id, { number: ticket.number, subject: ticket.subject ?? (ticket.excerpt || null) }]));
  return Object.fromEntries(found.ticketIds.map((ticketId) => [ticketId, named.get(ticketId) ?? null]));
});
let generation = 0;

async function load(quietly = false): Promise<void> {
  const mine = ++generation;
  if (!quietly) status.value = 'loading';
  try {
    const found = await api<Escalation>(`/api/escalations/${encodeURIComponent(id.value)}`);
    if (mine !== generation) return;
    escalation.value = found;
    status.value = 'ready';
    stale.value = false;
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    if (quietly && status.value === 'ready' && escalation.value !== undefined) stale.value = true;
    else status.value = 'error';
  }
}
watch(
  id,
  () => {
    stale.value = false;
    void load();
  },
  { immediate: true },
);

const runner = createEscalationRunner({
  api: (url, options) => api(url, options as never),
  notify: (notice) => void pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key) } : { kind: 'error', message: t(problemMessageKey(notice.code, (key) => te(key))) }),
  onChanged: () => void load(true),
});
const queuePath = computed(() => (escalation.value === undefined ? '/escalations' : `/escalations?teamId=${encodeURIComponent(escalation.value.teamId)}`));
async function submit(action: EscalationAction): Promise<void> {
  const target = escalation.value;
  if (target === undefined) return;
  const from = queuePath.value;
  if ((await runner.run(target.id, action)) && action.kind === 'redirect') await navigateTo(from);
}
const openAction = (kind: EscalationAction['kind']): void => {
  if (escalation.value !== undefined) runner.open(escalation.value.id, kind);
};
const redirectTargets = computed(() => (escalation.value === undefined ? [] : escalationTargets(lookup.value.teams(), escalation.value.productId, escalation.value.teamId)));
</script>

<template>
  <section class="escalation-page">
    <nav class="escalation-page__bar">
      <NuxtLink
        class="escalation-page__back"
        data-part="back"
        :to="queuePath"
      >
        <UiIcon
          name="arrow-left"
          :size="18"
        />
        {{ t('escalations.detail.back') }}
      </NuxtLink>
    </nav>
    <UiState
      v-if="status === 'loading' || !ready || agent === undefined"
      kind="loading"
      :title="t('escalations.detail.loading')"
    />
    <UiState
      v-else-if="status === 'error' || escalation === undefined"
      kind="error"
      pose="searching"
      :code="problemCode(error)"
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
    <template v-else>
      <p
        v-if="stale"
        class="escalation-page__stale"
        role="status"
        data-part="stale"
      >
        {{ t('escalations.stale') }}
        <UiButton
          variant="secondary"
          @click="load(true)"
        >
          {{ t('common.retry') }}
        </UiButton>
      </p>
      <EscalationCard
        :escalation="escalation"
        :me="agent"
        :lookup="lookup"
        :now="now"
        :busy="runner.state.busy"
        :heading-level="2"
        @take="runner.run(escalation.id, { kind: 'take' })"
        @act="openAction"
      >
        <template #ticket>
          <ul class="escalation-page__tickets">
            <li
              v-for="ticketId in escalation.ticketIds"
              :key="ticketId"
            >
              <NuxtLink
                v-if="tickets[ticketId]"
                data-part="ticket-link"
                :to="`/inbox/${ticketId}#escalations`"
              >
                {{ t('escalations.detail.ticket', { number: tickets[ticketId]?.number ?? '' }) }}
              </NuxtLink>
              <span
                v-if="tickets[ticketId]?.subject"
                class="escalation-page__subject"
              > · {{ tickets[ticketId]?.subject }}</span>
              <span
                v-if="tickets[ticketId] === null"
                class="escalation-page__muted"
              >{{ t('escalations.detail.ticketUnavailable') }}</span>
            </li>
          </ul>
        </template>
      </EscalationCard>
      <EscalationActionDialog
        v-if="runner.state.dialog !== undefined"
        :kind="runner.state.dialog.kind === 'take' ? undefined : runner.state.dialog.kind"
        :teams="redirectTargets"
        :question="pendingQuestion(escalation)?.question"
        :busy="runner.state.busy"
        :error="runner.state.error"
        @submit="submit"
        @close="runner.close()"
      />
    </template>
  </section>
</template>

<style scoped>
.escalation-page {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-width: 0;
  max-width: 60rem;
  padding: var(--space-3) var(--space-4);
}

.escalation-page__back {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-weight: 600;
}

.escalation-page__tickets {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

.escalation-page__stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.escalation-page__muted {
  color: var(--color-ink-muted);
}
</style>
