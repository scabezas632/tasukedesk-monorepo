<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import type { Lookup } from '../../utils/directory';
import type { KanbanBoard } from '../../utils/kanban-board';
import { announcementText, refusalText } from '../../utils/kanban-moves';
import type { KanbanMoves } from '../../utils/kanban-moves';
import { assignRefusalText, assignmentText } from '../../utils/ticket-assignments';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import type { View } from '../../utils/navigation';
import type { TicketSelection } from '../../utils/ticket-selection';
import { canScrollToward, edgeScrollSpeed } from '../../utils/edge-scroll';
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
 */
const props = withDefaults(
  defineProps<{
    board: KanbanBoard<TicketListItem>;
    moves: KanbanMoves;
    assignments?: TicketAssignments;
    selection?: TicketSelection;
    announcement?: { readonly key: string; readonly text: string };
    lookup: Lookup;
    now: number;
    view: View;
    query: LocationQueryRaw;
    selectedId: string | undefined;
    /** ADR-0121 §5: the board of a VIEWER, read only: no card is dragged and the menus of the cards change nothing. */
    readOnly?: boolean;
  }>(),
  { assignments: undefined, selection: undefined, announcement: undefined, readOnly: false },
);
const { t, te } = useI18n();

/** Every card on the board: the workflow versions of their tickets are read ahead, so a drag knows its destinations at once. */
const cards = computed(() => props.board.columns.value.flatMap((column) => props.board.list(column.status.id)?.state.items ?? []));
watch(cards, (items) => void props.moves.prepare(items), { immediate: true });
/** A status added to the directory while the board is open is a column with its cards at once (the board reads the statuses every time). */
watch(
  () => props.board.columns.value.map((column) => column.status.id).join(),
  () => void props.board.syncColumns(),
);

/** The format of the board's own drag payload, the id of the dragged card: a drop that does not carry it (a file, a link, a drag the board lost track of) moves nothing. */
const CARD_FORMAT = 'application/x-tasuke-ticket';
const dragging = ref<TicketListItem>();
/** A card re-rendered or removed while dragged sends no `dragend`: when it leaves the lists, the drag is forgotten so no column stays highlighted. */
watch(cards, (items) => {
  const item = dragging.value;
  if (item !== undefined && !items.some((candidate) => candidate.id === item.id)) dragging.value = undefined;
});
const archived = computed(() => new Set(props.board.columns.value.filter((column) => column.archived).map((column) => column.status.id)));
/** While a card is dragged, the columns that take it: its destinations, never an archived status. */
const dropTargets = computed(() => {
  const item = dragging.value;
  if (item === undefined) return undefined;
  return new Set((props.moves.targets(item) ?? []).map((move) => move.statusId).filter((statusId) => !archived.value.has(statusId)));
});
const accepts = (statusId: string): boolean => dropTargets.value?.has(statusId) === true;
const busy = (item: TicketListItem): boolean => props.moves.state.moving[item.id] !== undefined;
const draggable = (item: TicketListItem): 'true' | 'false' => (!props.readOnly && props.moves.movable(item) && !busy(item) ? 'true' : 'false');

function onDragStart(item: TicketListItem, event: DragEvent): void {
  if (draggable(item) === 'false') {
    event.preventDefault();
    return;
  }
  dragging.value = item;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(CARD_FORMAT, item.id);
    event.dataTransfer.setData('text/plain', item.number); // some browsers start no drag without data
  }
}

/** A column that takes the card says so by cancelling the event; one that does not leaves it, and the browser shows no drop. */
function onDragOver(statusId: string, event: DragEvent): void {
  if (!accepts(statusId) || event.dataTransfer?.types.includes(CARD_FORMAT) !== true) return; // during a drag only the formats can be read, not the data
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
}

/** A drop on a destination moves the dragged card, only when the drop carries that card. Any drop ends the drag: one that a column does not take reaches the board (`endDrag`). */
function onDrop(statusId: string, event: DragEvent): void {
  const item = dragging.value;
  if (item === undefined || !accepts(statusId) || event.dataTransfer?.getData(CARD_FORMAT) !== item.id) return;
  event.preventDefault();
  dragging.value = undefined;
  void props.moves.move(item, statusId);
}

const endDrag = (): void => {
  dragging.value = undefined;
};

/**
 * The scroll of the columns under a card dragged near their edges. `dragover` reaches the columns from every column, a destination or not, and keeps coming while the pointer rests, so
 * each one sets the speed (`edge-scroll`) and one animation frame at a time scrolls by it. It stops when the pointer leaves the edge or the columns, when the board cannot go further
 * that way, when the drag ends (a drop, `dragend`, a card that left the lists) and when the board goes away.
 */
const columnsElement = useTemplateRef<HTMLElement>('columns');
let edgeSpeed = 0;
let edgeFrame: number | undefined;

function stopEdgeScroll(): void {
  edgeSpeed = 0;
  if (edgeFrame !== undefined) cancelAnimationFrame(edgeFrame);
  edgeFrame = undefined;
}

function edgeScrollStep(): void {
  edgeFrame = undefined;
  const element = columnsElement.value;
  if (element === null || dragging.value === undefined || !canScrollToward(edgeSpeed, element)) {
    edgeSpeed = 0;
    return;
  }
  element.scrollLeft += edgeSpeed;
  edgeFrame = requestAnimationFrame(edgeScrollStep);
}

function onColumnsDragOver(event: DragEvent): void {
  const element = columnsElement.value;
  if (element === null || dragging.value === undefined || event.dataTransfer?.types.includes(CARD_FORMAT) !== true) return stopEdgeScroll();
  edgeSpeed = edgeScrollSpeed(event.clientX, element.getBoundingClientRect());
  if (!canScrollToward(edgeSpeed, element)) stopEdgeScroll();
  else edgeFrame ??= requestAnimationFrame(edgeScrollStep);
}

/** Leaving the columns stops the scroll; a `dragleave` that only moves between their own children does not. The next `dragover` over them starts it again. */
function onColumnsDragLeave(event: DragEvent): void {
  const inside = event.relatedTarget instanceof Node && columnsElement.value?.contains(event.relatedTarget) === true;
  if (!inside) stopEdgeScroll();
}

watch(dragging, (item) => {
  if (item === undefined) stopEdgeScroll();
});
onBeforeUnmount(stopEdgeScroll);

/**
 * Where the columns start on the page, so they end at the bottom of the screen (`max-height`) and only they scroll, not the page as well. What is above them (the head, the
 * filters, an alert, the top bar on a phone) changes their start: it is read again whenever the page resizes, which it does when that content changes or the window does.
 */
const columnsTop = ref<number>();
let pageObserver: ResizeObserver | undefined;

function measureColumnsTop(): void {
  const element = columnsElement.value;
  if (element !== null) columnsTop.value = Math.round(element.getBoundingClientRect().top + window.scrollY);
}

onMounted(() => {
  measureColumnsTop();
  if (typeof ResizeObserver === 'undefined') return;
  pageObserver = new ResizeObserver(measureColumnsTop);
  pageObserver.observe(document.documentElement);
});
onBeforeUnmount(() => pageObserver?.disconnect());
/** The board appears once the directory has statuses: measured then too. */
watch(columnsElement, () => measureColumnsTop(), { flush: 'post' });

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
        :class="{ 'column--target': accepts(column.status.id), 'column--refused': dropTargets !== undefined && !accepts(column.status.id) }"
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
  gap: var(--space-3);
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

/* While a card is dragged: the columns that take it are outlined, the others step back. */
.column--target {
  outline: 2px dashed var(--color-ink);
  outline-offset: -2px;
}

.column--refused {
  opacity: 0.55;
}

/* A refused move, in words, under the card that stayed where it was. */
.kanban__failure {
  margin-top: var(--space-1);
}
</style>
