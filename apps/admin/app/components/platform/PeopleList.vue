<script setup lang="ts">
import { ref } from 'vue';
import { agentHueOf } from '../../utils/agent-hue';
import { formatDate } from '../../utils/format';
import type { AgentRow, PersonAct, RoleOfRow } from '../../utils/platform-admin';
import { initialsOf } from '../../utils/select-marks';
import UiAgentMark from '../ui/UiAgentMark.vue';
import PersonAccesses from './PersonAccesses.vue';
import PersonActions from './PersonActions.vue';

/** Each person once, with everything they can do: a table on a desk, a card per person on a phone. */
defineProps<{ rows: readonly AgentRow[] }>();
const emit = defineEmits<{ act: [act: PersonAct, row: AgentRow]; change: [row: AgentRow, role: RoleOfRow]; revoke: [row: AgentRow, role: RoleOfRow] }>();
const { t, locale } = useI18n();

/** The row whose "more actions" menu is open: one at a time, and it closes when an action in it is chosen. */
const openMenu = ref<string>();
const menuToggled = (id: string, open: boolean): void => {
  if (open) openMenu.value = id;
  else if (openMenu.value === id) openMenu.value = undefined;
};

/** What the words under a name say: only what applies. */
function factsOf(row: AgentRow): Array<{ readonly part: string; readonly text: string }> {
  const facts = [
    row.isMe ? { part: 'you', text: t('platform.agents.facts.you') } : undefined,
    row.platformAdmin ? { part: 'platform-admin', text: t('platform.agents.facts.platformAdmin') } : undefined,
    row.privacyOfficer ? { part: 'privacy-officer', text: t('platform.agents.facts.privacyOfficer') } : undefined,
    row.active ? undefined : { part: 'inactive', text: t('platform.agents.facts.inactive') },
    row.active && row.providers.length === 0 && row.invitationExpiresAt === undefined ? { part: 'no-access', text: t('platform.agents.facts.noAccess') } : undefined,
    row.invitationExpiresAt === undefined ? undefined : { part: 'invitation', text: t('platform.agents.facts.invited', { date: formatDate(row.invitationExpiresAt, locale.value) }) },
  ].filter((fact) => fact !== undefined);
  return facts.map((fact, index) => (index === 0 ? { ...fact, text: fact.text.charAt(0).toLocaleUpperCase(locale.value) + fact.text.slice(1) } : fact));
}
</script>

<template>
  <table
    class="cfg-table people"
    role="table"
    :aria-label="t('platform.agents.table')"
  >
    <thead role="rowgroup">
      <tr role="row">
        <th scope="col" role="columnheader" class="people__col-person">
          {{ t('platform.agents.columns.agent') }}
        </th>
        <th scope="col" role="columnheader">
          {{ t('platform.agents.columns.accesses') }}
        </th>
        <th scope="col" role="columnheader" class="people__col-actions">
          <span class="sr-only">{{ t('config.actions') }}</span>
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <tr
        v-for="row in rows"
        :key="row.id"
        role="row"
      >
        <td role="cell">
          <div class="person">
            <UiAgentMark
              class="person__mark"
              size="message"
              :initials="initialsOf(row.name)"
              :src="row.avatar"
              :hue="agentHueOf(row.id)"
            />
            <div class="person__words">
              <span
                class="cfg-strong"
                data-part="name"
              >{{ row.name }}</span>
              <span
                v-if="factsOf(row).length > 0"
                class="cfg-muted person__facts"
                data-part="facts"
              ><template
                v-for="(fact, index) in factsOf(row)"
                :key="fact.part"
              >{{ index === 0 ? '' : ', ' }}<span :data-part="fact.part">{{ fact.text }}</span></template></span>
            </div>
          </div>
        </td>
        <td role="cell">
          <PersonAccesses
            :row="row"
            @change="(role) => emit('change', row, role)"
            @revoke="(role) => emit('revoke', row, role)"
          />
        </td>
        <td role="cell" class="people__actions">
          <PersonActions
            :row="row"
            :open="openMenu === row.id"
            @update:open="(open) => menuToggled(row.id, open)"
            @act="(act) => emit('act', act, row)"
          />
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.cfg-table th.people__col-person {
  width: 27%;
}

.cfg-table th.people__col-actions {
  width: 13rem;
}

.person {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.person__words {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow-wrap: anywhere;
}

.person__facts {
  font-size: var(--text-sm);
}

@media (min-width: 48rem) {
  .people.cfg-table {
    border: 0;
    border-start-start-radius: 0;
    border-start-end-radius: 0; /* the filters are above; the table's own background keeps the card's lower corners */
    box-shadow: none;
  }

  .people.cfg-table thead tr th {
    border-radius: 0;
  }
}

/* A phone: each person is a card of its own, with no column labels; the menu sits at its top corner (PersonActions). */
@media (max-width: 47.99rem) {
  .people.cfg-table {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    background: transparent;
    border: 0;
    box-shadow: none;
  }

  .people.cfg-table tbody {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
  }

  .people.cfg-table tr {
    position: relative;
    padding: var(--space-2) 0;
    background: var(--color-surface);
    border: 1px solid var(--color-line-tint);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-raised);
  }

  .person {
    padding-inline-end: var(--tap);
  }

  .people__actions:empty {
    display: none;
  }
}
</style>
