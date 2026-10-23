<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import { moveNoteKey } from '../../utils/kanban-moves';
import type { KanbanMoves } from '../../utils/kanban-moves';
import TicketPicker from './TicketPicker.vue';

/**
 * The status of a ticket in the inbox list as a picker (the decision of 2026-10-23): the seal it wears (`trigger`) opens the same destinations as «Cambiar estado ›» of the ticket
 * menu, through the same `moves` (ADR-0064 §4, ADR-0081 §3): the edges of the ticket's own workflow version, read when it opens if they are not yet. A press asks the API through the
 * moves, which wait for it and announce the result; nothing moves here. While the destinations are read, when they could not be and when there are none, it says so in words.
 */
const props = defineProps<{ item: TicketListItem; moves: KanbanMoves; statusName: string }>();
const { t } = useI18n();
const picker = useTemplateRef<{ refit: () => Promise<void> }>('picker');

const targets = computed(() => props.moves.targets(props.item));
const moving = computed(() => props.moves.state.moving[props.item.id] !== undefined);
const note = computed(() => {
  const key = moveNoteKey(props.moves, props.item);
  return key === undefined ? undefined : t(key);
});

async function onOpen(): Promise<void> {
  await props.moves.prepare([props.item]);
  await picker.value?.refit();
}
</script>

<template>
  <TicketPicker
    ref="picker"
    part="status-picker"
    :label="t('inbox.picker.status', { number: item.number, status: statusName })"
    @open="onOpen"
  >
    <template #trigger>
      <slot />
    </template>
    <template #default="{ choose }">
      <p
        v-if="note !== undefined"
        class="picker__note"
        role="none"
        data-part="picker-status-note"
      >
        {{ note }}
      </p>
      <template v-else>
        <button
          v-for="target in targets"
          :key="target.statusId"
          type="button"
          class="picker__item"
          role="menuitem"
          data-part="picker-status-target"
          :data-status-id="target.statusId"
          :disabled="moving"
          @click="choose(() => moves.move(item, target.statusId))"
        >
          {{ target.name }}
        </button>
      </template>
    </template>
  </TicketPicker>
</template>
