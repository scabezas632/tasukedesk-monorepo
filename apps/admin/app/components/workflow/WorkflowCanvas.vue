<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { Status, Team } from '@tasuke/sdk';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { sealOf } from '../../utils/seal';
import { canvasLayout } from '../../utils/workflow-canvas';
import type { CanvasEdge, CanvasNode, CanvasPoint } from '../../utils/workflow-canvas';
import { NO_OPEN_ESCALATIONS, edgeKey, stepTargets } from '../../utils/workflow-editor';
import type { Edge } from '../../utils/workflow-editor';
import UiButton from '../ui/UiButton.vue';
import WorkflowEdgeFacts from './WorkflowEdgeFacts.vue';
import WorkflowStepForm from './WorkflowStepForm.vue';

/**
 * The workflow draft as a canvas (ADR-0088, ADR-0093): every status as a node, coloured by its category, where the product keeps it (`positions`, shared by the administrators) or laid out
 * automatically, and every step as an arrow (`canvasLayout`). A node is dragged with the pointer, or moved with Alt and the arrow keys when it has focus; where it ends is emitted (`place`) so
 * the parent saves that one node. Pan by dragging the empty canvas (or the arrow keys when it has focus) and zoom with its buttons (or Ctrl + wheel, + and −). A step is added by dragging from
 * the + of a status to another status, or by pressing the + to choose the target in the form; choosing an arrow opens it. Both open the side panel with the same form as the list's dialog
 * (`WorkflowStepForm`), so the rules are the same, golden rule 6 included; the panel also removes the step. The canvas changes only the draft, through `save` and `remove`. A step the canvas
 * cannot draw (it uses a status that is archived or gone) is listed under it, to be removed.
 */
const props = defineProps<{
  edges: readonly Edge[];
  statuses: readonly Status[];
  teams: readonly Team[];
  lookup: Lookup;
  flagged: ReadonlySet<string>;
  /** Where the placed statuses sit; the others are laid out automatically. */
  positions: ReadonlyMap<string, CanvasPoint>;
}>();
const emit = defineEmits<{ save: [edge: Edge]; remove: [fromStatusId: string, toStatusId: string]; place: [statusId: string, point: CanvasPoint] }>();
const { t } = useI18n();
const id = useId();

type Drag =
  | { readonly kind: 'pan'; readonly start: CanvasPoint; readonly from: CanvasPoint }
  | { readonly kind: 'connect'; readonly fromStatusId: string; readonly start: CanvasPoint; readonly origin: CanvasPoint; readonly point: CanvasPoint }
  | { readonly kind: 'node'; readonly statusId: string; readonly start: CanvasPoint; readonly from: CanvasPoint; readonly point: CanvasPoint; readonly moved: boolean };
/** How far (in screen pixels) the pointer must travel before a press counts as drawing an arrow or moving a node. */
const DRAG_THRESHOLD = 4;
const drag = ref<Drag>();
/** The positions on screen: the kept ones, with the node being dragged where the pointer has it. */
const shownPositions = computed<ReadonlyMap<string, CanvasPoint>>(() => {
  const current = drag.value;
  if (current?.kind !== 'node' || !current.moved) return props.positions;
  return new Map([...props.positions, [current.statusId, current.point]]);
});
const layout = computed(() => canvasLayout(props.statuses, props.edges, shownPositions.value));
const statusOf = (statusId: string): Status | undefined => props.statuses.find((status) => status.id === statusId);
const edgeAt = computed(() => new Map(props.edges.map((edge) => [edgeKey(edge.fromStatusId, edge.toStatusId), edge])));
const name = (statusId: string): string => cellText(statusId, props.lookup.statusName(statusId));
const short = (text: string): string => (text.length > 18 ? `${text.slice(0, 17)}…` : text);
const toneOf = (node: CanvasNode): string => sealOf(node.category).tone;

/** The words on an arrow: what the step asks, in short, or the name of its target when it asks nothing. */
function labelOf(edge: Edge): string {
  const parts: string[] = [];
  if (edge.minimumRole !== null) parts.push(t(`config.roles.${edge.minimumRole}`));
  if (edge.assigneeOnly) parts.push(t('config.workflow.canvas.assignee'));
  if (edge.teamIds.length > 0) parts.push(t('config.workflow.canvas.teams', { count: edge.teamIds.length }, edge.teamIds.length));
  if (edge.validators.includes(NO_OPEN_ESCALATIONS)) parts.push(t('config.workflow.canvas.validator'));
  return parts.length > 0 ? parts.join(' · ') : name(edge.toStatusId);
}
const labelAt = (key: string): string => {
  const edge = edgeAt.value.get(key);
  return edge === undefined ? '' : labelOf(edge);
};
const edgeName = (edge: CanvasEdge): string =>
  t(props.flagged.has(edge.key) ? 'config.workflow.canvas.edgeFlagged' : 'config.workflow.canvas.edge', { from: name(edge.fromStatusId), to: name(edge.toStatusId) });

// The side panel: a step being added (from a status, maybe with its target already chosen) or one being edited. `opening` remounts the form on every opening, so nothing typed carries over.
interface Selection {
  readonly from: Status;
  readonly edge: Edge | undefined;
  readonly initialTarget: string | undefined;
  readonly opening: number;
}
const selection = ref<Selection>();
let openings = 0;
const selectedKey = computed(() => (selection.value?.edge === undefined ? undefined : edgeKey(selection.value.edge.fromStatusId, selection.value.edge.toStatusId)));
const panelTargets = computed(() => (selection.value === undefined ? [] : stepTargets(props.edges, props.statuses, selection.value.from.id)));
const panelTitle = computed(() => {
  const current = selection.value;
  if (current === undefined) return '';
  return current.edge === undefined ? t('config.workflow.step.addTitle', { status: current.from.name }) : t('config.workflow.step.editTitle', { from: current.from.name, to: name(current.edge.toStatusId) });
});
const form = useTemplateRef<InstanceType<typeof WorkflowStepForm>>('form');
const heading = useTemplateRef<HTMLElement>('heading');

function open(from: Status, edge: Edge | undefined, initialTarget?: string): void {
  openings += 1;
  selection.value = { from, edge, initialTarget, opening: openings };
}
function openEdge(key: string): void {
  const edge = edgeAt.value.get(key);
  const from = edge === undefined ? undefined : statusOf(edge.fromStatusId);
  if (edge !== undefined && from !== undefined) open(from, edge);
}
function openNew(fromStatusId: string): void {
  const from = statusOf(fromStatusId);
  if (from !== undefined && !from.archived) open(from, undefined);
}
/** The end of an arrow drawn from one status to another: the step between them if there is one, a new one towards an active status otherwise. */
function connect(fromStatusId: string, toStatusId: string | undefined): void {
  if (toStatusId === undefined || toStatusId === fromStatusId) return;
  const key = edgeKey(fromStatusId, toStatusId);
  if (edgeAt.value.has(key)) return openEdge(key);
  const [from, to] = [statusOf(fromStatusId), statusOf(toStatusId)];
  if (from === undefined || from.archived || to === undefined || to.archived) return;
  open(from, undefined, toStatusId);
}
const close = (): void => void (selection.value = undefined);
function save(edge: Edge): void {
  emit('save', edge);
  close();
}
function removeSelected(): void {
  const edge = selection.value?.edge;
  if (edge === undefined) return;
  emit('remove', edge.fromStatusId, edge.toStatusId);
  close();
}

watch(
  () => selection.value?.opening,
  async (opening) => {
    if (opening === undefined) return;
    await nextTick();
    heading.value?.focus();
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
const zoomBy = (delta: number): void => void (zoom.value = Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round((zoom.value + delta) * 100) / 100)));
function resetView(): void {
  zoom.value = 1;
  pan.value = home();
}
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
  const origin = { x: node.x + node.width - 14, y: node.y + node.height / 2 };
  drag.value = { kind: 'connect', fromStatusId: node.statusId, start: { x: event.clientX, y: event.clientY }, origin, point: origin };
  capture(event);
}
function startNode(event: PointerEvent, node: CanvasNode): void {
  if (event.button !== 0) return;
  const from = { x: node.x, y: node.y };
  drag.value = { kind: 'node', statusId: node.statusId, start: { x: event.clientX, y: event.clientY }, from, point: from, moved: false };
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
  else {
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
  if (current?.kind === 'node') {
    if (current.moved) emit('place', current.statusId, current.point);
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
  zoomBy(event.deltaY < 0 ? ZOOM.step : -ZOOM.step);
}
const PAN_STEP = 40;
/** How far Alt and an arrow key move a node that has focus. */
const NODE_STEP = 20;
const ARROWS: Record<string, CanvasPoint> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
function nodeKey(event: KeyboardEvent, node: CanvasNode): void {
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
  else if (event.key === '+' || event.key === '=') zoomBy(ZOOM.step);
  else if (event.key === '-') zoomBy(-ZOOM.step);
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
        class="canvas__zoom cfg-actions"
        role="group"
        :aria-label="t('config.workflow.canvas.controls')"
      >
        <UiButton
          variant="secondary"
          data-part="zoom-out"
          :disabled="zoom <= ZOOM.min"
          @click="zoomBy(-ZOOM.step)"
        >
          {{ t('config.workflow.canvas.zoomOut') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="zoom-in"
          :disabled="zoom >= ZOOM.max"
          @click="zoomBy(ZOOM.step)"
        >
          {{ t('config.workflow.canvas.zoomIn') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="zoom-reset"
          @click="resetView"
        >
          {{ t('config.workflow.canvas.zoomReset') }}
        </UiButton>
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
              markerWidth="8"
              markerHeight="8"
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
              :class="{ 'edge--selected': edge.key === selectedKey, 'edge--flagged': flagged.has(edge.key) }"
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
              <text
                class="edge__label"
                data-part="edge-label"
                :x="edge.label.x"
                :y="edge.label.y - 4"
                text-anchor="middle"
              >{{ labelAt(edge.key) }}</text>
            </g>
            <g
              v-for="node in layout.nodes"
              :key="node.statusId"
              class="node"
              :class="[`node--${toneOf(node)}`, { 'node--archived': node.archived, 'node--dragging': drag?.kind === 'node' && drag.statusId === node.statusId }]"
              :data-status="node.statusId"
              :data-x="node.x"
              :data-y="node.y"
              tabindex="0"
              :aria-label="t('config.workflow.canvas.node', { status: name(node.statusId), category: t(`tickets.category.${node.category}`) })"
              :aria-describedby="`${id}-move-hint`"
              @pointerdown="startNode($event, node)"
              @keydown="nodeKey($event, node)"
            >
              <title>{{ name(node.statusId) }}</title>
              <rect
                class="node__box"
                :x="node.x"
                :y="node.y"
                :width="node.width"
                :height="node.height"
                rx="10"
              />
              <text
                class="node__name"
                data-part="status-name"
                :x="node.x + 12"
                :y="node.y + (node.archived ? 20 : node.height / 2 + 5)"
              >{{ short(name(node.statusId)) }}</text>
              <text
                v-if="node.archived"
                class="node__tag"
                :x="node.x + 12"
                :y="node.y + 38"
              >{{ t('config.archived') }}</text>
              <g
                v-if="!node.archived"
                class="node__handle"
                role="button"
                tabindex="0"
                data-part="handle"
                :aria-label="t('config.workflow.editor.addStepFrom', { status: name(node.statusId) })"
                @pointerdown.stop="startConnect($event, node)"
                @click="clickHandle($event, node.statusId)"
                @keydown.enter.prevent="openNew(node.statusId)"
                @keydown.space.prevent="openNew(node.statusId)"
              >
                <circle
                  :cx="node.x + node.width - 14"
                  :cy="node.y + node.height / 2"
                  r="9"
                />
                <path :d="`M ${node.x + node.width - 18} ${node.y + node.height / 2} h 8 M ${node.x + node.width - 14} ${node.y + node.height / 2 - 4} v 8`" />
              </g>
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
      <section
        v-if="layout.unplaced.length > 0"
        class="canvas__unplaced"
        data-part="unplaced"
      >
        <p>{{ t('config.workflow.canvas.unplaced') }}</p>
        <ul>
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
      </section>
    </div>

    <aside
      v-if="selection"
      class="panel"
      data-part="panel"
      :aria-labelledby="`${id}-panel`"
      @keydown.esc="close"
    >
      <h2
        :id="`${id}-panel`"
        ref="heading"
        tabindex="-1"
      >
        {{ panelTitle }}
      </h2>
      <template v-if="selection.edge && selection.from.archived">
        <p class="cfg-muted">
          {{ t('config.workflow.canvas.archivedSource') }}
        </p>
        <WorkflowEdgeFacts
          :edge="selection.edge"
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
        @submit.prevent="form?.submit()"
      >
        <WorkflowStepForm
          :key="selection.opening"
          ref="form"
          :from="selection.from"
          :edge="selection.edge"
          :targets="panelTargets"
          :statuses="statuses"
          :teams="teams"
          :initial-target="selection.initialTarget"
          @save="save"
        />
        <div class="cfg-actions">
          <UiButton
            v-if="selection.edge"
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
            :disabled="!selection.edge && panelTargets.length === 0"
          >
            {{ selection.edge ? t('config.workflow.step.submitEdit') : t('config.workflow.step.submitAdd') }}
          </UiButton>
        </div>
      </form>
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

@media (min-width: 64rem) {
  .canvas--panel {
    grid-template-columns: minmax(0, 1fr) minmax(18rem, 24rem);
  }
}

.canvas__main {
  display: grid;
  grid-template-rows: auto minmax(22rem, 1fr) auto;
  gap: var(--space-2);
  min-width: 0;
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
  font-size: 0.75rem;
  fill: var(--color-ink);
  paint-order: stroke;
  stroke: var(--color-surface);
  stroke-width: 4px;
  stroke-linejoin: round;
}

.edge:hover .edge__line,
.edge--selected .edge__line {
  stroke: var(--color-action);
  stroke-width: 2.5;
}

.edge:focus-visible .edge__line {
  stroke: var(--color-focus);
  stroke-width: 3;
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

.node__name {
  font-size: var(--text-sm);
  font-weight: 600;
  fill: var(--color-ink);
}

.node__tag {
  font-size: 0.75rem;
  fill: var(--color-ink-muted);
}

.node__handle {
  cursor: crosshair;
  outline: none;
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

.canvas__draft-line {
  stroke: var(--color-action);
  stroke-width: 2;
  stroke-dasharray: 4 4;
  pointer-events: none;
}

.canvas__unplaced {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.canvas__unplaced p,
.canvas__unplaced ul {
  margin: 0;
}

.canvas__unplaced ul {
  display: grid;
  gap: var(--space-1);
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
</style>
