<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { AgentMe, AgentTicketView, Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { createEscalationRunner } from '../../utils/escalation-runner';
import { escalationTargets, isOpenEscalation, notEscalatableReason, pendingQuestion } from '../../utils/escalations';
import type { EscalationAction } from '../../utils/escalations';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import EscalateDialog from './EscalateDialog.vue';
import EscalationActionDialog from './EscalationActionDialog.vue';
import EscalationCard from './EscalationCard.vue';

/**
 * The escalations of the open ticket (ADR-0055), in the ticket itself: the help desk escalates it from here («Derivar») and answers the questions of the specialists; the team of an
 * escalation works it from here too. It reads the escalations of the ticket again after every change and tells the ticket, whose status the API moves on its own (ADR-0055 §5).
 * `focus` brings it into view when the agent came for it (a notice of a new escalation).
 */
const props = withDefaults(defineProps<{ ticket: AgentTicketView; me: AgentMe; lookup: Lookup; focus?: boolean }>(), { focus: false });
const emit = defineEmits<{ changed: []; 'open-count': [count: number] }>();
const { t, te } = useI18n();
const api = useApi();
const headingId = useId();
const reasonId = useId();
const heading = useTemplateRef<HTMLElement>('heading');

const items = ref<Escalation[]>([]);
const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref<unknown>();
let generation = 0;

async function load(ticketId: string, quietly = false): Promise<void> {
  const mine = ++generation;
  if (!quietly) status.value = 'loading';
  try {
    const answer = await api<{ items?: Escalation[] } | undefined>(`/api/tickets/${encodeURIComponent(ticketId)}/escalations`);
    if (mine !== generation) return;
    items.value = answer?.items ?? [];
    status.value = 'ready';
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    if (!quietly) status.value = 'error';
  }
}

const notify = (notice: { kind: 'success'; key: string } | { kind: 'error'; code: string }): void =>
  void pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key) } : { kind: 'error', message: t(problemMessageKey(notice.code, (key) => te(key))) });

const runner = createEscalationRunner({
  api: (url, options) => api(url, options as never),
  notify,
  onChanged: () => {
    void load(props.ticket.id, true);
    emit('changed');
  },
});

/** The help desk that owns the ticket escalates it; one who sees it through an escalation never does (ADR-0055 §1, §6). */
const helpDesk = computed(() => props.ticket.escalationAccess !== true && props.me.teamIds.includes(props.ticket.ownerTeamId));
const blockedReason = computed(() => notEscalatableReason(props.ticket));
const targets = computed(() => escalationTargets(props.lookup.teams(), props.ticket.productId));

const escalating = ref(false);
const escalateBusy = ref(false);
const escalateError = ref<string>();
function openEscalate(): void {
  escalateError.value = undefined;
  escalating.value = true;
}
async function escalate(request: { teamId: string; reason: string; summary: string }): Promise<void> {
  if (escalateBusy.value) return;
  const ticketId = props.ticket.id;
  escalateBusy.value = true;
  escalateError.value = undefined;
  try {
    await api(`/api/tickets/${encodeURIComponent(ticketId)}/escalations`, { method: 'POST', body: request });
    if (ticketId !== props.ticket.id) return;
    escalating.value = false;
    notify({ kind: 'success', key: 'escalations.toast.created' });
    void load(ticketId, true);
    emit('changed');
  } catch (failure) {
    if (ticketId === props.ticket.id) escalateError.value = problemCode(failure);
  } finally {
    escalateBusy.value = false;
  }
}

watch(
  () => props.ticket.id,
  (id) => {
    items.value = [];
    escalating.value = false;
    runner.close();
    void load(id);
  },
  { immediate: true },
);
watch(
  () => items.value.filter((escalation) => isOpenEscalation(escalation.state)).length,
  (count) => emit('open-count', count),
  { immediate: true },
);
watch(
  [() => props.focus, status],
  async ([focus, current]) => {
    if (!focus || current !== 'ready') return;
    await nextTick();
    heading.value?.scrollIntoView({ block: 'start' });
    heading.value?.focus();
  },
  { immediate: true },
);

const acting = computed(() => items.value.find((escalation) => escalation.id === runner.state.dialog?.escalationId));
const redirectTargets = computed(() => (acting.value === undefined ? [] : escalationTargets(props.lookup.teams(), acting.value.productId, acting.value.teamId)));
const submitAction = (action: EscalationAction): void => {
  const target = runner.state.dialog?.escalationId;
  if (target !== undefined) void runner.run(target, action);
};
</script>

<template>
  <section
    id="escalations"
    class="escalations"
    data-part="escalations"
    :aria-labelledby="headingId"
  >
    <header class="escalations__head">
      <h2
        :id="headingId"
        ref="heading"
        class="escalations__title"
        tabindex="-1"
      >
        {{ t('escalations.panel.title') }}
      </h2>
      <UiButton
        v-if="helpDesk"
        variant="secondary"
        data-part="escalate"
        :disabled="blockedReason !== undefined"
        :aria-describedby="blockedReason === undefined ? undefined : reasonId"
        @click="openEscalate"
      >
        {{ t('escalations.panel.escalate') }}
      </UiButton>
      <p
        v-if="helpDesk && blockedReason"
        :id="reasonId"
        class="escalations__why"
        data-part="escalate-blocked"
      >
        {{ t(`escalations.panel.notEscalatable.${blockedReason}`) }}
      </p>
    </header>
    <UiState
      v-if="status === 'loading'"
      kind="loading"
      :title="t('escalations.panel.loading')"
    />
    <UiState
      v-else-if="status === 'error'"
      kind="error"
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
    <p
      v-else-if="items.length === 0"
      class="escalations__empty"
    >
      {{ t('escalations.panel.empty') }}
    </p>
    <ul
      v-else
      class="escalations__list"
    >
      <li
        v-for="escalation in items"
        :key="escalation.id"
      >
        <EscalationCard
          :escalation="escalation"
          :me="me"
          :lookup="lookup"
          :busy="runner.state.busy"
          @take="runner.run(escalation.id, { kind: 'take' })"
          @act="(kind) => runner.open(escalation.id, kind)"
        >
          <template #ticket>
            <NuxtLink
              class="escalations__open"
              data-part="open-escalation"
              :to="`/escalations/${escalation.id}`"
            >
              {{ t('escalations.card.open') }}
            </NuxtLink>
          </template>
        </EscalationCard>
      </li>
    </ul>
    <EscalateDialog
      v-if="escalating"
      :open="escalating"
      :teams="targets"
      :busy="escalateBusy"
      :error="escalateError"
      @submit="escalate"
      @close="escalating = false"
    />
    <EscalationActionDialog
      v-if="runner.state.dialog !== undefined"
      :kind="runner.state.dialog?.kind === 'take' ? undefined : runner.state.dialog?.kind"
      :teams="redirectTargets"
      :question="acting === undefined ? undefined : pendingQuestion(acting)?.question"
      :busy="runner.state.busy"
      :error="runner.state.error"
      @submit="submitAction"
      @close="runner.close()"
    />
  </section>
</template>

<style scoped>
.escalations {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-line);
}

.escalations__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.escalations__title {
  font-size: var(--text-md);
}

.escalations__why {
  flex: 1 1 100%;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.escalations__empty {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.escalations__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.escalations__open {
  justify-self: start;
  font-size: var(--text-sm);
}
</style>
