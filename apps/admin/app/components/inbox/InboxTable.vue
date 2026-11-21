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
import type { Sort } from '../../utils/ticket-query';
import type { TicketSelection } from '../../utils/ticket-selection';
import UiSortHeader from '../ui/UiSortHeader.vue';
import QueueTable from '../queue/QueueTable.vue';
import TicketRow from './TicketRow.vue';
import type { CustomField } from '@tasuke/sdk';

/**
 * The inbox as a white table on the canvas (`QueueTable`): one dense line per ticket, the priority tape first. Whoever shows it
 * says where a ticket opens (`ticketLink`). The pages of a company and of a contact show it too: tickets of every product of the viewer, each named from its product's directory (`lookups`, else `lookup`; `products` adds their column), in an order with no toggle
 * (no `sort`), and on the page of one customer without the client (`hideClient`). The columns give way by the width of the nearest `queue` container (`container: queue / inline-size`), which
 * the page sets. The inbox gives every row the context menu of its ticket (`menu`), in a last column named for assistive technology only; with the page's `moves` the menu
 * changes the status too (ADR-0064 §4, as the board does): the workflow versions of the rows are read ahead, a move waits for the API, what it reached is said in a polite live
 * region and a refusal, with the reason the API gave, in an alert (a toast: the row it is about stays where it was, with its status). The page's `assignments` give the menu «Asignar a»
 * (ADR-0063 §3) the same way: who has the ticket now is said in the same polite region, a refusal in an alert.
 * With the page's `selection` (ADR-0084 §7, the inbox only: the pages of a company and of a contact mix products and take no bulk action) every row leads with the box of its ticket,
 * in a column of its own at every width, whose whole cell is the box's target; Shift+click marks the range in the order of the table, and the header has a box for every loaded ticket. What the
 * page says after a bulk action (`said`) goes in the same polite region.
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
    sort?: Sort;
    label?: string;
    products?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    hideCompany?: boolean;
    hideClient?: boolean;
    statusFallback?: 'dash' | 'category';
    menu?: boolean;
    moves?: KanbanMoves;
    assignments?: TicketAssignments;
    selection?: TicketSelection;
    announcement?: { readonly key: string; readonly text: string };
    loading?: boolean;
    /** ADR-0102 §5: the agent's inbox density. Compact rows are 36 px with the number and the subject only, from 48rem up; a phone keeps its block. */
    density?: 'comfortable' | 'compact';
    /** ADR-0118 §10: the custom fields chosen as columns, in order: a column each after the client, its cells the rows' values (`customFields` of each item). */
    fieldColumns?: readonly CustomField[];
  }>(),
  {
    lookups: undefined,
    sort: undefined,
    label: undefined,
    products: undefined,
    hideCompany: false,
    hideClient: false,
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
defineEmits<{ 'toggle-priority-sort': [] }>();
const { t, te } = useI18n();
/** The product of a row when the table names products: its name, or a dash for one the viewer cannot name. */
const productName = (id: string): string | undefined => (props.products === undefined ? undefined : (props.products.find((product) => product.id === id)?.name ?? UNKNOWN));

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
      :class="{ 'inbox--menu': menu, 'inbox--select': selection !== undefined, 'inbox--selecting': marked > 0 }"
      :label="label ?? t('inbox.table.label')"
    >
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
        <UiSortHeader
          v-if="sort !== undefined"
          class="col-tape"
          :label="t('inbox.table.priority')"
          :direction="sort === 'priority' || sort === 'triage' ? 'descending' : 'none'"
          @sort="$emit('toggle-priority-sort')"
        />
        <th
          v-else
          class="col-tape"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.priority') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.summary') }}
        </th>
        <th
          v-if="!hideClient"
          class="col-client"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.client') }}
        </th>
        <th
          v-for="field in fieldColumns"
          :key="field.id"
          class="col-field"
          scope="col"
          role="columnheader"
        >
          {{ field.label }}
        </th>
        <th
          class="col-seal"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.status') }}
        </th>
        <th
          v-if="products !== undefined"
          class="col-product"
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.product') }}
        </th>
        <th
          class="col-assignee"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.assignee') }}
        </th>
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
            v-if="!hideClient"
            class="row__client"
            role="cell"
          >
            <span class="placeholder-bar" />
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
  display: contents;
}

.col-check {
  width: 2rem; /* the lead column of the box, at every width: never over the tape (DESIGN.md, the Tape-Is-Priority Rule) */
}

/* The whole cell is the target of its box: the label's ::after stretches over it, under the box itself, as the link of the number does over the row. */
.inbox :deep(thead th.col-check),
.inbox :deep(tr.row > td.row__check) {
  position: relative;
  padding: 0;
  text-align: center;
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

.col-client {
  width: 15rem; /* "Constructora Andes · Jane Customer" on one line when the list is wide */
}

.col-seal {
  width: 14rem; /* the seal and its word (the word gives way), or the stamp and its deadline: «Descartado» and «plazo cerrado» at 13px are 190px with the gap, 214px with the cell padding */
}

.col-product {
  width: 9rem;
}

.col-field {
  width: 9rem; /* ADR-0118 §10: a custom field's value, cut with an ellipsis */
}

.col-assignee {
  width: 7rem;
}

.col-menu {
  width: 3.25rem; /* the «⋯» button, a tap wide */
}

/* A row that holds the place of a ticket while the list loads: as tall as a real one at each width, static, in the quiet line colour. It has the classes of a real row, so the rules below and those of `QueueTable` lay it out; what `QueueRow` gives a real row it gets here. */
.row--placeholder {
  position: relative;
  height: var(--row-height);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.row--placeholder > td {
  padding: var(--space-1) var(--space-3);
  vertical-align: middle;
  min-width: 0;
}

.row--placeholder > td.row__tape {
  padding: 0;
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
  display: none;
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
  display: block;
  width: 100%;
  height: var(--row-height);
  background: var(--color-surface-sunken);
}

.placeholder-seal {
  display: inline-block;
  width: 1.75rem;
  height: 1.75rem;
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

/* The list gives way to what is beside it (the detail takes a fixed share of the screen): the less room, the fewer parts, always in the same order. The contact (the quiet second line of the client cell) goes
   first, then the company (the client column), and the assignee last. (`.queue` of the page is the container.) */
@container queue (max-width: 62rem) {
  /* With the detail open the list is about 47.5 rem at 1440px (no product column under 48 rem): box 2 + tape 5 + client 7.5 + status 11 + assignee 6 leave the summary 16 rem (256px). The cells of a table
     narrow their padding to 8px beside the ticket, so at 14px a short subject reads whole beside its number: «OQGYJ-2» (62px), the gap (9px) and «Exportar obras a planilla» (160px) are 231px, with the
     padding 247px. The status takes what its longest catalog word needs; the company and the assignee are what give way, each on its one line. */
  .col-client {
    width: 7.5rem;
  }

  .col-assignee {
    width: 6rem; /* «Sin asignar» (68px at 14px; «Unassigned» 70px) and the cell padding; a name gives way with an ellipsis */
  }

  .col-seal {
    width: 11rem; /* the seal (28px), its gap and «En revisión interna» whole, with the cell padding; a longer custom name gives way with an ellipsis */
  }

  /* Beside an open ticket the «⋯» takes no column: the subject keeps its room. It rides over the end of the row, on the row's own background, shown while the pointer is on
     the row or the focus is in it (the Tab after the number reaches it) and while its menu is open. The right click and Shift+F10 open the same menu all along. */
  .inbox :deep(thead th.col-menu) {
    width: 0;
    padding: 0;
  }

  .inbox :deep(tr.row > td.row__menu) {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    display: flex;
    align-items: center;
    padding-inline: var(--space-1);
    background: inherit;
    opacity: 0;
  }

  /* The box keeps its column here too, and shows while the pointer is on the row or the focus is in it, while it is checked, and on every row once one is (the agent is choosing). The empty cell still marks. */
  .inbox :deep(tr.row > td.row__check) {
    opacity: 0;
  }

  .inbox :deep(tr.row:hover > td.row__check),
  .inbox :deep(tr.row:focus-within > td.row__check),
  .inbox :deep(tr.row > td.row__check:has(:checked)),
  .inbox--selecting :deep(tr.row > td.row__check) {
    opacity: 1;
  }

  .inbox :deep(tr.row:hover > td.row__menu),
  .inbox :deep(tr.row:focus-within > td.row__menu),
  .inbox :deep(tr.row > td.row__menu:has([aria-expanded='true'])) {
    opacity: 1;
  }

  /* 11 rem holds the stamp («Descartado», about 100px) but not its deadline beside it: the deadline goes under the stamp, at its start, instead of out of the cell. */
  .inbox :deep(.row__deadline) {
    display: block;
    margin-inline-start: 0;
    margin-block-start: var(--space-1);
  }

  .inbox :deep(.row__contact--muted) {
    display: none;
  }

  /* ADR-0058 §4: beside an open ticket the subject keeps its room; a clock on time waits for the wide list (or the header of the ticket), the ones that need action stay. */
  .inbox :deep(.row__sla[data-tone='onTime']) {
    display: none;
  }

  /* A table only: the phone's block of lines keeps its own padding and lets a long company wrap. */
  @media (min-width: 48rem) {
    .inbox :deep(tr.row > td:not(.row__tape, .row__check, .row__menu)),
    .inbox :deep(thead th:not(.col-tape, .col-check, .col-menu)) {
      padding-inline: var(--space-2);
    }

    .inbox :deep(.row__company) {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}

/* Beside an open ticket on a very wide screen the list is over 62 rem and keeps its columns, but its rows still take one line: the company ends in an ellipsis, its whole name in its `title`. */
.workspace--open .inbox :deep(.row__company) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The product gives way before the client: on the page of a company or a contact most rows share it. */
@container queue (max-width: 48rem) {
  .col-product,
  .inbox :deep(.row__product),
  .col-field,
  .inbox :deep(.row__field) {
    display: none;
  }
}

@container queue (max-width: 40rem) {
  .col-client,
  .inbox :deep(.row__client) {
    display: none;
  }
}

@container queue (max-width: 30rem) {
  .col-assignee,
  .inbox :deep(.row__assignee) {
    display: none;
  }
}

/*
 * ADR-0102 §5, DESIGN.md (Layout › Rows): the compact density, from 48rem up. Rows are `--row-height-compact` (36 px) and say the number and the subject only: the excerpt
 * goes, unless it stands in for a missing subject. The box keeps its whole cell as its target (36 px, over the 24 px floor), and the container rules still drop columns.
 * Under 48rem the phone's three-line block, 44 px at least, stays as it is.
 */
@media (min-width: 48rem) {
  .inbox-table--compact {
    --row-height: var(--row-height-compact);
  }

  .inbox-table--compact :deep(.row__excerpt:not(.row__excerpt--lead)) {
    display: none;
  }

  /*
   * What a cell holds must fit the 36 px row: no vertical padding, and the row's buttons («⋯») as tall as the row instead of the 44 px tap floor, which would push it to
   * 53 px (the browser test measures it). 36 px stays over the 24 px floor of WCAG 2.2 AA, as the box does.
   */
  .inbox-table--compact :deep(tr.row > td) {
    padding-block: 0;
  }

  .inbox-table--compact :deep(tr.row > td .btn--icon) {
    box-sizing: border-box;
    min-height: 0;
    height: var(--row-height-compact);
  }
}

/* Phone: each ticket is a block of three lines (tape and seal; number and subject, two lines at most; the client and the assignee), on the phone layout of `QueueTable`. */
@media (max-width: 47.99rem) {
  .inbox :deep(.row) {
    grid-template-areas:
      'tape seal'
      'summary summary'
      'client assignee'
      'product product';
  }

  .inbox :deep(.row > td.row__seal) {
    grid-area: seal;
    justify-self: end;
  }

  /* On a phone the summary has two lines: every SLA badge has room again. */
  .inbox :deep(.row__sla[data-tone='onTime']) {
    display: inline-flex;
  }

  /* The company and the contact share one line, as on a desktop; on a phone the contact stays (the container rules above would hide it). */
  .inbox :deep(.row > td.row__client) {
    display: block;
    grid-area: client;
    overflow: hidden;
  }

  .inbox :deep(.row__client .row__contact) {
    display: block;
  }

  /* The product, when the table names it, is a quiet last line. */
  .inbox :deep(.row > td.row__product) {
    display: block;
    grid-area: product;
    padding-block-start: 0;
    font-size: var(--text-xs);
  }

  .inbox :deep(.row > td.row__assignee) {
    display: block;
    grid-area: assignee;
    justify-self: end;
    max-width: 9rem;
    text-align: end;
  }

  /* With the menu, its «⋯» ends the first line, beside the seal. */
  .inbox--menu :deep(.row) {
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-areas:
      'tape seal menu'
      'summary summary summary'
      'client assignee assignee'
      'product product product';
  }

  .inbox :deep(.row > td.row__menu) {
    grid-area: menu;
    padding: 0;
  }

  /* With the boxes, the box of the ticket starts the first line, always there. */
  .inbox--select.inbox--menu :deep(.row) {
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    grid-template-areas:
      'check tape seal menu'
      'summary summary summary summary'
      'client client assignee assignee'
      'product product product product';
  }

  /* A tap wide and high, the whole of it the box's target. */
  .inbox :deep(tr.row > td.row__check) {
    display: grid;
    grid-area: check;
    place-items: center;
    min-width: var(--tap);
    min-height: var(--tap);
    padding: 0;
    opacity: 1;
  }

  /* On a phone the «⋯» is always there, in its own place on the first line. */
  .inbox :deep(tr.row > td.row__menu) {
    position: static;
    opacity: 1;
  }

  /* The block of a placeholder is as tall as a ticket whose summary takes its two lines, the usual one at this width: the summary with its padding (55px, its number's face sets the lines), the assignee a control high. */
  .inbox :deep(tr.row--placeholder > td.row__summary) {
    display: grid;
    align-content: center;
    gap: var(--space-2);
    min-height: 3.4375rem;
  }

  .placeholder-bar--second {
    display: block;
    width: 40%;
  }

  .inbox :deep(tr.row--placeholder > td.row__assignee) {
    display: grid;
    align-content: center;
    min-height: var(--control-height);
  }

  .row--placeholder .row__assignee .placeholder-bar {
    width: 4.5rem;
  }

  .placeholder-tape {
    width: var(--band-width);
  }
}
</style>
