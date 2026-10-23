<script setup lang="ts">
import { computed, useId } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import type { Lookup } from '../../utils/directory';
import type { BoardColumn } from '../../utils/kanban';
import type { View } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import type { TicketListState } from '../../utils/ticket-list-store';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import KanbanCard from './KanbanCard.vue';

/**
 * One column of the kanban board (ADR-0064 §2, §3), presentational: a region named by its status, with the count in its header («1000+» when the API stopped counting), the cards
 * as a named list, «Ver más» while there is a next page, and a button that collapses or opens it. A collapsed column is only its header, with the count when the board holds a fresh
 * one for it (an archived column), and no cards.
 * For the moves (ADR-0064 §4): the region carries `data-status-id` and `data-archived` (an archived status is never a destination), attributes such as drop listeners fall through to it,
 * and the `card` slot lets the board draw each card (with its menu, which changes the status, and its drag handlers).
 */
const props = defineProps<{
  column: BoardColumn;
  list: TicketListState<TicketListItem> | undefined;
  lookup: Lookup;
  now: number;
  view: View;
  query: LocationQueryRaw;
  selectedId: string | undefined;
}>();
defineEmits<{ toggle: []; 'load-more': []; retry: [] }>();
defineSlots<{ card?: (props: { item: TicketListItem; to: { path: string; query: LocationQueryRaw } }) => unknown }>();
const { t } = useI18n();
const headingId = useId();
const bodyId = useId();

const name = computed(() => props.column.status.name);
const countText = computed(() => {
  const count = props.column.count;
  if (count === undefined) return undefined;
  return count.capped ? t('inbox.kanban.capped', { count: count.count }) : String(count.count);
});
const linkTo = (item: TicketListItem) => ({ path: `/${props.view}/${item.id}`, query: props.query });
</script>

<template>
  <section
    class="column"
    :class="{ 'column--collapsed': column.collapsed, 'column--archived': column.archived }"
    :aria-labelledby="headingId"
    :data-status-id="column.status.id"
    :data-category="column.status.category"
    :data-archived="column.archived ? 'true' : 'false'"
  >
    <header class="column__head">
      <h2
        :id="headingId"
        class="column__title"
      >
        <span class="column__name">{{ name }}</span>
        <span
          v-if="column.archived"
          class="column__archived"
          data-part="archived"
        >{{ t('inbox.kanban.archived') }}</span>
        <span
          v-if="countText !== undefined"
          class="column__count"
          data-part="count"
        >
          <span aria-hidden="true">{{ countText }}</span>
          <span class="sr-only">{{ t('inbox.kanban.count', { count: countText }) }}</span>
        </span>
      </h2>
      <UiButton
        variant="icon"
        class="column__toggle"
        data-part="toggle"
        :aria-expanded="column.collapsed ? 'false' : 'true'"
        :aria-controls="column.collapsed ? undefined : bodyId"
        :aria-label="t(column.collapsed ? 'inbox.kanban.expand' : 'inbox.kanban.collapse', { name })"
        @click="$emit('toggle')"
      >
        <UiIcon
          :name="column.collapsed ? 'chevron-down' : 'chevron-up'"
          :size="18"
        />
      </UiButton>
    </header>
    <div
      v-if="!column.collapsed"
      :id="bodyId"
      class="column__body"
    >
      <p
        v-if="list !== undefined && list.status === 'ready' && list.refreshFailed"
        class="column__stale"
        role="status"
        data-part="stale"
      >
        {{ t('inbox.kanban.staleColumn') }}
      </p>
      <UiState
        v-if="list === undefined || list.status === 'idle' || list.status === 'loading'"
        kind="loading"
        :title="t('inbox.kanban.loading')"
      />
      <UiState
        v-else-if="list.status === 'error'"
        kind="error"
        :code="problemCode(list.error)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="$emit('retry')"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <p
        v-else-if="list.items.length === 0"
        class="column__empty"
      >
        {{ t('inbox.kanban.empty') }}
      </p>
      <ol
        v-else
        class="column__cards"
        :aria-label="t('inbox.kanban.cards', { name })"
      >
        <li
          v-for="item in list.items"
          :key="item.id"
        >
          <slot
            name="card"
            :item="item"
            :to="linkTo(item)"
          >
            <KanbanCard
              :item="item"
              :lookup="lookup"
              :now="now"
              :selected="item.id === selectedId"
              :to="linkTo(item)"
            />
          </slot>
        </li>
      </ol>
      <template v-if="list !== undefined && list.status === 'ready'">
        <UiState
          v-if="list.loadMoreError"
          kind="error"
          :code="problemCode(list.loadMoreError)"
        />
        <UiButton
          v-if="list.hasMore"
          class="column__more"
          variant="secondary"
          :busy="list.loadingMore"
          @click="$emit('load-more')"
        >
          {{ t('inbox.kanban.loadMore') }}
        </UiButton>
      </template>
    </div>
  </section>
</template>

<style scoped>
.column {
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  flex: 0 0 var(--kanban-column-width, 18rem);
  width: var(--kanban-column-width, 18rem);
  max-height: 100%;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.column--collapsed {
  flex-basis: auto;
  width: auto;
  min-width: 10rem;
  align-self: start;
}

.column__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
}

.column--collapsed .column__head {
  border-bottom: none;
}

.column__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.column__name {
  overflow-wrap: anywhere;
}

.column__archived {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.column__count {
  font-family: var(--font-title);
  color: var(--color-ink-muted);
}

/* The column scrolls down by itself; what is positioned inside it scrolls with it rather than stretching the board below it. */
.column__body {
  position: relative;
  display: grid;
  align-content: start;
  gap: var(--space-2);
  padding: var(--space-2);
  overflow-y: auto;
}

.column__cards {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.column__empty {
  padding: var(--space-3);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  text-align: center;
}

/* The cards below may be old: their refresh failed. */
.column__stale {
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-md);
}

.column__more {
  justify-self: center;
}

.column__body :deep(.state) {
  margin: 0;
}
</style>
