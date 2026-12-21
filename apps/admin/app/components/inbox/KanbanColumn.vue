<script setup lang="ts" generic="T extends { readonly id: string } = TicketListItem">
import { computed, useId } from 'vue';
import type { StatusCategory, TicketListItem } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import type { Lookup } from '../../utils/directory';
import type { ColumnCount } from '../../utils/kanban';
import type { View } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import type { TicketListState } from '../../utils/ticket-list-store';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import UiNotice from '../ui/UiNotice.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import KanbanCard from './KanbanCard.vue';

/**
 * One column of the kanban board (ADR-0064 §2, §3), presentational: a region named by its status, with the count in its header («1000+» when the API stopped counting), the cards
 * as a named list, «Ver más» while there is a next page, and a button that collapses or opens it. A collapsed column is only its header, with the count when the board holds a fresh
 * one for it (an archived column), and no cards.
 * For the moves (ADR-0064 §4): the region carries `data-status-id` and `data-archived` (an archived status is never a destination), attributes such as drop listeners fall through to it,
 * and the `card` slot lets the board draw each card (with its menu, which changes the status, and its drag handlers).
 * The column of a status (it has a category) wears its seal, and says how many tickets it has and how many are breached (`breached`). Collapsed it is a strip as tall as the board with its
 * seal, its count and its name (ADR-0159 §4), which opens with a press anywhere on it and still takes a drop: under a dragged card (`hot`) it grows and says so.
 * The column of the escalations board (ADR-0129 §3) is this one too, with neither: its cards (`T`) are drawn through the `card` slot, `name` is the words of its state and `scope` the keys of its words in the catalog
 * (`escalations.kanban`), which the inbox's own (`inbox.kanban`) are the default of. Only the fallback card, which an inbox column draws when it is given no slot, is a ticket's.
 */
const props = withDefaults(
  defineProps<{
    column: ColumnView;
    list: TicketListState<T> | undefined;
    lookup?: Lookup;
    now?: number;
    view?: View;
    query?: LocationQueryRaw;
    selectedId?: string | undefined;
    name?: string;
    scope?: string;
    breached?: ColumnCount | undefined;
    hot?: boolean;
  }>(),
  { breached: undefined, hot: false, lookup: undefined, now: 0, view: 'inbox', query: () => ({}), selectedId: undefined, name: undefined, scope: 'inbox.kanban' },
);
/** What a column is drawn from: its status (or state, with the words `name` gives it), whether it is archived or collapsed and its count. */
interface ColumnView {
  readonly status: { readonly id: string; readonly category?: StatusCategory; readonly name?: string };
  readonly archived: boolean;
  readonly collapsed: boolean;
  readonly count: ColumnCount | undefined;
}
defineEmits<{ toggle: []; 'load-more': []; retry: [] }>();
defineSlots<{ card?: (props: { item: T; to: { path: string; query: LocationQueryRaw } }) => unknown }>();
const { t } = useI18n();
const headingId = useId();
const bodyId = useId();

const name = computed(() => props.name ?? props.column.status.name ?? props.column.status.id);
const word = (key: string, params?: Record<string, unknown>): string => t(`${props.scope}.${key}`, params ?? {});
const textOf = (count: ColumnCount): string => (count.capped ? word('capped', { count: count.count }) : String(count.count));
const countText = computed(() => (props.column.count === undefined ? undefined : textOf(props.column.count)));
const category = computed(() => props.column.status.category);
/** «5 tickets», «2 vencidos»: the words of a count, in singular or plural. */
const counted = (key: 'tickets' | 'breached', count: ColumnCount): string => t(`inbox.kanban.${key}`, { count: textOf(count) }, count.count);
const linkTo = (item: T) => ({ path: `/${props.view}/${item.id}`, query: props.query });
</script>

<template>
  <section
    class="column"
    :class="{ 'column--sealed': category !== undefined, 'column--strip': category !== undefined && column.collapsed, 'column--collapsed': column.collapsed, 'column--archived': column.archived }"
    :aria-labelledby="headingId"
    :data-status-id="column.status.id"
    :data-category="column.status.category"
    :data-archived="column.archived ? 'true' : 'false'"
  >
    <header class="column__head">
      <StatusSeal
        v-if="category !== undefined"
        class="column__seal"
        :category="category"
        :name="name"
        word="none"
      />
      <h2
        :id="headingId"
        class="column__title"
      >
        <span
          class="column__name"
          :title="category === undefined ? undefined : name"
        >{{ name }}</span>
        <span
          v-if="column.archived"
          class="column__archived"
          data-part="archived"
        >{{ word('archived') }}</span>
        <span
          v-if="category === undefined && countText !== undefined"
          class="column__count"
          data-part="count"
        >
          <span aria-hidden="true">{{ countText }}</span>
          <span class="sr-only">{{ word('count', { count: countText }) }}</span>
        </span>
      </h2>
      <p
        v-if="category !== undefined"
        class="column__facts"
        data-part="facts"
      >
        <span
          v-if="column.count !== undefined"
          data-part="count"
        ><template v-if="column.collapsed"><strong aria-hidden="true">{{ countText }}</strong><span class="sr-only">{{ counted('tickets', column.count) }}</span></template><template v-else>{{ counted('tickets', column.count) }}</template></span>
        <template v-if="!column.collapsed && breached !== undefined && breached.count > 0"> · <strong data-part="breached">{{ counted('breached', breached) }}</strong></template>
      </p>
      <UiButton
        variant="icon"
        class="column__toggle"
        data-part="toggle"
        :aria-expanded="column.collapsed ? 'false' : 'true'"
        :aria-controls="column.collapsed ? undefined : bodyId"
        :aria-label="word(column.collapsed ? 'expand' : 'collapse', { name })"
        @click="$emit('toggle')"
      >
        <UiIcon
          :name="category !== undefined ? 'chevron-left' : column.collapsed ? 'chevron-down' : 'chevron-up'"
          :size="18"
        />
      </UiButton>
      <span
        v-if="hot && category !== undefined && column.collapsed"
        class="column__drop"
        data-part="drop-hint"
        aria-hidden="true"
      >{{ word('drop') }}</span>
    </header>
    <div
      v-if="!column.collapsed"
      :id="bodyId"
      class="column__body"
    >
      <UiNotice
        v-if="list !== undefined && list.status === 'ready' && list.refreshFailed"
        tone="warning"
        compact
        data-part="stale"
      >
        {{ word('staleColumn') }}
      </UiNotice>
      <UiState
        v-if="list === undefined || list.status === 'idle' || list.status === 'loading'"
        kind="loading"
        :title="word('loading')"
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
        {{ word('empty') }}
      </p>
      <ol
        v-else
        class="column__cards"
        :aria-label="word('cards', { name })"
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
              :item="item as unknown as TicketListItem"
              :lookup="lookup as Lookup"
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
          {{ word('loadMore') }}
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
.column__more {
  justify-self: center;
}

.column__body :deep(.state) {
  margin: 0;
}

/* The column of a status (ADR-0159 §4): the seal beside its name and its counts, and the way to fold it at the end. It takes a share of the room the strips leave. */
.column--sealed {
  flex: 1 0 16rem;
  max-width: 26rem;
}

.column--sealed .column__head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0 0.625rem;
  min-height: 3.375rem; /* the counts arrive after the cards: their line is kept */
  padding: var(--space-2) var(--space-1) var(--space-2) var(--space-3);
  border-bottom: 0;
}

.column__seal {
  --seal-diameter: 1.75rem;

  grid-row: 1 / span 2;
}

.column--sealed .column__title {
  flex-wrap: nowrap;
  grid-area: 1 / 2;
  align-self: end;
  font-size: var(--text-sm);
  line-height: 1.3;
}

.column--sealed .column__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.column__facts {
  grid-area: 2 / 2;
  align-self: start;
  min-height: 1.3em;
  font-size: var(--text-xs);
  line-height: 1.3;
  color: var(--color-ink-muted);
}

.column__facts strong {
  font-weight: 700;
  color: var(--color-ink);
}

.column--sealed .column__toggle {
  grid-area: 1 / 3 / span 2;
  min-block-size: 2.25rem;
  min-inline-size: 2.25rem;
}

.column--sealed .column__body {
  padding-top: 0;
}

/* Folded, the head is the whole strip: the seal, the count and the name read down it, and the button that opens it covers it. */
.column--strip {
  flex: 0 0 2.5rem;
  align-self: stretch;
  min-width: 2.5rem;
  transition:
    flex-basis 120ms ease-out,
    background-color 120ms ease-out;
}

.column--strip.column--hot {
  flex-basis: 7rem;
}

.column--strip .column__head {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-2);
  min-height: 0;
  padding: var(--space-3) 0;
}

.column--strip .column__facts {
  align-self: center;
  order: 1;
  font-size: var(--text-sm);
}

.column--strip .column__title {
  flex: 0 1 auto;
  flex-wrap: nowrap;
  align-self: center;
  order: 2;
  min-height: 0;
  color: var(--color-ink-muted);
  writing-mode: vertical-rl;
}

.column--strip .column__toggle {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  border-radius: inherit;
}

.column--strip .column__toggle :deep(.icon) {
  display: none;
}

.column--strip:hover .column__title {
  color: var(--color-ink);
}

.column__drop {
  order: 3;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-action-text);
}

/* On a phone a column fills most of the screen, and what is pressed is as tall as a tap. */
@media (max-width: 47.99rem) {
  .column--sealed {
    flex-basis: 17.5rem;
  }

  .column--sealed .column__toggle {
    min-block-size: var(--tap);
    min-inline-size: var(--tap);
  }

  .column--strip {
    flex-basis: var(--tap);
    min-width: var(--tap);
  }
}

@media (prefers-reduced-motion: reduce) {
  .column--strip {
    transition: none;
  }
}
</style>
