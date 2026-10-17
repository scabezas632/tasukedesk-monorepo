<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { AgentTicketView, ProductAgent } from '@tasuke/sdk';
import { refusalMessageKey } from '../../utils/transitions';
import type { Move, MoveRefusal } from '../../utils/transitions';
import { PRIORITIES } from '../../utils/ticket-query';
import type { PriorityName } from '../../utils/ticket-query';
import { restoreDeadline } from '../../utils/triage';
import { notEscalatableReason } from '../../utils/escalations';
import type { capabilitiesOf } from '../../utils/ticket-capabilities';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * What an agent can do to a ticket: priority, assignee, status (the moves of its workflow), discard and restore. It shows what the agent may do and nothing else; the API decides, and
 * a move it refused stays in the status select, disabled, with the reason in words under it. It does not talk to the API: it asks its parent through events.
 */
const props = defineProps<{
  ticket: AgentTicketView;
  now: number;
  capabilities: ReturnType<typeof capabilitiesOf>;
  /** The name of the ticket's current status: the first choice of the status select. */
  statusName: string;
  /** The signed-in agent, marked as themselves among the assignees. */
  meId: string;
  moves: readonly Move[];
  /** Moves the API refused, by status id, with the code and reason of the refusal. */
  blocked: Readonly<Record<string, MoveRefusal>>;
  /** Who the ticket can be given to (`assignTargets`): an inactive one is the current assignee, shown and not offered. */
  assignTargets: readonly ProductAgent[];
  busy: boolean;
}>();
const emit = defineEmits<{
  'change-priority': [priority: PriorityName];
  /** `null` takes the ticket away from who has it (ADR-0062 §3). */
  assign: [agentId: string | null];
  transition: [statusId: string];
  discard: [reason: 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT'];
  restore: [];
  escalate: [];
}>();
const { t, te } = useI18n();
const escalateWhyId = useId();
const refusedId = useId();
const escalateBlocked = computed(() => notEscalatableReason(props.ticket));

const discarding = ref(false);
const reason = ref('');
/** Computed, so the labels follow the language when the agent switches it with the dialog's parent still mounted. */
const reasonOptions = computed(() => (['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const).map((value) => ({ value, label: t(`tickets.discard.reason.${value}`) })));
const canRestoreNow = computed(() => props.capabilities.restore && props.ticket.discard !== null && !restoreDeadline(props.ticket.discard.discardedAt, props.now).expired);

/** «Sin asignar» is the empty value of the assignee select. */
const UNASSIGNED = '';
const assigneeOptions = computed(() => [
  { value: UNASSIGNED, label: t('inbox.row.unassigned') },
  ...props.assignTargets.map((agent) => ({ value: agent.id, label: agent.id === props.meId ? t('tickets.actions.assigneeMe', { name: agent.displayName }) : agent.displayName, disabled: !agent.active })),
]);
function pickAssignee(value: string): void {
  if (value === (props.ticket.assigneeId ?? UNASSIGNED)) return;
  emit('assign', value === UNASSIGNED ? null : value);
}

/** The current status first, then the moves; a move the API refused is shown and not offered, and why is said under the select. */
const statusOptions = computed(() => [
  { value: props.ticket.statusId, label: props.statusName },
  ...props.moves
    .filter((move) => move.statusId !== props.ticket.statusId)
    .map((move) => (props.blocked[move.statusId] === undefined ? { value: move.statusId, label: move.name } : { value: move.statusId, label: t('tickets.actions.moveRefused', { status: move.name }), disabled: true })),
]);
const refusedMoves = computed(() => props.moves.filter((move) => props.blocked[move.statusId] !== undefined).map((move) => ({ move, reason: reasonOf(move.statusId) })));
function pickStatus(value: string): void {
  if (value === props.ticket.statusId || props.blocked[value] !== undefined) return;
  emit('transition', value);
}

function confirmDiscard(): void {
  if (reason.value === '') return;
  emit('discard', reason.value as 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT');
  discarding.value = false;
  reason.value = '';
}

function cancelDiscard(): void {
  discarding.value = false;
  reason.value = '';
}

/** The words of a refused move follow the reason the API gave (the validator that refused it, ADR-0064 §4), never the category of the target nor the escalations known here. */
const reasonOf = (statusId: string): string | undefined => {
  const refusal = props.blocked[statusId];
  return refusal === undefined ? undefined : t(refusalMessageKey(refusal, (key) => te(key)));
};
</script>

<template>
  <section
    class="actions"
    :aria-label="t('tickets.actions.label')"
  >
    <div class="actions__row">
      <UiSelect
        v-if="capabilities.triage"
        id="ticket-priority"
        :label="t('tickets.actions.priority')"
        :model-value="ticket.priority"
        :options="PRIORITIES.map((value) => ({ value, label: t(`tickets.priority.${value}`) }))"
        compact
        @update:model-value="emit('change-priority', $event as PriorityName)"
      />
      <p
        v-else
        class="actions__read"
        data-part="priority-read"
      >
        <span class="actions__read-label">{{ t('tickets.actions.priority') }}</span>
        {{ t(`tickets.priority.${ticket.priority}`) }}
      </p>

      <UiSelect
        v-if="capabilities.triage"
        id="ticket-assignee"
        :label="t('tickets.actions.assignee')"
        :model-value="ticket.assigneeId ?? UNASSIGNED"
        :options="assigneeOptions"
        :disabled="busy"
        compact
        controlled
        @update:model-value="pickAssignee"
      />
    </div>

    <div
      v-if="capabilities.transition"
      class="actions__status"
    >
      <p
        v-if="moves.length === 0"
        class="actions__none"
      >
        {{ t('tickets.actions.noMoves') }}
      </p>
      <UiSelect
        v-else
        id="ticket-status"
        :label="t('tickets.actions.status')"
        :model-value="ticket.statusId"
        :options="statusOptions"
        :disabled="busy"
        :described-by="refusedMoves.length === 0 ? undefined : refusedId"
        compact
        controlled
        @update:model-value="pickStatus"
      />
      <ul
        v-if="refusedMoves.length > 0"
        :id="refusedId"
        class="actions__refused"
        data-part="refused-moves"
      >
        <li
          v-for="{ move, reason } in refusedMoves"
          :key="move.statusId"
        >
          <span class="actions__refused-name">{{ move.name }}</span>
          {{ reason }}
        </li>
      </ul>
    </div>

    <div
      v-if="capabilities.discard || canRestoreNow || capabilities.escalate"
      class="actions__row actions__row--end"
    >
      <UiButton
        v-if="capabilities.escalate"
        variant="secondary"
        data-part="escalate"
        :disabled="busy || escalateBlocked !== undefined"
        :aria-describedby="escalateBlocked === undefined ? undefined : escalateWhyId"
        @click="emit('escalate')"
      >
        {{ t('escalations.panel.escalate') }}
      </UiButton>
      <UiButton
        v-if="capabilities.discard"
        variant="quiet"
        data-part="discard"
        :disabled="busy"
        @click="discarding = true"
      >
        {{ t('tickets.actions.discard') }}
      </UiButton>
      <UiButton
        v-if="canRestoreNow"
        variant="secondary"
        data-part="restore"
        :busy="busy"
        @click="emit('restore')"
      >
        {{ t('tickets.actions.restore') }}
      </UiButton>
      <p
        v-if="capabilities.escalate && escalateBlocked"
        :id="escalateWhyId"
        class="actions__why"
        data-part="escalate-blocked"
      >
        {{ t(`escalations.panel.notEscalatable.${escalateBlocked}`) }}
      </p>
    </div>

    <UiDialog
      :open="discarding"
      :title="t('tickets.actions.discardTitle')"
      @close="cancelDiscard"
    >
      <p>{{ t('tickets.actions.discardNote') }}</p>
      <UiSelect
        id="discard-reason"
        v-model="reason"
        :label="t('tickets.actions.discardReason')"
        :options="reasonOptions"
        :placeholder="t('tickets.actions.discardChoose')"
      />
      <template #footer>
        <UiButton
          variant="quiet"
          data-part="cancel-discard"
          @click="cancelDiscard"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="confirm-discard"
          :disabled="reason === ''"
          @click="confirmDiscard"
        >
          {{ t('tickets.actions.discardConfirm') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.actions {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

.actions__row {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
}

.actions__row :deep(.field) {
  min-width: 9rem;
}

/* On a phone the discard button sits beside the status instead of under it, so the first message starts higher. */
@media (max-width: 47.99rem) {
  .actions {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-3);
  }

  .actions > :first-child {
    grid-column: 1 / -1;
  }

  .actions__status {
    grid-column: 1;
  }

  .actions__row--end {
    grid-column: 2;
    align-self: end;
  }
}

.actions__why {
  flex: 1 1 100%;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.actions__read {
  font-size: var(--text-sm);
}

.actions__read-label {
  display: block;
  font-weight: 600;
}

.actions__none {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.actions__status {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

.actions__status :deep(.field) {
  min-width: 9rem;
}

/* A refused move is hatched, as a blocked button was: the reason in words, beside the name of the move. */
.actions__refused {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-sm);
}

.actions__refused li {
  padding: var(--space-1) var(--space-2);
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.actions__refused-name {
  font-weight: 600;
}
</style>
