<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { sealOf } from '../../utils/seal';
import { anchorPoint, CANVAS_ANCHORS, CANVAS_EDGE_SHAPES, canvasLayout, DEFAULT_EDGE_STYLE, nearestAnchor, placeLabels } from '../../utils/workflow-canvas';
import type { CanvasAnchor, CanvasEdge, CanvasEdgeStyle, CanvasNode, CanvasPoint } from '../../utils/workflow-canvas';
import { NO_OPEN_ESCALATIONS, edgeKey, stepTargets } from '../../utils/workflow-editor';
import type { Edge } from '../../utils/workflow-editor';
import StatusSeal from '../tickets/StatusSeal.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiResizeHandle from '../ui/UiResizeHandle.vue';
import UiSelect from '../ui/UiSelect.vue';
import WorkflowEdgeFacts from './WorkflowEdgeFacts.vue';
import WorkflowStatusPanel from './WorkflowStatusPanel.vue';
import WorkflowStepForm from './WorkflowStepForm.vue';

/**
 * The workflow draft as a canvas (ADR-0088, ADR-0093): every status as a node, coloured by its category, where the product keeps it (`positions`, shared by the administrators) or laid out
 * automatically, and every step as an arrow (`canvasLayout`). A node is dragged with the pointer, or moved with Alt and the arrow keys when it has focus; where it ends is emitted (`place`) so
 * the parent saves that one node. Pan by dragging the empty canvas (or the arrow keys when it has focus) and zoom with its buttons (or Ctrl + wheel, + and −). A step is added by dragging from
 * the + of a status to another status, or by pressing the + to choose the target in the form; choosing an arrow opens it. Both open the side panel with the same form as the list's dialog
 * (`WorkflowStepForm`), so the rules are the same, golden rule 6 included; there the origin and the target are chosen too, and changing them moves the step. Choosing a status opens the
 * status panel (`WorkflowStatusPanel`): its category, read only, and the catalogue's rename and archive; «New status» creates one, the only place a category is chosen. The steps change only
 * the draft, through `save` and `remove`; the catalogue actions apply at once. While the panel creates a step, its arrow is drawn dashed between the chosen ends (ADR-0094 §4). A chosen
 * arrow shows the twelve anchors of its two statuses and its two ends: an end dragged onto another anchor of its status is pinned there, and the panel chooses the shape and puts an end back
 * to automatic; each change is emitted (`style`) so the parent saves that one arrow (ADR-0094 §1–§3). A step the canvas cannot draw (it uses a status that is archived or gone) is listed under it, to be removed.
 * ADR-0099: a status wears the seal of its category and its whole name; an arrow carries words only for what it asks and for being unpublished; the + and the ends of an arrow keep their size on
 * screen at any zoom. «Fit to view» changes only the view. On a phone the toolbar folds the two ways to add into one menu, and the panel is a bottom sheet.
 */
const props = defineProps<{
  edges: readonly Edge[];
  statuses: readonly Status[];
  teams: readonly Team[];
  lookup: Lookup;
  flagged: ReadonlySet<string>;
  /** The steps, by `from>to`, added or changed in the draft and not published yet: their arrows say so (ADR-0099 §1). */
  unpublished: ReadonlySet<string>;
  /** Where the placed statuses sit; the others are laid out automatically. */
  positions: ReadonlyMap<string, CanvasPoint>;
  /** How the styled arrows are drawn, by `from>to`; the others are curved with automatic ends (ADR-0094). */
  styles: ReadonlyMap<string, CanvasEdgeStyle>;
  /** For the catalogue actions of the status panel, which apply at once (ADR-0093 §4). */
  productId: string;
  defaultNewStatusId: string;
  submit: SubmitAction;
}>();
const emit = defineEmits<{
  save: [edge: Edge];
  remove: [fromStatusId: string, toStatusId: string];
  place: [statusId: string, point: CanvasPoint];
  style: [fromStatusId: string, toStatusId: string, style: CanvasEdgeStyle];
}>();
const { t } = useI18n();
const id = useId();

type Drag =
  | { readonly kind: 'pan'; readonly start: CanvasPoint; readonly from: CanvasPoint }
  | { readonly kind: 'connect'; readonly fromStatusId: string; readonly start: CanvasPoint; readonly origin: CanvasPoint; readonly point: CanvasPoint }
  | { readonly kind: 'node'; readonly statusId: string; readonly start: CanvasPoint; readonly from: CanvasPoint; readonly point: CanvasPoint; readonly moved: boolean }
  /** An end of the chosen arrow being dragged: `anchor` is the anchor of its status it would be pinned to if dropped now. */
  | { readonly kind: 'endpoint'; readonly edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>; readonly end: 'from' | 'to'; readonly anchor: CanvasAnchor | undefined };
/** How far (in screen pixels) the pointer must travel before a press counts as drawing an arrow or moving a node. */
const DRAG_THRESHOLD = 4;
const drag = ref<Drag>();
/** The node being dragged, where the pointer has it: drawn there without moving any other node. */
const moving = computed<ReadonlyMap<string, CanvasPoint>>(() => {
  const current = drag.value;
  return current?.kind === 'node' && current.moved ? new Map([[current.statusId, current.point]]) : new Map();
});
// The arrow of a step being created in the side panel (ADR-0094 §4): drawn while both ends are chosen, gone when the panel closes; it enters the draft only when the panel saves.
const provisionalEnds = computed(() =>
  selection.value?.kind === 'step' && selection.value.edge === undefined && origin.value !== '' && target.value !== ''
    ? { fromStatusId: origin.value, toStatusId: target.value }
    : undefined,
);
const styleOf = (fromStatusId: string, toStatusId: string): CanvasEdgeStyle => props.styles.get(edgeKey(fromStatusId, toStatusId)) ?? DEFAULT_EDGE_STYLE;
const withEnd = (style: CanvasEdgeStyle, end: 'from' | 'to', anchor: CanvasAnchor | null): CanvasEdgeStyle => (end === 'from' ? { ...style, fromAnchor: anchor } : { ...style, toAnchor: anchor });
/** The stored styles, with the end being dragged drawn on the anchor it would land on. */
const liveStyles = computed<ReadonlyMap<string, CanvasEdgeStyle>>(() => {
  const current = drag.value;
  if (current?.kind !== 'endpoint' || current.anchor === undefined) return props.styles;
  const { fromStatusId, toStatusId } = current.edge;
  return new Map(props.styles).set(edgeKey(fromStatusId, toStatusId), withEnd(styleOf(fromStatusId, toStatusId), current.end, current.anchor));
});
const layout = computed(() => canvasLayout(props.statuses, props.edges, props.positions, moving.value, { provisional: provisionalEnds.value, styles: liveStyles.value }));
const statusOf = (statusId: string): Status | undefined => props.statuses.find((status) => status.id === statusId);
const edgeAt = computed(() => new Map(props.edges.map((edge) => [edgeKey(edge.fromStatusId, edge.toStatusId), edge])));
const name = (statusId: string): string => cellText(statusId, props.lookup.statusName(statusId));
const toneOf = (node: CanvasNode): string => sealOf(node.category).tone;

/** What a step asks, in short; nothing when it asks nothing: an arrow never names its target in words (ADR-0099 §2). */
function conditionsOf(edge: Edge): string {
  const parts: string[] = [];
  if (edge.minimumRole !== null) parts.push(t(`config.roles.${edge.minimumRole}`));
  if (edge.assigneeOnly) parts.push(t('config.workflow.canvas.assignee'));
  if (edge.teamIds.length > 0) parts.push(t('config.workflow.canvas.teams', { count: edge.teamIds.length }, edge.teamIds.length));
  if (edge.validators.includes(NO_OPEN_ESCALATIONS)) parts.push(t('config.workflow.canvas.validator'));
  return parts.join(LABEL_SEPARATOR);
}
const LABEL_SEPARATOR = ' · ';
const conditionsAt = computed(() => new Map(props.edges.map((edge) => [edgeKey(edge.fromStatusId, edge.toStatusId), conditionsOf(edge)])));
/** Every word an arrow carries, to find it a place; the template draws the two parts apart, so the one that says it is unpublished can be told from the other. */
const labelAt = computed(
  () =>
    new Map(
      layout.value.edges.map((edge) => {
        const parts = [props.unpublished.has(edge.key) ? t('config.workflow.canvas.unpublished') : '', conditionsAt.value.get(edge.key) ?? ''].filter((part) => part !== '');
        return [edge.key, parts.join(LABEL_SEPARATOR)];
      }),
    ),
);
const labelPlaces = computed(() => placeLabels(layout.value, labelAt.value));
/** The arrows with words: their labels are drawn after every line, so no line crosses over them. */
const labelledEdges = computed(() => layout.value.edges.filter((edge) => labelPlaces.value.has(edge.key)));
/** What an arrow is called, with every state its drawing shows: the eye reads both «to review» and «unpublished», so assistive technology hears both. */
function edgeNameKey(key: string): string {
  const [flagged, unpublished] = [props.flagged.has(key), props.unpublished.has(key)];
  if (flagged && unpublished) return 'config.workflow.canvas.edgeUnpublishedFlagged';
  if (flagged) return 'config.workflow.canvas.edgeFlagged';
  return unpublished ? 'config.workflow.canvas.edgeUnpublished' : 'config.workflow.canvas.edge';
}
const edgeName = (edge: CanvasEdge): string => t(edgeNameKey(edge.key), { from: name(edge.fromStatusId), to: name(edge.toStatusId) });

// The side panel, in one of its modes (ADR-0093 §4, §5): a status of the catalogue, a status being created, or a step being added or edited. `opening` remounts what the panel holds on every
// opening, so nothing typed carries over. A step has its own origin and target fields here; the rest of it is the form shared with the list (`WorkflowStepForm`).
type Selection =
  | { readonly kind: 'step'; readonly edge: Edge | undefined; readonly opening: number }
  | { readonly kind: 'status'; readonly statusId: string; readonly opening: number }
  | { readonly kind: 'new-status'; readonly opening: number };
const selection = ref<Selection>();
let openings = 0;
const origin = ref('');
const target = ref('');
const endpointError = ref<string>();
const editing = computed(() => (selection.value?.kind === 'step' ? selection.value.edge : undefined));
const selectedKey = computed(() => (editing.value === undefined ? undefined : edgeKey(editing.value.fromStatusId, editing.value.toStatusId)));
const selectedStatus = computed(() => (selection.value?.kind === 'status' ? selection.value.statusId : undefined));
const originStatus = computed(() => statusOf(origin.value));
/** A step out of an archived status can only be removed: the API refuses it, so the panel shows what it is and no form. */
const readOnlyStep = computed(() => editing.value !== undefined && statusOf(editing.value.fromStatusId)?.archived === true);
const statusLabel = (status: Status): string => `${status.name} (${t(`tickets.category.${status.category}`)})`;
const originOptions = computed(() => props.statuses.filter((status) => !status.archived).map((status) => ({ value: status.id, label: statusLabel(status) })));
/** Every active status but the origin and those it already has a step to; the step being edited keeps its own target on offer. */
const targetOptions = computed(() => {
  if (origin.value === '') return [];
  const own = editing.value?.fromStatusId === origin.value ? editing.value.toStatusId : undefined;
  const offered = stepTargets(props.edges, props.statuses, origin.value);
  const ownStatus = own === undefined ? undefined : statusOf(own);
  const all = ownStatus !== undefined && !ownStatus.archived && !offered.some((status) => status.id === own) ? [ownStatus, ...offered] : offered;
  return all.map((status) => ({ value: status.id, label: statusLabel(status) }));
});
const panelTitle = computed(() => {
  const edge = editing.value;
  if (edge !== undefined) return t('config.workflow.step.editTitle', { from: name(edge.fromStatusId), to: name(edge.toStatusId) });
  return originStatus.value === undefined ? t('config.workflow.canvas.newStep') : t('config.workflow.step.addTitle', { status: originStatus.value.name });
});
const form = useTemplateRef<{ submit: () => void }>('form');
const panel = useTemplateRef<HTMLElement>('panel');

function openStep(edge: Edge | undefined, from: string, to = ''): void {
  openings += 1;
  origin.value = from;
  target.value = to;
  endpointError.value = undefined;
  selection.value = { kind: 'step', edge, opening: openings };
}
function openEdge(key: string): void {
  const edge = edgeAt.value.get(key);
  if (edge !== undefined) openStep(edge, edge.fromStatusId, edge.toStatusId);
}
function openNew(fromStatusId: string): void {
  const from = statusOf(fromStatusId);
  if (from !== undefined && !from.archived) openStep(undefined, from.id);
}
function openStatus(statusId: string): void {
  openings += 1;
  selection.value = { kind: 'status', statusId, opening: openings };
}
function openNewStatus(): void {
  openings += 1;
  selection.value = { kind: 'new-status', opening: openings };
}
/** The end of an arrow drawn from one status to another: the step between them if there is one, a new one towards an active status otherwise. */
function connect(fromStatusId: string, toStatusId: string | undefined): void {
  if (toStatusId === undefined || toStatusId === fromStatusId) return;
  const key = edgeKey(fromStatusId, toStatusId);
  if (edgeAt.value.has(key)) return openEdge(key);
  const [from, to] = [statusOf(fromStatusId), statusOf(toStatusId)];
  if (from === undefined || from.archived || to === undefined || to.archived) return;
  openStep(undefined, fromStatusId, toStatusId);
}
const close = (): void => void (selection.value = undefined);
// A new origin keeps the target only while the target is still on offer for it.
watch(origin, () => {
  if (!targetOptions.value.some((option) => option.value === target.value)) target.value = '';
});

/** Checks the two ends before the shared form builds the step: both chosen, and no other step between them already (one step per ordered pair, as the draft keeps them). */
function submitStep(): void {
  endpointError.value = undefined;
  if (origin.value === '') return void (endpointError.value = t('config.workflow.canvas.originRequired'));
  if (target.value === '') return void (endpointError.value = t('config.workflow.step.targetRequired'));
  const key = edgeKey(origin.value, target.value);
  if (edgeAt.value.has(key) && key !== selectedKey.value) return void (endpointError.value = t('config.workflow.canvas.stepExists'));
  form.value?.submit();
}
/** Saving a step whose ends changed moves it: the old step leaves the draft and the new one takes its place. */
function save(edge: Edge): void {
  const before = editing.value;
  if (before !== undefined && edgeKey(before.fromStatusId, before.toStatusId) !== edgeKey(edge.fromStatusId, edge.toStatusId)) emit('remove', before.fromStatusId, before.toStatusId);
  emit('save', edge);
  close();
}
function removeSelected(): void {
  const edge = editing.value;
  if (edge === undefined) return;
  emit('remove', edge.fromStatusId, edge.toStatusId);
  close();
}

// The style of the chosen arrow (ADR-0094): its anchors on screen while it is chosen, and the panel's shape and anchor fields, each change saved at once for that arrow alone.
/** The chosen arrow whose ends can be moved: never one that leaves an archived status, which can only be removed. */
const selectedEdge = computed(() => (selectedKey.value === undefined || readOnlyStep.value ? undefined : layout.value.edges.find((edge) => edge.key === selectedKey.value)));
const selectedStyle = computed(() => (editing.value === undefined ? DEFAULT_EDGE_STYLE : styleOf(editing.value.fromStatusId, editing.value.toStatusId)));
const anchorDots = computed(() => {
  const edge = selectedEdge.value;
  if (edge === undefined) return [];
  const current = drag.value?.kind === 'endpoint' ? drag.value : undefined;
  const live = current === undefined ? undefined : current.end === 'from' ? current.edge.fromStatusId : current.edge.toStatusId;
  return [edge.fromStatusId, edge.toStatusId].flatMap((statusId) => {
    const node = layout.value.nodes.find((candidate) => candidate.statusId === statusId);
    if (node === undefined) return [];
    return CANVAS_ANCHORS.map((anchor) => ({ key: `${statusId}|${anchor}`, statusId, anchor, point: anchorPoint(node, anchor), live: live === statusId }));
  });
});
const shapeOptions = computed(() => CANVAS_EDGE_SHAPES.map((value) => ({ value, label: t(`config.workflow.canvas.shapes.${value}`) })));
const AUTOMATIC = 'auto';
const anchorOptions = computed(() => [{ value: AUTOMATIC, label: t('config.workflow.canvas.anchorAuto') }, ...CANVAS_ANCHORS.map((value) => ({ value, label: t(`config.workflow.canvas.anchors.${value}`) }))]);
function restyle(change: (style: CanvasEdgeStyle) => CanvasEdgeStyle): void {
  const edge = editing.value;
  if (edge === undefined || readOnlyStep.value) return;
  emit('style', edge.fromStatusId, edge.toStatusId, change(styleOf(edge.fromStatusId, edge.toStatusId)));
}
function chooseShape(value: string): void {
  const shape = CANVAS_EDGE_SHAPES.find((candidate) => candidate === value);
  if (shape !== undefined && shape !== selectedStyle.value.shape) restyle((style) => ({ ...style, shape }));
}
function chooseAnchor(end: 'from' | 'to', value: string): void {
  const anchor = value === AUTOMATIC ? null : CANVAS_ANCHORS.find((candidate) => candidate === value);
  if (anchor === undefined || anchor === (end === 'from' ? selectedStyle.value.fromAnchor : selectedStyle.value.toAnchor)) return;
  restyle((style) => withEnd(style, end, anchor));
}

watch(
  () => selection.value?.opening,
  async (opening) => {
    if (opening === undefined) return;
    await nextTick();
    panel.value?.querySelector<HTMLElement>('h2')?.focus();
  },
);
// A status that leaves the catalogue (the configuration read again after a catalogue action) closes its panel.
watch(
  () => props.statuses,
  () => {
    if (selection.value?.kind === 'status' && statusOf(selection.value.statusId) === undefined) close();
  },
);
// A step that leaves the draft (discarded, removed in the list, replaced by a rebase) closes its panel.
watch(
  () => props.edges,
  () => {
    if (selectedKey.value !== undefined && !edgeAt.value.has(selectedKey.value)) close();
  },
);

// Pan and zoom: a translation and a scale of the drawing, never kept.
const ZOOM = { min: 0.5, max: 2, step: 0.25 } as const;
const zoom = ref(1);
const pan = ref<CanvasPoint>({ x: 0, y: 0 });
/** One step in or out, always landing on a multiple of the step: after a fit left the zoom between two (0.73), the next press goes to 0.75, so the buttons still reach 100 %. */
function stepZoom(direction: 1 | -1): void {
  const steps = zoom.value / ZOOM.step;
  const next = (direction > 0 ? Math.floor(steps + 1e-9) + 1 : Math.ceil(steps - 1e-9) - 1) * ZOOM.step;
  zoom.value = Math.min(ZOOM.max, Math.max(ZOOM.min, next));
}
/** ADR-0099 §5: the whole drawing in view, up to its natural size and down to the floor of the zoom. Only the view changes: no status moves and nothing is saved. */
function fitView(): void {
  const { bounds } = layout.value;
  const rect = svg.value?.getBoundingClientRect();
  const measured = rect !== undefined && rect.width > 0 && rect.height > 0;
  const scale = measured ? Math.min(1, rect.width / bounds.width, rect.height / bounds.height) : 1;
  const next = Math.max(ZOOM.min, Math.floor(scale * 100) / 100);
  zoom.value = next;
  pan.value = { x: -bounds.x * next, y: -bounds.y * next };
}
const zoomPercent = computed(() => Math.round(zoom.value * 100));
/** What keeps a target its size on screen: the inverse of the zoom (ADR-0099 §4). */
const unzoom = computed(() => 1 / zoom.value);
/** The + hangs just inside the right edge of its status, at the same distance on screen at any zoom; its active area may reach past that edge. */
const HANDLE_INSET = 14;
const handleAt = (node: CanvasNode): CanvasPoint => ({ x: node.x + node.width - HANDLE_INSET * unzoom.value, y: node.y + node.height / 2 });
const transform = computed(() => `translate(${String(pan.value.x)} ${String(pan.value.y)}) scale(${String(zoom.value)})`);
// The drawing opens with every node in view: the top left corner of what it holds at the top left of the viewport.
const home = (): CanvasPoint => ({ x: -layout.value.bounds.x, y: -layout.value.bounds.y });
pan.value = home();

const svg = useTemplateRef<SVGSVGElement>('svg');
function toCanvas(event: PointerEvent): CanvasPoint {
  const rect = svg.value?.getBoundingClientRect();
  return { x: (event.clientX - (rect?.left ?? 0) - pan.value.x) / zoom.value, y: (event.clientY - (rect?.top ?? 0) - pan.value.y) / zoom.value };
}
const nodeAt = (point: CanvasPoint): CanvasNode | undefined => layout.value.nodes.find((node) => point.x >= node.x && point.x <= node.x + node.width && point.y >= node.y && point.y <= node.y + node.height);

function capture(event: PointerEvent): void {
  const element = svg.value;
  if (element !== null && typeof element.setPointerCapture === 'function') {
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // Not every pointer can be captured (a synthetic one); the drag works without it while the pointer stays on the canvas.
    }
  }
}
function startConnect(event: PointerEvent, node: CanvasNode): void {
  if (event.button !== 0) return;
  const origin = handleAt(node);
  drag.value = { kind: 'connect', fromStatusId: node.statusId, start: { x: event.clientX, y: event.clientY }, origin, point: origin };
  capture(event);
}
function startNode(event: PointerEvent, node: CanvasNode): void {
  if (event.button !== 0) return;
  const from = { x: node.x, y: node.y };
  drag.value = { kind: 'node', statusId: node.statusId, start: { x: event.clientX, y: event.clientY }, from, point: from, moved: false };
  capture(event);
}
function startEndpoint(event: PointerEvent, end: 'from' | 'to'): void {
  const edge = editing.value;
  if (event.button !== 0 || edge === undefined || readOnlyStep.value) return;
  drag.value = { kind: 'endpoint', edge: { fromStatusId: edge.fromStatusId, toStatusId: edge.toStatusId }, end, anchor: undefined };
  capture(event);
}
function startPan(event: PointerEvent): void {
  if (event.button !== 0) return;
  drag.value = { kind: 'pan', start: { x: event.clientX, y: event.clientY }, from: pan.value };
  capture(event);
}
function move(event: PointerEvent): void {
  const current = drag.value;
  if (current === undefined) return;
  if (current.kind === 'pan') pan.value = { x: current.from.x + event.clientX - current.start.x, y: current.from.y + event.clientY - current.start.y };
  else if (current.kind === 'connect') drag.value = { ...current, point: toCanvas(event) };
  else if (current.kind === 'endpoint') {
    // The end lands only on an anchor of its own status: anywhere else it would stay where it was.
    const statusId = current.end === 'from' ? current.edge.fromStatusId : current.edge.toStatusId;
    const node = layout.value.nodes.find((candidate) => candidate.statusId === statusId);
    drag.value = { ...current, anchor: node === undefined ? undefined : nearestAnchor(node, toCanvas(event)) };
  } else {
    const [dx, dy] = [event.clientX - current.start.x, event.clientY - current.start.y];
    const moved = current.moved || Math.hypot(dx, dy) >= DRAG_THRESHOLD;
    drag.value = { ...current, moved, point: { x: current.from.x + dx / zoom.value, y: current.from.y + dy / zoom.value } };
  }
}
/**
 * The release decides what a press on the + was, never the click event: the pointer is captured by the canvas, so the browser sends that click to the canvas, not to the +. A release that
 * barely moved, or that lands back on the same status, is a plain press and opens the panel to choose the target, as the keyboard does; a release on another status draws the arrow.
 */
function end(event: PointerEvent): void {
  const current = drag.value;
  drag.value = undefined;
  if (current?.kind === 'endpoint') {
    const { fromStatusId, toStatusId } = current.edge;
    const style = styleOf(fromStatusId, toStatusId);
    const now = current.end === 'from' ? style.fromAnchor : style.toAnchor;
    if (current.anchor !== undefined && current.anchor !== now) emit('style', fromStatusId, toStatusId, withEnd(style, current.end, current.anchor));
    return;
  }
  if (current?.kind === 'node') {
    if (current.moved) emit('place', current.statusId, current.point);
    else openStatus(current.statusId);
    return;
  }
  if (current?.kind !== 'connect') return;
  const target = nodeAt(toCanvas(event))?.statusId;
  const still = Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y) < DRAG_THRESHOLD;
  if (still || target === current.fromStatusId) openNew(current.fromStatusId);
  else connect(current.fromStatusId, target);
}
/** A click on the + that no pointer press produced (assistive technology, `detail` 0) opens the panel; a pointer's own click was already handled by its release. */
function clickHandle(event: MouseEvent, statusId: string): void {
  if (event.detail === 0) openNew(statusId);
}
function wheel(event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return; // the wheel alone scrolls the page
  event.preventDefault();
  stepZoom(event.deltaY < 0 ? 1 : -1);
}
const PAN_STEP = 40;
/** How far Alt and an arrow key move a node that has focus. */
const NODE_STEP = 20;
const ARROWS: Record<string, CanvasPoint> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
function nodeKey(event: KeyboardEvent, node: CanvasNode): void {
  // Enter and Space on the + of the node are the +'s (a new step); Alt and an arrow move the node from the node or its +.
  if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
    event.preventDefault();
    return openStatus(node.statusId);
  }
  const by = ARROWS[event.key];
  if (by === undefined || !event.altKey) return;
  event.preventDefault();
  emit('place', node.statusId, { x: node.x + by.x * NODE_STEP, y: node.y + by.y * NODE_STEP });
}
function key(event: KeyboardEvent): void {
  if (event.target !== svg.value) return;
  const moves: Record<string, CanvasPoint> = { ArrowLeft: { x: PAN_STEP, y: 0 }, ArrowRight: { x: -PAN_STEP, y: 0 }, ArrowUp: { x: 0, y: PAN_STEP }, ArrowDown: { x: 0, y: -PAN_STEP } };
  const by = moves[event.key];
  if (by !== undefined) pan.value = { x: pan.value.x + by.x, y: pan.value.y + by.y };
  else if (event.key === '+' || event.key === '=') stepZoom(1);
  else if (event.key === '-') stepZoom(-1);
  else return;
  event.preventDefault();
}
</script>

<template>
  <div
    class="canvas"
    :class="{ 'canvas--panel': selection !== undefined }"
    data-part="canvas"
  >
    <div class="canvas__main">
      <div
        class="canvas__tools"
        data-part="canvas-tools"
      >
        <div class="canvas__add">
          <UiButton
            variant="secondary"
            data-part="new-status"
            @click="openNewStatus"
          >
            {{ t('config.workflow.canvas.newStatus') }}
          </UiButton>
          <UiButton
            variant="secondary"
            data-part="new-step"
            @click="openStep(undefined, '')"
          >
            {{ t('config.workflow.canvas.newStep') }}
          </UiButton>
        </div>
        <div
          class="canvas__zoom"
          role="group"
          :aria-label="t('config.workflow.canvas.controls')"
        >
          <UiButton
            variant="icon"
            data-part="zoom-out"
            :aria-label="t('config.workflow.canvas.zoomOut')"
            :disabled="zoom <= ZOOM.min"
            @click="stepZoom(-1)"
          >
            <UiIcon name="minus" />
          </UiButton>
          <span
            class="canvas__zoom-value"
            data-part="zoom-value"
          >{{ t('config.workflow.canvas.zoomValue', { value: zoomPercent }) }}</span>
          <UiButton
            variant="icon"
            data-part="zoom-in"
            :aria-label="t('config.workflow.canvas.zoomIn')"
            :disabled="zoom >= ZOOM.max"
            @click="stepZoom(1)"
          >
            <UiIcon name="plus" />
          </UiButton>
        </div>
        <UiButton
          variant="quiet"
          data-part="zoom-fit"
          :aria-label="t('config.workflow.canvas.fit')"
          @click="fitView"
        >
          <span class="canvas__wide">{{ t('config.workflow.canvas.fit') }}</span>
          <span class="canvas__narrow">{{ t('config.workflow.canvas.fitShort') }}</span>
        </UiButton>
        <UiMenu
          class="canvas__add-menu"
          variant="secondary"
          part="canvas-add"
          layer
          panel-role="menu"
        >
          <template #trigger>
            {{ t('config.workflow.canvas.add') }}
          </template>
          <template #default="{ choose }">
            <div class="menu__items">
              <UiButton
                variant="quiet"
                role="menuitem"
                data-part="add-menu-status"
                @click="choose(openNewStatus)"
              >
                {{ t('config.workflow.canvas.newStatus') }}
              </UiButton>
              <UiButton
                variant="quiet"
                role="menuitem"
                data-part="add-menu-step"
                @click="choose(() => openStep(undefined, ''))"
              >
                {{ t('config.workflow.canvas.newStep') }}
              </UiButton>
            </div>
          </template>
        </UiMenu>
      </div>
      <div class="canvas__viewport">
        <svg
          ref="svg"
          class="canvas__svg"
          role="group"
          tabindex="0"
          :aria-label="t('config.workflow.canvas.name')"
          :class="{ 'canvas__svg--panning': drag?.kind === 'pan' }"
          @pointermove="move"
          @pointerup="end"
          @pointercancel="drag = undefined"
          @wheel="wheel"
          @keydown="key"
        >
          <defs>
            <marker
              :id="`${id}-arrow`"
              viewBox="0 0 10 10"
              refX="10"
              refY="5"
              markerUnits="userSpaceOnUse"
              markerWidth="12"
              markerHeight="12"
              orient="auto-start-reverse"
            >
              <path
                class="canvas__arrow"
                d="M 0 0 L 10 5 L 0 10 z"
              />
            </marker>
          </defs>
          <desc :id="`${id}-move-hint`">{{ t('config.workflow.canvas.moveHint') }}</desc>
          <rect
            class="canvas__background"
            data-part="background"
            width="100%"
            height="100%"
            @pointerdown="startPan"
          />
          <g :transform="transform">
            <g
              v-for="edge in layout.edges"
              :key="edge.key"
              class="edge"
              :class="{ 'edge--selected': edge.key === selectedKey, 'edge--flagged': flagged.has(edge.key), 'edge--unpublished': unpublished.has(edge.key) }"
              role="button"
              tabindex="0"
              :data-edge="edge.key"
              :aria-label="edgeName(edge)"
              :aria-pressed="edge.key === selectedKey ? 'true' : 'false'"
              @click="openEdge(edge.key)"
              @keydown.enter.prevent="openEdge(edge.key)"
              @keydown.space.prevent="openEdge(edge.key)"
            >
              <path
                class="edge__hit"
                :d="edge.path"
              />
              <path
                class="edge__line"
                :d="edge.path"
                :marker-end="`url(#${id}-arrow)`"
              />
            </g>
            <path
              v-if="layout.provisional"
              class="edge__line edge__line--provisional"
              data-part="provisional-edge"
              :data-edge="layout.provisional.key"
              :d="layout.provisional.path"
              :marker-end="`url(#${id}-arrow)`"
            />
            <text
              v-for="edge in labelledEdges"
              :key="edge.key"
              class="edge__label"
              data-part="edge-label"
              :data-edge-label="edge.key"
              :x="labelPlaces.get(edge.key)?.x"
              :y="labelPlaces.get(edge.key)?.y"
              text-anchor="middle"
              @click="openEdge(edge.key)"
            ><tspan
              v-if="unpublished.has(edge.key)"
              class="edge__unpublished"
              data-part="edge-unpublished"
            >{{ t('config.workflow.canvas.unpublished') }}</tspan><tspan v-if="unpublished.has(edge.key) && conditionsAt.get(edge.key)">{{ LABEL_SEPARATOR }}</tspan><tspan
              v-if="conditionsAt.get(edge.key)"
              data-part="edge-conditions"
            >{{ conditionsAt.get(edge.key) }}</tspan></text>
            <g
              v-for="node in layout.nodes"
              :key="node.statusId"
              class="node"
              :class="[`node--${toneOf(node)}`, { 'node--archived': node.archived, 'node--dragging': drag?.kind === 'node' && drag.statusId === node.statusId, 'node--selected': node.statusId === selectedStatus }]"
              :aria-current="node.statusId === selectedStatus ? 'true' : undefined"
              :data-status="node.statusId"
              :data-x="node.x"
              :data-y="node.y"
              tabindex="0"
              :aria-label="t('config.workflow.canvas.node', { status: name(node.statusId), category: t(`tickets.category.${node.category}`) })"
              :aria-describedby="`${id}-move-hint`"
              @pointerdown="startNode($event, node)"
              @keydown="nodeKey($event, node)"
            >
              <rect
                class="node__box"
                :x="node.x"
                :y="node.y"
                :width="node.width"
                :height="node.height"
                rx="10"
              />
              <foreignObject
                class="node__face"
                :x="node.x"
                :y="node.y"
                :width="node.width"
                :height="node.height"
              >
                <div class="node__content">
                  <StatusSeal
                    aria-hidden="true"
                    :category="node.category"
                    :name="name(node.statusId)"
                    word="hidden"
                  />
                  <div class="node__text">
                    <span
                      class="node__name"
                      data-part="status-name"
                    >{{ name(node.statusId) }}</span>
                    <span
                      v-if="node.archived"
                      class="node__tag"
                    >{{ t('config.archived') }}</span>
                  </div>
                </div>
              </foreignObject>
              <g
                v-if="!node.archived"
                class="node__handle"
                role="button"
                tabindex="0"
                data-part="handle"
                :transform="`translate(${handleAt(node).x} ${handleAt(node).y}) scale(${unzoom})`"
                :aria-label="t('config.workflow.editor.addStepFrom', { status: name(node.statusId) })"
                @pointerdown.stop="startConnect($event, node)"
                @click="clickHandle($event, node.statusId)"
                @keydown.enter.prevent="openNew(node.statusId)"
                @keydown.space.prevent="openNew(node.statusId)"
              >
                <rect
                  class="node__handle-hit"
                  x="-22"
                  y="-22"
                  width="44"
                  height="44"
                />
                <circle r="12" />
                <path d="M -6 0 h 12 M 0 -6 v 12" />
              </g>
            </g>
            <g
              v-if="selectedEdge"
              class="anchors"
              data-part="anchors"
              aria-hidden="true"
            >
              <circle
                v-for="dot in anchorDots"
                :key="dot.key"
                class="anchor"
                :class="{ 'anchor--live': dot.live }"
                data-part="anchor"
                :data-status="dot.statusId"
                :data-anchor="dot.anchor"
                :cx="dot.point.x"
                :cy="dot.point.y"
                :r="4 * unzoom"
              />
              <template
                v-for="end in (['from', 'to'] as const)"
                :key="end"
              >
                <circle
                  class="endpoint__dot"
                  :cx="end === 'from' ? selectedEdge.start.x : selectedEdge.end.x"
                  :cy="end === 'from' ? selectedEdge.start.y : selectedEdge.end.y"
                  :r="7 * unzoom"
                  :stroke-width="2 * unzoom"
                />
                <circle
                  class="endpoint"
                  data-part="endpoint"
                  :data-end="end"
                  :cx="end === 'from' ? selectedEdge.start.x : selectedEdge.end.x"
                  :cy="end === 'from' ? selectedEdge.start.y : selectedEdge.end.y"
                  :r="12 * unzoom"
                  @pointerdown.stop="startEndpoint($event, end)"
                />
              </template>
            </g>
            <line
              v-if="drag?.kind === 'connect'"
              class="canvas__draft-line"
              data-part="draft-line"
              :x1="drag.origin.x"
              :y1="drag.origin.y"
              :x2="drag.point.x"
              :y2="drag.point.y"
            />
          </g>
        </svg>
      </div>
      <UiNotice
        v-if="layout.unplaced.length > 0"
        tone="error"
        silent
        :title="t('config.workflow.canvas.unplaced')"
        data-part="unplaced"
      >
        <ul class="canvas__unplaced">
          <li
            v-for="edge in layout.unplaced"
            :key="`${edge.fromStatusId}>${edge.toStatusId}`"
            :data-edge="`${edge.fromStatusId}>${edge.toStatusId}`"
          >
            <span>{{ name(edge.fromStatusId) }} → {{ name(edge.toStatusId) }}</span>
            <UiButton
              variant="quiet"
              data-part="remove-step"
              :aria-label="t('config.workflow.editor.removeStepOf', { from: name(edge.fromStatusId), to: name(edge.toStatusId) })"
              @click="emit('remove', edge.fromStatusId, edge.toStatusId)"
            >
              {{ t('config.workflow.editor.removeStep') }}
            </UiButton>
          </li>
        </ul>
      </UiNotice>
    </div>

    <UiResizeHandle
      v-if="selection"
      class="canvas__resize"
      name="workflow"
      :controls="`${id}-side`"
      :min="18"
    />
    <aside
      v-if="selection"
      :id="`${id}-side`"
      ref="panel"
      class="panel"
      data-part="panel"
      :data-mode="selection.kind"
      :aria-labelledby="`${id}-panel`"
      @keydown.esc.stop.prevent="close"
    >
      <WorkflowStatusPanel
        v-if="selection.kind === 'status' || selection.kind === 'new-status'"
        :key="selection.opening"
        :title-id="`${id}-panel`"
        :mode="selection.kind === 'status' ? 'edit' : 'create'"
        :status="selection.kind === 'status' ? statusOf(selection.statusId) : undefined"
        :product-id="productId"
        :default-new-status-id="defaultNewStatusId"
        :submit="submit"
        @close="close"
        @add-step="openNew"
      />
      <template v-else>
        <h2
          :id="`${id}-panel`"
          tabindex="-1"
        >
          {{ panelTitle }}
        </h2>
        <template v-if="editing && readOnlyStep">
          <p class="cfg-muted">
            {{ t('config.workflow.canvas.archivedSource') }}
          </p>
          <WorkflowEdgeFacts
            :edge="editing"
            :lookup="lookup"
          />
          <div class="cfg-actions">
            <UiButton
              variant="quiet"
              data-part="close-panel"
              @click="close"
            >
              {{ t('common.close') }}
            </UiButton>
            <UiButton
              variant="secondary"
              data-part="remove-step"
              @click="removeSelected"
            >
              {{ t('config.workflow.editor.removeStep') }}
            </UiButton>
          </div>
        </template>
        <form
          v-else
          class="panel__form"
          novalidate
          @submit.prevent="submitStep"
        >
          <UiSelect
            v-model="origin"
            data-part="origin"
            :label="t('config.workflow.canvas.origin')"
            :placeholder="t('config.workflow.canvas.originChoose')"
            :options="originOptions"
          />
          <UiSelect
            v-model="target"
            data-part="target"
            :label="t('config.workflow.step.target')"
            :placeholder="t('config.workflow.step.targetChoose')"
            :options="targetOptions"
            :disabled="origin === ''"
          />
          <UiNotice
            v-if="endpointError"
            tone="error"
            data-part="endpoint-error"
          >
            {{ endpointError }}
          </UiNotice>
          <WorkflowStepForm
            :key="selection.opening"
            ref="form"
            :from="originStatus"
            :edge="editing"
            :targets="[]"
            :statuses="statuses"
            :teams="teams"
            :to-status-id="target"
            @save="save"
          />
          <div class="cfg-actions">
            <UiButton
              v-if="editing"
              variant="secondary"
              data-part="remove-step"
              @click="removeSelected"
            >
              {{ t('config.workflow.editor.removeStep') }}
            </UiButton>
            <UiButton
              variant="quiet"
              data-part="close-panel"
              @click="close"
            >
              {{ t('common.cancel') }}
            </UiButton>
            <UiButton
              type="submit"
              data-part="submit"
            >
              {{ editing ? t('config.workflow.step.submitEdit') : t('config.workflow.step.submitAdd') }}
            </UiButton>
          </div>
        </form>
        <section
          v-if="editing && !readOnlyStep"
          class="panel__style"
          data-part="edge-style"
          :aria-labelledby="`${id}-style`"
        >
          <h3 :id="`${id}-style`">
            {{ t('config.workflow.canvas.edgeStyle') }}
          </h3>
          <p class="cfg-muted">
            {{ t('config.workflow.canvas.edgeStyleHint') }}
          </p>
          <UiSelect
            data-part="edge-shape"
            controlled
            :model-value="selectedStyle.shape"
            :label="t('config.workflow.canvas.shape')"
            :options="shapeOptions"
            @update:model-value="chooseShape"
          />
          <UiSelect
            data-part="edge-from-anchor"
            controlled
            :model-value="selectedStyle.fromAnchor ?? AUTOMATIC"
            :label="t('config.workflow.canvas.fromAnchor')"
            :options="anchorOptions"
            @update:model-value="(value: string) => chooseAnchor('from', value)"
          />
          <UiSelect
            data-part="edge-to-anchor"
            controlled
            :model-value="selectedStyle.toAnchor ?? AUTOMATIC"
            :label="t('config.workflow.canvas.toAnchor')"
            :options="anchorOptions"
            @update:model-value="(value: string) => chooseAnchor('to', value)"
          />
        </section>
      </template>
    </aside>
  </div>
</template>

<style scoped>
.canvas {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-items: stretch;
}

/* ADR-0146: the panel is resized where it stands beside the canvas; below that width it is a sheet over it. */
.canvas__resize {
  display: none;
}

@media (min-width: 64rem) {
  .canvas--panel {
    grid-template-columns: minmax(0, 1fr) var(--panel-width, minmax(18rem, 24rem));
  }

  .canvas--panel > .canvas__main {
    grid-row: 1;
    grid-column: 1;
  }

  .canvas--panel > .panel {
    grid-row: 1;
    grid-column: 2;
  }

  .canvas__resize {
    --resize-offset: calc(var(--space-4) / -2); /* the middle of the gap */
    display: block;
    grid-row: 1;
    grid-column: 2;
  }
}

.canvas__main {
  display: grid;
  grid-template-rows: auto minmax(22rem, 1fr) auto;
  gap: var(--space-2);
  min-width: 0;
}

.canvas__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.canvas__add {
  display: flex;
  gap: var(--space-2);
  margin-inline-end: auto;
}

.canvas__add-menu,
.canvas__narrow {
  display: none;
}

.canvas__zoom {
  display: inline-flex;
  align-items: center;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.canvas__zoom-value {
  min-width: 3.25rem;
  padding-inline: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--color-ink-muted);
}

.canvas__viewport {
  height: 100%;
  min-height: 22rem;
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.canvas__svg {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  user-select: none;
}

.canvas__svg:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.canvas__background {
  fill: var(--color-surface);
  cursor: grab;
}

.canvas__svg--panning .canvas__background {
  cursor: grabbing;
}

.canvas__arrow {
  fill: var(--color-ink-muted);
}

.edge {
  cursor: pointer;
  outline: none;
}

.edge__hit {
  fill: none;
  stroke: transparent;
  stroke-width: 14;
}

.edge__line {
  fill: none;
  stroke: var(--color-ink-muted);
  stroke-width: 1.5;
}

.edge__label {
  cursor: pointer;
  font-size: 0.75rem;
  fill: var(--color-ink);
  paint-order: stroke;
  stroke: var(--color-surface);
  stroke-width: 4px;
  stroke-linejoin: round;
}

.edge__unpublished {
  font-weight: 700;
}

.edge--unpublished .edge__line {
  stroke: var(--color-ink);
  stroke-width: 2.5;
}

.edge:hover .edge__line,
.edge--selected .edge__line {
  stroke: var(--color-action-text);
  stroke-width: 2.5;
}

.edge:focus-visible .edge__line {
  stroke: var(--color-focus);
  stroke-width: 3;
}

.edge__line--provisional {
  stroke: var(--color-action-text);
  stroke-dasharray: 6 4;
  opacity: 0.7;
  pointer-events: none;
}

.edge--flagged .edge__line {
  stroke: var(--color-error-line);
  stroke-dasharray: 6 4;
}

.node {
  --node-color: var(--seal-open);
  cursor: move;
  outline: none;
}

.node:focus-visible .node__box {
  stroke: var(--color-focus);
  stroke-width: 3;
}

.node--dragging {
  opacity: 0.85;
}

.node--new { --node-color: var(--seal-new); }
.node--open { --node-color: var(--seal-open); }
.node--waiting { --node-color: var(--seal-waiting); }
.node--hold { --node-color: var(--seal-hold); }
.node--solved { --node-color: var(--seal-solved); }
.node--closed { --node-color: var(--seal-closed); }

.node__box {
  fill: color-mix(in srgb, var(--node-color) calc(var(--seal-tint) * 100%), var(--color-surface));
  stroke: var(--node-color);
  stroke-width: 1.5;
}

.node--archived .node__box {
  stroke-dasharray: 5 4;
}

/* HTML in the drawing, so the name wraps and the seal is the panel's own. It takes no pointer: the press lands on the box, and it may overflow its box but is never clipped by it. */
.node__face {
  overflow: visible;
  pointer-events: none;
}

.node__content {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 100%;
  padding-block: var(--space-1);
  padding-inline: var(--space-2) 1.875rem;
}

.node__content :deep(.seal) {
  flex: none;
}

.node__text {
  display: grid;
  min-width: 0;
}

.node__name {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.25;
  color: var(--color-ink);
  overflow-wrap: anywhere;
}

.node__tag {
  font-size: 0.75rem;
  color: var(--color-ink-muted);
}

.node__handle {
  cursor: crosshair;
  outline: none;
}

.node__handle-hit {
  fill: transparent;
  stroke: none;
}

.node__handle circle {
  fill: var(--color-surface);
  stroke: var(--node-color);
  stroke-width: 1.5;
}

.node__handle path {
  stroke: var(--node-color);
  stroke-width: 1.5;
}

.node__handle:focus-visible circle,
.node__handle:hover circle {
  stroke: var(--color-focus);
  stroke-width: 3;
}

.anchor {
  fill: var(--color-surface);
  stroke: var(--color-action-text);
  stroke-width: 1.5;
  pointer-events: none;
}

.anchor--live {
  fill: color-mix(in srgb, var(--color-action-text) 25%, var(--color-surface));
}

.endpoint__dot {
  fill: var(--color-action);
  stroke: var(--color-surface);
  pointer-events: none;
}

/* The target of an end: 24 px on screen around its dot. */
.endpoint {
  fill: transparent;
  cursor: grab;
}

.canvas__draft-line {
  stroke: var(--color-action-text);
  stroke-width: 2;
  stroke-dasharray: 4 4;
  pointer-events: none;
}

.canvas__unplaced {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
}

.canvas__unplaced li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.panel {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  overflow: auto;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.panel h2 {
  margin: 0;
  font-size: var(--text-md);
}

.panel h2:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}

.panel__form {
  display: grid;
  gap: var(--space-4);
}

.panel__style {
  display: grid;
  gap: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-line);
}

.panel__style h3,
.panel__style p {
  margin: 0;
}

.panel__style h3 {
  font-size: var(--text-sm);
}

.node--selected .node__box {
  stroke-width: 3;
}

/* Below the width of the side panel the panel is a bottom sheet over the canvas (ADR-0099 §7): the top bar stays in sight and the sheet scrolls by itself. */
@media (max-width: 63.99rem) {
  .panel {
    --color-surface: var(--color-surface-pop);
    position: fixed;
    inset: auto 0 0;
    max-height: calc(100dvh - 8.5rem);
    overscroll-behavior: contain;
    background: var(--color-surface);
    border-width: 1px 0 0;
    border-radius: var(--radius-card) var(--radius-card) 0 0;
    box-shadow: var(--shadow-pop);
  }
}

@media (max-width: 47.99rem) {
  .canvas__add {
    display: none;
  }

  .canvas__add-menu {
    display: block;
    margin-inline-start: auto;
  }

  .canvas__wide,
  .canvas__zoom-value {
    display: none;
  }

  .canvas__narrow {
    display: inline;
  }

  .canvas__main {
    grid-template-rows: auto minmax(16rem, 1fr) auto;
  }

  /* The sheet leaves the two rows of the top bar in sight, and covers the toolbar under them. */
  .panel {
    max-height: calc(100dvh - 6.25rem);
  }
}
</style>
