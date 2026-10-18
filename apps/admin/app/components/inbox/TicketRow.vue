<script setup lang="ts">
import { computed } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { formatDate, formatShortDate } from '../../utils/format';
import { ticketAssignee, ticketCompany } from '../../utils/ticket-people';
import { restoreDeadline } from '../../utils/triage';
import { UNKNOWN } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import DiscardStamp from '../tickets/DiscardStamp.vue';
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import SlaBadge from '../sla/SlaBadge.vue';

/**
 * One ticket in the inbox, one line of the planner: the tape leads (priority and waiting time), then the number (the link that opens the ticket, its hit area stretches over the row) with the subject, one
 * "Cliente" cell (the company, with the contact muted under it), the status seal with its name, and the assignee. Names come from the directory: an id the directory does not know reads as a dash, never as the
 * id. The SLA badge (ADR-0058 §4) follows the number, so the ellipsis of the subject never hides it; a row shows nothing for targets met or stopped. `hideCompany` leaves the company out on a page that is about one company, and the contact leads; `hideClient` leaves the whole cell out on a page about one customer. A discarded ticket wears the word of its stamp in the place of the seal and its restore deadline, one muted line, under the assignee.
 * Outside the inbox the rows come from every product of the viewer: `productName` adds a cell with the product, and `statusFallback: 'category'` names a status no directory knows (yet) by its
 * category, which means the same in every product, instead of a dash.
 */
const props = withDefaults(
  defineProps<{ item: TicketListItem; lookup: Lookup; now: number; selected: boolean; to: RouteLocationRaw; hideCompany?: boolean; hideClient?: boolean; productName?: string; statusFallback?: 'dash' | 'category' }>(),
  { hideCompany: false, hideClient: false, productName: undefined, statusFallback: 'dash' },
);
const { t, locale } = useI18n();

const status = computed(() => props.lookup.status(props.item.statusId));
const statusName = computed(() => status.value?.name ?? (props.statusFallback === 'category' ? categoryText.value : UNKNOWN));
const company = computed(() => ticketCompany(props.item, props.lookup));
const assigneeText = computed(() => ticketAssignee(props.item, props.lookup, t));
const showCompany = computed(() => company.value !== undefined && !props.hideCompany);
const restore = computed(() => (props.item.discard == null ? undefined : restoreDeadline(props.item.discard.discardedAt, props.now)));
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
</script>

<template>
  <tr
    class="row"
    role="row"
    :class="{ 'row--selected': selected }"
    :aria-selected="selected ? 'true' : 'false'"
    :data-ticket-id="item.id"
  >
    <td class="row__tape" role="cell">
      <PriorityTape
        :priority="item.priority"
        :last-message-at="item.lastMessageAt"
        :now="now"
      />
    </td>
    <td class="row__summary" role="cell">
      <NuxtLink
        class="row__number"
        data-part="number"
        :to="to"
      >{{ item.number }}</NuxtLink>
      <SlaBadge
        v-if="item.sla"
        class="row__sla"
        :sla="item.sla"
        :now="now"
      />
      <span
        v-if="item.subject"
        class="row__subject"
        data-part="subject"
      >{{ item.subject }}</span>
      <span
        class="row__excerpt"
        :class="{ 'row__excerpt--lead': !item.subject }"
        data-part="excerpt"
      >{{ item.excerpt }}</span>
    </td>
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
          :title="item.contact.displayName"
        >{{ item.contact.displayName }}</span>
      </div>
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
      <span data-part="assignee">{{ assigneeText }}</span>
    </td>
  </tr>
</template>

<style scoped>
.row {
  position: relative;
  height: var(--row-height);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.row:hover {
  background: var(--color-surface-sunken);
}

/* Selected is a wash and nothing else: the action ring below is the keyboard's alone, so the row in focus (j, k) and the open ticket are never the same thing. */
.row--selected,
.row--selected:hover {
  background: var(--color-selected);
}

.row > td {
  padding: var(--space-1) var(--space-3);
  vertical-align: middle;
  min-width: 0;
  font-size: var(--text-sm);
}

/* The tape fills its cell: the priority is a strip down the leading edge of the list, read before anything else. */
.row > td.row__tape {
  height: var(--row-height);
  padding: 0;
}

.row__tape :deep(.tape) {
  --tape-min: 100%;
  width: 100%;
  height: 100%;
  align-items: center;
}

/* The summary is one line: the number, then the subject, then the start of the message in what is left. Each part gives way with an ellipsis, the subject last. */
.row > td.row__summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__number {
  white-space: nowrap;
  font-family: var(--font-title);
  font-weight: 800;
  color: var(--color-ink);
  text-decoration: none;
}

/* The link covers the whole row, so the number is the one stop for the keyboard and the row is a big target for the pointer. */
.row__number::after {
  content: '';
  position: absolute;
  inset: 0;
}

.row__number:focus-visible {
  outline: none;
}

.row:has(.row__number:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.row__sla {
  margin-inline-start: var(--space-2);
  vertical-align: middle;
}

.row__subject {
  margin-inline-start: var(--space-2);
  font-weight: 700;
}

.row__excerpt {
  margin-inline-start: var(--space-2);
  color: var(--color-ink-muted);
}

.row__excerpt--lead {
  color: var(--color-ink);
}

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
.row__assignee {
  color: var(--color-ink-muted);
}
</style>
