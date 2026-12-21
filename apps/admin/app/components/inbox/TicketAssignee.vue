<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { agentMark } from '../../utils/select-marks';
import { listAvatarOf } from '../../utils/agent-avatar';
import { ticketAssignee } from '../../utils/ticket-people';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import QueuePerson from '../queue/QueuePerson.vue';
import QueueTake from '../queue/QueueTake.vue';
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
const take = useTemplateRef<{ $el: HTMLElement }>('take');
watch(viewer, (now, was) => {
  if (was === undefined || now !== undefined || take.value === null || document.activeElement !== take.value.$el) return;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="assignee-picker"]')?.focus());
});
</script>

<template>
  <span
    ref="root"
    class="assignee"
  >
    <QueueTake
      v-if="viewer !== undefined"
      ref="take"
      icon="plus"
      :word="t('inbox.assign.me')"
      :aria-label="t('inbox.assign.take', { number: item.number })"
      :busy="assigning"
      @take="assignments?.assign(item, viewer.agentId)"
    />
    <AssigneePicker
      v-else-if="assignments !== undefined"
      :item="item"
      :assignments="assignments"
      :text="name"
    >
      <QueuePerson
        :name="name"
        :mark="mark"
      />
    </AssigneePicker>
    <QueuePerson
      v-else
      :title="name"
      :name="name"
      :mark="mark"
    />
  </span>
</template>

<style scoped>
.assignee {
  display: flex;
  min-width: 0;
}
</style>
