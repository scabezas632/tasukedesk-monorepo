<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import { PANEL_RESERVE, clampPanelWidth, keyedPanelWidth, panelTrack, readPanelWidth, storePanelWidth } from '../../utils/panel-width';
import type { PanelLimits } from '../../utils/panel-width';

/**
 * The edge of a side panel that resizes it (ADR-0146): dragged, or moved with the arrow keys; a double click or Enter goes back to the first width. This browser keeps the width, by `name`.
 *
 * It goes inside the frame of the panel, a grid whose LAST column is the panel, and it draws the width there as `--panel-width`; the frame says the rest:
 * `grid-template-columns: minmax(0, 1fr) var(--panel-width, <first width>)`, the handle in the column of the panel (with `--resize-offset` from its start, the middle of the gutter), and
 * `display: none` where the panel is not beside the content. It writes on the frame itself, not through its parent's state, so a drag never renders the page again.
 */
const props = defineProps<{
  /** Which panel this browser keeps the width of. */
  name: string;
  /** The id of the panel. */
  controls: string;
  /** The narrowest the panel gets, in rem. */
  min: number;
}>();
const { t } = useI18n();
const handle = useTemplateRef<HTMLElement>('handle');
const WIDTH = '--panel-width';

/** The width chosen, in rem; nothing while the panel keeps its first width, which is the stylesheet's. */
let kept: number | undefined;
let drag: { readonly pointerId: number; readonly x: number; readonly width: number; readonly limits: PanelLimits; next?: number } | undefined;
const dragging = ref(false);
/** What the separator says of itself, in pixels. */
const stated = ref({ now: 0, min: 0, max: 0 });

const frame = (): HTMLElement | null => handle.value?.parentElement ?? null;
const pixelsPerRem = (): number => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
const rounded = (width: number): number => Math.round(width * 100) / 100;

/** The width on screen and its limits, in rem. The last column of the frame is measured, not the panel, which may have margins of its own. */
function measure(): { width: number; limits: PanelLimits } {
  const element = frame();
  const rem = pixelsPerRem();
  const column = element === null ? 0 : Number.parseFloat(getComputedStyle(element).gridTemplateColumns.split(' ').at(-1) ?? '') || 0;
  const limits = { min: props.min, max: Math.max(props.min, (element?.clientWidth ?? 0) / rem - PANEL_RESERVE) };
  stated.value = { now: Math.round(column), min: Math.round(limits.min * rem), max: Math.round(limits.max * rem) };
  return { width: column / rem, limits };
}

function draw(width: number | undefined): void {
  const style = frame()?.style;
  if (width === undefined) style?.removeProperty(WIDTH);
  else style?.setProperty(WIDTH, panelTrack(width, props.min));
  measure();
}

function keep(width: number | undefined): void {
  kept = width === undefined ? undefined : rounded(width);
  storePanelWidth(props.name, kept);
  draw(kept);
}

function start(event: PointerEvent): void {
  if (event.button !== 0 || drag !== undefined) return;
  drag = { pointerId: event.pointerId, x: event.clientX, ...measure() };
  dragging.value = true;
  try {
    handle.value?.setPointerCapture(event.pointerId);
  } catch {
    // The pointer is already gone: without the capture the drag only follows it over the handle.
  }
}

function move(event: PointerEvent): void {
  if (drag?.pointerId !== event.pointerId || (drag.next === undefined && event.clientX === drag.x)) return;
  drag.next = rounded(clampPanelWidth(drag.width + (drag.x - event.clientX) / pixelsPerRem(), drag.limits));
  draw(drag.next);
}

function end(event: PointerEvent): void {
  if (drag?.pointerId !== event.pointerId) return;
  const { next } = drag;
  drag = undefined;
  dragging.value = false;
  if (next !== undefined) keep(next); // a press that did not move chooses nothing
}

/** The browser took the gesture away (a lost capture follows every release too, when there is no drag left), or the person gave it up: the width from before comes back. */
function cancel(): void {
  if (drag === undefined) return;
  drag = undefined;
  dragging.value = false;
  draw(kept);
}

/** Growing, the content comes under the point that was pressed, and a link there would start a drag of the browser, which takes the pointer away. */
function holdNativeDrag(event: Event): void {
  if (drag !== undefined) event.preventDefault();
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && drag !== undefined) {
    event.preventDefault(); // the Escape of a drag closes neither the ticket nor the dialog around it
    event.stopPropagation();
    cancel();
    return;
  }
  const { width, limits } = measure();
  const next = keyedPanelWidth(event, width, limits);
  if (next === undefined) return;
  event.preventDefault();
  keep(next.width);
}

onMounted(() => {
  kept = readPanelWidth(props.name);
  draw(kept);
  document.addEventListener('dragstart', holdNativeDrag);
});
onBeforeUnmount(() => {
  document.removeEventListener('dragstart', holdNativeDrag);
  frame()?.style.removeProperty(WIDTH);
});
</script>

<template>
  <!-- A touch that starts here is a resize, never the swipe to the next ticket. -->
  <div
    ref="handle"
    class="resize"
    :class="{ 'resize--dragging': dragging }"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-controls="controls"
    :aria-label="t('common.resizePanel.label')"
    :aria-valuenow="stated.now"
    :aria-valuemin="stated.min"
    :aria-valuemax="stated.max"
    :title="t('common.resizePanel.help')"
    data-part="resize"
    @pointerdown="start"
    @pointermove="move"
    @pointerup="end"
    @lostpointercapture="cancel"
    @touchstart.stop.passive
    @dblclick="keep(undefined)"
    @keydown="onKey"
    @focus="measure()"
  >
    <span class="resize__grip" />
  </div>
</template>

<style scoped>
.resize {
  z-index: 1; /* a grid item takes it without a position: over the edge of the panel, which is a layer of its own when it is sticky */
  justify-self: start;
  align-self: stretch;
  width: var(--space-3);
  translate: calc(-50% + var(--resize-offset, 0px));
  cursor: col-resize;
  touch-action: none;
  user-select: none;
}

/* A finger needs more than the gutter. */
@media (pointer: coarse) {
  .resize {
    width: var(--space-5);
  }
}

/* The mark follows the middle of the window along an edge that may be as long as the page. */
.resize__grip {
  position: sticky;
  top: calc(50vh - 1.25rem);
  display: block;
  width: 0.25rem;
  height: 2.5rem;
  margin-inline: auto;
  background: var(--color-line-strong);
  border-radius: var(--radius-sm);
  transition: background var(--motion-quick) var(--ease);
}

.resize:hover .resize__grip,
.resize--dragging .resize__grip {
  background: var(--color-action-text);
}

/* The edge may be taller than the window, so the ring goes round the mark, which is always in sight. */
.resize:focus-visible {
  outline: none;
}

.resize:focus-visible .resize__grip {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}
</style>
