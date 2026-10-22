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
    floating?: boolean;
    triggerClass?: string;
    panelClass?: string;
    /** The `data-part` of the button: the parts of a screen are named for what they are ("trigger" of the product switcher). */
    part?: string;
  }>(),
  { label: undefined, open: undefined, variant: 'quiet', haspopup: 'true', focusOnOpen: false, floating: false, triggerClass: undefined, panelClass: undefined, part: 'menu-trigger' },
);
const emit = defineEmits<{ 'update:open': [open: boolean] }>();

const isOpen = ref(props.open ?? false);
watch(() => props.open, (open) => void (isOpen.value = open ?? false));
const id = useId();
const root = useTemplateRef<HTMLElement>('root');
const trigger = useTemplateRef<{ $el: HTMLElement }>('trigger');
const panel = useTemplateRef<HTMLElement>('panel');

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const items = (): HTMLElement[] => (panel.value === null ? [] : [...panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)]);
const triggerElement = (): HTMLElement | undefined => trigger.value?.$el;

/** Asks for the state. A menu with an owner (`open` given) only asks: the owner's answer arrives through the prop, so the menu never drifts from it; a menu without one decides for itself. */
function set(open: boolean): void {
  if (props.open === undefined) isOpen.value = open;
  emit('update:open', open);
}

async function enter(): Promise<void> {
  await nextTick();
  items()[0]?.focus();
}

/** Closes the menu. The focus goes back to the button unless the user already put it somewhere else (a press outside). */
function close(returnFocus = true): void {
  if (!isOpen.value) return;
  set(false);
  if (returnFocus) void nextTick(() => triggerElement()?.focus());
}

/** Runs an action chosen in the panel once the menu is closed and the button has the focus again (the item that was pressed is gone by then). */
async function choose(act: () => unknown): Promise<void> {
  close();
  await nextTick();
  await act();
}

async function toggle(): Promise<void> {
  const next = !isOpen.value;
  set(next);
  if (next && props.focusOnOpen) await enter();
}

function onTriggerKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isOpen.value) {
    event.stopPropagation();
    close(false);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (isOpen.value) void enter();
    else {
      set(true);
      void enter();
    }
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
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onEscape);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown);
  document.removeEventListener('keydown', onEscape);
});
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
      :class="[{ 'menu__panel--floating': floating }, panelClass]"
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

.menu__panel--floating {
  position: absolute;
  inset-block-start: 100%;
  inset-inline: 0;
  z-index: 20;
  margin-top: var(--space-1);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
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
