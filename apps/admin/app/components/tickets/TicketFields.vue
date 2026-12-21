<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AgentTicketView, ProductAgent } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { refusalMessageKey } from '../../utils/transitions';
import type { Move, MoveRefusal } from '../../utils/transitions';
import { PRIORITIES } from '../../utils/ticket-query';
import type { PriorityName } from '../../utils/ticket-query';
import type { capabilitiesOf } from '../../utils/ticket-capabilities';
import { agentMark, personMark, priorityMark, statusMark } from '../../utils/select-marks';
import UiSelect from '../ui/UiSelect.vue';
import TagLine from '../tags/TagLine.vue';
import { tagViews } from '../../utils/tags';

/**
 * The facts of an open ticket, each once, across its header: cells with the label above the value, Tema with the most room (a row, or two thirds of one) and then Prioridad, Equipo,
 * Asignado a and Estado; the tags have a line of their own under them (`TagLine`). A value that does not fit its cell is cut, with the whole of it in its `title` (and in the options of a native select). A fact the agent may change is its control, changed in
 * place (`triage`: topic, priority and assignee, ADR-0063; `transition`: the status, along the workflow); one they may not is text. The team is always text. The API decides: a move it
 * refused stays in the status select, disabled, with the reason in words under it, and a select snaps back to what the ticket says until the ticket changes. It does not talk to the API.
 */
const props = defineProps<{
  ticket: AgentTicketView;
  lookup: Lookup;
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
  /** Opens the choice of the topic (the dialog of the hierarchy, ADR-0042). */
  'change-topic': [];
  /** Opens the choice of the tags (ADR-0091 §2); a chip's button takes its tag away at once. */
  'edit-tags': [];
  'remove-tag': [tagId: string];
  'change-priority': [priority: PriorityName];
  /** `null` takes the ticket away from who has it (ADR-0063 §3). */
  assign: [agentId: string | null];
  transition: [statusId: string];
}>();
const { t, te } = useI18n();
const topicLabelId = useId();
const topicValueId = useId();
const refusedId = useId();

/** ADR-0042: the whole path of the topic («Aplicación Mobile › Problema de Login»). */
const topic = computed(() => cellText(props.ticket.topicId, props.lookup.topicPath(props.ticket.topicId)?.join(t('common.pathSeparator')), t('inbox.row.noTopic')));
/** ADR-0091 §2: the tags in the order they were added, named from the catalog; an archived one stays, marked. */
const tags = computed(() => tagViews(props.ticket.tagIds, props.lookup));
const team = computed(() => cellText(props.ticket.ownerTeamId, props.lookup.teamName(props.ticket.ownerTeamId)));
const assignee = computed(() => cellText(props.ticket.assigneeId, props.lookup.agentName(props.ticket.assigneeId), t('inbox.row.unassigned')));
const priorityOptions = computed(() => PRIORITIES.map((value) => ({ value, label: t(`tickets.priority.${value}`), mark: priorityMark(value) })));

/** «Sin asignar» is the empty value of the assignee select. */
const UNASSIGNED = '';
const assigneeOptions = computed(() => [
  { value: UNASSIGNED, label: t('inbox.row.unassigned'), mark: agentMark(undefined) },
  ...props.assignTargets.map((agent) => ({ value: agent.id, label: agent.id === props.meId ? t('tickets.actions.assigneeMe', { name: agent.displayName }) : agent.displayName, disabled: !agent.active, mark: personMark(agent) })),
]);
function pickAssignee(value: string): void {
  if (value === (props.ticket.assigneeId ?? UNASSIGNED)) return;
  emit('assign', value === UNASSIGNED ? null : value);
}

/** The status is a select only when it can move somewhere: the current status first, then the moves; a move the API refused is shown and not offered, and why is said under the select. */
const movable = computed(() => props.capabilities.transition && props.moves.length > 0);
const statusOptions = computed(() => [
  { value: props.ticket.statusId, label: props.statusName, mark: statusMark(props.ticket.statusCategory) },
  ...props.moves
    .filter((move) => move.statusId !== props.ticket.statusId)
    .map((move) => (props.blocked[move.statusId] === undefined ? { value: move.statusId, label: move.name, mark: statusMark(move.category) } : { value: move.statusId, label: t('tickets.actions.moveRefused', { status: move.name }), disabled: true, mark: statusMark(move.category) })),
]);
/** The words of a refused move follow the reason the API gave (the validator that refused it, ADR-0064 §4), never the category of the target nor the escalations known here. */
const reasonOf = (refusal: MoveRefusal): string => t(refusalMessageKey(refusal, (key) => te(key)));
const refusedMoves = computed(() => props.moves.flatMap((move) => {
  const refusal = props.blocked[move.statusId];
  return refusal === undefined ? [] : [{ move, reason: reasonOf(refusal) }];
}));
function pickStatus(value: string): void {
  if (value === props.ticket.statusId || props.blocked[value] !== undefined) return;
  emit('transition', value);
}
</script>

<template>
  <div
    class="fields"
    data-part="fields"
  >
    <div
      class="fields__facts"
      :class="{ 'fields__facts--alias': ticket.aliasLabel }"
    >
    <div class="fields__row fields__row--topic">
      <span
        :id="topicLabelId"
        class="fields__label"
      >{{ t('tickets.detail.topic') }}</span>
      <!-- The topic is a tree (ADR-0042): its choice is the dialog of the hierarchy, opened from a button that reads like a select and is named by the label and the topic. -->
      <button
        v-if="capabilities.triage"
        type="button"
        class="fields__picker"
        data-part="change-topic"
        aria-haspopup="dialog"
        :aria-labelledby="`${topicLabelId} ${topicValueId}`"
        :title="topic"
        :disabled="busy || undefined"
        @click="emit('change-topic')"
      >
        <span
          :id="topicValueId"
          data-part="topic"
        >{{ topic }}</span>
      </button>
      <span
        v-else
        class="fields__value"
        data-part="topic"
        :title="topic"
      >{{ topic }}</span>
    </div>

    <!-- ADR-0116 §8: the alias the customer chose, as it was when the ticket opened. The group it belongs to is recorded on the ticket, never shown. -->
    <div
      v-if="ticket.aliasLabel"
      class="fields__row fields__row--alias"
    >
      <span class="fields__label">{{ t('tickets.detail.alias') }}</span>
      <span
        class="fields__value"
        data-part="alias"
        :title="ticket.aliasLabel"
      >{{ ticket.aliasLabel }}</span>
    </div>

    <div class="fields__row">
      <UiSelect
        v-if="capabilities.triage"
        id="ticket-priority"
        :label="t('tickets.actions.priority')"
        :model-value="ticket.priority"
        :options="priorityOptions"
        :disabled="busy"
        compact
        controlled
        @update:model-value="emit('change-priority', $event as PriorityName)"
      />
      <template v-else>
        <span class="fields__label">{{ t('tickets.actions.priority') }}</span>
        <span
          class="fields__value"
          data-part="priority"
          :title="t(`tickets.priority.${ticket.priority}`)"
        >{{ t(`tickets.priority.${ticket.priority}`) }}</span>
      </template>
    </div>

    <div class="fields__row">
      <span class="fields__label">{{ t('tickets.detail.team') }}</span>
      <span
        class="fields__value"
        data-part="team"
        :title="team"
      >{{ team }}</span>
    </div>

    <div class="fields__row">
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
      <template v-else>
        <span class="fields__label">{{ t('tickets.actions.assignee') }}</span>
        <span
          class="fields__value"
          data-part="assignee"
          :title="assignee"
        >{{ assignee }}</span>
      </template>
    </div>

    <div class="fields__row">
      <UiSelect
        v-if="movable"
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
      <template v-else>
        <span class="fields__label">{{ t('tickets.actions.status') }}</span>
        <span
          class="fields__value"
          data-part="status-text"
          :title="statusName"
        >{{ statusName }}</span>
      </template>
    </div>
    <p
      v-if="capabilities.transition && moves.length === 0"
      class="fields__note"
    >
      {{ t('tickets.actions.noMoves') }}
    </p>
    <ul
      v-if="movable && refusedMoves.length > 0"
      :id="refusedId"
      class="fields__note fields__refused"
      data-part="refused-moves"
    >
      <li
        v-for="{ move, reason } in refusedMoves"
        :key="move.statusId"
      >
        <span class="fields__refused-name">{{ move.name }}</span>
        {{ reason }}
      </li>
    </ul>

    <!-- ADR-0091 §2: a ticket may have fifty tags with names of fifty characters, so they have the whole width and one line; what is about all of them sits beside the label. -->
    <div class="fields__row fields__row--tags">
      <div class="fields__tags-head">
        <span class="fields__label">{{ t('tags.ticket.label') }}</span>
        <span
          v-if="tags.length > 0"
          class="fields__count"
          data-part="tags-count"
        >{{ tags.length }}</span>
        <span
          v-else
          class="fields__muted"
          data-part="ticket-tags"
        >{{ t('tags.ticket.none') }}</span>
        <button
          v-if="capabilities.tags"
          type="button"
          class="fields__add-tag"
          data-part="edit-tags"
          aria-haspopup="dialog"
          :disabled="busy || undefined"
          @click="emit('edit-tags')"
        >
          {{ t('tags.ticket.edit') }}
        </button>
      </div>
      <TagLine
        v-if="tags.length > 0"
        data-part="ticket-tags"
        :tags="tags"
        :label="t('tags.ticket.listLabel')"
        :removable="capabilities.tags"
        :disabled="busy"
        @remove="(tagId) => emit('remove-tag', tagId)"
      />
    </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * The cells of the facts, a label above its value, so a select and a text line up the same way. The width of the header decides, not the screen: pairs under the topic in the side pane, thirds
 * where a status still reads whole in one, and one column where two would leave a select too short to read. An alias (ADR-0116) shares the topic's row, so the other four stay in pairs or in one
 * row. A note (a refused move, no way out) and the tags take the whole width.
 */
.fields {
  container-type: inline-size;
  margin: 0;
  font-size: var(--text-sm);
}

.fields__facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2) var(--space-3);
}

.fields__row--topic,
.fields__row--tags {
  grid-column: 1 / -1;
}

.fields__facts--alias .fields__row--topic {
  grid-column: auto;
}

@container (min-width: 36rem) {
  .fields__facts:not(.fields__facts--alias) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .fields__facts:not(.fields__facts--alias) .fields__row--topic {
    grid-column: span 2;
  }
}

@container (min-width: 48rem) {
  .fields__facts--alias {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .fields__facts--alias :is(.fields__row--topic, .fields__row--alias) {
    grid-column: span 2;
  }
}

@container (max-width: 15rem) {
  .fields__facts {
    grid-template-columns: minmax(0, 1fr);
  }
}

.fields__row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.fields__label,
.fields__row :deep(.field__label) {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-ink-muted);
}

.fields__value {
  min-width: 0;
  overflow: hidden;
  line-height: var(--control-height);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* A select fills its cell, whatever its longest option; what does not fit ends in an ellipsis (assets/css/base.css). */
.fields__row :deep(.field__control) {
  align-self: stretch;
  width: 100%;
  field-sizing: fixed;
}

/* The topic opens a dialog, but it reads like the selects beside it: the same border, height, chevron and type (assets/css/base.css). */
.fields__picker {
  width: 100%;
  min-height: var(--control-height);
  padding: 0 1.75rem 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink);
  text-align: start;
  background: var(--color-surface) var(--chevron-down) no-repeat right 0.5rem center / 1rem;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.fields__picker > span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fields__picker:disabled {
  opacity: 0.6;
  cursor: default;
}

.fields__tags-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.fields__count {
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-muted);
}


.fields__muted {
  color: var(--color-ink-muted);
}

/* «Editar etiquetas» is a quiet link-like button: the chips are the value, the button only opens the choice. */
.fields__add-tag {
  min-height: 1.75rem;
  margin-inline-start: auto;
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-action-text);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.fields__add-tag:hover:not(:disabled) {
  background: var(--color-surface-sunken);
}

.fields__add-tag:disabled {
  opacity: 0.6;
  cursor: default;
}

.fields__note {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--color-ink-muted);
}

/* A refused move is on the red error ground: the reason in words, beside the name of the move. */
.fields__refused {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  list-style: none;
  color: var(--color-ink);
}

.fields__refused li {
  padding: var(--space-1) var(--space-2);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.fields__refused-name {
  font-weight: 600;
}
</style>
