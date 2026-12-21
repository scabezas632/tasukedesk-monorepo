<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { contextMenuTriggers } from '../../utils/context-menu';
import type { MenuHandle } from '../../utils/context-menu';
import type { Lookup } from '../../utils/directory';
import type { KanbanMoves } from '../../utils/kanban-moves';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import { ticketCompany, ticketCompanyTagIds, ticketCustomer } from '../../utils/ticket-people';
import PriorityTape from '../tickets/PriorityTape.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import TicketAssignee from './TicketAssignee.vue';
import TicketCheckbox from './TicketCheckbox.vue';
import TicketContextMenu from './TicketContextMenu.vue';
import FirstTag from '../tags/FirstTag.vue';

/**
 * One ticket on the kanban board (ADR-0064 §6, ADR-0159 §4): the row's data without the status, which the column already says. The tape leads (priority and waiting time) with the number (the
 * link that opens the ticket, its hit area stretched over the card), then the subject in two lines at most, the company with the contact, and its tags in one line (`FirstTag`); the foot has the
 * SLA, who has it (their mark, or the «+» that takes a ticket nobody has: `TicketAssignee`) and the menu. The start of the message shows only in the place of a subject that is not there.
 * No e-mail or phone of the customer, ever (golden rule 7).
 * For the moves (ADR-0064 §4, §7): `moving` marks a card whose move waits for the API, its menu offers «Cambiar estado» with the board's `moves`, the `actions` slot holds what
 * else a screen adds to the foot, and the root carries the ticket and status ids; attributes
 * such as `draggable` and drag listeners fall through to the root. The link is not draggable itself, so a drag that starts on it drags the card.
 * The card carries the context menu of its ticket, as a row of the table does: its «⋯» button in the foot, and the same menu on a right click, a long press, Shift+F10 or the
 * ContextMenu key on the card. With the board's `assignments` the menu offers «Asignar a» too, and the assignee is a picker of the same people, except on a
 * ticket that takes no change (discarded, closed).
 * Where the board marks tickets for a bulk action (ADR-0084 §7, `checkable`) the head ends with the box of the ticket (`checked` as the selection says): a press asks for the mark
 * (`check`, with `range` for Shift+click), never opens the ticket and never starts the long press of its menu.
 */
const props = withDefaults(
  defineProps<{
    item: TicketListItem;
    lookup: Lookup;
    now: number;
    selected: boolean;
    to: RouteLocationRaw;
    moving?: boolean;
    moves?: KanbanMoves;
    assignments?: TicketAssignments;
    checkable?: boolean;
    checked?: boolean;
    /** The selection is locked while a bulk action applies: the box is disabled. */
    checkLocked?: boolean;
  }>(),
  { moving: false, moves: undefined, assignments: undefined, checkable: false, checked: false, checkLocked: false },
);
defineEmits<{ check: [range: boolean] }>();

const customer = computed(() => ticketCustomer(props.item));
const company = computed(() => ticketCompany(props.item, props.lookup));
/** «Constructora Andes · Jane Customer», whole, for whoever sees it cut. */
const clientText = computed(() => (company.value === undefined ? customer.value.displayName : `${company.value} · ${customer.value.displayName}`));
const assigneePicker = computed(() => (props.assignments?.still(props.item) === undefined ? props.assignments : undefined));

const ticketMenu = useTemplateRef<MenuHandle>('ticketMenu');
const triggers = contextMenuTriggers((point, back) => void ticketMenu.value?.openAt(point, back));
</script>

<template>
  <article
    class="card"
    :class="{ 'card--selected': selected, 'card--moving': moving }"
    :data-ticket-id="item.id"
    :data-status-id="item.statusId"
    :aria-busy="moving ? 'true' : undefined"
    @contextmenu="triggers.contextmenu"
    @keydown="triggers.keydown"
    @pointerdown="triggers.pointerdown"
    @pointermove="triggers.pointermove"
    @pointerup="triggers.pointerup"
    @pointercancel="triggers.pointercancel"
    @click.capture="triggers.click"
  >
    <div class="card__body">
      <p class="card__head">
        <PriorityTape
          class="card__tape"
          :priority="item.priority"
          :last-message-at="item.lastMessageAt"
          :now="now"
        />
        <NuxtLink
          class="card__number"
          data-part="number"
          draggable="false"
          :to="to"
        >{{ item.number }}</NuxtLink>
        <span
          v-if="checkable"
          class="card__check"
          @pointerdown.stop
        >
          <TicketCheckbox
            :number="item.number"
            :checked="checked"
            :disabled="checkLocked"
            @toggle="(range) => $emit('check', range)"
          />
        </span>
      </p>
      <p
        v-if="item.subject"
        class="card__subject"
        data-part="subject"
        :title="item.subject"
      >
        {{ item.subject }}
      </p>
      <p
        v-else
        class="card__subject card__subject--none"
        data-part="excerpt"
      >
        {{ item.excerpt }}
      </p>
      <p
        class="card__client"
        data-part="client"
        :title="clientText"
      >
        <template v-if="company !== undefined"><span data-part="company">{{ company }}</span> · </template><span data-part="contact">{{ customer.displayName }}</span>
      </p>
      <FirstTag
        class="card__tags"
        :tag-ids="item.tagIds"
        :company-tag-ids="ticketCompanyTagIds(item)"
        :lookup="lookup"
      />
      <div class="card__foot">
        <SlaBadge
          v-if="item.sla"
          class="card__sla"
          :sla="item.sla"
          :now="now"
          brief
        />
        <TicketAssignee
          class="card__assignee"
          :item="item"
          :lookup="lookup"
          :assignments="assigneePicker"
        />
        <div class="card__actions">
          <slot name="actions" />
          <TicketContextMenu
            ref="ticketMenu"
            :item="item"
            :to="to"
            :moves="moves"
            :assignments="assignments"
          />
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
.card {
  position: relative;
  -webkit-touch-callout: none; /* a long press opens the ticket's menu, not the callout of the link */
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.card:hover {
  border-color: var(--color-line-strong);
}

.card--selected {
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.card--moving {
  opacity: 0.6;
}

.card:has(.card__number:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.card__body {
  display: grid;
  gap: 0.1875rem;
  min-width: 0;
  padding: 0.625rem var(--space-3) 0.375rem;
  font-size: var(--text-sm);
}

.card__head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  margin-bottom: 0.1875rem;
}

.card__tape {
  --tape-min: 0;

  flex: none;
}

.card__number {
  flex: none;
  font-family: var(--font-title);
  font-weight: 800;
  white-space: nowrap;
  color: var(--color-ink);
  text-decoration: none;
}

/* The link covers the whole card, so the number is the one stop for the keyboard and the card a big target for the pointer. */
.card__number::after {
  content: '';
  position: absolute;
  inset: 0;
}

.card__number:focus-visible {
  outline: none;
}

.card__subject {
  display: -webkit-box;
  overflow: hidden;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.card__subject--none {
  font-weight: 400;
}

.card__client {
  overflow: hidden;
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-ink-muted);
}

.card__foot {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.card__sla {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
}

.card__sla :deep([data-part='sla-text']) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* The card has room for the mark alone; the name is its title and what assistive technology reads. */
.card__assignee {
  flex: none;
  margin-inline-start: auto;
}

.card__assignee :deep(.assignee__name) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

/* The box that marks the ticket stays above the link that covers the card: a press marks it, never opens it. */
.card__check {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex: none;
  margin-inline-start: auto;
}

/* The actions of the card («⋯» and what the board adds) stay above the link that covers the card. */
.card__actions {
  position: relative;
  z-index: 1;
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  margin-inline-end: calc(-1 * var(--space-1));
}

/* With a mouse the «⋯» is as tall as the mark beside it, so the foot is one line; a finger gets its full target. */
@media (min-width: 48rem) {
  .card__actions :deep(.btn) {
    min-block-size: 1.75rem;
    min-inline-size: 1.75rem;
  }
}

@media (max-width: 47.99rem) {
  .card__assignee :deep(.assignee__take),
  .card__assignee :deep(.picker__trigger) {
    min-block-size: var(--tap);
    min-inline-size: var(--tap);
    justify-content: center;
  }
}
</style>
