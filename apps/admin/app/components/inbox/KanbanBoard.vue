<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import type { Lookup } from '../../utils/directory';
import type { ColumnCount } from '../../utils/kanban';
import type { KanbanBoard } from '../../utils/kanban-board';
import { announcementText, refusalText } from '../../utils/kanban-moves';
import type { KanbanMoves } from '../../utils/kanban-moves';
import { assignRefusalText, assignmentText } from '../../utils/ticket-assignments';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import type { View } from '../../utils/navigation';
import type { TicketSelection } from '../../utils/ticket-selection';
import { useKanbanDrag } from '../../composables/useKanbanDrag';
import UiState from '../ui/UiState.vue';
import UiNotice from '../ui/UiNotice.vue';
import KanbanCard from './KanbanCard.vue';
import KanbanColumn from './KanbanColumn.vue';

/**
 * The inbox as a kanban board (ADR-0064): a named group of columns, one per status, that scrolls sideways on a narrow screen. It draws the board the page created and wires each
 * column's toggle, «Ver más» and retry to it.
 * A card moves by dragging it to a column or with «Cambiar estado» in its menu (§4, §7; what «Mover a…» was, folded into the menu of the ticket): while a card is dragged, only the columns its own workflow version reaches are highlighted and take the
 * drop; the others do not. The move waits for the API (the card is busy), a refusal stays on the card in words, and the result is announced in a polite live region.
 * A card dragged near the left or right edge of the columns scrolls them that way, faster the closer it is, so a column out of sight can be reached without letting go.
 * The page's `assignments` give the menu of a card «Asignar a» (ADR-0063 §3): the result is said in the same live region, a refusal stays on the card in words, as a move's does.
 * With the page's `selection` (ADR-0084 §7) every card has the box of its ticket; Shift+click marks the range within its column. What the page says after a bulk action
 * (`announcement`) goes in the same live region.
 * A column without tickets is a strip, still a destination (ADR-0159 §4). While every one is, the `empty` slot says why in the room they leave. `breachedOf` is how many tickets of a status
 * are breached, for the head of its column.
 */
const props = withDefaults(
  defineProps<{
    board: KanbanBoard<TicketListItem>;
    moves: KanbanMoves;
    assignments?: TicketAssignments;
    selection?: TicketSelection;
    announcement?: { readonly key: string; readonly text: string };
    breachedOf?: ((statusId: string) => ColumnCount | undefined) | undefined;
    lookup: Lookup;
    now: number;
    view: View;
    query: LocationQueryRaw;
    selectedId: string | undefined;
    /** ADR-0121 §5: the board of a VIEWER, read only: no card is dragged and the menus of the cards change nothing. */
    readOnly?: boolean;
  }>(),
  { assignments: undefined, selection: undefined, announcement: undefined, breachedOf: undefined, readOnly: false },
);
defineSlots<{ empty?: (props: { uncounted: boolean }) => unknown }>();
const { t, te } = useI18n();

/** Every card on the board: the workflow versions of their tickets are read ahead, so a drag knows its destinations at once. */
const cards = computed(() => props.board.columns.value.flatMap((column) => props.board.list(column.status.id)?.state.items ?? []));
watch(cards, (items) => void props.moves.prepare(items), { immediate: true });
/** A status added to the directory while the board is open is a column with its cards at once (the board reads the statuses every time). */
watch(
  () => props.board.columns.value.map((column) => column.status.id).join(),
  () => void props.board.syncColumns(),
);

/** Every column the board counts is empty, and the agent neither opened nor folded any: there is nothing to look at but why. */
const nothing = computed(() => {
  const columns = props.board.columns.value;
  const counted = columns.filter((column) => column.count !== undefined);
  return counted.length > 0 && counted.every((column) => column.count?.count === 0) && columns.every((column) => column.collapsed && props.board.state.open[column.status.id] === undefined);
});

/** Some column on screen is not counted (a folded solved or closed one), so it may hold tickets: the words of an empty board must not deny them. */
const uncounted = computed(() => props.board.columns.value.some((column) => column.count === undefined));

const columnsElement = useTemplateRef<HTMLElement>('columns');
const archived = computed(() => new Set(props.board.columns.value.filter((column) => column.archived).map((column) => column.status.id)));
const busy = (item: TicketListItem): boolean => props.moves.state.moving[item.id] !== undefined;
const draggable = (item: TicketListItem): 'true' | 'false' => (!props.readOnly && props.moves.movable(item) && !busy(item) ? 'true' : 'false');
/** The drag of the cards (`useKanbanDrag`): the columns that take a card are its destinations, never an archived status. */
const { dragging, dropTargets, accepts, over, onDragStart, onDragOver, onDrop, endDrag, onColumnsDragOver, onColumnsDragLeave, columnsTop } = useKanbanDrag<TicketListItem>({
  cards,
  columnsElement,
  targetsOf: (item) => new Set((props.moves.targets(item) ?? []).map((move) => move.statusId).filter((statusId) => !archived.value.has(statusId))),
  draggable: (item) => draggable(item) === 'true',
  label: (item) => item.number,
  drop: (item, statusId) => void props.moves.move(item, statusId),
});

/** While a card is dragged: the columns that take it are outlined (the one under it filled too) and the others step back, but the one it is in. */
const dropClasses = (statusId: string): Record<string, boolean> => ({
  'column--target': accepts(statusId),
  'column--hot': over.value === statusId,
  'column--refused': dropTargets.value !== undefined && !accepts(statusId) && dragging.value?.statusId !== statusId,
});

const has = (key: string): boolean => te(key);
const failureOf = (item: TicketListItem): string | undefined => {
  const failure = props.moves.state.failures[item.id];
  return failure === undefined ? undefined : refusalText(failure, t, has);
};
const assignFailureOf = (item: TicketListItem): string | undefined => {
  const failure = props.assignments?.state.failures[item.id];
  return failure === undefined ? undefined : assignRefusalText(failure, t, has);
};
/** The last of the moves and the assignments, said aloud; each announcement is a new key, so the same words said twice are announced twice. */
const said = ref<{ key: string; text: string }>({ key: '', text: '' });
watch(
  () => props.moves.state.announcement,
  (announcement) => {
    if (announcement !== undefined) said.value = { key: `move-${announcement.id}`, text: announcementText(announcement, t, has) };
  },
);
watch(
  () => props.assignments?.state.announcement,
  (announcement) => {
    if (announcement !== undefined) said.value = { key: `assign-${announcement.id}`, text: assignmentText(announcement, t, has) };
  },
);
watch(
  () => props.announcement,
  (announcement) => {
    if (announcement !== undefined) said.value = { key: `bulk-${announcement.key}`, text: announcement.text };
  },
);

/** The box of a card: a press marks or unmarks its ticket, Shift+click the range from the last one pressed within the card's column. */
function check(item: TicketListItem, range: boolean): void {
  if (!range) return props.selection?.toggle(item.id);
  const column = props.board.list(item.statusId)?.state.items ?? [];
  props.selection?.extend(
    item.id,
    column.map((card) => card.id),
  );
}
</script>

<template>
  <div
    class="kanban"
    @drop="endDrag"
    @dragend="endDrag"
  >
    <!-- The words are keyed by the announcement: the same words said twice are a new node, so the live region is announced again. -->
    <p
      class="sr-only"
      aria-live="polite"
      data-part="move-announcer"
    >
      <span :key="said.key">{{ said.text }}</span>
    </p>
    <UiNotice
      v-if="board.state.countsFailed"
      tone="warning"
    >
      {{ t('inbox.kanban.staleCounts') }}
    </UiNotice>
    <UiState
      v-if="board.columns.value.length === 0"
      kind="empty"
      compact
      :title="t('inbox.kanban.noColumns')"
    />
    <div
      v-else
      ref="columns"
      class="kanban__columns"
      :class="{ 'kanban__columns--dragging': dragging !== undefined }"
      :style="columnsTop === undefined ? undefined : { '--kanban-top': `${columnsTop}px` }"
      role="group"
      :aria-label="t('inbox.kanban.label')"
      @dragover="onColumnsDragOver"
      @dragleave="onColumnsDragLeave"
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
        :breached="breachedOf?.(column.status.id)"
        :hot="over === column.status.id"
        :class="dropClasses(column.status.id)"
        :data-drop-target="dropTargets === undefined ? undefined : String(accepts(column.status.id))"
        @toggle="board.toggle(column.status.id)"
        @load-more="board.loadMore(column.status.id)"
        @retry="board.list(column.status.id)?.load()"
        @dragenter="onDragOver(column.status.id, $event)"
        @dragover="onDragOver(column.status.id, $event)"
        @drop="onDrop(column.status.id, $event)"
      >
        <template #card="{ item, to }">
          <KanbanCard
            :item="item"
            :lookup="lookup"
            :now="now"
            :selected="item.id === selectedId"
            :to="to"
            :moving="busy(item)"
            :draggable="draggable(item)"
            :class="{ 'card--dragging': dragging?.id === item.id }"
            :moves="readOnly ? undefined : moves"
            :assignments="readOnly ? undefined : assignments"
            :checkable="!readOnly && selection !== undefined"
            :checked="selection?.has(item.id) === true"
            :check-locked="selection?.state.locked === true"
            @check="(range) => check(item, range)"
            @dragstart="onDragStart(item, $event)"
            @dragend="endDrag"
          />
          <UiNotice
            v-if="failureOf(item) !== undefined"
            tone="error"
            compact
            silent
            class="kanban__failure"
            data-part="move-error"
            :data-for="item.id"
          >
            {{ failureOf(item) }}
          </UiNotice>
          <UiNotice
            v-if="assignFailureOf(item) !== undefined"
            tone="error"
            compact
            silent
            class="kanban__failure"
            data-part="assign-error"
            :data-for="item.id"
          >
            {{ assignFailureOf(item) }}
          </UiNotice>
        </template>
      </KanbanColumn>
      <div
        v-if="nothing"
        class="kanban__empty"
      >
        <slot
          name="empty"
          :uncounted="uncounted"
        />
      </div>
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

/* The columns side by side; on a narrow screen they scroll sideways, never squeezed.
   It is the containing block of what is positioned inside it (the text for assistive technology), so its scroll clips that too: otherwise it is laid out on the page and the page scrolls as well. */
.kanban__columns {
  position: relative;
  display: flex;
  align-items: stretch;
  gap: var(--space-2);
  /* From where the columns start to the bottom of the screen, less the padding under the board; never so short that a column shows no card (a very short window scrolls the page). */
  max-height: max(16rem, calc(100dvh - var(--kanban-top, 12rem) - var(--space-4)));
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  padding-bottom: var(--space-2);
}

.kanban__columns > :deep(.column) {
  scroll-snap-align: start;
}

/* A drag scrolls the columns by itself near their edges: no snapping pulls them back between frames. */
.kanban__columns--dragging {
  scroll-snap-type: none;
}

.column--target {
  outline: 2px dashed var(--color-action-text);
  outline-offset: -2px;
}

.column--hot {
  background: var(--color-selected);
}

.column--refused {
  opacity: 0.5;
}

.card--dragging {
  opacity: 0.5;
}

.kanban__empty {
  display: grid;
  flex: 1 1 18rem;
  align-content: start;
  justify-items: center;
  min-width: 16rem;
}

/* On a phone the strips would push the words out of sight: they come first. */
@media (max-width: 47.99rem) {
  .kanban__empty {
    flex-basis: calc(100% - 3.5rem);
    order: -1;
  }
}

/* A refused move, in words, under the card that stayed where it was. */
.kanban__failure {
  margin-top: var(--space-1);
}
</style>
