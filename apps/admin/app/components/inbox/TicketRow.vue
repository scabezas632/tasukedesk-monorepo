<script setup lang="ts">
import { computed } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { UNKNOWN, cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import DiscardStamp from '../tickets/DiscardStamp.vue';
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';

/**
 * One ticket in the inbox, one line of the planner: the tape leads (priority and waiting time), then the number (the link that opens the ticket, its hit area stretches over the row) with the subject, the contact,
 * the company, the status seal with its name, and the assignee. Names come from the directory: an id the directory does not know reads as a dash, never as the id. `hideCompany` leaves the company column out on a page that is about one company.
 */
const props = withDefaults(defineProps<{ item: TicketListItem; lookup: Lookup; now: number; selected: boolean; to: RouteLocationRaw; hideCompany?: boolean }>(), { hideCompany: false });
const { t } = useI18n();

const status = computed(() => props.lookup.status(props.item.statusId));
const statusName = computed(() => status.value?.name ?? '—');
const assignee = computed(() => props.lookup.agent(props.item.assigneeId));
const company = computed(() => (props.item.contact.companyId == null ? undefined : cellText(props.item.contact.companyId, props.lookup.companyName(props.item.contact.companyId))));
/** Nobody, somebody the directory cannot name, or somebody (marked when no longer active). */
const assigneeText = computed(() => {
  if (props.item.assigneeId == null) return t('inbox.row.unassigned');
  const found = assignee.value;
  if (found === undefined) return UNKNOWN;
  return found.active ? found.displayName : `${found.displayName} ${t('inbox.row.inactive')}`;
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
      <DiscardStamp
        v-if="item.discard"
        class="row__stamp"
        :reason="item.discard.reason"
        :discarded-at="item.discard.discardedAt"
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
    <td class="row__contact" role="cell">
      <span
        data-part="contact"
        :title="item.contact.displayName"
      >{{ item.contact.displayName }}</span>
    </td>
    <td
      v-if="!hideCompany"
      class="row__company"
      role="cell"
    >
      <span
        data-part="company"
        :title="company"
      >{{ company ?? '' }}</span>
    </td>
    <td class="row__seal" role="cell">
      <StatusSeal
        :category="item.statusCategory"
        :name="statusName"
        :title="categoryText"
      />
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

.row--selected,
.row--selected:hover {
  background: var(--color-selected);
  box-shadow: inset 0 0 0 2px var(--color-action);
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

.row__stamp {
  margin-inline-start: var(--space-2);
}

.row__assignee span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The company is triage data: it wraps instead of being cut, so a long name makes its row taller rather than unreadable. */
.row__contact span,
.row__company span {
  display: block;
  line-height: 1.25rem; /* a whole pixel count taller than the glyphs of the face: a wrapped name is never clipped by rounding */
  overflow-wrap: anywhere;
}

.row__company,
.row__assignee {
  color: var(--color-ink-muted);
}
</style>
