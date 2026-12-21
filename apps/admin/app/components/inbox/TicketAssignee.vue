<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { agentMark } from '../../utils/select-marks';
import { listAvatarOf } from '../../utils/agent-avatar';
import { ticketAssignee } from '../../utils/ticket-people';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import UiAgentMark from '../ui/UiAgentMark.vue';
import UiIcon from '../ui/UiIcon.vue';
import AssigneePicker from './AssigneePicker.vue';

/**
 * Who has a ticket of the inbox (ADR-0159 §3): their mark and their name, which open the people of the product (`AssigneePicker`) when the ticket can change (`assignments`). A ticket
 * nobody has is taken with one press, «Asignarme»; giving it to somebody else is in the menu of the ticket. An agent who cannot have it keeps the picker. The ticket is taken in place,
 * so the focus that was on «Asignarme» goes on to the picker that takes its place. The name (`.assignee__name`) is what gives way where there is no room for it: the mark stays.
 */
const props = defineProps<{ item: TicketListItem; lookup: Lookup; assignments?: TicketAssignments | undefined }>();
const { t } = useI18n();

const name = computed(() => ticketAssignee(props.item, props.lookup, t));
const mark = computed(() => {
  const { assigneeId } = props.item;
  if (assigneeId == null) return undefined;
  const agent = props.lookup.agent(assigneeId);
  const person = agentMark(agent?.displayName ?? name.value, { src: agent === undefined ? undefined : listAvatarOf(agent), agentId: assigneeId });
  return person.kind === 'initials' ? person : undefined;
});
/** The viewer as someone this ticket can be given to, while nobody has it. */
const viewer = computed(() => (props.item.assigneeId == null ? props.assignments?.choices(props.item)?.find((choice) => choice.kind === 'me' && !choice.disabled) : undefined));
const assigning = computed(() => props.assignments !== undefined && props.item.id in props.assignments.state.assigning);

const root = useTemplateRef<HTMLElement>('root');
const take = useTemplateRef<HTMLButtonElement>('take');
watch(viewer, (now, was) => {
  if (was === undefined || now !== undefined || take.value === null || document.activeElement !== take.value) return;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="assignee-picker"]')?.focus());
});
</script>

<template>
  <span
    ref="root"
    class="assignee"
  >
    <button
      v-if="viewer !== undefined"
      ref="take"
      type="button"
      class="assignee__take"
      data-part="take"
      :aria-label="t('inbox.assign.take', { number: item.number })"
      :aria-disabled="assigning ? 'true' : undefined"
      @click="assignments?.assign(item, viewer.agentId)"
    >
      <span class="assignee__ring"><UiIcon
        name="plus"
        :size="14"
      /></span>
      <span class="assignee__name">{{ t('inbox.assign.me') }}</span>
    </button>
    <AssigneePicker
      v-else-if="assignments !== undefined"
      :item="item"
      :assignments="assignments"
      :text="name"
    >
      <span class="assignee__who">
        <UiAgentMark
          size="row"
          :initials="mark?.initials"
          :src="mark?.src"
          :hue="mark?.hue"
        />
        <span
          class="assignee__name"
          data-part="assignee"
        >{{ name }}</span>
      </span>
    </AssigneePicker>
    <span
      v-else
      class="assignee__who"
      :title="name"
    >
      <UiAgentMark
        size="row"
        :initials="mark?.initials"
        :src="mark?.src"
        :hue="mark?.hue"
      />
      <span
        class="assignee__name"
        data-part="assignee"
      >{{ name }}</span>
    </span>
  </span>
</template>

<style scoped>
.assignee {
  display: flex;
  min-width: 0;
}

.assignee__who,
.assignee__take {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  max-width: 100%;
}

.assignee__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Above the link that covers the row or the card, so a press takes the ticket and does not open it. The padding hangs out of the cell, so the ring lines up with the marks. */
.assignee__take {
  position: relative;
  z-index: 1;
  min-height: 2rem;
  margin-inline: calc(-1 * var(--space-1));
  padding: 0 var(--space-2) 0 var(--space-1);
  font: inherit;
  font-weight: 700;
  color: var(--color-action-text);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.assignee__take:hover {
  background: var(--color-surface-sunken);
}

.assignee__take:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 0;
}

.assignee__take[aria-disabled='true'] {
  color: var(--color-ink-muted);
  cursor: progress;
}

/* The empty place of nobody, with the plus of what the press does. */
.assignee__ring {
  display: grid;
  flex: none;
  place-items: center;
  width: 1.625rem;
  height: 1.625rem;
  border: 1px dashed var(--color-line-strong);
  border-radius: 50%;
}
</style>
