<script setup lang="ts">
import type { TicketListItem } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import type { Lookup } from '../../utils/directory';
import type { KanbanBoard } from '../../utils/kanban-board';
import type { View } from '../../utils/navigation';
import UiState from '../ui/UiState.vue';
import KanbanColumn from './KanbanColumn.vue';

/**
 * The inbox as a kanban board (ADR-0064): a named group of columns, one per status, that scrolls sideways on a narrow screen. It draws the board the page created and wires each
 * column's toggle, «Ver más» and retry to it. Moving cards (T4) hooks into the `KanbanColumn` slot and attributes, and refreshes `board.list(statusId)` after a move.
 */
defineProps<{ board: KanbanBoard<TicketListItem>; lookup: Lookup; now: number; view: View; query: LocationQueryRaw; selectedId: string | undefined }>();
const { t } = useI18n();
</script>

<template>
  <div class="kanban">
    <p
      v-if="board.state.countsFailed"
      class="kanban__stale"
      role="status"
    >
      {{ t('inbox.kanban.staleCounts') }}
    </p>
    <UiState
      v-if="board.columns.value.length === 0"
      kind="empty"
      :title="t('inbox.kanban.noColumns')"
    />
    <div
      v-else
      class="kanban__columns"
      role="group"
      :aria-label="t('inbox.kanban.label')"
    >
      <KanbanColumn
        v-for="column in board.columns.value"
        :key="column.status.id"
        :column="column"
        :list="board.list(column.status.id)?.state"
        :lookup="lookup"
        :now="now"
        :view="view"
        :query="query"
        :selected-id="selectedId"
        @toggle="board.toggle(column.status.id)"
        @load-more="board.loadMore(column.status.id)"
        @retry="board.list(column.status.id)?.load()"
      />
    </div>
  </div>
</template>

<style scoped>
.kanban {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  padding: 0 var(--space-4) var(--space-4);
}

/* The columns side by side; on a narrow screen they scroll sideways, never squeezed. */
.kanban__columns {
  display: flex;
  align-items: stretch;
  gap: var(--space-3);
  max-height: calc(100vh - 12rem);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  padding-bottom: var(--space-2);
}

.kanban__columns > :deep(.column) {
  scroll-snap-align: start;
}

.kanban__stale {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}
</style>
