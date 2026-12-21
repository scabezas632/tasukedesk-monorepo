<script setup lang="ts">
import { computed, useTemplateRef } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { contextMenuTriggers } from '../../utils/context-menu';
import type { MenuHandle } from '../../utils/context-menu';
import { formatDate, formatDateTime, formatShortDate } from '../../utils/format';
import { ticketCompany, ticketCompanyTagIds, ticketCustomer } from '../../utils/ticket-people';
import { restoreDeadline, waitSince } from '../../utils/triage';
import { UNKNOWN } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { KanbanMoves } from '../../utils/kanban-moves';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import DiscardStamp from '../tickets/DiscardStamp.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import QueueRow from '../queue/QueueRow.vue';
import StatusPicker from './StatusPicker.vue';
import TicketAssignee from './TicketAssignee.vue';
import TicketCheckbox from './TicketCheckbox.vue';
import TicketContextMenu from './TicketContextMenu.vue';
import FirstTag from '../tags/FirstTag.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import UiIcon from '../ui/UiIcon.vue';
import { SOURCE_ICONS } from '../../utils/ticket-source';
import type { CustomField } from '@tasuke/sdk';
import { fileCountText } from '../../utils/file-custom-field';
import { columnText } from '../../utils/inbox-custom-fields';

/**
 * One ticket in the inbox, on the shell of a queue row (`QueueRow`), each fact in its own column (ADR-0159 §3): the tape with the priority code; the ticket, the subject on the first line
 * and under it the number (the link that opens the ticket, its hit area stretches over the row), the channel, the company with the contact, and its tags (`FirstTag`, ADR-0091 §4); the SLA
 * badge (ADR-0058 §4) with the clock it is about, nothing for targets met or stopped; the status seal with its name; who has it, or «Asignarme» (`TicketAssignee`); and how long ago the
 * last message was, with how many there are. The start of the message shows only in the place of a subject that is not there. Names come from the directory: an id it does not know reads
 * as a dash, never as the id. `hideCompany` leaves the company out on a page that is about one company; `hideClient` leaves both out on a page about one customer; `hideSla` leaves the
 * column of the clocks out of a list where none runs. A discarded ticket wears the word of its stamp in the place of the seal, with its restore deadline.
 * The cells keep every fact at any width; what gives way beside an open ticket and on a phone is the table's to say (`InboxTable`).
 * Outside the inbox the rows come from every product of the viewer: `productName` adds a cell with the product, and `statusFallback: 'category'` names a status no directory knows (yet) by its
 * category, which means the same in every product, instead of a dash.
 * In the inbox a row carries the context menu of its ticket (`menu`): its «⋯» button in a last cell, and the same menu at the pointer on a right click (instead of the browser's), at
 * the finger on a long press, and under the button with Shift+F10 or the ContextMenu key while the row has the focus. With the table's `moves` it changes the status as well, and with
 * its `assignments` the assignee. There the seal and the assignee are pickers too (`StatusPicker`, `TicketAssignee`: the same choices as the menu, right in their cell), except on a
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
    hideSla?: boolean;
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
  { fieldColumns: () => [], hideCompany: false, hideClient: false, hideSla: false, productName: undefined, statusFallback: 'dash', menu: false, moves: undefined, assignments: undefined, checkable: false, checked: false, checkLocked: false },
);
defineEmits<{ check: [range: boolean] }>();
const { t, locale } = useI18n();

const status = computed(() => props.lookup.status(props.item.statusId));
const statusName = computed(() => status.value?.name ?? (props.statusFallback === 'category' ? categoryText.value : UNKNOWN));
const customer = computed(() => ticketCustomer(props.item));
const company = computed(() => ticketCompany(props.item, props.lookup));
/** `hideCompany` is for the page of the company of the ticket's contact, which is not the one of the customer an internal request is about (ADR-0147). */
const showCompany = computed(() => company.value !== undefined && (!props.hideCompany || props.item.originCustomer !== undefined));
/** «Constructora Andes · Jane Customer», whole, for whoever sees it cut. */
const clientText = computed(() => (showCompany.value ? `${company.value} · ${customer.value.displayName}` : customer.value.displayName));
/** How long ago the last message was, in the largest unit that fits: it is what the ticket has waited since. */
const lastMessage = computed(() => {
  const wait = waitSince(props.item.lastMessageAt, props.now);
  return wait.unit === 'minute' && wait.count === 0 ? t('inbox.row.ago.now') : t(`inbox.row.ago.${wait.unit}`, { n: wait.count });
});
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
/** Where the ticket came from, compact: an icon after the number, named for assistive technology and in its tooltip. */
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
    class="row--ticket"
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
    <template #summary>
      <div class="ticket">
        <span
          v-if="item.subject"
          class="ticket__subject"
          data-part="subject"
          :title="item.subject"
        >{{ item.subject }}</span>
        <span
          v-else
          class="ticket__subject ticket__subject--none"
          data-part="excerpt"
        >{{ item.excerpt }}</span>
        <span class="ticket__line">
          <NuxtLink
            class="row__number"
            data-part="number"
            :to="to"
          >{{ item.number }}</NuxtLink>
          <span class="ticket__about">
            <span
              class="ticket__source"
              data-part="source"
              :title="sourceText"
            ><UiIcon
              :name="SOURCE_ICONS[item.source]"
              :label="sourceText"
              :size="14"
            /></span>
            <span
              v-if="!hideClient"
              class="ticket__client"
              data-part="client"
              :title="clientText"
            ><template v-if="showCompany"><span data-part="company">{{ company }}</span> · </template><span data-part="contact">{{ customer.displayName }}</span></span>
            <FirstTag
              class="ticket__tags"
              :tag-ids="item.tagIds"
              :company-tag-ids="ticketCompanyTagIds(item)"
              :lookup="lookup"
            />
          </span>
        </span>
      </div>
    </template>
    <td
      v-if="!hideSla"
      class="row__clock"
      role="cell"
    >
      <SlaBadge
        :sla="item.sla"
        :now="now"
        brief
        with-clock
      />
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
      <TicketAssignee
        :item="item"
        :lookup="lookup"
        :assignments="assigneePicker"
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
    <td class="row__last" role="cell">
      <time
        data-part="last-message"
        :datetime="item.lastMessageAt"
        :title="formatDateTime(item.lastMessageAt, locale)"
      >{{ lastMessage }}</time>
      <span
        class="row__count"
        data-part="message-count"
      >{{ t('inbox.row.messages', { n: item.messageCount }, item.messageCount) }}</span>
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
/* The tape is a strip in its column, as wide in every row, with the priority alone: how long the ticket has waited is in «Último mensaje». */
.row--ticket :deep(.row__tape .tape) {
  --tape-min: 0;
  width: 3.5rem;
  height: auto;
  vertical-align: middle;
}

.row--ticket :deep(.tape__wait) {
  display: none;
}

/* The ticket in two lines: the subject always starts the first one, so a column of subjects is read straight down; everything that says whose it is goes under it. */
.ticket__subject {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-base);
  font-weight: 700;
  line-height: 1.375rem;
}

.ticket__subject--none {
  font-weight: 500;
}

.ticket__line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--text-xs);
  line-height: 1.25rem;
  color: var(--color-ink-muted);
}

.ticket__line .row__number {
  flex: none;
}

.ticket__about {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.ticket__source {
  display: inline-flex;
  flex: none;
}

/* The client gives way first, with an ellipsis, then the tag; its whole words are its title. */
.ticket__client {
  flex: 0 4 auto;
  min-width: 4.5rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ticket__tags {
  flex: 0 1 auto;
}

.row__seal {
  white-space: nowrap;
}

/* Level with the mark of the assignee. */
.row__seal :deep(.seal) {
  --seal-diameter: 1.625rem;
  max-width: 100%;
}

/* A discarded ticket: the stamp, the word alone, takes the place of the seal. */
.row__stamp {
  display: inline-flex;
  vertical-align: middle;
}

/* The deadline of a discarded ticket: a few quiet words beside the stamp. */
.row__deadline {
  margin-inline-start: var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.row__product span,
.row__field span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__product,
.row__field {
  color: var(--color-ink-muted);
}

.row__last time,
.row__count {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--text-xs);
  line-height: 1.25rem;
  white-space: nowrap;
}

.row__count {
  color: var(--color-ink-muted);
}

/* The box and the «⋯» stay above the link that covers the row, so a press on them does not open the ticket. */
.row > td.row__check,
.row > td.row__menu {
  position: relative;
  z-index: 1;
}

/* A long press opens the ticket's menu: the browser's own (the callout of a link, the selection of its words) stays out of the way. */
.row--menu {
  -webkit-touch-callout: none;
}
</style>
