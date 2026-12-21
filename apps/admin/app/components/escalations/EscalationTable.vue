<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AgentMe, EscalationSummary } from '@tasuke/sdk';
import type { OrderHead } from '../../utils/column-order';
import type { Lookup } from '../../utils/directory';
import { escalationAnnouncementText } from '../../utils/escalation-moves';
import type { EscalationMoves } from '../../utils/escalation-moves';
import { escalationLink } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import { pushToast } from '../../utils/toasts';
import ColumnHead from '../queue/ColumnHead.vue';
import QueueTable from '../queue/QueueTable.vue';
import UiIcon from '../ui/UiIcon.vue';
import EscalationMoveDialog from './EscalationMoveDialog.vue';
import EscalationRow from './EscalationRow.vue';

/**
 * Escalations as the inbox shows tickets (ADR-0161 §1, §2): the sheet of every queue (`QueueTable`) with a column per fact, the same in the queue of a team (`queue`: a row opens the escalation, and an agent of its
 * team takes it from there) and in «Mis derivaciones» (`mine`: a row opens its ticket with the escalations in view, and says its product; each is named from the directory of that product, `lookups`, else `lookup`).
 * The head of a column in `heads` orders the list. A step of a row waits for the API: what it reached is said in a polite live region and a refusal, with its reason, in an alert (a toast: the row stays where it
 * was, with its state); one that asks for words opens the dialog of the detail. The page puts the tabs on the sheet over the head (`top`) and what takes the place of an empty list under them (`instead`). While
 * the list loads for the first time (`loading`) static rows hold the place of the escalations; saying that it loads is the page's.
 * With less room the name of who holds each one goes first and then its team, which the escalation says: the subject, the SLA and the state never go.
 */
const PLACEHOLDER_ROWS = 6;
const props = withDefaults(
  defineProps<{
    items: readonly EscalationSummary[];
    tickets: Readonly<Record<string, QueueTicket | null>>;
    lookup: Lookup;
    lookups?: ReadonlyMap<string, Lookup>;
    now: number;
    variant: 'queue' | 'mine';
    moves: EscalationMoves;
    me?: AgentMe | undefined;
    label?: string;
    productName?: (productId: string) => string | undefined;
    heads?: Readonly<Record<string, OrderHead>>;
    loading?: boolean;
    density?: 'comfortable' | 'compact';
  }>(),
  { lookups: undefined, me: undefined, label: undefined, productName: undefined, heads: () => ({}), loading: false, density: 'comfortable' },
);
defineEmits<{ order: [next: string] }>();
const { t, te } = useI18n();

const team = computed(() => t(props.variant === 'mine' ? 'escalations.table.targetTeam' : 'escalations.table.team'));

/** Each announcement is a new key, so the same words said twice are announced twice; a refusal is an alert of its own, and clears the polite words. */
const said = ref<{ key: string; text: string }>({ key: '', text: '' });
watch(
  () => props.moves.state.announcement,
  (announcement) => {
    if (announcement === undefined) return;
    const text = escalationAnnouncementText(announcement, t, (key) => te(key));
    if (announcement.kind === 'refused') pushToast({ kind: 'error', message: text });
    said.value = { key: `move-${announcement.id}`, text: announcement.kind === 'refused' ? '' : text };
  },
);
</script>

<template>
  <!-- The live region sits beside the table, outside its rows; the wrapper adds no box of its own. -->
  <div
    class="escalation-table"
    :data-density="density"
  >
    <p
      class="sr-only"
      aria-live="polite"
      data-part="move-announcer"
    >
      <span :key="said.key">{{ said.text }}</span>
    </p>
    <QueueTable
      class="escalations"
      :density="density"
      :label="label ?? t('escalations.table.label')"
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
        <ColumnHead
          class="col-tape"
          :label="t('escalations.table.priority')"
          :head="heads.priority"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-ticket"
          :label="t('escalations.table.ticket')"
          :head="heads.subject"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-clock"
          :label="t('escalations.table.sla')"
          :head="heads.due"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-state"
          :label="t('escalations.table.state')"
          :head="heads.state"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-team"
          :label="team"
          :head="heads.team"
          @order="$emit('order', $event)"
        />
        <ColumnHead
          class="col-assignee"
          :label="t('escalations.table.holder')"
          :head="heads.assignee"
          @order="$emit('order', $event)"
        >
          <span class="col-assignee__word">{{ t('escalations.table.holder') }}</span>
          <UiIcon
            v-if="heads.assignee !== undefined"
            class="col-assignee__mark"
            name="user"
            :size="14"
          />
        </ColumnHead>
        <th
          class="col-menu"
          scope="col"
          role="columnheader"
        >
          <span class="sr-only">{{ t('escalations.table.actions') }}</span>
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
          <td class="row__tape" role="cell">
            <span class="placeholder-tape" />
          </td>
          <td class="row__summary" role="cell">
            <span class="placeholder-bar" />
            <span class="placeholder-bar placeholder-bar--second" />
          </td>
          <td class="row__clock" role="cell">
            <span class="placeholder-bar" />
          </td>
          <td class="row__state" role="cell">
            <span class="placeholder-bar placeholder-bar--word" />
          </td>
          <td class="row__team" role="cell">
            <span class="placeholder-bar" />
          </td>
          <td class="row__assignee" role="cell">
            <span class="placeholder-seal" />
          </td>
          <td class="row__menu" role="cell">
            <span class="placeholder-menu" />
          </td>
        </tr>
      </template>
      <EscalationRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        :tickets="tickets"
        :lookup="lookups?.get(item.productId) ?? lookup"
        :now="now"
        :to="escalationLink(item, variant)"
        :moves="moves"
        :me="variant === 'queue' ? me : undefined"
        :product="variant === 'mine' ? productName?.(item.productId) : undefined"
      />
    </QueueTable>
    <EscalationMoveDialog :moves="moves" />
  </div>
</template>

<style scoped>
.escalation-table {
  display: contents;
}

/* The layout of the rows is of every queue (`QueueTable`); here are the state and the team, the columns only an escalation has. */
.escalations {
  --col-state: 11.75rem; /* «Esperando información» */
  --col-team: 10.25rem;
}

.col-state {
  width: var(--col-state);
}

.col-team {
  width: var(--col-team);
}

.escalations :deep(.row--placeholder .placeholder-bar--word) {
  margin-inline-start: 0;
}

@container queue (max-width: 76rem) {
  .escalations {
    --col-team: 9rem;
  }
}

@container queue (max-width: 70rem) {
  .escalations {
    --cols: var(--col-tape) minmax(0, 1fr) [clock] var(--col-clock) var(--col-team) var(--col-assignee) var(--col-menu);
  }

  .escalations :deep(.row__state .row__under) {
    display: none; /* the SLA has the other line of the column */
  }
}

/* Where whoever has it is their mark alone (`QueueTable`), nobody is the empty ring. */
@container queue (min-width: 40.01rem) and (max-width: 62rem) {
  .escalations :deep(.row__assignee .holder__ring) {
    display: inline-grid;
  }

  .escalations :deep(.row__assignee .holder__word) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@container queue (max-width: 54rem) {
  .escalations {
    --col-team: ;
  }

  .escalations :deep(.queue-table > thead th.col-team),
  .escalations :deep(.row > td.row__team) {
    display: none;
  }
}

/* Compact with little room: the SLA and the state have a column each. */
@container queue (min-width: 40.01rem) and (max-width: 70rem) {
  .escalations.queue-sheet--compact {
    --col-clock: 11rem 11rem;
  }

  .escalations.queue-sheet--compact.queue-sheet--moments {
    --col-clock: 13.5rem 11rem;
  }
}

/* A phone has a line for the team, under the subject and what it is about. */
@container queue (max-width: 40rem) {
  .escalations :deep(.row > td.row__team) {
    display: flex;
    flex: 1 0 100%;
    gap: var(--space-1);
    order: 3;
    font-size: var(--text-xs);
    line-height: 1.25rem;
    color: var(--color-ink-muted);
  }

  .escalations :deep(.row__team > .row__under) {
    flex: none;
  }

  .escalations :deep(.row__team > .row__under)::before {
    content: '· ';
  }

  /* «Tomar» is what a phone is for here, so it keeps its word. */
  .escalations :deep(.row__assignee .assignee__take .assignee__name) {
    position: static;
    width: auto;
    height: auto;
    clip-path: none;
  }

  .escalations :deep(.row--placeholder > td.row__team) {
    display: none;
  }
}
</style>
