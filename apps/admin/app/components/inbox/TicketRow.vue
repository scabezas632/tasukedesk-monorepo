<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { contextMenuTriggers } from '../../utils/context-menu';
import type { MenuHandle } from '../../utils/context-menu';
import { formatDate, formatShortDate } from '../../utils/format';
import { ticketAssignee, ticketCompany, ticketCompanyTagIds, ticketCustomer } from '../../utils/ticket-people';
import { restoreDeadline } from '../../utils/triage';
import { UNKNOWN } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { KanbanMoves } from '../../utils/kanban-moves';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import DiscardStamp from '../tickets/DiscardStamp.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import QueueRow from '../queue/QueueRow.vue';
import AssigneePicker from './AssigneePicker.vue';
import StatusPicker from './StatusPicker.vue';
import TicketCheckbox from './TicketCheckbox.vue';
import TicketContextMenu from './TicketContextMenu.vue';
import ListItemTags from '../tags/ListItemTags.vue';
import UiIcon from '../ui/UiIcon.vue';
import { SOURCE_ICONS } from '../../utils/ticket-source';
import type { CustomField } from '@tasuke/sdk';
import { fileCountText } from '../../utils/file-custom-field';
import { columnText } from '../../utils/inbox-custom-fields';

/**
 * One ticket in the inbox, one line of the planner (its tags and its company's under the client, ADR-0091 §4), on the shell of a queue row (`QueueRow`): the tape leads (priority and waiting time), then the number (the link that opens the ticket, its hit area stretches over the row) with the subject, one
 * "Cliente" cell (the company, with the contact muted under it), the status seal with its name, and the assignee. Names come from the directory: an id the directory does not know reads as a dash, never as the
 * id. The SLA badge (ADR-0058 §4) follows the number, so the ellipsis of the subject never hides it; a row shows nothing for targets met or stopped. `hideCompany` leaves the company out on a page that is about one company, and the contact leads; `hideClient` leaves the whole cell out on a page about one customer. A discarded ticket wears the word of its stamp in the place of the seal and its restore deadline, one muted line, under the assignee.
 * Outside the inbox the rows come from every product of the viewer: `productName` adds a cell with the product, and `statusFallback: 'category'` names a status no directory knows (yet) by its
 * category, which means the same in every product, instead of a dash.
 * In the inbox a row carries the context menu of its ticket (`menu`): its «⋯» button in a last cell, and the same menu at the pointer on a right click (instead of the browser's), at
 * the finger on a long press, and under the button with Shift+F10 or the ContextMenu key while the row has the focus. With the table's `moves` it changes the status as well, and with
 * its `assignments` the assignee. There the seal and the assignee are pickers too (`StatusPicker`, `AssigneePicker`: the same choices as the menu, right in their cell), except on a
 * ticket that takes no change (discarded, closed), where they stay text.
 * Where the list marks tickets for a bulk action (ADR-0084 §7, `checkable`) the row leads with the box of its ticket (`TicketCheckbox`, `checked` as the selection says): a press asks
 * for the mark (`check`, with `range` for Shift+click) and never opens the ticket.
 */
const props = withDefaults(
  defineProps<{
    item: TicketListItem;
    lookup: Lookup;
    now: number;
    selected: boolean;
    to: RouteLocationRaw;
    hideCompany?: boolean;
    hideClient?: boolean;
    productName?: string;
    statusFallback?: 'dash' | 'category';
    menu?: boolean;
    moves?: KanbanMoves;
    assignments?: TicketAssignments;
    checkable?: boolean;
    checked?: boolean;
    /** The selection is locked while a bulk action applies: the box is disabled. */
    checkLocked?: boolean;
    /** ADR-0118 §10: the custom fields shown as columns, a cell each with the ticket's value. */
    fieldColumns?: readonly CustomField[];
  }>(),
  { fieldColumns: () => [], hideCompany: false, hideClient: false, productName: undefined, statusFallback: 'dash', menu: false, moves: undefined, assignments: undefined, checkable: false, checked: false, checkLocked: false },
);
defineEmits<{ check: [range: boolean] }>();
const { t, locale } = useI18n();

const status = computed(() => props.lookup.status(props.item.statusId));
const statusName = computed(() => status.value?.name ?? (props.statusFallback === 'category' ? categoryText.value : UNKNOWN));
const customer = computed(() => ticketCustomer(props.item));
const company = computed(() => ticketCompany(props.item, props.lookup));
const assigneeText = computed(() => ticketAssignee(props.item, props.lookup, t));
/** `hideCompany` is for the page of the company of the ticket's contact, which is not the one of the customer an internal request is about (ADR-0147). */
const showCompany = computed(() => company.value !== undefined && (!props.hideCompany || props.item.originCustomer !== undefined));
/** A ticket moved to another product (`MOVED`, ADR-0095 section 3) is never restored: it has no deadline to show. */
const restore = computed(() => (props.item.discard == null || props.item.discard.reason === 'MOVED' ? undefined : restoreDeadline(props.item.discard.discardedAt, props.now)));
/** The short words beside the stamp ("hasta 8 nov"), and the whole sentence they stand for, which is their title. */
const deadlineText = computed(() => {
  const window = restore.value;
  if (window?.deadline === undefined) return undefined;
  return window.expired ? t('tickets.discard.expiredShort') : t('tickets.discard.until', { date: formatShortDate(window.deadline, locale.value) });
});
const deadlineTitle = computed(() => {
  const window = restore.value;
  if (window?.deadline === undefined) return undefined;
  return t(window.expired ? 'tickets.discard.expired' : 'tickets.discard.restoreBy', { date: formatDate(window.deadline, locale.value) });
});
const categoryText = computed(() => t(`tickets.category.${props.item.statusCategory}`));
const fieldCells = computed(() => {
  const words = { yes: t('tickets.customFields.yes'), no: t('tickets.customFields.no'), files: (count: number) => fileCountText(count, t) };
  return props.fieldColumns.map((field) => ({ id: field.id, text: columnText(props.item, field, words) }));
});
/** Where the ticket came from, compact: an icon closing the client line, after the contact (which gives way first), named for assistive technology and in its tooltip. */
const sourceText = computed(() => t('inbox.row.source', { source: t(`tickets.source.${props.item.source}`) }));
/** The pickers of the cells: in the inbox (`menu`), with the table's moves and assignments, for a ticket that can still change. */
const statusPicker = computed(() => (props.menu && props.moves?.still(props.item) === undefined ? props.moves : undefined));
const assigneePicker = computed(() => (props.menu && props.assignments?.still(props.item) === undefined ? props.assignments : undefined));

const ticketMenu = useTemplateRef<MenuHandle>('ticketMenu');
const triggers = contextMenuTriggers((point, back) => void ticketMenu.value?.openAt(point, back));
/** The listeners of a row with a menu (the tap that ends a long press is swallowed on the capture phase, before the link); a row without one leaves every event to the browser. */
const rowListeners = computed(() =>
  props.menu
    ? {
        contextmenu: triggers.contextmenu,
        keydown: triggers.keydown,
        pointerdown: triggers.pointerdown,
        pointermove: triggers.pointermove,
        pointerup: triggers.pointerup,
        pointercancel: triggers.pointercancel,
        clickCapture: triggers.click,
      }
    : {},
);
</script>

<template>
  <QueueRow
    :data-ticket-id="item.id"
    :number="item.number"
    :to="to"
    :now="now"
    :selected="selected"
    :priority="item.priority"
    :waiting-since="item.lastMessageAt"
    :sla="item.sla"
    :subject="item.subject"
    :excerpt="item.excerpt"
    :class="{ 'row--menu': menu }"
    v-on="rowListeners"
  >
    <template
      v-if="checkable"
      #lead
    >
      <td
        class="row__check"
        role="cell"
      >
        <TicketCheckbox
          :number="item.number"
          :checked="checked"
          :disabled="checkLocked"
          @toggle="(range) => $emit('check', range)"
        />
      </td>
    </template>
    <td
      v-if="!hideClient"
      class="row__client"
      role="cell"
    >
      <div class="row__client-line">
        <span
          v-if="showCompany"
          class="row__company"
          data-part="company"
          :title="company"
        >{{ company }}</span>
        <span
          class="row__contact"
          :class="{ 'row__contact--muted': showCompany }"
          data-part="contact"
          :title="customer.displayName"
        >{{ customer.displayName }}</span>
        <span
          class="row__source"
          data-part="source"
          :title="sourceText"
        ><UiIcon
          :name="SOURCE_ICONS[item.source]"
          :label="sourceText"
          :size="14"
        /></span>
      </div>
      <ListItemTags
        :tag-ids="item.tagIds"
        :company-tag-ids="ticketCompanyTagIds(item)"
        :lookup="lookup"
      />
    </td>
    <td
      v-for="cell in fieldCells"
      :key="cell.id"
      class="row__field"
      role="cell"
    >
      <span
        data-part="field-value"
        :title="cell.text || undefined"
      >{{ cell.text }}</span>
    </td>
    <td class="row__seal" role="cell">
      <DiscardStamp
        v-if="item.discard"
        class="row__stamp"
        compact
        :reason="item.discard.reason"
        :discarded-at="item.discard.discardedAt"
        :now="now"
      />
      <time
        v-if="deadlineText !== undefined && restore?.deadline !== undefined"
        class="row__deadline"
        data-part="deadline"
        :datetime="restore.deadline"
        :title="deadlineTitle"
      >{{ deadlineText }}</time>
      <span
        v-if="item.discard"
        class="sr-only"
        data-part="status"
      >{{ statusName }}</span>
      <StatusPicker
        v-else-if="statusPicker !== undefined"
        :item="item"
        :moves="statusPicker"
        :status-name="statusName"
      >
        <StatusSeal
          :category="item.statusCategory"
          :name="statusName"
          :title="categoryText"
        />
      </StatusPicker>
      <StatusSeal
        v-else
        :category="item.statusCategory"
        :name="statusName"
        :title="categoryText"
      />
    </td>
    <td
      v-if="productName !== undefined"
      class="row__product"
      role="cell"
    >
      <span
        data-part="product"
        :title="productName"
      >{{ productName }}</span>
    </td>
    <td class="row__assignee" role="cell">
      <AssigneePicker
        v-if="assigneePicker !== undefined"
        :item="item"
        :assignments="assigneePicker"
        :text="assigneeText"
      />
      <span
        v-else
        data-part="assignee"
      >{{ assigneeText }}</span>
    </td>
    <td
      v-if="menu"
      class="row__menu"
      role="cell"
    >
      <TicketContextMenu
        ref="ticketMenu"
        :item="item"
        :to="to"
        :moves="moves"
        :assignments="assignments"
      />
    </td>
  </QueueRow>
</template>

<style scoped>
.row__seal {
  white-space: nowrap;
}

/* A discarded ticket: the stamp, the word alone, takes the place of the seal. */
.row__stamp {
  display: inline-flex;
  vertical-align: middle;
}

/* The client is one line: the company, then the contact after a separator. The contact is the part that gives way (an ellipsis, down to nothing); the company never clips, and wraps only when it alone is wider than the cell. */
.row__client-line {
  display: flex;
  align-items: baseline;
  min-width: 0;
  line-height: 1.25rem; /* a whole pixel count taller than the glyphs of the face: a wrapped name is never clipped by rounding */
}

.row__source {
  flex: none;
  align-self: center;
  display: inline-flex;
  margin-inline-start: var(--space-1);
  color: var(--color-ink-muted);
}

.row__company {
  flex: 0 1 auto;
  min-width: min-content;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.row__contact {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__contact--muted {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.row__contact--muted::before {
  content: '\00a0·\00a0';
}

.row__product span,
.row__field span,
.row__assignee span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The deadline of a discarded ticket: a few quiet words beside the stamp. */
.row__deadline {
  margin-inline-start: var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.row__product,
.row__field,
.row__assignee {
  color: var(--color-ink-muted);
}

/* The box that marks the ticket stays above the link that covers the row, so a press on it marks the ticket and does not open it. */
.row > td.row__check {
  position: relative;
  z-index: 1;
  padding-inline: var(--space-3) 0;
}

/* The «⋯» stays above the link that covers the row, so a press on it opens the menu, not the ticket. */
.row > td.row__menu {
  position: relative;
  z-index: 1;
  padding-inline: 0 var(--space-1);
  text-align: end;
}

/* A long press opens the ticket's menu: the browser's own (the callout of a link, the selection of its words) stays out of the way. */
.row--menu {
  -webkit-touch-callout: none;
}
</style>
