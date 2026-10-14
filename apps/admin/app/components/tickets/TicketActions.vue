<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { AgentTicketView, ProductAgent } from '@tasuke/sdk';
import type { Move } from '../../utils/transitions';
import { problemMessageKey } from '../../utils/problem';
import { PRIORITIES } from '../../utils/ticket-query';
import type { PriorityName } from '../../utils/ticket-query';
import { restoreDeadline } from '../../utils/triage';
import { notEscalatableReason } from '../../utils/escalations';
import type { capabilitiesOf } from '../../utils/ticket-capabilities';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * What an agent can do to a ticket: priority, assignee, the moves of its workflow, discard and restore. It shows what the agent may do and nothing else; the API decides, and a move it
 * refused stays on screen blocked, hatched, with the reason in words. It does not talk to the API: it asks its parent through events.
 */
const props = defineProps<{
  ticket: AgentTicketView;
  now: number;
  capabilities: ReturnType<typeof capabilitiesOf>;
  moves: readonly Move[];
  /** Moves the API refused, by status id, with the code of the refusal. */
  blocked: Readonly<Record<string, string>>;
  assignTargets: readonly ProductAgent[];
  busy: boolean;
  /** How many escalations of the ticket are open: a move to SOLVED refused by its validator is then said to be because of them (golden rule 6, ADR-0055 §8). */
  openEscalations?: number;
}>();
const emit = defineEmits<{
  'change-priority': [priority: PriorityName];
  assign: [agentId: string];
  transition: [statusId: string];
  discard: [reason: 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT'];
  restore: [];
  escalate: [];
}>();
const { t, te } = useI18n();
const escalateWhyId = useId();
const escalateBlocked = computed(() => notEscalatableReason(props.ticket));

const discarding = ref(false);
const reason = ref('');
/** Computed, so the labels follow the language when the agent switches it with the dialog's parent still mounted. */
const reasonOptions = computed(() => (['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const).map((value) => ({ value, label: t(`tickets.discard.reason.${value}`) })));
const canRestoreNow = computed(() => props.capabilities.restore && props.ticket.discard !== null && !restoreDeadline(props.ticket.discard.discardedAt, props.now).expired);
const takeTarget = computed(() => (props.assignTargets.length === 1 && props.assignTargets[0]?.id !== props.ticket.assigneeId ? props.assignTargets[0] : undefined));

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

/** The Problem of a refused move does not name its validator, so only a refused move to SOLVED with open escalations is said to be because of them; any other keeps the general reason. */
const reasonOf = (move: Move, code: string | undefined): string =>
  code === 'TRANSITION_VALIDATION_FAILED' && move.category === 'SOLVED' && (props.openEscalations ?? 0) > 0
    ? t('escalations.panel.solvedBlocked')
    : t(problemMessageKey(code ?? 'UNKNOWN', (key) => te(key)));
</script>

<template>
  <section
    class="actions"
    :aria-label="t('tickets.actions.label')"
  >
    <div class="actions__row">
      <UiSelect
        v-if="capabilities.edit"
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

      <UiButton
        v-if="takeTarget"
        variant="secondary"
        data-part="take"
        :busy="busy"
        @click="emit('assign', takeTarget.id)"
      >
        {{ t('tickets.actions.take') }}
      </UiButton>
      <UiSelect
        v-else-if="assignTargets.length > 1"
        id="ticket-assignee"
        :label="t('tickets.actions.assignee')"
        :model-value="ticket.assigneeId ?? ''"
        :options="assignTargets.map((agent) => ({ value: agent.id, label: agent.displayName }))"
        :placeholder="ticket.assigneeId === null ? t('inbox.row.unassigned') : undefined"
        compact
        @update:model-value="$event !== '' && emit('assign', $event)"
      />
    </div>

    <div
      v-if="capabilities.transition"
      class="actions__moves"
    >
      <h3 class="actions__heading">
        {{ t('tickets.actions.moveTo') }}
      </h3>
      <p
        v-if="moves.length === 0"
        class="actions__none"
      >
        {{ t('tickets.actions.noMoves') }}
      </p>
      <ul
        v-else
        class="actions__list"
      >
        <li
          v-for="move in moves"
          :key="move.statusId"
        >
          <UiButton
            variant="secondary"
            data-part="move"
            :busy="busy"
            :blocked="blocked[move.statusId] !== undefined"
            :blocked-reason="blocked[move.statusId] === undefined ? undefined : reasonOf(move, blocked[move.statusId])"
            @click="emit('transition', move.statusId)"
          >
            {{ move.name }}
          </UiButton>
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

/* On a phone the discard button sits beside the moves instead of under them, so the first message starts higher. */
@media (max-width: 47.99rem) {
  .actions {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-3);
  }

  .actions > :first-child {
    grid-column: 1 / -1;
  }

  .actions__moves {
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

.actions__heading {
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
}

.actions__none {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.actions__list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
