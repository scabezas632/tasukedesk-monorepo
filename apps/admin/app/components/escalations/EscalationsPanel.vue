<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { AgentMe, AgentTicketView, Escalation } from '@tasuke/sdk';
import { useNow } from '../../composables/useNow';
import type { Lookup } from '../../utils/directory';
import { createEscalationRunner } from '../../utils/escalation-runner';
import { escalationTargets, isOpenEscalation, pendingQuestion } from '../../utils/escalations';
import type { EscalationAction } from '../../utils/escalations';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import EscalateDialog from './EscalateDialog.vue';
import EscalationActionDialog from './EscalationActionDialog.vue';
import EscalationCard from './EscalationCard.vue';

/**
 * The escalations of the open ticket (ADR-0055), in the ticket itself: the help desk answers the questions of the specialists here, and the team of an escalation works it from here
 * too. «Derivar» is an action of the ticket that opens this panel's dialog (`openEscalate`). A ticket without escalations shows nothing. It reads the escalations of the ticket again after every change and tells the ticket, whose status the API moves on its own (ADR-0055 §5).
 * `focus` brings it into view when the agent came for it (a notice of a new escalation).
 */
const props = withDefaults(defineProps<{ ticket: AgentTicketView; me: AgentMe; lookup: Lookup; focus?: boolean }>(), { focus: false });
const emit = defineEmits<{ changed: []; 'open-count': [count: number] }>();
const { t, te } = useI18n();
/** The time the SLA badges of the escalations read, so they age while the ticket stays open (ADR-0058 §6). Imported like the ticket's own, which hosts the panel. */
const now = useNow();
const api = useApi();
const headingId = useId();
const heading = useTemplateRef<HTMLElement>('heading');

const items = ref<Escalation[]>([]);
const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref<unknown>();
/** A quiet read after a change failed: what is shown stays, with a notice that it may be out of date, instead of an error in its place. */
const stale = ref(false);
let generation = 0;

async function load(ticketId: string, quietly = false): Promise<void> {
  const mine = ++generation;
  if (!quietly) status.value = 'loading';
  try {
    const answer = await api<{ items?: Escalation[] } | undefined>(`/api/tickets/${encodeURIComponent(ticketId)}/escalations`);
    if (mine !== generation) return;
    items.value = answer?.items ?? [];
    status.value = 'ready';
    stale.value = false;
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    if (quietly && status.value === 'ready') stale.value = true;
    else status.value = 'error';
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
    emit('changed'); // the API may have moved the ticket's status even when the agent is on another ticket by now
    if (ticketId !== props.ticket.id) return;
    escalating.value = false;
    notify({ kind: 'success', key: 'escalations.toast.created' });
    void load(ticketId, true);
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
    stale.value = false;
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
/** «Derivar» is one of the ticket's actions (`TicketActions`); the dialog and the request are the panel's, which shows the new escalation. */
defineExpose({ openEscalate });
const submitAction = (action: EscalationAction): void => {
  const target = runner.state.dialog?.escalationId;
  if (target !== undefined) void runner.run(target, action);
};
</script>

<template>
  <!-- Only a ticket with escalations (or one whose escalations could not be read) shows the panel: the first message of any other stays right under the actions. -->
  <section
    v-if="status === 'error' || stale || items.length > 0"
    id="escalations"
    class="escalations"
    data-part="escalations"
    :aria-labelledby="headingId"
  >
    <h3
      :id="headingId"
      ref="heading"
      class="escalations__title"
      tabindex="-1"
    >
      {{ t('escalations.panel.title') }}
    </h3>
    <UiState
      v-if="status === 'error'"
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
      v-if="status !== 'error' && stale"
      class="escalations__stale"
      role="status"
      data-part="stale"
    >
      {{ t('escalations.stale') }}
      <UiButton
        variant="secondary"
        @click="load(ticket.id, true)"
      >
        {{ t('common.retry') }}
      </UiButton>
    </p>
    <ul
      v-if="status !== 'error'"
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
          :now="now"
          :busy="runner.state.busy"
          :heading-level="4"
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
  </section>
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
</template>

<style scoped>
.escalations {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-line);
}


.escalations__title {
  font-size: var(--text-md);
}



.escalations__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.escalations__stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.escalations__open {
  justify-self: start;
  font-size: var(--text-sm);
}
</style>
