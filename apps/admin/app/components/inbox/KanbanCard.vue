<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { contextMenuTriggers } from '../../utils/context-menu';
import type { MenuHandle } from '../../utils/context-menu';
import type { Lookup } from '../../utils/directory';
import type { KanbanMoves } from '../../utils/kanban-moves';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import { ticketAssignee, ticketCompany, ticketCompanyTagIds, ticketCustomer } from '../../utils/ticket-people';
import { bandTone } from '../../utils/triage';
import PriorityTape from '../tickets/PriorityTape.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import AssigneePicker from './AssigneePicker.vue';
import TicketCheckbox from './TicketCheckbox.vue';
import TicketContextMenu from './TicketContextMenu.vue';
import ListItemTags from '../tags/ListItemTags.vue';

/**
 * One ticket on the kanban board (ADR-0064 §6): the row's data without the status, which the column already says. The tape leads (priority and waiting time), then the number (the
 * link that opens the ticket, its hit area stretched over the card) with the SLA badge, the subject and the start of the message, the company with the contact, and the assignee.
 * No e-mail or phone of the customer, ever (golden rule 7).
 * For the moves (ADR-0064 §4, §7): `moving` marks a card whose move waits for the API, its menu offers «Cambiar estado» with the board's `moves`, the `actions` slot holds what
 * else a screen adds to the foot, and the root carries the ticket and status ids; attributes
 * such as `draggable` and drag listeners fall through to the root. The link is not draggable itself, so a drag that starts on it drags the card.
 * The card carries the context menu of its ticket, as a row of the table does: its «⋯» button in the foot, and the same menu on a right click, a long press, Shift+F10 or the
 * ContextMenu key on the card. With the board's `assignments` the menu offers «Asignar a» too, and the assignee is a picker of the same people (`AssigneePicker`), except on a
 * ticket that takes no change (discarded, closed).
 * Where the board marks tickets for a bulk action (ADR-0084 §7, `checkable`) the head starts with the box of the ticket (`checked` as the selection says): a press asks for the mark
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
const { t } = useI18n();

const customer = computed(() => ticketCustomer(props.item));
const company = computed(() => ticketCompany(props.item, props.lookup));
const assigneeText = computed(() => ticketAssignee(props.item, props.lookup, t));
const tone = computed(() => bandTone(props.item.priority));
const assigneePicker = computed(() => (props.assignments?.still(props.item) === undefined ? props.assignments : undefined));

const ticketMenu = useTemplateRef<MenuHandle>('ticketMenu');
const triggers = contextMenuTriggers((point, back) => void ticketMenu.value?.openAt(point, back));
</script>

<template>
  <article
    class="card"
    :class="[`card--${tone}`, { 'card--selected': selected, 'card--moving': moving }]"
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
        <SlaBadge
          v-if="item.sla"
          class="card__sla"
          :sla="item.sla"
          :now="now"
        />
      </p>
      <p class="card__summary">
        <span
          v-if="item.subject"
          class="card__subject"
          data-part="subject"
        >{{ item.subject }}</span>
        <span
          class="card__excerpt"
          :class="{ 'card__excerpt--lead': !item.subject }"
          data-part="excerpt"
        >{{ item.excerpt }}</span>
      </p>
      <p class="card__client">
        <span
          v-if="company !== undefined"
          class="card__company"
          data-part="company"
          :title="company"
        >{{ company }}</span>
        <span
          class="card__contact"
          :class="{ 'card__contact--muted': company !== undefined }"
          data-part="contact"
          :title="customer.displayName"
        >{{ customer.displayName }}</span>
      </p>
      <ListItemTags
        :tag-ids="item.tagIds"
        :company-tag-ids="ticketCompanyTagIds(item)"
        :lookup="lookup"
      />
      <div class="card__foot">
        <AssigneePicker
          v-if="assigneePicker !== undefined"
          class="card__assignee card__assignee--picker"
          :item="item"
          :assignments="assigneePicker"
          :text="assigneeText"
        />
        <span
          v-else
          class="card__assignee"
          data-part="assignee"
        >{{ assigneeText }}</span>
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
/* A card is narrow, so the tape rides in the head at its own size and the priority colour runs down the leading edge. */
.card {
  position: relative;
  -webkit-touch-callout: none; /* a long press opens the ticket's menu, not the callout of the link */
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-inline-start: 4px solid var(--card-tone, var(--color-line));
  border-radius: var(--radius-md);
  overflow: hidden;
}

.card--urgent {
  --card-tone: var(--triage-urgent);
}

.card--high {
  --card-tone: var(--triage-high);
}

.card--normal {
  --card-tone: var(--triage-normal);
}

.card--low {
  --card-tone: var(--triage-low);
}

.card:hover {
  background: var(--color-surface-sunken);
}

.card--selected,
.card--selected:hover {
  background: var(--color-selected);
}

.card--moving {
  opacity: 0.6;
}

.card:has(.card__number:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.card__tape {
  --tape-min: 0;
}

.card__body {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
}

.card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.card__number {
  font-family: var(--font-title);
  font-weight: 800;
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

/* Two lines at most: the subject, then the start of the message in what is left. */
.card__summary {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.card__subject {
  font-weight: 700;
  margin-inline-end: var(--space-2);
}

.card__excerpt {
  color: var(--color-ink-muted);
}

.card__excerpt--lead {
  color: var(--color-ink);
}

.card__client {
  display: flex;
  align-items: baseline;
  min-width: 0;
}

.card__company {
  flex: 0 1 auto;
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__contact {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__contact--muted {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card__contact--muted::before {
  content: '\00a0·\00a0';
}

.card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card__assignee {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The picker's button keeps its focus ring inside the card, which clips what overflows. */
.card__assignee--picker {
  overflow: visible;
  margin-inline-start: var(--space-1);
}

/* The box that marks the ticket stays above the link that covers the card: a press marks it, never opens it. */
.card__check {
  position: relative;
  z-index: 1;
  display: inline-flex;
}

/* The actions of the card («⋯» and what the board adds) stay above the link that covers the card. */
.card__actions {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-inline-start: auto;
}
</style>
