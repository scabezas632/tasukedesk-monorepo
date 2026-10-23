<script setup lang="ts">
import { computed } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import { assignChoiceText } from '../../utils/ticket-assignments';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import TicketPicker from './TicketPicker.vue';

/**
 * The assignee of a ticket in the inbox list as a picker (the decision of 2026-10-23): the name the cell shows (`text`) opens the same people as «Asignar a ›» of the ticket menu,
 * through the same `assignments` (ADR-0063 §3): «Asignarme», the other active agents of the product and «Sin asignar», the current one checked. A press asks the API through the
 * assignments, which wait for it and announce the result; nothing changes here.
 */
const props = defineProps<{ item: TicketListItem; assignments: TicketAssignments; text: string }>();
const { t } = useI18n();

const choices = computed(() => props.assignments.choices(props.item));
const assigning = computed(() => props.item.id in props.assignments.state.assigning);
</script>

<template>
  <TicketPicker
    part="assignee-picker"
    :label="t('inbox.picker.assignee', { number: item.number, name: text })"
    :ready="() => choices.length > 0"
  >
    <template #trigger>
      <span
        class="assignee-picker__text"
        data-part="assignee"
      >{{ text }}</span>
    </template>
    <template #default="{ choose }">
      <button
        v-for="choice in choices"
        :key="choice.agentId ?? 'nobody'"
        type="button"
        class="picker__item"
        role="menuitemradio"
        data-part="picker-assign-target"
        :data-agent-id="choice.agentId ?? 'none'"
        :aria-checked="choice.current ? 'true' : 'false'"
        :disabled="choice.disabled || assigning"
        @click="choose(() => assignments.assign(item, choice.agentId))"
      >
        {{ assignChoiceText(choice, t) }}
      </button>
    </template>
  </TicketPicker>
</template>

<style scoped>
.assignee-picker__text {
  display: block;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
