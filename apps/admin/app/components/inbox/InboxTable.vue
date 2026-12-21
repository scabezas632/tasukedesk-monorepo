<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { UNKNOWN } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { announcementText } from '../../utils/kanban-moves';
import type { KanbanMoves } from '../../utils/kanban-moves';
import { assignmentText } from '../../utils/ticket-assignments';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import { pushToast } from '../../utils/toasts';
import type { OrderHead } from '../../utils/column-order';
import { fieldColumnId } from '../../utils/inbox-order';
import type { TicketSelection } from '../../utils/ticket-selection';
import ColumnHead from '../queue/ColumnHead.vue';
import QueueTable from '../queue/QueueTable.vue';
import UiIcon from '../ui/UiIcon.vue';
import TicketRow from './TicketRow.vue';
import type { CustomField } from '@tasuke/sdk';
import { slaTimeFormat } from '../../utils/sla-time-format';

/**
 * The inbox as a white table on the canvas (`QueueTable`): one ticket per row (`TicketRow`), each fact in a column (ADR-0159 §3). Whoever shows it
 * says where a ticket opens (`ticketLink`). The pages of a company and of a contact show it too: tickets of every product of the viewer, each named from its product's directory (`lookups`, else `lookup`; `products` adds their column), in an order of their own
 * (no `heads`), and on the page of one customer without the client (`hideClient`). It lays its rows out by the width of the nearest `queue` container (`container: queue / inline-size`), which
 * the page sets (ADR-0159 §5): a table with every column; with less room, as beside an open ticket, rows where the SLA and the status share a column, one over the other; and on a phone a block per ticket. The inbox gives every row the context menu of its ticket (`menu`), in a last column named for assistive technology only; with the page's `moves` the menu
 * changes the status too (ADR-0064 §4, as the board does): the workflow versions of the rows are read ahead, a move waits for the API, what it reached is said in a polite live
 * region and a refusal, with the reason the API gave, in an alert (a toast: the row it is about stays where it was, with its status). The page's `assignments` give the menu «Asignar a»
 * (ADR-0063 §3) the same way: who has the ticket now is said in the same polite region, a refusal in an alert.
 * With the page's `selection` (ADR-0084 §7, the inbox only: the pages of a company and of a contact mix products and take no bulk action) every row leads with the box of its ticket,
 * in a column of its own at every width, whose whole cell is the box's target; Shift+click marks the range in the order of the table, and the header has a box for every loaded ticket. What the
 * page says after a bulk action (`said`) goes in the same polite region.
 * The page puts the status tabs, or the selection bar, on the sheet over the head (`top`, ADR-0159 §2), and what takes the place of an empty list under them (`instead`).
 * While its list loads for the first time (`loading`) the header stays and static rows hold the place of the tickets, each with the cells of the columns above, so they give way as real rows do. They say
 * nothing to assistive technology and never animate; saying that the list is loading is the page's.
 */
/** A handful of rows: enough to read as the list, and short enough to fit a phone. */
const PLACEHOLDER_ROWS = 6;
const props = withDefaults(
  defineProps<{
    items: readonly TicketListItem[];
    lookup: Lookup;
    lookups?: ReadonlyMap<string, Lookup>;
    now: number;
    selectedId: string | undefined;
    ticketLink: (item: TicketListItem) => RouteLocationRaw;
    /** ADR-0161 §5: the columns that can order this list, by the word of each (`utils/inbox-order.ts`). The head of any other is plain text. */
    heads?: Readonly<Record<string, OrderHead>>;
    label?: string;
    products?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    hideCompany?: boolean;
    hideClient?: boolean;
    /** Leaves the SLA column out of a list where no clock runs (the discarded tickets). */
    hideSla?: boolean;
    statusFallback?: 'dash' | 'category';
    menu?: boolean;
    moves?: KanbanMoves;
    assignments?: TicketAssignments;
    selection?: TicketSelection;
    announcement?: { readonly key: string; readonly text: string };
    loading?: boolean;
    /** ADR-0102 §5: the agent's inbox density. Compact rows are one line of 36 px, with the number and the subject; a phone keeps its block. */
    density?: 'comfortable' | 'compact';
    /** ADR-0118 §10: the custom fields chosen as columns, in order: a column each after the assignee, its cells the rows' values (`customFields` of each item). */
    fieldColumns?: readonly CustomField[];
  }>(),
  {
    lookups: undefined,
    heads: () => ({}),
    label: undefined,
    products: undefined,
    hideCompany: false,
    hideClient: false,
    hideSla: false,
    statusFallback: 'dash',
    menu: false,
    moves: undefined,
    assignments: undefined,
    selection: undefined,
    announcement: undefined,
    loading: false,
    density: 'comfortable',
    fieldColumns: () => [],
  },
);
defineEmits<{ order: [next: string] }>();
const { t, te } = useI18n();
/** The product of a row when the table names products: its name, or a dash for one the viewer cannot name. */
const productName = (id: string): string | undefined => (props.products === undefined ? undefined : (props.products.find((product) => product.id === id)?.name ?? UNKNOWN));

/** What the layout needs of the columns: how many custom fields there are, and room for a due moment when the agent asked for it in the place of the time left (ADR-0139). */
const layout = computed(() => ({ '--fields': props.fieldColumns.length }));
const moments = computed(() => slaTimeFormat() === 'dateTime' || slaTimeFormat() === 'auto');

const has = (key: string): boolean => te(key);
watch(
  () => props.items,
  (items) => void props.moves?.prepare(items),
  { immediate: true },
);
/**
 * The polite words are for a move or an assignment that went through, the last of either; a refusal is an alert of its own, said once (and clears the polite words, so they are not
 * left saying an older success). Each announcement is a new key, so the same words said twice are announced twice.
 */
const said = ref<{ key: string; text: string }>({ key: '', text: '' });
watch(
  () => props.moves?.state.announcement,
  (announcement) => {
    if (announcement === undefined) return;
    const text = announcementText(announcement, t, has);
    if (announcement.kind === 'refused') pushToast({ kind: 'error', message: text });
    said.value = { key: `move-${announcement.id}`, text: announcement.kind === 'refused' ? '' : text };
  },
);
watch(
  () => props.assignments?.state.announcement,
  (announcement) => {
    if (announcement === undefined) return;
    const text = assignmentText(announcement, t, has);
    if (announcement.kind === 'refused') pushToast({ kind: 'error', message: text });
    said.value = { key: `assign-${announcement.id}`, text: announcement.kind === 'refused' ? '' : text };
  },
);
watch(
  () => props.announcement,
  (announcement) => {
    if (announcement !== undefined) said.value = { key: `bulk-${announcement.key}`, text: announcement.text };
  },
);

const ids = computed(() => props.items.map((item) => item.id));
const marked = computed(() => props.items.filter((item) => props.selection?.has(item.id) === true).length);
const allMarked = computed(() => marked.value > 0 && marked.value === props.items.length);
/** The box of a row: a press marks or unmarks its ticket, Shift+click the range from the last one pressed, in the order of the table. */
function check(id: string, range: boolean): void {
  if (range) props.selection?.extend(id, ids.value);
  else props.selection?.toggle(id);
}
/** The box of the header: every loaded ticket, or none of them when they all are marked. */
const allBox = useTemplateRef<HTMLInputElement>('allBox');
function checkAll(): void {
  const selection = props.selection;
  if (selection === undefined) return;
  if (allMarked.value) selection.keep(selection.state.ids.filter((id) => !ids.value.includes(id)));
  else selection.selectAll(ids.value);
  if (allBox.value !== null) allBox.value.checked = allMarked.value;
}
/** As on the box of a row (`TicketCheckbox`): Chromium does not pass a Shift+click on a label on to its input when it extends a text selection, so the target presses the box itself; any other press reaches the box the usual way. */
function onAllTargetClick(event: MouseEvent): void {
  if (!event.shiftKey || event.target !== event.currentTarget) return;
  event.preventDefault();
  if (props.selection?.state.locked !== true) checkAll();
}
</script>

<template>
  <!-- The live region sits beside the table, outside its rows; the wrapper adds no box of its own. -->
  <div
    class="inbox-table"
    :class="{ 'inbox-table--compact': density === 'compact' }"
    :data-density="density"
  >
    <p
      v-if="moves !== undefined || assignments !== undefined || selection !== undefined"
      class="sr-only"
      aria-live="polite"
      data-part="move-announcer"
    >
      <span :key="said.key">{{ said.text }}</span>
    </p>
    <QueueTable
      class="inbox"
      :class="{
        'inbox--menu': menu,
        'inbox--select': selection !== undefined,
        'inbox--products': products !== undefined,
        'inbox--fields': fieldColumns.length > 0,
        'inbox--no-sla': hideSla,
        'inbox--moments': moments,
      }"
      :style="layout"
      own-layout
      :label="label ?? t('inbox.table.label')"
    >
      <template #top>
        <slot name="top" />
      </template>
      <template
        v-if="$slots.instead"
        #instead
      >
        <slot name="instead" />
      </template>
      <template #head>
        <th
          v-if="selection !== undefined"
          class="col-check"
          scope="col"
          role="columnheader"
        >
          <label
            class="col-check__target"
            @click="onAllTargetClick"
          >
            <input
              ref="allBox"
              type="checkbox"
              class="col-check__box"
              data-part="select-all"
              :checked="allMarked"
              :indeterminate="marked > 0 && !allMarked"
              :disabled="selection.state.locked || loading || undefined"
              :aria-label="t('inbox.selection.selectAllLoaded')"
              @click="checkAll"
            >
          </label>
        </th>
        <ColumnHead
          class="col-tape"
          :label="t('inbox.table.priority')"
          :head="heads.priority"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-ticket"
          :label="t('inbox.table.summary')"
          :head="heads.subject"
          @order="$emit('order', $event)"
        />
        <!-- Beside an open ticket the SLA and the status share a column, and their heads the head of it. -->
        <ColumnHead
          v-if="!hideSla"
          class="col-clock"
          :label="t('inbox.table.sla')"
          :head="heads.due"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-seal"
          :label="t('inbox.table.status')"
          :head="heads.status"
          @order="$emit('order', $event)"
        />
        <th
          v-if="products !== undefined"
          class="col-product"
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.product') }}
        </th>
        <ColumnHead
          class="col-assignee"
          :label="t('inbox.table.assignee')"
          :head="heads.assignee"
          @order="$emit('order', $event)"
        >
          <span class="col-assignee__word">{{ t('inbox.table.assignee') }}</span>
          <UiIcon
            v-if="heads.assignee !== undefined"
            class="col-assignee__mark"
            name="user"
            :size="14"
          />
        </ColumnHead>
        <ColumnHead
          v-for="field in fieldColumns"
          :key="field.id"
          class="col-field"
          :label="field.label"
          :head="heads[fieldColumnId(field)]"
          @order="$emit('order', $event)"
        >
          <span class="col-field__word">{{ field.label }}</span>
        </ColumnHead>
        <ColumnHead
          class="col-last"
          :label="t('inbox.table.lastMessage')"
          :head="heads.lastMessage"
          @order="$emit('order', $event)"
        />
        <th
          v-if="menu"
          class="col-menu"
          scope="col"
          role="columnheader"
        >
          <span class="sr-only">{{ t('inbox.table.actions') }}</span>
        </th>
      </template>
      <template v-if="loading">
        <tr
          v-for="line in PLACEHOLDER_ROWS"
          :key="line"
          class="row row--placeholder"
          role="row"
          aria-hidden="true"
          data-part="row-placeholder"
        >
          <td
            v-if="selection !== undefined"
            class="row__check"
            role="cell"
          >
            <span class="placeholder-box" />
          </td>
          <td
            class="row__tape"
            role="cell"
          >
            <span class="placeholder-tape" />
          </td>
          <td
            class="row__summary"
            role="cell"
          >
            <span
              class="placeholder-bar"
              data-part="placeholder-bar"
            />
            <span class="placeholder-bar placeholder-bar--second" />
          </td>
          <td
            v-if="!hideSla"
            class="row__clock"
            role="cell"
          >
            <span class="placeholder-bar" />
          </td>
          <td
            class="row__seal"
            role="cell"
          >
            <span class="placeholder-seal" />
            <span class="placeholder-bar placeholder-bar--word" />
          </td>
          <td
            v-if="products !== undefined"
            class="row__product"
            role="cell"
          >
            <span class="placeholder-bar" />
          </td>
          <td
            class="row__assignee"
            role="cell"
          >
            <span class="placeholder-seal" />
          </td>
          <td
            v-for="field in fieldColumns"
            :key="field.id"
            class="row__field"
            role="cell"
          >
            <span class="placeholder-bar" />
          </td>
          <td
            class="row__last"
            role="cell"
          >
            <span class="placeholder-bar" />
          </td>
          <td
            v-if="menu"
            class="row__menu"
            role="cell"
          >
            <span class="placeholder-menu" />
          </td>
        </tr>
      </template>
      <TicketRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        :lookup="lookups?.get(item.productId) ?? lookup"
        :now="now"
        :selected="item.id === selectedId"
        :hide-company="hideCompany"
        :hide-client="hideClient"
        :hide-sla="hideSla"
        :product-name="productName(item.productId)"
        :field-columns="fieldColumns"
        :status-fallback="statusFallback"
        :to="ticketLink(item)"
        :menu="menu"
        :moves="moves"
        :assignments="assignments"
        :checkable="selection !== undefined"
        :checked="selection?.has(item.id) === true"
        :check-locked="selection?.state.locked === true"
        @check="(range) => check(item.id, range)"
      />
    </QueueTable>
  </div>
</template>

<style scoped>
.inbox-table {
  --row-height: var(--row-height-ticket);
  display: contents;
}

.inbox {
  --col-check: ; /* nothing, unless the list has that column: the grid of the narrow rows is written with these */
  --col-tape: 5rem;
  --col-clock: 11.75rem; /* «Vencido hace 12 d 23 h» with its clock, whole */
  --col-assignee: 10.5rem;
  --col-last: 7.5rem;
  --col-field: 8rem; /* ADR-0118 §10: a custom field's value, cut with an ellipsis */
  --col-menu: ;
}

.inbox--select {
  --col-check: 2.75rem;
}

.inbox--menu {
  --col-menu: 3.25rem; /* the «⋯» button, a tap wide */
}

.inbox--moments {
  --col-clock: 13.5rem; /* «Vence el 15-10-2026 14:30» */
}

/* Every column of the table, at its widest. The ticket takes what they leave. */
.col-check {
  width: var(--col-check);
}

.inbox :deep(thead th.col-tape) {
  width: var(--col-tape);
  padding-inline: var(--space-2);
}

.col-clock {
  width: var(--col-clock);
}

.col-seal {
  width: 12.5rem; /* the seal and «Esperando a proveedor»; the stamp and its deadline */
}

.col-product {
  width: 8rem;
}

.col-assignee {
  width: var(--col-assignee);
}

.col-field {
  width: var(--col-field);
}

.col-field__word {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.col-assignee__mark {
  display: none; /* the head of the column where only the mark of the assignee fits */
}

.col-last {
  width: var(--col-last);
}

.col-menu {
  width: var(--col-menu);
}

.inbox :deep(thead th:not(.col-check, .col-menu)) {
  height: 2.25rem;
  padding: 0 var(--space-2);
}

.inbox :deep(.row > td:not(.row__check, .row__menu)) {
  padding: var(--space-1) var(--space-2);
}

.inbox :deep(.row > td.row__tape) {
  height: auto;
}

/* The agent's own columns (ADR-0118 §10) take room from the ticket; under what a subject needs the table scrolls sideways inside its sheet instead. */
.inbox--fields :deep(.queue-sheet__frame) {
  position: relative; /* what is hidden for assistive technology only stays inside the frame that scrolls */
  overflow-x: auto;
}

.inbox--fields :deep(.queue-table) {
  min-width: calc(72rem + var(--fields) * var(--col-field));
}

/* The whole cell is the target of its box: the label's ::after stretches over it, under the box itself, as the link of the number does over the row. */
.inbox :deep(thead th.col-check),
.inbox :deep(tr.row > td.row__check) {
  position: relative;
  padding: 0;
  text-align: center;
}

.inbox :deep(thead th.col-menu),
.inbox :deep(tr.row > td.row__menu) {
  padding: 0 var(--space-1) 0 0;
  text-align: end;
}

.col-check__target {
  display: inline-grid;
  place-items: center;
  vertical-align: middle;
  cursor: pointer;
  user-select: none; /* Shift+click marks the loaded tickets; it does not extend a text selection */
}

.col-check__target:has(:disabled) {
  cursor: default;
}

.col-check__target::after,
.inbox :deep(tr.row > td.row__check .ticket-check::after) {
  content: '';
  position: absolute;
  inset: 0;
}

.col-check__box {
  position: relative;
  z-index: 1;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
  accent-color: var(--color-action);
  cursor: inherit;
}

/* A row that holds the place of a ticket while the list loads: as tall as a real one at each width, static, in the quiet line colour. It has the classes of a real row, so the rules of the layout reach it; what `QueueRow` gives a real row it gets here. */
.row--placeholder {
  position: relative;
  height: var(--row-height);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.row--placeholder > td {
  vertical-align: middle;
  min-width: 0;
}

.row--placeholder > td.row__seal {
  white-space: nowrap;
}

.placeholder-bar {
  display: block;
  max-width: 100%;
  height: 0.75rem;
  background: var(--color-line);
  border-radius: var(--radius-sm);
}

.row--placeholder:nth-child(3n + 1) .row__summary .placeholder-bar:not(.placeholder-bar--second) {
  width: 70%;
}

.row--placeholder:nth-child(3n + 2) .row__summary .placeholder-bar:not(.placeholder-bar--second) {
  width: 50%;
}

.row--placeholder:nth-child(3n) .row__summary .placeholder-bar:not(.placeholder-bar--second) {
  width: 60%;
}

.placeholder-bar--second {
  width: 35%;
  margin-block-start: var(--space-2);
}

.placeholder-bar--word {
  display: inline-block;
  width: 4.5rem;
  margin-inline-start: var(--space-2);
  vertical-align: middle;
}

.placeholder-box {
  display: inline-block;
  width: 1.125rem;
  height: 1.125rem;
  vertical-align: middle;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.placeholder-tape {
  display: inline-block;
  width: 3.5rem;
  height: 1.375rem;
  vertical-align: middle;
  background: var(--color-surface-sunken);
}

.placeholder-seal {
  display: inline-block;
  width: 1.625rem;
  height: 1.625rem;
  vertical-align: middle;
  border: 2px solid var(--color-line);
  border-radius: 50%;
}

/* The «⋯» of a real row is a tap high and sets its height where it has a cell of its own; nothing shows in its place. */
.placeholder-menu {
  display: block;
  height: var(--tap);
  visibility: hidden;
}

/* A smaller window with no ticket open: every column still, each a little narrower, so the subject keeps its room. */
@container queue (max-width: 76rem) {
  .inbox {
    --col-assignee: 9.25rem;
    --col-last: 6.75rem;
  }

  .col-seal {
    width: 10.75rem;
  }
}

/*
 * ADR-0159 §5: under that each row is a grid where the SLA and the status share a column, one over the other. The cells flow by columns over two lines, so a list without one of them (no box, no menu, a column of
 * products) needs no layout of its own.
 */
@container queue (max-width: 70rem) {
  .inbox {
    --cols: var(--col-check) var(--col-tape) minmax(0, 1fr) [clock] var(--col-clock) var(--col-assignee) var(--col-last) var(--col-menu);
  }

  .inbox--products {
    --cols: var(--col-check) var(--col-tape) minmax(0, 1fr) [clock] var(--col-clock) 7.5rem var(--col-assignee) var(--col-last) var(--col-menu);
  }

  .inbox--fields {
    --cols: var(--col-check) var(--col-tape) minmax(0, 1fr) [clock] var(--col-clock) var(--col-assignee) repeat(var(--fields), var(--col-field)) var(--col-last) var(--col-menu);
  }

  .inbox--fields :deep(.queue-table) {
    min-width: calc(56rem + var(--fields) * var(--col-field));
  }

  .inbox :deep(.queue-table),
  .inbox :deep(.queue-table > thead),
  .inbox :deep(.queue-table > tbody) {
    display: block;
  }

  .inbox :deep(.queue-table > thead > tr),
  .inbox :deep(.row) {
    display: grid;
    grid-template-columns: var(--cols);
    grid-auto-flow: column;
    align-items: center;
  }

  .inbox :deep(.queue-table > thead > tr) {
    background: var(--color-surface-sunken);
    border-bottom: 1px solid var(--color-line);
  }

  .inbox :deep(.queue-table > thead th) {
    display: flex;
    align-items: center;
    width: auto;
    border-bottom: 0;
  }

  .inbox :deep(.queue-table > thead th.col-check) {
    align-self: stretch;
    justify-content: center;
  }

  .inbox :deep(.row) {
    grid-template-rows: auto auto;
    align-content: center;
    height: auto;
    min-height: 3.875rem;
    padding-block: var(--space-1);
  }

  .inbox :deep(.row:last-child) {
    border-bottom: 0;
  }

  .inbox :deep(.row > td) {
    display: block;
    grid-row: span 2;
    min-width: 0;
  }

  .inbox :deep(.row > td.row__clock) {
    grid-row: 1;
    align-self: end;
    padding-block: 1px;
  }

  .inbox:not(.inbox--no-sla) :deep(.row > td.row__seal) {
    grid-row: 2;
    align-self: start;
    padding-block: 1px;
  }

  .inbox :deep(.row > td.row__check) {
    align-self: stretch;
    display: grid;
    place-items: center;
  }

  .inbox :deep(.row__seal .seal) {
    --seal-diameter: 1.375rem;
  }

  .inbox :deep(.row__seal .picker__trigger) {
    min-block-size: 1.625rem;
  }

  .inbox :deep(.row__seal .seal__word) {
    font-size: var(--text-xs);
  }

  /* The heads of the two, side by side over their column: each orders the list by its own. */
  .inbox:not(.inbox--no-sla) :deep(.queue-table > thead th:is(.col-clock, .col-seal)) {
    grid-area: 1 / clock;
    justify-self: start;
  }

  .inbox:not(.inbox--no-sla) :deep(.queue-table > thead th.col-seal) {
    margin-inline-start: 3.25rem; /* past «SLA» and its arrow */
  }

  .inbox :deep(.sla-clock) {
    display: none;
  }

  /* The stamp and its deadline, one over the other: the column is narrower than the two side by side. */
  .inbox :deep(.row__deadline) {
    display: block;
    margin-inline-start: 0;
  }
}

/* Beside an open ticket the last message and the tags wait for the wide list too, and the assignee is their mark, or the «+» to take the ticket. */
@container queue (max-width: 62rem) {
  .inbox {
    --col-assignee: 3rem;
    --col-last: ;
  }

  .inbox--fields :deep(.queue-table) {
    min-width: calc(40rem + var(--fields) * var(--col-field));
  }

  .col-assignee__word,
  .inbox :deep(.row__assignee .assignee__name) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .col-assignee__mark {
    display: block;
  }

  .inbox :deep(.queue-table > thead th.col-last),
  .inbox :deep(.row > td.row__last),
  .inbox :deep(.ticket__tags) {
    display: none;
  }
}

/*
 * ADR-0102 §5: the compact density, one line of 36 px with the number and the subject. What a cell holds must fit it: no vertical padding, and the row's buttons as tall as the row instead of the 44 px tap
 * floor, over the 24 px floor of WCAG 2.2 AA. On a phone the block stays as it is.
 */
@container queue (min-width: 40.01rem) {
  .inbox-table--compact {
    --row-height: var(--row-height-compact);
  }

  .inbox-table--compact :deep(.ticket) {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .inbox-table--compact :deep(.ticket__line) {
    order: -1;
    flex: none;
    font-size: var(--text-sm);
  }

  .inbox-table--compact :deep(.ticket__subject) {
    font-weight: 500;
  }

  .inbox-table--compact :deep(.ticket__about),
  .inbox-table--compact :deep(.sla-clock),
  .inbox-table--compact :deep(.row__count),
  .inbox-table--compact .placeholder-bar--second {
    display: none;
  }

  .inbox-table--compact :deep(tr.row > td) {
    padding-block: 0;
  }

  .inbox-table--compact :deep(tr.row > td .btn--icon) {
    box-sizing: border-box;
    min-height: 0;
    height: calc(var(--row-height-compact) - 1px); /* the line under the row takes the other one */
  }

  .inbox-table--compact .placeholder-menu {
    height: 0;
  }

  .inbox-table--compact :deep(.row__assignee .assignee__take),
  .inbox-table--compact :deep(.row .picker__trigger) {
    min-height: 1.75rem;
  }
}

/* Compact beside an open ticket: one line has no room for two, so the status is its seal alone in a column of its own, and its name is for its title and assistive technology. */
@container queue (min-width: 40.01rem) and (max-width: 70rem) {
  .inbox-table--compact .inbox {
    --col-clock: 11.75rem 3rem;
  }

  .inbox-table--compact .inbox--moments {
    --col-clock: 13.5rem 3rem;
  }

  .inbox-table--compact .inbox--no-sla {
    --col-clock: 11.75rem;
  }

  .inbox-table--compact :deep(.row) {
    grid-template-rows: minmax(0, 1fr);
    min-height: var(--row-height-compact);
    padding-block: 0;
  }

  .inbox-table--compact .inbox :deep(.row > td),
  .inbox-table--compact .inbox:not(.inbox--no-sla) :deep(.row > td.row__clock),
  .inbox-table--compact .inbox:not(.inbox--no-sla) :deep(.row > td.row__seal) {
    grid-row: 1;
    align-self: center;
  }

  .inbox-table--compact .inbox:not(.inbox--no-sla) .col-clock {
    grid-column: span 2;
  }

  .inbox-table--compact .inbox:not(.inbox--no-sla) :deep(.row__seal .seal__word) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .inbox-table--compact :deep(.row__deadline) {
    display: inline;
    margin-inline-start: var(--space-2);
  }
}

/*
 * ADR-0159 §5, on a phone: a block per ticket with what the card of the board says, and its status, in lines that wrap: the tape with the wait, the number and the SLA (on a line of its own when the three do not
 * fit); the subject, two lines at most; the client and the first tag; the status, who has it and the menu. Every control is a tap high. The head is for assistive technology only.
 */
@container queue (max-width: 40rem) {
  .inbox :deep(.queue-sheet__frame) {
    overflow-x: visible;
  }

  .inbox :deep(.queue-table) {
    min-width: 0;
  }

  .inbox :deep(.queue-table > thead) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .inbox :deep(.row) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    align-content: normal;
    gap: var(--space-1) var(--space-2);
    min-height: 0;
    padding: var(--space-2) var(--space-3) 0;
  }

  .inbox--select :deep(.row) {
    padding-inline-start: var(--tap);
  }

  .inbox :deep(.row > td:not(.row__check)) {
    flex: none;
    max-width: 100%;
    padding: 0;
  }

  /* The box keeps the leading edge of the whole block as its target. */
  .inbox :deep(tr.row > td.row__check) {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    align-items: start;
    width: var(--tap);
    padding-block-start: var(--space-2);
  }

  /* The cell of the ticket gives its lines to the block, so the number goes beside the tape. */
  .inbox :deep(.row > td.row__summary),
  .inbox :deep(.row .ticket),
  .inbox :deep(.row .ticket__line) {
    display: contents;
  }

  .inbox :deep(.row__tape .tape) {
    width: auto;
  }

  .inbox :deep(.tape__wait) {
    display: inline;
  }

  .inbox :deep(.row .row__number) {
    font-size: var(--text-sm);
  }

  .inbox :deep(.row > td.row__clock) {
    align-self: center;
    margin-inline-start: auto;
  }

  /* The words and the ground say it here, and the clock leaves its room to them. */
  .inbox :deep(.row__clock .sla .icon) {
    display: none;
  }

  .inbox :deep(.row .ticket__subject) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    flex: 1 0 100%;
    order: 1;
    white-space: normal;
  }

  .inbox :deep(.row .ticket__about) {
    flex: 1 0 100%;
    order: 2;
    font-size: var(--text-xs);
    line-height: 1.25rem;
    color: var(--color-ink-muted);
  }

  .inbox :deep(.ticket__tags) {
    display: inline-flex;
    flex: 0 1 auto;
    max-width: 45%;
  }

  .inbox :deep(.row > td.row__product) {
    flex: 1 0 100%;
    order: 3;
    font-size: var(--text-xs);
  }

  .inbox :deep(.row > td.row__seal),
  .inbox:not(.inbox--no-sla) :deep(.row > td.row__seal) {
    flex: 1 1 0;
    align-self: center;
    order: 4;
  }

  .inbox :deep(.row__seal .seal) {
    --seal-diameter: 1.625rem;
  }

  .inbox :deep(.row__seal .seal__word) {
    font-size: var(--text-sm);
  }

  .inbox :deep(.row > td.row__assignee) {
    order: 5;
  }

  .inbox :deep(.row > td.row__menu) {
    order: 6;
    margin-inline-end: calc(-1 * var(--space-2));
  }

  .inbox:not(.inbox--menu) :deep(.row > td.row__seal),
  .inbox:not(.inbox--menu) :deep(.row > td.row__assignee) {
    padding-block-end: var(--space-2);
  }

  .inbox :deep(.row > td.row__field) {
    display: none;
  }

  .inbox :deep(.row .picker__trigger),
  .inbox :deep(.row .assignee__take) {
    justify-content: center;
    min-width: var(--tap);
    min-height: var(--tap);
  }

  /* The place of a ticket that loads: the line of the tape, the two bars, the line of the status. */
  .inbox :deep(.row--placeholder > td.row__summary) {
    display: block;
    flex: 1 0 100%;
    order: 1;
    min-height: 2.9375rem; /* a line of subject and the line under it, so the rows that arrive move nothing */
  }

  .inbox :deep(.row--placeholder .row__clock .placeholder-bar) {
    width: 6rem;
  }
}
</style>
