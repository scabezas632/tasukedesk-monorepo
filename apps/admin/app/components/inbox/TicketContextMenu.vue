<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import type { LayerMenuHandle } from '../../utils/context-menu';
import { moveNoteKey } from '../../utils/kanban-moves';
import type { KanbanMoves } from '../../utils/kanban-moves';
import { assignChoiceText, assignNoteKey } from '../../utils/ticket-assignments';
import type { AssignChoice, TicketAssignments } from '../../utils/ticket-assignments';
import type { Point } from '../../utils/swipe';
import { ticketUrl } from '../../utils/ticket-links';
import { pushToast } from '../../utils/toasts';
import UiMenu from '../ui/UiMenu.vue';

/**
 * The context menu of a ticket in the inbox, on a row of the table and on a card of the board. One menu behind three ways in: its «⋯» button (with the keyboard too), and, through
 * `openAt`, the right click, Shift+F10 / the ContextMenu key and the long press that the row or the card listens for (`utils/context-menu`). It replaces the browser's own menu, so it
 * keeps what that menu gave a link: «Abrir», «Abrir en otra pestaña» (both where the row's link goes, `to`) and «Copiar URL» (the whole address of the ticket, `ticketUrl`), and adds
 * «Copiar número». A copy says in a toast whether it worked; a browser that refuses the clipboard is told plainly. The panel is a layer over the page (`UiMenu`'s `layer`), a menu with
 * its items, so a table or a card never clips it; the focus goes into it, the arrows, Home, End and Escape work, and the focus goes back to what opened it.
 * With the `moves` of the screen it ends with «Cambiar estado ›» (ADR-0064 §4, §7; on the board it is what «Mover a…» was): a submenu with the destinations of the ticket's own
 * workflow version, the same a drag highlights, read when it opens. A press asks the API through the moves, which wait for it and announce the result; nothing moves here. While the
 * destinations are read, when they could not be, when there are none, and for a ticket that never moves (discarded, closed), it says so in words. The submenu opens with a press,
 * Enter, Space or ArrowRight (and under a mouse that rests on it; a press then keeps it open), keeps its own arrows, and ArrowLeft or Escape close it back onto its item. Beside the menu on a wide screen
 * (on the other side when there is no room), inside it on a phone.
 * With the `assignments` of the screen it adds «Asignar a ›» (ADR-0063 §3), a submenu of the same kind: «Asignarme», the other active agents of the product and «Sin asignar», the
 * current one checked (`menuitemradio`); a press asks the API through the assignments, which wait for it and announce the result. While the signed-in agent is read, and for a
 * ticket that takes no assignee, it says so in words.
 * One submenu is open at a time.
 */
const props = withDefaults(defineProps<{ item: TicketListItem; to: RouteLocationRaw; moves?: KanbanMoves; assignments?: TicketAssignments }>(), { moves: undefined, assignments: undefined });
const { t } = useI18n();
const menu = useTemplateRef<LayerMenuHandle>('menu');

/** Opens the menu at a point (under the «⋯» button without one), giving the focus back to `back` when it closes. */
const openAt = (point?: Point, back: HTMLElement | null = null): Promise<void> => menu.value?.openAt(point, back) ?? Promise.resolve();
defineExpose({ openAt });

async function copy(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    pushToast({ kind: 'success', message: done });
  } catch {
    pushToast({ kind: 'error', message: t('inbox.menu.copyFailed') });
  }
}
const copyUrl = (): Promise<void> => copy(ticketUrl(props.item.id, window.location.origin), t('inbox.menu.urlCopied', { number: props.item.number }));
const copyNumber = (): Promise<void> => copy(props.item.number, t('inbox.menu.numberCopied', { number: props.item.number }));

/** The submenus of the menu, one open at a time: «Cambiar estado ›» and «Asignar a ›». */
type Submenu = 'status' | 'assign';
const statusMenuId = useId();
const assignMenuId = useId();
const submenu = ref<Submenu>();
/** Which side of the menu the open submenu opens on, and how far down, so it starts beside its item and stays inside the window. */
const subSide = ref<'end' | 'start'>('end');
const subTop = ref(0);
const statusItem = useTemplateRef<HTMLElement>('statusItem');
const statusMenu = useTemplateRef<HTMLElement>('statusMenu');
const assignItem = useTemplateRef<HTMLElement>('assignItem');
const assignMenu = useTemplateRef<HTMLElement>('assignMenu');
const anchorOf = (which: Submenu): HTMLElement | null => (which === 'status' ? statusItem.value : assignItem.value);
const panelOf = (which: Submenu): HTMLElement | null => (which === 'status' ? statusMenu.value : assignMenu.value);

const targets = computed(() => props.moves?.targets(props.item));
const moving = computed(() => props.moves?.state.moving[props.item.id] !== undefined);
/** The words of a submenu with nothing to press, or none when it lists destinations. */
const statusNote = computed(() => {
  const key = props.moves === undefined ? undefined : moveNoteKey(props.moves, props.item);
  return key === undefined ? undefined : t(key);
});

const choices = computed(() => props.assignments?.choices(props.item) ?? []);
const assigning = computed(() => props.assignments !== undefined && props.item.id in props.assignments.state.assigning);
/** The words of «Asignar a» with no one to press: while the signed-in agent is read, or for a ticket that takes no assignee (discarded, closed); none when it lists people. */
const assignNote = computed(() => {
  const key = props.assignments === undefined ? undefined : assignNoteKey(props.assignments, props.item);
  return key === undefined ? undefined : t(key);
});
const choiceText = (choice: AssignChoice): string => assignChoiceText(choice, t);

const subItems = (): HTMLElement[] => {
  const element = submenu.value === undefined ? null : panelOf(submenu.value);
  return element === null ? [] : [...element.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];
};

/** Lays the open submenu beside its item, on the side with room, inside the window; a phone keeps it in the flow of the menu (and the menu inside the window). */
function placeSubmenu(which: Submenu): void {
  const element = panelOf(which);
  const anchor = anchorOf(which);
  if (element === null || anchor === null) return;
  subSide.value = 'end';
  subTop.value = anchor.offsetTop;
  const rect = element.getBoundingClientRect();
  if (rect.right > window.innerWidth) subSide.value = 'start';
  if (rect.bottom > window.innerHeight) subTop.value = Math.max(0, anchor.offsetTop - (rect.bottom - window.innerHeight) - 4);
}

/** Opens a submenu (closing the other), reading the destinations of «Cambiar estado» if they are not read yet, and puts the focus on its first item when asked (a mouse resting on its item does not ask). */
async function openSubmenu(which: Submenu, focus = true): Promise<void> {
  if (which === 'status') {
    if (props.moves === undefined) return;
    void props.moves.prepare([props.item]);
  }
  submenu.value = which;
  await nextTick();
  placeSubmenu(which);
  await menu.value?.fit();
  if (focus) subItems()[0]?.focus();
}

function closeSubmenu(focusItem = true): void {
  const open = submenu.value;
  if (open === undefined) return;
  submenu.value = undefined;
  if (focusItem) anchorOf(open)?.focus();
}

/** ArrowRight opens the submenu of an item; Enter and Space press the item, which does the same. */
function onSubmenuItemKey(which: Submenu, event: KeyboardEvent): void {
  if (event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.stopPropagation();
  void openSubmenu(which);
}

/** The keys of a submenu are its own: the arrows go around its items, ArrowLeft and Escape close it back onto its item (the menu stays open). */
function onSubmenuKey(event: KeyboardEvent): void {
  if (event.key === 'ArrowLeft' || event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeSubmenu();
    return;
  }
  const all = subItems();
  if (all.length === 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const at = all.indexOf(document.activeElement as HTMLElement);
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
  all[target]?.focus();
}

/** A mouse resting on another item of the menu closes the open submenu, as one resting on «Cambiar estado» or «Asignar a» opens theirs. */
const onItemHover = (event: PointerEvent): void => {
  if (event.pointerType === 'mouse') closeSubmenu(false);
};
const onSubmenuItemHover = (which: Submenu, event: PointerEvent): void => {
  if (event.pointerType === 'mouse' && submenu.value !== which) void openSubmenu(which, false);
};

function onOpenChange(open: boolean): void {
  if (!open) submenu.value = undefined;
}
</script>

<template>
  <UiMenu
    ref="menu"
    class="ticket-menu"
    variant="icon"
    part="ticket-menu"
    haspopup="menu"
    panel-role="menu"
    panel-class="ticket-menu__panel"
    layer
    focus-on-open
    :label="t('inbox.menu.label', { number: item.number })"
    @update:open="onOpenChange"
  >
    <template #trigger>
      <span
        class="ticket-menu__dots"
        aria-hidden="true"
      >⋯</span>
    </template>
    <template #default="{ close, choose }">
      <NuxtLink
        class="ticket-menu__item"
        role="menuitem"
        data-part="menu-open"
        :to="to"
        @click="close()"
        @pointerenter="onItemHover"
      >
        {{ t('inbox.menu.open') }}
      </NuxtLink>
      <NuxtLink
        class="ticket-menu__item"
        role="menuitem"
        data-part="menu-open-tab"
        target="_blank"
        rel="noopener"
        :to="to"
        @click="close()"
        @pointerenter="onItemHover"
      >
        {{ t('inbox.menu.openInNewTab') }}
      </NuxtLink>
      <div
        class="ticket-menu__rule"
        role="separator"
      />
      <button
        type="button"
        class="ticket-menu__item"
        role="menuitem"
        data-part="menu-copy-url"
        @click="choose(copyUrl)"
        @pointerenter="onItemHover"
      >
        {{ t('inbox.menu.copyUrl') }}
      </button>
      <button
        type="button"
        class="ticket-menu__item"
        role="menuitem"
        data-part="menu-copy-number"
        @click="choose(copyNumber)"
        @pointerenter="onItemHover"
      >
        {{ t('inbox.menu.copyNumber') }}
      </button>
      <template v-if="moves !== undefined">
        <div
          class="ticket-menu__rule"
          role="separator"
        />
        <button
          ref="statusItem"
          type="button"
          class="ticket-menu__item"
          role="menuitem"
          data-part="menu-change-status"
          aria-haspopup="menu"
          :aria-expanded="submenu === 'status' ? 'true' : 'false'"
          :aria-controls="submenu === 'status' ? statusMenuId : undefined"
          @click="openSubmenu('status')"
          @keydown="onSubmenuItemKey('status', $event)"
          @pointerenter="onSubmenuItemHover('status', $event)"
        >
          <span>{{ t('inbox.menu.changeStatus') }}</span>
          <span
            class="ticket-menu__chevron"
            aria-hidden="true"
          >›</span>
        </button>
        <div
          v-if="submenu === 'status'"
          :id="statusMenuId"
          ref="statusMenu"
          class="ticket-menu__sub"
          :class="`ticket-menu__sub--${subSide}`"
          :style="{ top: `${subTop}px` }"
          role="menu"
          data-menu-nested
          data-part="status-menu"
          :aria-label="t('inbox.menu.changeStatusOf', { number: item.number })"
          @keydown="onSubmenuKey"
        >
          <p
            v-if="statusNote !== undefined"
            class="ticket-menu__note"
            role="none"
            data-part="move-note"
          >
            {{ statusNote }}
          </p>
          <template v-else>
            <button
              v-for="target in targets"
              :key="target.statusId"
              type="button"
              class="ticket-menu__item"
              role="menuitem"
              data-part="move-target"
              :data-status-id="target.statusId"
              :disabled="moving"
              @click="choose(() => moves?.move(item, target.statusId))"
            >
              {{ target.name }}
            </button>
          </template>
        </div>
      </template>
      <template v-if="assignments !== undefined">
        <div
          v-if="moves === undefined"
          class="ticket-menu__rule"
          role="separator"
        />
        <button
          ref="assignItem"
          type="button"
          class="ticket-menu__item"
          role="menuitem"
          data-part="menu-assign"
          aria-haspopup="menu"
          :aria-expanded="submenu === 'assign' ? 'true' : 'false'"
          :aria-controls="submenu === 'assign' ? assignMenuId : undefined"
          @click="openSubmenu('assign')"
          @keydown="onSubmenuItemKey('assign', $event)"
          @pointerenter="onSubmenuItemHover('assign', $event)"
        >
          <span>{{ t('inbox.menu.assignTo') }}</span>
          <span
            class="ticket-menu__chevron"
            aria-hidden="true"
          >›</span>
        </button>
        <div
          v-if="submenu === 'assign'"
          :id="assignMenuId"
          ref="assignMenu"
          class="ticket-menu__sub"
          :class="`ticket-menu__sub--${subSide}`"
          :style="{ top: `${subTop}px` }"
          role="menu"
          data-menu-nested
          data-part="assign-menu"
          :aria-label="t('inbox.menu.assignToOf', { number: item.number })"
          @keydown="onSubmenuKey"
        >
          <p
            v-if="assignNote !== undefined"
            class="ticket-menu__note"
            role="none"
            data-part="assign-note"
          >
            {{ assignNote }}
          </p>
          <template v-else>
            <button
              v-for="choice in choices"
              :key="choice.agentId ?? 'nobody'"
              type="button"
              class="ticket-menu__item"
              role="menuitemradio"
              data-part="assign-target"
              :data-agent-id="choice.agentId ?? 'none'"
              :aria-checked="choice.current ? 'true' : 'false'"
              :disabled="choice.disabled || assigning"
              @click="choose(() => assignments?.assign(item, choice.agentId))"
            >
              {{ choiceText(choice) }}
            </button>
          </template>
        </div>
      </template>
    </template>
  </UiMenu>
</template>

<style scoped>
.ticket-menu__dots {
  font-size: var(--text-lg);
  line-height: 1;
}

/* One column of items as wide as the widest, the text at the start of the line. */
.ticket-menu :deep(.ticket-menu__panel) {
  display: grid;
  min-inline-size: 13rem;
  max-inline-size: calc(100vw - 2 * var(--space-2));
  padding-block: var(--space-1);
}

.ticket-menu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-block-size: 2.25rem;
  padding: var(--space-1) var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  text-align: start;
  text-decoration: none;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.ticket-menu__item:hover:not(:disabled),
.ticket-menu__item:focus-visible,
.ticket-menu__item[aria-expanded='true'] {
  background: var(--color-surface-sunken);
}

.ticket-menu__item:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.ticket-menu__item:disabled {
  color: var(--color-ink-muted);
  cursor: progress;
}

/* The current assignee: a check at the end of its line (its state is `aria-checked`, the mark is decoration). */
.ticket-menu__item[aria-checked='true']::after {
  content: '✓';
  color: var(--color-ink-muted);
}

.ticket-menu__chevron {
  color: var(--color-ink-muted);
  font-size: var(--text-md);
  line-height: 1;
}

.ticket-menu__rule {
  margin-block: var(--space-1);
  border-top: 1px solid var(--color-line);
}

/* The submenu: a second layer beside the menu, its top beside its item. */
.ticket-menu__sub {
  position: absolute;
  display: grid;
  min-inline-size: 12rem;
  max-inline-size: 18rem;
  padding-block: var(--space-1);
  --color-surface: var(--color-surface-pop); /* what lies on this layer takes its surface too */
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.ticket-menu__sub--end {
  inset-inline-start: calc(100% - var(--space-1));
}

.ticket-menu__sub--start {
  inset-inline-end: calc(100% - var(--space-1));
}

.ticket-menu__note {
  max-inline-size: 16rem;
  padding: var(--space-1) var(--space-3);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

/* A finger needs the whole tap size. */
@media (pointer: coarse) {
  .ticket-menu__item {
    min-block-size: var(--tap);
  }
}

/* A phone has no room beside the menu: the destinations open inside it, under their item, a step in. */
@media (max-width: 47.99rem) {
  .ticket-menu__sub {
    position: static;
    min-inline-size: 0;
    max-inline-size: none;
    padding: 0 0 var(--space-1) var(--space-3);
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
}
</style>
