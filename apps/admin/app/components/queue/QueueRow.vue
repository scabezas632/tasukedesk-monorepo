<script setup lang="ts">
import type { EscalationSla, TicketSla } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import type { Priority } from '../../utils/triage';
import PriorityTape from '../tickets/PriorityTape.vue';
import SlaBadge from '../sla/SlaBadge.vue';

/**
 * The shell of one line of a queue (the inbox, the escalation queues): the tape leads (the priority and the time waited since `waitingSince`), then the summary, the number (the link that opens the row, its hit
 * area stretches over the row) with the SLA badge if it is given (ADR-0058 §4: after the number, so the ellipsis of the subject never hides it; the escalation queues carry theirs in the state cell), the subject and the start of the message. Whoever shows it puts the rest of
 * its cells in the default slot, after the summary, may add a word right after the number (`after-number`, such as how many other tickets an escalation is about), a line under the summary
 * (`summary-end`, such as the topic and the tags of the ticket of an escalation, ADR-0155) and a cell before the tape (`lead`, the box that marks a ticket of the inbox for a bulk action). A row with no known priority keeps its tape cell, empty. The wash of the selected row and the keyboard's focus ring live here too.
 */
withDefaults(
  defineProps<{
    number: string;
    to: RouteLocationRaw;
    now: number;
    selected: boolean;
    priority?: Priority;
    waitingSince?: string;
    sla?: TicketSla | EscalationSla | null;
    subject?: string | null;
    excerpt?: string;
  }>(),
  { priority: undefined, waitingSince: undefined, sla: undefined, subject: undefined, excerpt: '' },
);
</script>

<template>
  <tr
    class="row"
    role="row"
    :class="{ 'row--selected': selected }"
    :aria-selected="selected ? 'true' : 'false'"
  >
    <slot name="lead" />
    <td class="row__tape" role="cell">
      <PriorityTape
        v-if="priority !== undefined && waitingSince !== undefined"
        :priority="priority"
        :last-message-at="waitingSince"
        :now="now"
      />
    </td>
    <td class="row__summary" role="cell">
      <!-- The text of the summary on one inline run, so a phone can clamp it to two lines and keep what a row adds under it (`summary-end`) in view. -->
      <span class="row__text"><span
        v-if="$slots['after-number']"
        class="row__id"
      ><NuxtLink
        class="row__number"
        data-part="number"
        :to="to"
      >{{ number }}</NuxtLink><slot name="after-number" /></span>
      <NuxtLink
        v-else
        class="row__number"
        data-part="number"
        :to="to"
      >{{ number }}</NuxtLink>
      <SlaBadge
        v-if="sla"
        class="row__sla"
        :sla="sla"
        :now="now"
      />
      <span
        v-if="subject"
        class="row__subject"
        data-part="subject"
      >{{ subject }}</span>
      <span
        class="row__excerpt"
        :class="{ 'row__excerpt--lead': !subject }"
        data-part="excerpt"
      >{{ excerpt }}</span></span>
      <slot name="summary-end" />
    </td>
    <slot />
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

/* Every cell, the ones of whoever shows the row included. */
.row > :deep(td) {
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
</style>
