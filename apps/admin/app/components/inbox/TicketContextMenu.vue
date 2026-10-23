<script setup lang="ts">
import { useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import type { MenuHandle } from '../../utils/context-menu';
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
 */
const props = defineProps<{ item: TicketListItem; to: RouteLocationRaw }>();
const { t } = useI18n();
const menu = useTemplateRef<MenuHandle>('menu');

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
      >
        {{ t('inbox.menu.copyUrl') }}
      </button>
      <button
        type="button"
        class="ticket-menu__item"
        role="menuitem"
        data-part="menu-copy-number"
        @click="choose(copyNumber)"
      >
        {{ t('inbox.menu.copyNumber') }}
      </button>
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

.ticket-menu__item:hover,
.ticket-menu__item:focus-visible {
  background: var(--color-surface-sunken);
}

.ticket-menu__item:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.ticket-menu__rule {
  margin-block: var(--space-1);
  border-top: 1px solid var(--color-line);
}

/* A finger needs the whole tap size. */
@media (pointer: coarse) {
  .ticket-menu__item {
    min-block-size: var(--tap);
  }
}
</style>
