<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { contextMenuTriggers } from '../../utils/context-menu';
import type { MenuHandle } from '../../utils/context-menu';
import type { Lookup } from '../../utils/directory';
import type { KanbanMoves } from '../../utils/kanban-moves';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import { ticketCompany, ticketCompanyTagIds, ticketCustomer, ticketTitle } from '../../utils/ticket-people';
import QueueCard from '../queue/QueueCard.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import TicketAssignee from './TicketAssignee.vue';
import TicketCheckbox from './TicketCheckbox.vue';
import TicketContextMenu from './TicketContextMenu.vue';
import FirstTag from '../tags/FirstTag.vue';

/**
 * One ticket on the kanban board (ADR-0064 §6, ADR-0159 §4), on the card of a queue (`QueueCard`): the row's data without the status, which the column already says. The tape leads (priority and waiting time) with the number (the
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
const { t } = useI18n();

const customer = computed(() => ticketCustomer(props.item, t));
const company = computed(() => ticketCompany(props.item, props.lookup));
/** «Constructora Andes · Jane Customer», whole, for whoever sees it cut. */
const clientText = computed(() => (company.value === undefined ? customer.value.displayName : `${company.value} · ${customer.value.displayName}`));
const assigneePicker = computed(() => (props.assignments?.still(props.item) === undefined ? props.assignments : undefined));

const ticketMenu = useTemplateRef<MenuHandle>('ticketMenu');
const triggers = contextMenuTriggers((point, back) => void ticketMenu.value?.openAt(point, back));
</script>

<template>
  <QueueCard
    class="ticket-card"
    :data-ticket-id="item.id"
    :data-status-id="item.statusId"
    :number="item.number"
    :to="to"
    :now="now"
    :priority="item.priority"
    :waiting-since="item.lastMessageAt"
    :subject="item.subject"
    :excerpt="ticketTitle(item, t)"
    :selected="selected"
    :moving="moving"
    @contextmenu="triggers.contextmenu"
    @keydown="triggers.keydown"
    @pointerdown="triggers.pointerdown"
    @pointermove="triggers.pointermove"
    @pointerup="triggers.pointerup"
    @pointercancel="triggers.pointercancel"
    @click.capture="triggers.click"
  >
    <template
      v-if="checkable"
      #head
    >
      <span
        class="ticket-card__check"
        @pointerdown.stop
      >
        <TicketCheckbox
          :number="item.number"
          :checked="checked"
          :disabled="checkLocked"
          @toggle="(range) => $emit('check', range)"
        />
      </span>
    </template>
    <p
      class="card__line"
      data-part="client"
      :title="clientText"
    >
      <template v-if="company !== undefined"><span data-part="company">{{ company }}</span> · </template><span data-part="contact">{{ customer.displayName }}</span>
    </p>
    <FirstTag
      :tag-ids="item.tagIds"
      :company-tag-ids="ticketCompanyTagIds(item)"
      :lookup="lookup"
    />
    <template #foot>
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
    </template>
    <template #actions>
      <slot name="actions" />
      <TicketContextMenu
        ref="ticketMenu"
        :item="item"
        :to="to"
        :moves="moves"
        :assignments="assignments"
      />
    </template>
  </QueueCard>
</template>

<style scoped>
.ticket-card {
  -webkit-touch-callout: none; /* a long press opens the ticket's menu, not the callout of the link */
}

/* The box that marks the ticket stays above the link that covers the card: a press marks it, never opens it. */
.ticket-card__check {
  position: relative;
  z-index: 1;
  display: inline-flex;
  flex: none;
  margin-inline-start: auto;
}
</style>
