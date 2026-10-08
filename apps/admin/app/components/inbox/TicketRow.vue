<script setup lang="ts">
import { computed } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { UNKNOWN, cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import DiscardStamp from '../tickets/DiscardStamp.vue';
import TriageBand from '../tickets/TriageBand.vue';

/**
 * One ticket in the inbox. The band leads (priority and waiting time); the number is the link that opens the ticket and its hit area stretches over the row. Names come from the
 * directory: an id the directory does not know reads as a dash, never as the id. `hideCompany` leaves the company out of the contact cell on a page that is about one company.
 */
const props = withDefaults(defineProps<{ item: TicketListItem; lookup: Lookup; now: number; selected: boolean; to: RouteLocationRaw; hideCompany?: boolean }>(), { hideCompany: false });
const { t } = useI18n();

const status = computed(() => props.lookup.status(props.item.statusId));
const assignee = computed(() => props.lookup.agent(props.item.assigneeId));
const company = computed(() => (props.item.contact.companyId == null ? undefined : cellText(props.item.contact.companyId, props.lookup.companyName(props.item.contact.companyId))));
const topic = computed(() => cellText(props.item.topicId, props.lookup.topicName(props.item.topicId), t('inbox.row.noTopic')));
/** Nobody, somebody the directory cannot name, or somebody (marked when no longer active). */
const assigneeText = computed(() => {
  if (props.item.assigneeId == null) return t('inbox.row.unassigned');
  const found = assignee.value;
  if (found === undefined) return UNKNOWN;
  return found.active ? found.displayName : `${found.displayName} ${t('inbox.row.inactive')}`;
});
const categoryText = computed(() => t(`tickets.category.${props.item.statusCategory}`));
const contact = computed(() => (company.value === undefined || props.hideCompany ? props.item.contact.displayName : `${props.item.contact.displayName} · ${company.value}`));
</script>

<template>
  <tr
    class="row"
    role="row"
    :class="{ 'row--selected': selected }"
    :aria-selected="selected ? 'true' : 'false'"
    :data-ticket-id="item.id"
  >
    <td class="row__band" role="cell">
      <TriageBand
        :priority="item.priority"
        :last-message-at="item.lastMessageAt"
        :now="now"
      />
    </td>
    <td class="row__ticket" role="cell">
      <NuxtLink
        class="row__number"
        data-part="number"
        :to="to"
      >{{ item.number }}</NuxtLink>
      <span
        class="row__status"
        data-part="status"
      >{{ status?.name ?? '—' }}</span>
      <span
        v-if="status?.name !== categoryText"
        class="row__category"
        data-part="category"
      >{{ categoryText }}</span>
    </td>
    <td class="row__summary" role="cell">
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
      <DiscardStamp
        v-if="item.discard"
        class="row__stamp"
        :reason="item.discard.reason"
        :discarded-at="item.discard.discardedAt"
        :now="now"
      />
    </td>
    <td class="row__people" role="cell">
      <span
        class="row__contact"
        data-part="contact"
        :title="contact"
      >{{ contact }}</span>
      <span
        class="row__topic"
        data-part="topic"
      >{{ topic }}</span>
    </td>
    <td class="row__assignee" role="cell">
      <span data-part="assignee">{{ assigneeText }}</span>
    </td>
  </tr>
</template>

<style scoped>
.row {
  position: relative;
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
  padding: var(--space-2) var(--space-3);
  vertical-align: top;
  min-width: 0;
}

.row > td.row__band {
  padding: 0;
  width: var(--band-width);
}

.row__ticket,
.row__people,
.row__summary {
  display: table-cell;
}

.row__number {
  display: block;
  white-space: nowrap;
  font-weight: 700;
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

.row__status {
  display: block;
  font-size: var(--text-sm);
}

.row__category {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.row__subject {
  display: block;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__excerpt {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  line-clamp: 1;
  overflow: hidden;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.row__excerpt--lead {
  -webkit-line-clamp: 2;
  line-clamp: 2;
  font-size: var(--text-base);
  color: var(--color-ink);
}

.row__stamp {
  margin-top: var(--space-1);
}

.row__people {
  font-size: var(--text-sm);
}

.row__contact,
.row__topic {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* In the table the company is triage data: it wraps instead of being cut, and the subject is the column that gives way. (On a phone the three lines of a ticket stay three.) */
@media (min-width: 48rem) {
  .row__contact {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}

.row__topic {
  display: block;
  color: var(--color-ink-muted);
}

.row__assignee {
  font-size: var(--text-sm);
}
</style>
