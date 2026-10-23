<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import type { LayerMenuHandle } from '../../utils/context-menu';
import type { KanbanMoves } from '../../utils/kanban-moves';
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
 * Enter, Space or ArrowRight (and under a mouse that rests on it), keeps its own arrows, and ArrowLeft or Escape close it back onto its item. Beside the menu on a wide screen
 * (on the other side when there is no room), inside it on a phone.
 */
const props = withDefaults(defineProps<{ item: TicketListItem; to: RouteLocationRaw; moves?: KanbanMoves }>(), { moves: undefined });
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

const statusMenuId = useId();
const statusOpen = ref(false);
/** Which side of the menu the submenu opens on, and how far down, so it starts beside its item and stays inside the window. */
const statusSide = ref<'end' | 'start'>('end');
const statusTop = ref(0);
const statusItem = useTemplateRef<HTMLElement>('statusItem');
const statusMenu = useTemplateRef<HTMLElement>('statusMenu');

const targets = computed(() => props.moves?.targets(props.item));
const moving = computed(() => props.moves?.state.moving[props.item.id] !== undefined);
/** The words of a submenu with nothing to press, or none when it lists destinations. */
const statusNote = computed(() => {
  const moves = props.moves;
  if (moves === undefined) return undefined;
  const still = moves.still(props.item);
  if (still !== undefined) return t(`inbox.menu.still.${still}`);
  const found = targets.value;
  if (found === undefined) return moves.targetsFailed(props.item) ? t('inbox.kanban.move.failed') : t('inbox.kanban.move.loading');
  return found.length === 0 ? t('inbox.kanban.move.none') : undefined;
});

const statusItems = (): HTMLElement[] => (statusMenu.value === null ? [] : [...statusMenu.value.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')]);

/** Lays the submenu beside its item, on the side with room, inside the window; a phone keeps it in the flow of the menu (and the menu inside the window). */
function placeStatusMenu(): void {
  const element = statusMenu.value;
  const anchor = statusItem.value;
  if (element === null || anchor === null) return;
  statusSide.value = 'end';
  statusTop.value = anchor.offsetTop;
  const rect = element.getBoundingClientRect();
  if (rect.right > window.innerWidth) statusSide.value = 'start';
  if (rect.bottom > window.innerHeight) statusTop.value = Math.max(0, anchor.offsetTop - (rect.bottom - window.innerHeight) - 4);
}

/** Opens the submenu, reading the destinations if they are not read yet, and puts the focus on the first one when asked (a mouse resting on the item does not ask). */
async function openStatusMenu(focus = true): Promise<void> {
  if (props.moves === undefined) return;
  void props.moves.prepare([props.item]);
  statusOpen.value = true;
  await nextTick();
  placeStatusMenu();
  await menu.value?.fit();
  if (focus) statusItems()[0]?.focus();
}

function closeStatusMenu(focusItem = true): void {
  if (!statusOpen.value) return;
  statusOpen.value = false;
  if (focusItem) statusItem.value?.focus();
}

/** ArrowRight opens the submenu; Enter and Space press the item, which does the same. */
function onStatusItemKey(event: KeyboardEvent): void {
  if (event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.stopPropagation();
  void openStatusMenu();
}

/** The keys of the submenu are its own: the arrows go around its destinations, ArrowLeft and Escape close it back onto its item (the menu stays open). */
function onStatusMenuKey(event: KeyboardEvent): void {
  if (event.key === 'ArrowLeft' || event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeStatusMenu();
    return;
  }
  const all = statusItems();
  if (all.length === 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const at = all.indexOf(document.activeElement as HTMLElement);
  const target = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
  all[target]?.focus();
}

/** A mouse resting on another item of the menu closes the submenu, as one resting on «Cambiar estado» opens it. */
const onItemHover = (event: PointerEvent): void => {
  if (event.pointerType === 'mouse') closeStatusMenu(false);
};
const onStatusItemHover = (event: PointerEvent): void => {
  if (event.pointerType === 'mouse' && !statusOpen.value) void openStatusMenu(false);
};

function onOpenChange(open: boolean): void {
  if (!open) statusOpen.value = false;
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
          :aria-expanded="statusOpen ? 'true' : 'false'"
          :aria-controls="statusOpen ? statusMenuId : undefined"
          @click="statusOpen ? closeStatusMenu() : openStatusMenu()"
          @keydown="onStatusItemKey"
          @pointerenter="onStatusItemHover"
        >
          <span>{{ t('inbox.menu.changeStatus') }}</span>
          <span
            class="ticket-menu__chevron"
            aria-hidden="true"
          >›</span>
        </button>
        <div
          v-if="statusOpen"
          :id="statusMenuId"
          ref="statusMenu"
          class="ticket-menu__sub"
          :class="`ticket-menu__sub--${statusSide}`"
          :style="{ top: `${statusTop}px` }"
          role="menu"
          data-menu-nested
          data-part="status-menu"
          :aria-label="t('inbox.menu.changeStatusOf', { number: item.number })"
          @keydown="onStatusMenuKey"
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
