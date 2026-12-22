<script setup lang="ts">
import { computed, useAttrs } from 'vue';
import type { StyleValue } from 'vue';
import { slaTimeFormat } from '../../utils/sla-time-format';

/**
 * The base of a queue table (the inbox, the escalations): one raised sheet on the canvas with a row per ticket (`QueueRow`) under the head. Explicit roles keep the table a table when a narrow layout restyles
 * its cells. `top` is for what sits on the sheet above the head (the tabs), and `instead` for what takes the place of the table on that sheet (the words of an empty list).
 *
 * It lays the rows out by the width of the nearest `queue` container (ADR-0159 §5, ADR-0161 §7): a table; with less room a grid where the SLA and the status share a column, one over the other; on a phone a
 * block per row. Whoever shows it names its cells, `col-…` in the head and `row__…` in a row: `tape`, `summary`, `clock` (the SLA), `seal` or `state`, `assignee` and `menu`, and gives the widths of any other
 * column with the columns of the grid (`--cols`). Without the SLA it says so (`clock`). `density` is the agent's (ADR-0102 §5): compact rows are one line of 36 px, and a phone keeps its block. A row that
 * holds a place while the list loads (`row--placeholder`) has the cells of a real one, with `placeholder-…` in them.
 */
withDefaults(defineProps<{ label: string; density?: 'comfortable' | 'compact'; clock?: boolean }>(), { density: 'comfortable', clock: true });
// The sheet takes the class and the style of whoever shows the table (their scoped styles and what those read hang from it); every other attribute (a `data-part`, a test id) names the table itself.
defineOptions({ inheritAttrs: false });
const attrs = useAttrs();
/** Room for a due moment when the agent asked for it in the place of the time left (ADR-0139). */
const moments = computed(() => slaTimeFormat() === 'dateTime' || slaTimeFormat() === 'auto');
const tableAttrs = computed(() => Object.fromEntries(Object.entries(attrs).filter(([name]) => name !== 'class' && name !== 'style')));
</script>

<template>
  <!-- The list is one raised sheet on the canvas; its rows stay flat inside it (DESIGN.md, the Flat Row Rule). -->
  <div
    class="queue-sheet"
    :class="[attrs.class, { 'queue-sheet--clock': clock, 'queue-sheet--moments': moments, 'queue-sheet--compact': density === 'compact' }]"
    :style="attrs.style as StyleValue"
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
  --row-height: var(--row-height-ticket);
  --col-tape: 5rem;
  --col-clock: 11.75rem; /* «Vencido hace 12 d 23 h» with its clock, whole */
  --col-assignee: 10.5rem;
  --col-menu: 3.25rem; /* the «⋯» button, a tap wide */

  margin-inline: var(--space-3);
  overflow: clip; /* the head and the last row keep inside the rounded corners; not a scroll container, so nothing sticky changes */
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

/* On the sheet an empty state is part of it, not a card in a card. */
.queue-sheet :deep(.state.state--card) {
  margin: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
}

.queue-sheet--moments {
  --col-clock: 13.5rem; /* «Vence el 15-10-2026 14:30» */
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

.queue-table__head :deep(th) {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  font-weight: 700;
  text-align: start;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

.queue-sheet :deep(thead th:not(.col-check, .col-menu)) {
  height: 2.25rem;
  padding: 0 var(--space-2);
}

.queue-sheet :deep(thead th.col-tape) {
  width: var(--col-tape);
}

.queue-sheet :deep(thead th.col-clock) {
  width: var(--col-clock);
}

.queue-sheet :deep(thead th.col-assignee) {
  width: var(--col-assignee);
}

.queue-sheet :deep(.col-assignee__mark) {
  display: none; /* the head of the column where only the mark of a person fits */
}

.queue-sheet :deep(.row > td:not(.row__check, .row__menu)) {
  padding: var(--space-1) var(--space-2);
}

.queue-sheet :deep(.row > td.row__tape) {
  height: auto;
}

.queue-sheet :deep(thead th.col-menu) {
  width: var(--col-menu);
}

.queue-sheet :deep(thead th.col-menu),
.queue-sheet :deep(tr.row > td.row__menu) {
  padding: 0 var(--space-1) 0 0;
  text-align: end;
}

/* A row that holds the place of a real one while the list loads: as tall at each width, static, in the quiet line colour. It has the classes of a real row, so the rules of the layout reach it; what `QueueRow` gives a real row it gets here. */
.queue-sheet :deep(.row--placeholder) {
  position: relative;
  height: var(--row-height);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.queue-sheet :deep(.row--placeholder > td) {
  vertical-align: middle;
  min-width: 0;
  font-size: var(--text-sm); /* the line of a cell is the one of a real row's, which sets how tall the line of its tape is */
}

.queue-sheet :deep(.row--placeholder > td:is(.row__seal, .row__state)) {
  white-space: nowrap;
}

.queue-sheet :deep(.placeholder-bar) {
  display: block;
  max-width: 100%;
  height: 0.75rem;
  background: var(--color-line);
  border-radius: var(--radius-sm);
}

.queue-sheet :deep(.row--placeholder:nth-child(3n + 1) .row__summary .placeholder-bar:not(.placeholder-bar--second)) {
  width: 70%;
}

.queue-sheet :deep(.row--placeholder:nth-child(3n + 2) .row__summary .placeholder-bar:not(.placeholder-bar--second)) {
  width: 50%;
}

.queue-sheet :deep(.row--placeholder:nth-child(3n) .row__summary .placeholder-bar:not(.placeholder-bar--second)) {
  width: 60%;
}

.queue-sheet :deep(.placeholder-bar--second) {
  width: 35%;
  margin-block-start: var(--space-2);
}

.queue-sheet :deep(.placeholder-bar--word) {
  display: inline-block;
  width: 4.5rem;
  margin-inline-start: var(--space-2);
  vertical-align: middle;
}

.queue-sheet :deep(.placeholder-tape) {
  display: inline-block;
  width: 3.5rem;
  height: 1.375rem;
  vertical-align: middle;
  background: var(--color-surface-sunken);
}

.queue-sheet :deep(.placeholder-seal) {
  display: inline-block;
  width: 1.625rem;
  height: 1.625rem;
  vertical-align: middle;
  border: 2px solid var(--color-line);
  border-radius: 50%;
}

/* The «⋯» of a real row is a tap high and sets its height where it has a cell of its own; nothing shows in its place. */
.queue-sheet :deep(.placeholder-menu) {
  display: block;
  height: var(--tap);
  visibility: hidden;
}

/* A smaller window with nothing open beside the list: every column still, each a little narrower, so the subject keeps its room. */
@container queue (max-width: 76rem) {
  .queue-sheet {
    --col-assignee: 9.25rem;
  }
}

/* ADR-0159 §5: under that each row is a grid where the SLA and the status share a column, one over the other. The cells flow by columns over two lines, so a list without one of them needs no layout of its own. */
@container queue (max-width: 70rem) {
  .queue-sheet :deep(.queue-table),
  .queue-sheet :deep(.queue-table > thead),
  .queue-sheet :deep(.queue-table > tbody) {
    display: block;
  }

  .queue-sheet :deep(.queue-table > thead > tr),
  .queue-sheet :deep(.row) {
    display: grid;
    grid-template-columns: var(--cols);
    grid-auto-flow: column;
    align-items: center;
  }

  .queue-sheet :deep(.queue-table > thead > tr) {
    background: var(--color-surface-sunken);
    border-bottom: 1px solid var(--color-line);
  }

  .queue-sheet :deep(.queue-table > thead th) {
    display: flex;
    align-items: center;
    width: auto;
    border-bottom: 0;
  }

  .queue-sheet :deep(.row) {
    grid-template-rows: auto auto;
    align-content: center;
    height: auto;
    min-height: 3.875rem;
    padding-block: var(--space-1);
  }

  .queue-sheet :deep(.row:last-child) {
    border-bottom: 0;
  }

  .queue-sheet :deep(.row > td) {
    display: block;
    grid-row: span 2;
    min-width: 0;
  }

  .queue-sheet :deep(.row > td.row__clock) {
    grid-row: 1;
    align-self: end;
    padding-block: 1px;
  }

  .queue-sheet--clock :deep(.row > td:is(.row__seal, .row__state)) {
    grid-row: 2;
    align-self: start;
    padding-block: 1px;
  }

  /* The heads of the two, side by side over their column: each orders the list by its own. */
  .queue-sheet--clock :deep(.queue-table > thead th:is(.col-clock, .col-seal, .col-state)) {
    grid-area: 1 / clock;
    justify-self: start;
  }

  .queue-sheet--clock :deep(.queue-table > thead th:is(.col-seal, .col-state)) {
    margin-inline-start: 3.25rem; /* past «SLA» and its arrow */
  }

  .queue-sheet :deep(.sla-clock) {
    display: none;
  }
}

/* With little room, as beside an open ticket, whoever has it is their mark, or the button that takes it. */
@container queue (max-width: 62rem) {
  .queue-sheet {
    --col-assignee: 3rem;
  }

  .queue-sheet :deep(.col-assignee__word),
  .queue-sheet :deep(.row__assignee .assignee__name) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .queue-sheet :deep(.col-assignee__mark) {
    display: block;
  }
}

/*
 * ADR-0102 §5: the compact density, one line of 36 px with the number and the subject. What a cell holds must fit it: no vertical padding, and the row's buttons as tall as the row instead of the 44 px tap
 * floor, over the 24 px floor of WCAG 2.2 AA. On a phone the block stays as it is.
 */
@container queue (min-width: 40.01rem) {
  .queue-sheet--compact {
    --row-height: var(--row-height-compact);
  }

  .queue-sheet--compact :deep(.ticket) {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .queue-sheet--compact :deep(.ticket__line) {
    order: -1;
    flex: none;
    font-size: var(--text-sm);
  }

  .queue-sheet--compact :deep(.ticket__subject) {
    font-weight: 500;
  }

  .queue-sheet--compact :deep(.ticket__about),
  .queue-sheet--compact :deep(.sla-clock),
  .queue-sheet--compact :deep(.row__under),
  .queue-sheet--compact :deep(.placeholder-bar--second) {
    display: none;
  }

  .queue-sheet--compact :deep(tr.row > td) {
    padding-block: 0;
  }

  .queue-sheet--compact :deep(tr.row > td .btn--icon) {
    box-sizing: border-box;
    min-height: 0;
    height: calc(var(--row-height-compact) - 1px); /* the line under the row takes the other one */
  }

  .queue-sheet--compact :deep(.placeholder-menu) {
    height: 0;
  }

  .queue-sheet--compact :deep(.row__assignee .assignee__take),
  .queue-sheet--compact :deep(.row .picker__trigger) {
    min-height: 1.75rem;
  }
}

/* Compact with little room: one line has no room for two, so the SLA and the status have a column each (`--col-clock` of whoever shows the table names both). */
@container queue (min-width: 40.01rem) and (max-width: 70rem) {
  .queue-sheet--compact :deep(.row) {
    grid-template-rows: minmax(0, 1fr);
    min-height: var(--row-height-compact);
    padding-block: 0;
  }

  .queue-sheet--compact :deep(.row > td),
  .queue-sheet--compact :deep(.row > td.row__clock),
  .queue-sheet--compact.queue-sheet--clock :deep(.row > td:is(.row__seal, .row__state)) {
    grid-row: 1;
    align-self: center;
  }

  .queue-sheet--compact.queue-sheet--clock :deep(.queue-table > thead th.col-clock) {
    grid-area: 1 / clock / auto / span 2;
  }
}

/*
 * ADR-0159 §5, on a phone: a block per row with what the card of the board says, and its status, in lines that wrap: the tape with the wait, the number and the SLA (on a line of its own when the three do not
 * fit); the subject, two lines at most; what else says whose it is; the status, who has it and the menu. Every control is a tap high. The head is for assistive technology only.
 */
@container queue (max-width: 40rem) {
  .queue-sheet :deep(.queue-table) {
    min-width: 0;
  }

  .queue-sheet :deep(.queue-table > thead) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .queue-sheet :deep(.row) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    align-content: normal;
    gap: var(--space-1) var(--space-2);
    min-height: 0;
    padding: var(--space-2) var(--space-3) 0;
  }

  .queue-sheet :deep(.row > td:not(.row__check)) {
    flex: none;
    max-width: 100%;
    padding: 0;
  }

  /* The cell of the ticket gives its lines to the block, so the number goes beside the tape. */
  .queue-sheet :deep(.row > td.row__summary),
  .queue-sheet :deep(.row .ticket),
  .queue-sheet :deep(.row .ticket__line) {
    display: contents;
  }

  .queue-sheet :deep(.row__tape .tape) {
    width: auto;
  }

  .queue-sheet :deep(.row__tape .tape__wait) {
    display: inline;
  }

  .queue-sheet :deep(.row .row__number) {
    font-size: var(--text-sm);
  }

  .queue-sheet :deep(.row > td.row__clock) {
    align-self: center;
    margin-inline-start: auto;
  }

  /* The words and the ground say it here, and the clock leaves its room to them. */
  .queue-sheet :deep(.row__clock .sla .icon) {
    display: none;
  }

  .queue-sheet :deep(.row .ticket__subject) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    flex: 1 0 100%;
    order: 1;
    white-space: normal;
  }

  .queue-sheet :deep(.row .ticket__about) {
    flex: 1 0 100%;
    order: 2;
    font-size: var(--text-xs);
    line-height: 1.25rem;
    color: var(--color-ink-muted);
  }

  .queue-sheet :deep(.row > td:is(.row__seal, .row__state)) {
    flex: 1 1 0;
    align-self: center;
    order: 4;
  }

  .queue-sheet :deep(.row > td.row__assignee) {
    order: 5;
  }

  .queue-sheet :deep(.row > td.row__menu) {
    order: 6;
    margin-inline-end: calc(-1 * var(--space-2));
  }

  .queue-sheet :deep(.row .picker__trigger),
  .queue-sheet :deep(.row .assignee__take) {
    justify-content: center;
    min-width: var(--tap);
    min-height: var(--tap);
  }

  /* The cell is as wide as the button without the padding that hangs out of it, so a limit by the cell would cut its word. */
  .queue-sheet :deep(.row .assignee__take) {
    max-width: none;
  }

  /* The place of a row that loads: the line of the tape, the two bars, the line of the status. */
  .queue-sheet :deep(.row--placeholder > td.row__summary) {
    display: block;
    flex: 1 0 100%;
    order: 1;
    min-height: calc(1.375rem + var(--space-1) + 1.25rem); /* a line of subject, the gap and the line under it, so the rows that arrive move nothing */
  }

  .queue-sheet :deep(.row--placeholder .row__clock .placeholder-bar) {
    width: 6rem;
  }
}

@media (max-width: 47.99rem) {
  .queue-sheet {
    margin-inline: var(--space-2);
  }
}
</style>
