<script setup lang="ts">
/**
 * The base of a queue table (the inbox, a team's escalations): a white table on the canvas, one dense line per row (`QueueRow`), the priority tape first. Explicit roles keep the table a table when the phone layout
 * restyles its cells. Whoever shows it gives the header cells (`head` slot, the tape one with the class `col-tape`) and the rows, and names the columns that give way by the width of the nearest `queue` container
 * and where each cell goes on a phone (`grid-template-areas` of `.row`; the tape and the summary are `tape` and `summary`).
 */
defineProps<{ label: string }>();
</script>

<template>
  <table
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
</template>

<style scoped>
.queue-table {
  width: 100%;
  table-layout: fixed; /* the subject is the column that gives way, with an ellipsis */
  border-collapse: collapse;
  background: var(--color-surface);
  border-block: 1px solid var(--color-line); /* the list is its own block on the canvas: a line above its head and under its last row */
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
  .queue-table,
  .queue-table tbody {
    display: block;
  }

  .queue-table__head {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .queue-table :deep(.row) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    height: auto;
    padding-block: var(--space-1);
  }

  .queue-table :deep(.row > td) {
    display: block;
    min-width: 0;
    padding: var(--space-1) var(--space-3);
  }

  .queue-table :deep(.row > td.row__tape) {
    grid-area: tape;
  }

  .queue-table :deep(.row__tape .tape) {
    width: auto;
    min-width: var(--band-width);
  }

  /* The summary has two lines at most. */
  .queue-table :deep(.row > td.row__summary) {
    grid-area: summary;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    white-space: normal;
    font-size: var(--text-base);
  }

  /* The start of the message is for the row that has no subject. */
  .queue-table :deep(.row__subject + .row__excerpt) {
    display: none;
  }
}
</style>
