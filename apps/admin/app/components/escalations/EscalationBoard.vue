<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import type { AgentMe, EscalationSummary } from '@tasuke/sdk';
import { useKanbanDrag } from '../../composables/useKanbanDrag';
import type { Lookup } from '../../utils/directory';
import type { EscalationBoard } from '../../utils/escalation-board';
import { escalationAnnouncementText, escalationRefusalText } from '../../utils/escalation-moves';
import type { EscalationMoves } from '../../utils/escalation-moves';
import { escalationLink } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import type { ColumnCount } from '../../utils/kanban';
import { kanbanNeighbour, navigableColumns } from '../../utils/kanban-navigation';
import { queueKey } from '../../utils/queue';
import KanbanColumn from '../inbox/KanbanColumn.vue';
import UiNotice from '../ui/UiNotice.vue';
import EscalationKanbanCard from './EscalationKanbanCard.vue';
import EscalationMoveDialog from './EscalationMoveDialog.vue';

/**
 * The escalations as a kanban board (ADR-0129): a named group of columns, one per state, that scrolls sideways on a narrow screen. It is the board of the inbox (`KanbanColumn`, the drag of `useKanbanDrag`,
 * the lists and counts of `createColumnBoard`) with the cards of an escalation. A card moves by dragging it to a column or with «Cambiar estado» in its menu (§5): while a card is dragged, only the columns its
 * state reaches are highlighted and take the drop; a step that asks for words (the question, the answer, the resolution, the reason) opens the dialog of the detail and, cancelled, puts the card back
 * without calling the API. The move waits for the API (the card is busy, nothing is optimistic), a refusal stays on the card in words, and the result is announced in a polite live region.
 * A state with nothing is a strip, still a destination (ADR-0161 §6); while every counted one is, the `empty` slot says why in the room they leave.
 * j/k and h/l (and the arrows, while the focus is on the board) go through the cards, as on the inbox board (ADR-0064 §7).
 */
const props = withDefaults(
  defineProps<{
    board: EscalationBoard<EscalationSummary>;
    moves: EscalationMoves;
    tickets: Readonly<Record<string, QueueTicket | null>>;
    lookup: Lookup;
    lookups?: ReadonlyMap<string, Lookup>;
    now: number;
    variant: 'queue' | 'mine';
    /** The viewer, who takes an escalation of a team's queue from its card. */
    me?: AgentMe | undefined;
    /** In «Mis derivaciones» a card names its product: the name of a product by its id. */
    productName?: (productId: string) => string | undefined;
    /** How many of a state are breached, for the head of its column. */
    breachedOf?: ((state: string) => ColumnCount | undefined) | undefined;
  }>(),
  { lookups: undefined, me: undefined, productName: undefined, breachedOf: undefined },
);
defineSlots<{ empty?: () => unknown }>();
const { t, te } = useI18n();
const has = (key: string): boolean => te(key);

const cards = computed(() => props.board.columns.value.flatMap((column) => props.board.list(column.status.id)?.state.items ?? []));
const columnsElement = useTemplateRef<HTMLElement>('columns');
const busy = (item: EscalationSummary): boolean => props.moves.state.moving[item.id] !== undefined;
const draggable = (item: EscalationSummary): boolean => props.moves.movable(item) && !busy(item);
const { dragging, dropTargets, accepts, over, onDragStart, onDragOver, onDrop, endDrag, onColumnsDragOver, onColumnsDragLeave, columnsTop } = useKanbanDrag<EscalationSummary>({
  cards,
  columnsElement,
  targetsOf: (item) => new Set(props.moves.targets(item).map((move) => move.to)),
  draggable,
  label: (item) => props.tickets[item.ticketIds[0] ?? '']?.number ?? item.id,
  drop: (item, state) => void props.moves.move(item, state),
});

/** While a card is dragged: the columns that take it are outlined (the one under it filled too) and the others step back, but the one it is in. */
const dropClasses = (state: string): Record<string, boolean> => ({
  'column--target': accepts(state),
  'column--hot': over.value === state,
  'column--refused': dropTargets.value !== undefined && !accepts(state) && dragging.value?.state !== state,
});
/** Every column the board counts is empty, and the agent neither opened nor folded any: there is nothing to look at but why. */
const nothing = computed(() => {
  const columns = props.board.columns.value;
  const counted = columns.filter((column) => column.count !== undefined);
  return counted.length > 0 && counted.every((column) => column.count?.count === 0) && columns.every((column) => column.collapsed && props.board.state.open[column.state] === undefined);
});

const numberOf = (item: EscalationSummary): string => props.tickets[item.ticketIds[0] ?? '']?.number ?? t('escalations.queue.unknownTicket');
const failureOf = (item: EscalationSummary): string | undefined => {
  const failure = props.moves.state.failures[item.id];
  return failure === undefined ? undefined : escalationRefusalText(failure.code, t, has);
};
/** The last move, said aloud; each announcement is a new key, so the same words said twice are announced twice. */
const said = ref<{ key: string; text: string }>({ key: '', text: '' });
watch(
  () => props.moves.state.announcement,
  (announcement) => {
    if (announcement !== undefined) said.value = { key: `move-${announcement.id}`, text: escalationAnnouncementText(announcement, t, has) };
  },
);

/** The keys of the board (ADR-0064 §7): j/k go down and up in a column, h/l to the next column with cards; the arrows do the same while the focus is on the board. */
const focusCard = (id: string): void => {
  void nextTickFocus(id);
};
async function nextTickFocus(id: string): Promise<void> {
  await Promise.resolve();
  const link = document.querySelector<HTMLElement>(`[data-escalation-id="${CSS.escape(id)}"] a`);
  link?.focus();
  link?.scrollIntoView({ block: 'nearest' });
}
const focused = ref<string>();
function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('[role="menu"], [role="dialog"], dialog') !== null)) return; // the keys of an open menu or dialog are its own
  const action = queueKey(event);
  if (action === undefined || action === 'select' || action === 'close') return;
  if (event.key.startsWith('Arrow') && !(event.target instanceof Element && event.target.closest('.kanban'))) return; // the arrows scroll the page unless the focus is on the board
  const current = event.target instanceof Element ? (event.target.closest('[data-escalation-id]')?.getAttribute('data-escalation-id') ?? focused.value) : focused.value;
  const next = kanbanNeighbour(navigableColumns(props.board.columns.value, props.board.list), current, action);
  if (next === undefined) return;
  event.preventDefault();
  focused.value = next;
  focusCard(next);
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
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
      {{ t('escalations.kanban.staleCounts') }}
    </UiNotice>
    <div
      ref="columns"
      class="kanban__columns"
      :class="{ 'kanban__columns--dragging': dragging !== undefined }"
      :style="columnsTop === undefined ? undefined : { '--kanban-top': `${columnsTop}px` }"
      role="group"
      :aria-label="t('escalations.kanban.label')"
      @dragover="onColumnsDragOver"
      @dragleave="onColumnsDragLeave"
    >
      <KanbanColumn
        v-for="column in board.columns.value"
        :key="column.status.id"
        scope="escalations.kanban"
        :column="column"
        :name="t(`escalations.state.${column.state}`)"
        :list="board.list(column.status.id)?.state"
        :breached="breachedOf?.(column.state)"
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
        <template #card="{ item }">
          <EscalationKanbanCard
            :item="item"
            :tickets="tickets"
            :lookup="lookups?.get(item.productId) ?? lookup"
            :now="now"
            :to="escalationLink(item, variant)"
            :product="variant === 'mine' ? productName?.(item.productId) : undefined"
            :me="variant === 'queue' ? me : undefined"
            :moving="busy(item)"
            :moves="moves"
            :class="{ 'card--dragging': dragging?.id === item.id }"
            :draggable="draggable(item) ? 'true' : 'false'"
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
            {{ numberOf(item) }}: {{ failureOf(item) }}
          </UiNotice>
        </template>
      </KanbanColumn>
      <div
        v-if="nothing"
        class="kanban__empty"
      >
        <slot name="empty" />
      </div>
    </div>
    <EscalationMoveDialog :moves="moves" />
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
