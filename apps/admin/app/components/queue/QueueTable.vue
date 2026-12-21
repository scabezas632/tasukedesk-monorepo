<script setup lang="ts">
import { computed, useAttrs } from 'vue';
/**
 * The base of a queue table (the inbox, a team's escalations): a white table on the canvas, one dense line per row (`QueueRow`), the priority tape first. Explicit roles keep the table a table when the phone layout
 * restyles its cells. Whoever shows it gives the header cells (`head` slot, the tape one with the class `col-tape`) and the rows, and names the columns that give way by the width of the nearest `queue` container
 * and where each cell goes on a phone (`grid-template-areas` of `.row`; the tape and the summary are `tape` and `summary`).
 * `top` is for what sits on the sheet above the head (the status tabs of the inbox), and `instead` for what takes the place of the table on that sheet (the words of an empty list). With `own-layout` it gives the sheet and the look of the head only: whoever shows it lays out the rows at every width (the table of the inbox, ADR-0159 §5).
 */
withDefaults(defineProps<{ label: string; ownLayout?: boolean }>(), { ownLayout: false });
// The sheet takes the class of whoever shows the table (their scoped styles hang from it); every other attribute (a `data-part`, a test id) names the table itself.
defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
const tableAttrs = computed(() => Object.fromEntries(Object.entries(attrs).filter(([name]) => name !== 'class')));
</script>

<template>
  <!-- The list is one raised sheet on the canvas; its rows stay flat inside it (DESIGN.md, the Flat Row Rule). -->
  <div
    class="queue-sheet"
    :class="[attrs.class, { 'queue-sheet--rows': !ownLayout }]"
  >
    <slot name="top" />
    <slot
      v-if="$slots.instead"
      name="instead"
    />
    <div
      v-else
      class="queue-sheet__frame"
    >
      <table
        v-bind="tableAttrs"
        class="queue-table"
        role="table"
        :aria-label="label"
      >
        <thead
          class="queue-table__head"
          role="rowgroup"
        >
          <tr role="row">
            <slot name="head" />
          </tr>
        </thead>
        <tbody role="rowgroup">
          <slot />
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.queue-sheet {
  margin-inline: var(--space-3);
  overflow: clip; /* the head and the last row keep inside the rounded corners; not a scroll container, so nothing sticky changes */
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.queue-table {
  width: 100%;
  table-layout: fixed; /* the subject is the column that gives way, with an ellipsis */
  border-collapse: collapse;
  background: var(--color-surface);
}

.queue-table tbody :deep(tr:last-child > td) {
  border-bottom: 0; /* the sheet's own edge closes the list */
}

.queue-table__head :deep(.col-tape) {
  width: var(--band-width);
  padding-inline: var(--space-2) 0;
  text-align: start;
}

.queue-table__head :deep(th) {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  font-weight: 700;
  text-align: start;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

/* Phone: each row is a block of lines, laid out by the grid areas of whoever shows the table. The head is for assistive technology only. */
@media (max-width: 47.99rem) {
  .queue-sheet {
    margin-inline: var(--space-2);
  }

  :where(.queue-sheet--rows) .queue-table,
  :where(.queue-sheet--rows) .queue-table tbody {
    display: block;
  }

  :where(.queue-sheet--rows) .queue-table__head {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  :where(.queue-sheet--rows) .queue-table :deep(.row) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    height: auto;
    padding-block: var(--space-1);
  }

  :where(.queue-sheet--rows) .queue-table :deep(.row > td) {
    display: block;
    min-width: 0;
    padding: var(--space-1) var(--space-3);
  }

  :where(.queue-sheet--rows) .queue-table :deep(.row > td.row__tape) {
    grid-area: tape;
  }

  :where(.queue-sheet--rows) .queue-table :deep(.row__tape .tape) {
    width: auto;
    min-width: var(--band-width);
  }

  /* The summary has two lines at most. */
  :where(.queue-sheet--rows) .queue-table :deep(.row > td.row__summary) {
    grid-area: summary;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    white-space: normal;
    font-size: var(--text-base);
  }

  /* The start of the message is for the row that has no subject. */
  :where(.queue-sheet--rows) .queue-table :deep(.row__subject + .row__excerpt) {
    display: none;
  }
}
</style>
