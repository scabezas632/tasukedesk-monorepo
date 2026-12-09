<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import UiButton from './UiButton.vue';

/**
 * The disclosure of "more actions": a button and, under it, what it opens. The panel opens in the flow of the page (no floating layer for a table to clip) unless it is asked to `floating`
 * under the button. It closes with Escape (the focus goes back to the button), with a press outside (the focus stays where the user put it) and when what is inside calls `close`, which the
 * panel is given. The arrows, Home and End move the focus between the things in it; ArrowDown on the button opens it and enters. `v-model:open` lets a screen keep one menu open at a time.
 * An action chosen in it goes through `choose`, also given to the panel: the menu closes and gives the focus back to the button first, so a dialog the action opens returns the focus there.
 * The trigger is a `UiButton` (`variant`), its content the `trigger` slot, its name `label`.
 * A list of actions in the panel goes in an element with the class `menu__items`: one column, every item as wide as the panel with its text at the start of the line.
 * `layer` lays the panel over the page (the browser's top layer where it has one), so no table or card clips it: under the end of the button when it is pressed (under its start with
 * `align: 'start'`, for a button that wears the text of a cell), or at the point
 * `openAt` is given (a right click, a long press), kept inside the window. `openAt` also takes what to give the focus back to (the row that opened it) instead of the button, and always
 * moves the focus into the panel; `fit` moves an open layer back inside the window when what is in it grew. A layer closes when the page scrolls or the window resizes under it, which would leave it pointing at nothing. A nested list in the panel (a submenu)
 * is marked `data-menu-nested`: it keeps its own keys, and the arrows of the panel skip it. `panelRole: 'menu'` names the panel a menu (its items are then `menuitem`s).
 */
const props = withDefaults(
  defineProps<{
    label?: string;
    open?: boolean;
    variant?: 'action' | 'secondary' | 'quiet' | 'link' | 'icon' | 'rail';
    /** `false` for a disclosure of form controls (checkboxes), which is neither a menu nor a listbox. */
    haspopup?: 'true' | 'false' | 'menu' | 'listbox' | 'dialog';
    /** Move the focus to the first thing in the panel when it opens (a search box, say); otherwise it stays on the button. */
    focusOnOpen?: boolean;
    /** A selector of what in the panel takes the focus when it enters, instead of the first thing in it (the day of a calendar); the first thing when nothing matches. */
    focusTarget?: string;
    floating?: boolean;
    triggerClass?: string;
    panelClass?: string;
    /** The panel is a layer over the page at a point: under the button, or where `openAt` says. */
    layer?: boolean;
    /** Which edge of the button a layer opened by pressing it hangs from. */
    align?: 'start' | 'end';
    panelRole?: 'menu';
    /** The `data-part` of the button: the parts of a screen are named for what they are ("trigger" of the product switcher). */
    part?: string;
    /** The ids of what describes the button (the hint and the error of a field whose control it is). */
    describedBy?: string;
  }>(),
  {
    label: undefined,
    open: undefined,
    variant: 'quiet',
    haspopup: 'true',
    focusOnOpen: false,
    focusTarget: undefined,
    floating: false,
    layer: false,
    align: 'end',
    panelRole: undefined,
    triggerClass: undefined,
    panelClass: undefined,
    part: 'menu-trigger',
    describedBy: undefined,
  },
);
const emit = defineEmits<{ 'update:open': [open: boolean] }>();

const isOpen = ref(props.open ?? false);
watch(() => props.open, (open) => void (isOpen.value = open ?? false));
const id = useId();
const root = useTemplateRef<HTMLElement>('root');
const trigger = useTemplateRef<{ $el: HTMLElement }>('trigger');
const panel = useTemplateRef<HTMLElement>('panel');

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const items = (): HTMLElement[] => (panel.value === null ? [] : [...panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.closest('[data-menu-nested]') === null));
const triggerElement = (): HTMLElement | undefined => trigger.value?.$el;

/** Where a layer is: the point it opened at, then the same point moved inside the window once the panel can be measured. */
const position = ref<{ x: number; y: number }>();
/** What gets the focus back when the menu closes, when it is not the button (`openAt`). */
let returnTo: HTMLElement | null = null;
/** The gap between a layer and the edge of the window or the button it hangs from. */
const EDGE = 4;
/** The browser's top layer, where a popover lives above every other layer and outside every clip; a browser without it keeps the fixed panel where it is. */
const topLayer = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

/** Moves a layer inside the window: a panel that would cross its right or bottom edge opens to the left of the point or above it instead. */
async function place(point: { x: number; y: number }, alignEnd = false): Promise<void> {
  position.value = point;
  await nextTick();
  const element = panel.value;
  if (element === null) return;
  if (topLayer && !element.matches(':popover-open')) element.showPopover();
  const { width, height } = element.getBoundingClientRect();
  let x = alignEnd ? point.x - width : point.x;
  let y = point.y;
  if (x + width > window.innerWidth - EDGE) x = point.x - width;
  if (y + height > window.innerHeight - EDGE) y = point.y - height;
  position.value = { x: Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE)), y: Math.max(EDGE, Math.min(y, window.innerHeight - height - EDGE)) };
}

/** Moves an open layer back inside the window after what is in it grew (a submenu that opened in it). */
async function fit(): Promise<void> {
  await nextTick();
  const element = panel.value;
  const at = position.value;
  if (element === null || at === undefined) return;
  const { width, height } = element.getBoundingClientRect();
  position.value = { x: Math.max(EDGE, Math.min(at.x, window.innerWidth - width - EDGE)), y: Math.max(EDGE, Math.min(at.y, window.innerHeight - height - EDGE)) };
}

/** Under the end of the button (or its start, `align`), for a layer opened by pressing it. */
function underTrigger(): Promise<void> {
  const rect = triggerElement()?.getBoundingClientRect();
  const start = props.align === 'start';
  return place({ x: (start ? rect?.left : rect?.right) ?? 0, y: (rect?.bottom ?? 0) + EDGE }, !start);
}

/** Asks for the state. A menu with an owner (`open` given) only asks: the owner's answer arrives through the prop, so the menu never drifts from it; a menu without one decides for itself. */
function set(open: boolean): void {
  if (props.open === undefined) isOpen.value = open;
  emit('update:open', open);
}

async function enter(): Promise<void> {
  await nextTick();
  const target = props.focusTarget === undefined ? null : (panel.value?.querySelector<HTMLElement>(props.focusTarget) ?? null);
  (target ?? items()[0])?.focus();
}

/** Closes the menu. The focus goes back to what opened it (the button, or what `openAt` was given) unless the user already put it somewhere else (a press outside). */
function close(returnFocus = true): void {
  if (!isOpen.value) return;
  set(false);
  const back = returnTo?.isConnected === true ? returnTo : triggerElement();
  returnTo = null;
  if (returnFocus) void nextTick(() => back?.focus());
}

/** Opens the menu and moves the focus into it: a layer at `point`, or under the button without one. The focus goes back to `back` when it closes, else to the button. */
async function openAt(point?: { x: number; y: number }, back: HTMLElement | null = null): Promise<void> {
  returnTo = back;
  set(true);
  if (props.layer) await (point === undefined ? underTrigger() : place(point));
  await enter();
}

/** Runs an action chosen in the panel once the menu is closed and the button has the focus again (the item that was pressed is gone by then). */
async function choose(act: () => unknown): Promise<void> {
  close();
  await nextTick();
  await act();
}

async function toggle(): Promise<void> {
  const next = !isOpen.value;
  returnTo = null;
  set(next);
  if (next && props.layer) await underTrigger();
  if (next && props.focusOnOpen) await enter();
}

function onTriggerKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isOpen.value) {
    event.stopPropagation();
    close(false);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (isOpen.value) void enter();
    else void openAt();
  }
}

function onPanelKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.stopPropagation();
    close();
    return;
  }
  const all = items();
  if (all.length === 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const at = all.indexOf(document.activeElement as HTMLElement);
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
  event.preventDefault();
  all[target]?.focus();
}

const onPointerDown = (event: Event): void => {
  if (isOpen.value && !(event.target instanceof Node && root.value?.contains(event.target))) close(false);
};
/** Escape closes an open menu wherever the focus is: the page is not asked to make the user find the button first. */
const onEscape = (event: KeyboardEvent): void => {
  if (isOpen.value && event.key === 'Escape') close();
};
/** A layer stays where it opened while the page moves under it: a scroll of the page (not of the panel itself) or a resize closes it, leaving the focus where it is. */
const onMoved = (event: Event): void => {
  if (isOpen.value && props.layer && !(event.target instanceof Node && panel.value?.contains(event.target))) close(false);
};
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onEscape);
  document.addEventListener('scroll', onMoved, { capture: true, passive: true });
  window.addEventListener('resize', onMoved);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown);
  document.removeEventListener('keydown', onEscape);
  document.removeEventListener('scroll', onMoved, { capture: true });
  window.removeEventListener('resize', onMoved);
});

defineExpose({ openAt, close, fit });
</script>

<template>
  <div
    ref="root"
    class="menu"
  >
    <UiButton
      ref="trigger"
      :variant="variant"
      :class="triggerClass"
      :data-part="part"
      :aria-label="label"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="`${id}-panel`"
      :aria-haspopup="haspopup === 'false' ? undefined : haspopup"
      :aria-describedby="describedBy"
      @click="toggle"
      @keydown="onTriggerKey"
    >
      <slot name="trigger" />
    </UiButton>
    <div
      v-if="isOpen"
      :id="`${id}-panel`"
      ref="panel"
      class="menu__panel"
      :class="[{ 'menu__panel--floating': floating && !layer, 'menu__panel--layer': layer }, panelClass]"
      :style="layer && position !== undefined ? { left: `${position.x}px`, top: `${position.y}px` } : undefined"
      :role="panelRole"
      :popover="layer && topLayer ? 'manual' : undefined"
      data-part="menu-panel"
      @keydown="onPanelKey"
    >
      <slot
        :close="close"
        :choose="choose"
      />
    </div>
  </div>
</template>

<style scoped>
.menu {
  position: relative;
}

.menu__panel--floating,
.menu__panel--layer {
  --color-surface: var(--color-surface-pop); /* what lies on this layer takes its surface too */
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.menu__panel--floating {
  position: absolute;
  inset-block-start: 100%;
  inset-inline: 0;
  z-index: 20;
  margin-top: var(--space-1);
}

/* A layer is fixed at its point; as a popover it drops the browser's own box (centred, padded, its own colours) for the menu's. */
.menu__panel--layer {
  position: fixed;
  inset: auto;
  z-index: 40;
  margin: 0;
  padding: 0;
  color: inherit;
  overflow: visible;
}

/* The shared list of actions. A `.btn` is a column flexbox, so its text goes to the start with `align-items`; `justify-content` would only move it up. */
.menu__panel :deep(.menu__items) {
  display: grid;
  gap: var(--space-1);
}

.menu__panel :deep(.menu__items .btn) {
  align-items: flex-start;
  width: 100%;
  padding-inline: var(--space-3);
  text-align: start;
}
</style>
