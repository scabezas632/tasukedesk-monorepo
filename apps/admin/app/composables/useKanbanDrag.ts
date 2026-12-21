import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { canScrollToward, edgeScrollSpeed } from '../utils/edge-scroll';

/** The format of the board's own drag payload, the id of the dragged card: a drop that does not carry it (a file, a link, a drag the board lost track of) moves nothing. */
const CARD_FORMAT = 'application/x-tasuke-ticket';

export interface KanbanDragOptions<I extends { readonly id: string }> {
  /** Every card on the board: one that leaves the lists while it is dragged ends the drag. */
  readonly cards: Readonly<Ref<readonly I[]>>;
  /** The scrolling element that holds the columns. */
  readonly columnsElement: Readonly<Ref<HTMLElement | null>>;
  /** The columns that take the card (its destinations), or `undefined` while they are not known. */
  readonly targetsOf: (item: I) => ReadonlySet<string> | undefined;
  /** Whether the card can be dragged at all. */
  readonly draggable: (item: I) => boolean;
  /** The text some browsers need to start a drag at all. */
  readonly label: (item: I) => string;
  /** A drop on a column that takes the dragged card. */
  readonly drop: (item: I, columnId: string) => void;
}

/**
 * The drag of the cards of a kanban board (ADR-0064 §4, which ADR-0129 §5 repeats for the escalations): while a card is dragged, only the columns its own destinations name are highlighted and take the
 * drop; a card dragged near the left or right edge of the columns scrolls them that way, faster the closer it is; and the columns end at the bottom of the screen (`columnsTop`), so only they scroll.
 * Shared by the board of the inbox and the one of the escalations, so both drags are the same state machine.
 */
export function useKanbanDrag<I extends { readonly id: string }>(options: KanbanDragOptions<I>) {
  const dragging = ref<I>();
  /** A card re-rendered or removed while dragged sends no `dragend`: when it leaves the lists, the drag is forgotten so no column stays highlighted. */
  watch(options.cards, (items) => {
    const item = dragging.value;
    if (item !== undefined && !items.some((candidate) => candidate.id === item.id)) dragging.value = undefined;
  });
  /** While a card is dragged, the columns that take it. */
  const dropTargets = computed(() => {
    const item = dragging.value;
    return item === undefined ? undefined : (options.targetsOf(item) ?? new Set<string>());
  });
  const accepts = (columnId: string): boolean => dropTargets.value?.has(columnId) === true;
  /** The column under the dragged card, when it takes it. */
  const over = ref<string>();

  function onDragStart(item: I, event: DragEvent): void {
    if (!options.draggable(item)) {
      event.preventDefault();
      return;
    }
    dragging.value = item;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(CARD_FORMAT, item.id);
      event.dataTransfer.setData('text/plain', options.label(item)); // some browsers start no drag without data
    }
  }

  /** A column that takes the card says so by cancelling the event; one that does not leaves it, and the browser shows no drop. */
  function onDragOver(columnId: string, event: DragEvent): void {
    const takes = accepts(columnId) && event.dataTransfer?.types.includes(CARD_FORMAT) === true; // during a drag only the formats can be read, not the data
    over.value = takes ? columnId : undefined;
    if (!takes) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }

  /** A drop on a destination moves the dragged card, only when the drop carries that card. Any drop ends the drag: one that a column does not take reaches the board (`endDrag`). */
  function onDrop(columnId: string, event: DragEvent): void {
    const item = dragging.value;
    if (item === undefined || !accepts(columnId) || event.dataTransfer?.getData(CARD_FORMAT) !== item.id) return;
    event.preventDefault();
    dragging.value = undefined;
    options.drop(item, columnId);
  }

  const endDrag = (): void => {
    dragging.value = undefined;
  };

  /**
   * The scroll of the columns under a card dragged near their edges. `dragover` reaches the columns from every column, a destination or not, and keeps coming while the pointer rests, so
   * each one sets the speed (`edge-scroll`) and one animation frame at a time scrolls by it. It stops when the pointer leaves the edge or the columns, when the board cannot go further
   * that way, when the drag ends (a drop, `dragend`, a card that left the lists) and when the board goes away.
   */
  let edgeSpeed = 0;
  let edgeFrame: number | undefined;

  function stopEdgeScroll(): void {
    edgeSpeed = 0;
    if (edgeFrame !== undefined) cancelAnimationFrame(edgeFrame);
    edgeFrame = undefined;
  }

  function edgeScrollStep(): void {
    edgeFrame = undefined;
    const element = options.columnsElement.value;
    if (element === null || dragging.value === undefined || !canScrollToward(edgeSpeed, element)) {
      edgeSpeed = 0;
      return;
    }
    element.scrollLeft += edgeSpeed;
    edgeFrame = requestAnimationFrame(edgeScrollStep);
  }

  function onColumnsDragOver(event: DragEvent): void {
    const element = options.columnsElement.value;
    if (element === null || dragging.value === undefined || event.dataTransfer?.types.includes(CARD_FORMAT) !== true) return stopEdgeScroll();
    edgeSpeed = edgeScrollSpeed(event.clientX, element.getBoundingClientRect());
    if (!canScrollToward(edgeSpeed, element)) stopEdgeScroll();
    else edgeFrame ??= requestAnimationFrame(edgeScrollStep);
  }

  /** Leaving the columns stops the scroll; a `dragleave` that only moves between their own children does not. The next `dragover` over them starts it again. */
  function onColumnsDragLeave(event: DragEvent): void {
    const inside = event.relatedTarget instanceof Node && options.columnsElement.value?.contains(event.relatedTarget) === true;
    if (inside) return;
    over.value = undefined;
    stopEdgeScroll();
  }

  watch(dragging, (item) => {
    if (item !== undefined) return;
    over.value = undefined;
    stopEdgeScroll();
  });
  onBeforeUnmount(stopEdgeScroll);

  /**
   * Where the columns start on the page, so they end at the bottom of the screen (`max-height`) and only they scroll, not the page as well. What is above them (the head, the
   * filters, an alert, the top bar on a phone) changes their start: it is read again whenever the page resizes, which it does when that content changes or the window does.
   */
  const columnsTop = ref<number>();
  let pageObserver: ResizeObserver | undefined;

  function measureColumnsTop(): void {
    const element = options.columnsElement.value;
    if (element !== null) columnsTop.value = Math.round(element.getBoundingClientRect().top + window.scrollY);
  }

  onMounted(() => {
    measureColumnsTop();
    if (typeof ResizeObserver === 'undefined') return;
    pageObserver = new ResizeObserver(measureColumnsTop);
    pageObserver.observe(document.documentElement);
  });
  onBeforeUnmount(() => pageObserver?.disconnect());
  /** The board appears once it has columns: measured then too. */
  watch(options.columnsElement, () => measureColumnsTop(), { flush: 'post' });

  return { dragging, dropTargets, accepts, over, onDragStart, onDragOver, onDrop, endDrag, onColumnsDragOver, onColumnsDragLeave, columnsTop };
}
