<script setup lang="ts">
import type { EscalationSummary } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import type { QueueTicket } from '../../utils/escalations';
import { escalationLink } from '../../utils/escalations';
import QueueTable from '../queue/QueueTable.vue';
import EscalationRow from './EscalationRow.vue';

/**
 * Escalations as the inbox shows tickets (`QueueTable`): one dense line per escalation, the priority tape first, then the ticket. A team's queue (ADR-0055 §1, `variant: 'queue'`) goes on with the state and its SLA badge, the
 * level, who took it and when it opened, and a row opens the escalation; the order is the API's (the nearest due level clock first). «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5, `variant: 'mine'`) goes on
 * with the target team, the state with its SLA badge and the age (in the `closed` view, when each one closed), and a row opens its ticket with the escalations in view; it spans products, so each row is named
 * from its product's directory (`lookups`, else `lookup`). Presentational: the page fetches, filters and pages, and gives the time. The columns give way by the width of the nearest `queue` container, which the
 * page sets: in the queue when it opened goes first, then the level, then who took it; in «Mis derivaciones» the team, then the age. The ticket and the state never go.
 */
const props = withDefaults(
  defineProps<{
    items: readonly EscalationSummary[];
    tickets: Readonly<Record<string, QueueTicket | null>>;
    lookup: Lookup;
    lookups?: ReadonlyMap<string, Lookup>;
    now: number;
    label?: string;
    variant?: 'queue' | 'mine';
    closed?: boolean;
  }>(),
  { lookups: undefined, label: undefined, variant: 'queue', closed: false },
);
const { t } = useI18n();
/** Where a row goes: the escalation in a team's queue, its (first) ticket at its escalations in «Mis derivaciones». */
const linkOf = (item: EscalationSummary): string => escalationLink(item, props.variant);
</script>

<template>
  <QueueTable
    class="escalation-table"
    :class="[`escalation-table--${variant}`, { 'escalation-table--closed': closed }]"
    :label="label ?? t('escalations.queue.table.label')"
  >
    <template #head>
      <th
        class="col-tape"
        scope="col"
        role="columnheader"
      >
        {{ t('escalations.queue.table.priority') }}
      </th>
      <th
        scope="col"
        role="columnheader"
      >
        {{ t('escalations.queue.table.summary') }}
      </th>
      <template v-if="variant === 'queue'">
        <th
          class="col-state"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.state') }}
        </th>
        <th
          class="col-level"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.level') }}
        </th>
        <th
          class="col-taker"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.taker') }}
        </th>
        <th
          class="col-opened"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.opened') }}
        </th>
      </template>
      <template v-else>
        <th
          class="col-team"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.mine.columns.team') }}
        </th>
        <th
          class="col-standing"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.mine.columns.state') }}
        </th>
        <th
          class="col-age"
          scope="col"
          role="columnheader"
        >
          {{ t(closed ? 'escalations.mine.columns.closed' : 'escalations.mine.columns.age') }}
        </th>
      </template>
    </template>
    <EscalationRow
      v-for="item in items"
      :key="item.id"
      :item="item"
      :tickets="tickets"
      :lookup="lookups?.get(item.productId) ?? lookup"
      :now="now"
      :variant="variant"
      :to="linkOf(item)"
    />
  </QueueTable>
</template>

<style scoped>
/* Above a phone every subject starts at one x, whatever the number and its «+N» measure: the slot holds «ACME-1234 +1» (115px at 14px); a longer one pushes its own subject, never into the number. */
@media (min-width: 48rem) {
  .escalation-table :deep(.row__text > .row__number),
  .escalation-table :deep(.row__id) {
    display: inline-block;
    min-inline-size: 7.5rem;
  }
}

.col-level {
  width: 4rem; /* the head «Nivel» (about 33px at 13px) and the cell padding, above a number */
}

.col-taker {
  width: 9rem;
}

.col-opened {
  width: 6rem;
}

.col-team {
  width: 12rem; /* «Datos e integraciones» (about 145px at 14px) and the cell padding, with room for a longer name */
}

.col-state,
.col-standing {
  /* The longest pair that can meet, on one line: «Pendiente» (84px at 14px) and «En riesgo · vence en 23 h 59 min» (208px at 13px), the gap (8px) and the cell padding (24px): 324px.
     «Esperando información» (167px) always pauses its clock (ADR-0058), so it only meets «En pausa» (72px): 271px. English is shorter («In progress» and «At risk · due in 23 h 59 min»: 298px).
     Breached ones are shorter («Pendiente» and «Vencido hace 123 d 23 h»: 278px). Anything longer (a new state, another language) wraps the badge under the state, never out of the cell. */
  width: 20.5rem;
}

.col-age {
  width: 6.5rem; /* the head «Antigüedad» (about 70px at 13px; «Age» is shorter) above «59 min» or «365 d», and the cell padding: 94px */
}

.escalation-table--closed .col-age {
  width: 11rem; /* «Cerrada el 30 sept 2026» (148px at 14px; «Closed on Sep 30, 2026» is 144px) and the cell padding */
}

/* The less room, the fewer parts, always in the same order, so the subject keeps about 240 px: the summary keeps 24.5 rem (the slot of the number, 8 px, the cell padding) beside the band (5 rem), the sheet's inset
   (1.5 rem, the sheet of `QueueFrame`, the `queue` container) and the other columns.
   Team queue, in rem: state + level + taker + opened = 39.5, so when it opened goes at 70.5; then the level at 64.5; then the state narrows at 60.5 and who took it at 51. */
@container queue (max-width: 70.5rem) {
  .col-opened,
  .escalation-table :deep(.row__opened) {
    display: none;
  }
}

@container queue (max-width: 64.5rem) {
  .col-level,
  .escalation-table :deep(.row__level) {
    display: none;
  }
}

/* The state narrows to what the longest chip takes (167px and the padding), so the badge goes under it and its own words wrap where they must. A row with a badge takes two lines here. Who took it narrows with it. */
@container queue (max-width: 60.5rem) {
  .escalation-table--queue .col-state {
    width: 12.5rem;
  }

  .col-taker {
    width: 7.5rem;
  }

  .escalation-table--queue :deep(.row__standing .sla) {
    white-space: normal;
  }
}

@container queue (max-width: 51rem) {
  .col-taker,
  .escalation-table :deep(.row__taker) {
    display: none;
  }
}

/* «Mis derivaciones», open: team + state + age = 39 rem, so the team goes at 70; then the state narrows at 58; then the age goes at 50. */
@container queue (max-width: 70rem) {
  .col-team,
  .escalation-table :deep(.row__team) {
    display: none;
  }
}

@container queue (max-width: 58rem) {
  .escalation-table--mine .col-standing {
    width: 12.5rem;
  }

  .escalation-table--mine :deep(.row__standing .sla) {
    white-space: normal;
  }
}

@container queue (max-width: 50rem) {
  .escalation-table--mine .col-age,
  .escalation-table--mine :deep(.row__age) {
    display: none;
  }
}

/* Closed, when it closed takes 11 rem: the team goes at 74.5 and the state narrows at 62.5. The date is what this view is for, so it stays down to 51 rem, where the subject has about 190 px. */
@container queue (max-width: 74.5rem) {
  .escalation-table--closed .col-team,
  .escalation-table--closed :deep(.row__team) {
    display: none;
  }
}

@container queue (max-width: 62.5rem) {
  .escalation-table--closed .col-standing {
    width: 12.5rem;
  }

  .escalation-table--closed :deep(.row__standing .sla) {
    white-space: normal;
  }
}

@container queue (max-width: 51rem) {
  .escalation-table--closed .col-age,
  .escalation-table--closed :deep(.row__age) {
    display: none;
  }
}

/* Phone: each escalation is a block of lines, on the phone layout of `QueueTable`: tape and, across from it, the level in the queue or the age in «Mis derivaciones»; number and subject, two lines at most; the state and
   its badge on a line of their own, since together they can measure 300 px (the badge goes under the state where they do not fit); then, in the queue, who took it and when it opened; in «Mis derivaciones», the team. */
@media (max-width: 47.99rem) {
  /* ADR-0155: the two lines of the summary are its text's, so the topic and the tags of the ticket stay in view under a subject that takes both. */
  .escalation-table :deep(.row > td.row__summary) {
    display: block;
    -webkit-line-clamp: none;
    line-clamp: none;
  }

  .escalation-table :deep(.row__text) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }

  .escalation-table--mine :deep(.row) {
    grid-template-areas:
      'tape age'
      'summary summary'
      'state state'
      'team team';
  }

  .escalation-table :deep(.row > td.row__team) {
    grid-area: team;
  }

  .escalation-table :deep(.row > td.row__age) {
    grid-area: age;
    justify-self: end;
    text-align: end;
  }

  .escalation-table--queue :deep(.row) {
    grid-template-areas:
      'tape level'
      'summary summary'
      'state state'
      'taker opened';
  }

  .escalation-table :deep(.row > td.row__state) {
    grid-area: state;
  }

  .escalation-table :deep(.row > td.row__taker) {
    grid-area: taker;
  }

  .escalation-table :deep(.row > td.row__level) {
    grid-area: level;
    justify-self: end;
    text-align: end;
  }

  .escalation-table :deep(.row > td.row__opened) {
    grid-area: opened;
    justify-self: end;
    text-align: end;
  }
}
</style>
