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

/**
 * The inbox as a white table on the canvas (`QueueTable`): one ticket per row (`TicketRow`), each fact in a column (ADR-0159 §3). Whoever shows it
 * says where a ticket opens (`ticketLink`). The pages of a company and of a contact show it too: tickets of every product of the viewer, each named from its product's directory (`lookups`, else `lookup`; `products` adds their column), in an order of their own
 * (no `heads`), and on the page of one customer without the client (`hideClient`). The rows are laid out by `QueueTable`, by the width of the `queue` container the page sets. The inbox gives every row the context menu of its ticket (`menu`), in a last column named for assistive technology only; with the page's `moves` the menu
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
      }"
      :style="{ '--fields': fieldColumns.length }"
      :density="density"
      :clock="!hideSla"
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
  display: contents;
}

/* The layout of the rows is of every queue (`QueueTable`); here are the columns only the inbox has: the box of a bulk action, the product, the agent's own fields and the last message. */
.inbox {
  --col-check: ; /* nothing, unless the list has that column: the grid of the narrow rows is written with these */
  --col-last: 7.5rem;
  --col-field: 8rem; /* ADR-0118 §10: a custom field's value, cut with an ellipsis */
}

.inbox--select {
  --col-check: 2.75rem;
}

.inbox:not(.inbox--menu) {
  --col-menu: ;
}

.col-check {
  width: var(--col-check);
}

.col-seal {
  width: 12.5rem; /* the seal and «Esperando a proveedor»; the stamp and its deadline */
}

.col-product {
  width: 8rem;
}

.col-field {
  width: var(--col-field);
}

.col-field__word {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-last {
  width: var(--col-last);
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

.placeholder-box {
  display: inline-block;
  width: 1.125rem;
  height: 1.125rem;
  vertical-align: middle;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

@container queue (max-width: 76rem) {
  .inbox {
    --col-last: 6.75rem;
  }

  .col-seal {
    width: 10.75rem;
  }
}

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

  .inbox :deep(.queue-table > thead th.col-check) {
    align-self: stretch;
    justify-content: center;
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

  /* The stamp and its deadline, one over the other: the column is narrower than the two side by side. */
  .inbox :deep(.row__deadline) {
    display: block;
    margin-inline-start: 0;
  }
}

/* Beside an open ticket the last message and the tags wait for the wide list. */
@container queue (max-width: 62rem) {
  .inbox {
    --col-last: ;
  }

  .inbox--fields :deep(.queue-table) {
    min-width: calc(40rem + var(--fields) * var(--col-field));
  }

  .inbox :deep(.queue-table > thead th.col-last),
  .inbox :deep(.row > td.row__last),
  .inbox :deep(.ticket__tags) {
    display: none;
  }
}

/* Compact beside an open ticket: the status is its seal alone in a column of its own, and its name is for its title and assistive technology. */
@container queue (min-width: 40.01rem) and (max-width: 70rem) {
  .inbox-table--compact .inbox:not(.inbox--no-sla) {
    --col-clock: 11.75rem 3rem;
  }

  .inbox-table--compact .inbox.queue-sheet--moments:not(.inbox--no-sla) {
    --col-clock: 13.5rem 3rem;
  }

  .inbox-table--compact .inbox:not(.inbox--no-sla) :deep(.row__seal .seal__word) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .inbox-table--compact .inbox:not(.inbox--no-sla) .placeholder-bar--word {
    display: none;
  }

  .inbox-table--compact :deep(.row__deadline) {
    display: inline;
    margin-inline-start: var(--space-2);
  }
}

/* On a phone the box keeps the leading edge of the whole block as its target, and the agent's own columns have no line. */
@container queue (max-width: 40rem) {
  .inbox--fields :deep(.queue-sheet__frame) {
    overflow-x: visible;
  }

  .inbox--fields :deep(.queue-table) {
    min-width: 0;
  }

  .inbox--select :deep(.row) {
    padding-inline-start: var(--tap);
  }

  .inbox :deep(tr.row > td.row__check) {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    align-items: start;
    width: var(--tap);
    padding-block-start: var(--space-2);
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

  .inbox :deep(.row__seal .seal) {
    --seal-diameter: 1.625rem;
  }

  .inbox :deep(.row__seal .seal__word) {
    font-size: var(--text-sm);
  }

  .inbox:not(.inbox--menu) :deep(.row > td.row__seal),
  .inbox:not(.inbox--menu) :deep(.row > td.row__assignee) {
    padding-block-end: var(--space-2);
  }

  .inbox :deep(.row > td.row__field) {
    display: none;
  }
}
</style>
