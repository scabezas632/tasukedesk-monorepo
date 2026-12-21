<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { Priority } from '../../utils/triage';
import PriorityTape from '../tickets/PriorityTape.vue';

/**
 * One row of a queue, the same for a ticket of the inbox and for an escalation (ADR-0159 §3, ADR-0161 §1): the tape with the priority code (the time waited since `waitingSince` shows on a phone, where the
 * row is a block), then the ticket in two lines: the subject, or the start of the message (`excerpt`) in the place of a subject that is not there, and under it the number, the link that opens the row (its hit
 * area stretches over the row). Whoever shows it adds a word right after the number (`after-number`, such as how many other tickets an escalation is about), what says whose it is on the same line (`about`),
 * the rest of the cells in the default slot, and a cell before the tape (`lead`, the box that marks a ticket for a bulk action). A row with no known priority keeps its tape cell, empty. The wash of the
 * selected row and the keyboard's focus ring live here too.
 */
withDefaults(
  defineProps<{
    number: string;
    to: RouteLocationRaw;
    now: number;
    selected: boolean;
    priority?: Priority;
    waitingSince?: string;
    subject?: string | null;
    excerpt?: string;
  }>(),
  { priority: undefined, waitingSince: undefined, subject: undefined, excerpt: '' },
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
      <div class="ticket">
        <span
          v-if="subject"
          class="ticket__subject"
          data-part="subject"
          :title="subject"
        >{{ subject }}</span>
        <span
          v-else
          class="ticket__subject ticket__subject--none"
          data-part="excerpt"
        >{{ excerpt }}</span>
        <span class="ticket__line">
          <NuxtLink
            class="row__number"
            data-part="number"
            :to="to"
          >{{ number }}</NuxtLink>
          <slot name="after-number" />
          <span
            v-if="$slots.about"
            class="ticket__about"
          ><slot name="about" /></span>
        </span>
      </div>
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

/* The tape is a strip in its column, as wide in every row, with the priority alone: how long it has waited is in a column of its own. */
.row__tape :deep(.tape) {
  --tape-min: 0;
  width: 3.5rem;
  height: auto;
  vertical-align: middle;
}

.row__tape :deep(.tape__wait) {
  display: none;
}

.row > td.row__summary {
  overflow: hidden;
  white-space: nowrap;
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
</style>
