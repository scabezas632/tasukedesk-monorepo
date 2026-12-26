<script setup lang="ts">
import { APPLICATION_ICONS } from '../../utils/applications';
import type { AgentRow, RoleOfRow } from '../../utils/platform-admin';
import UiChip from '../ui/UiChip.vue';
import UiIcon from '../ui/UiIcon.vue';

/** What a person can do: one line per application they use, with a chip per product and role, which changes or removes it. Nobody's role is hidden. */
defineProps<{ row: AgentRow }>();
const emit = defineEmits<{ change: [role: RoleOfRow]; revoke: [role: RoleOfRow] }>();
const { t } = useI18n();
const roleLabel = (role: string): string => t(`platform.roles.${role}`);
</script>

<template>
  <ul
    v-if="row.accesses.length > 0"
    class="accesses"
  >
    <li
      v-for="line in row.accesses"
      :key="line.key"
      class="access"
      data-part="access"
    >
      <span
        class="access__application"
        data-part="application"
      >
        <UiIcon
          :name="line.key === 'all' ? 'grid' : APPLICATION_ICONS[line.key]"
          :size="16"
        />
        {{ line.key === 'all' ? t('platform.agents.allLine') : t(`shell.applications.${line.key}`) }}
      </span>
      <span
        v-if="line.administers"
        class="cfg-muted access__administers"
        data-part="administers"
      >{{ t('platform.agents.administersShirase') }}</span>
      <ul
        v-else
        class="cfg-chips"
      >
        <UiChip
          v-for="role in line.roles"
          :key="`${role.productId}-${role.role}`"
          class="access__chip"
          data-part="role"
          :edit-label="row.canAdminister && line.key !== 'shirase' ? t('platform.agents.changeRoleOf', { name: row.name, product: role.productName, role: roleLabel(role.role) }) : undefined"
          :remove-label="row.canAdminister ? t(line.key === 'shirase' ? 'platform.agents.revokePublisherOf' : 'platform.agents.revokeRoleOf', { name: row.name, role: roleLabel(role.role), product: role.productName }) : undefined"
          edit-part="change-role"
          remove-part="revoke-role"
          @edit="emit('change', role)"
          @remove="emit('revoke', role)"
        >
          <span class="chip__text"><template v-if="role.productName"><span class="chip__part">{{ role.productName }}</span> · </template><span class="chip__part">{{ roleLabel(role.role) }}</span></span>
        </UiChip>
      </ul>
    </li>
  </ul>
  <span
    v-else
    class="cfg-muted"
    data-part="no-roles"
  >{{ t('platform.agents.noRoles') }}</span>
</template>

<style scoped>
.accesses {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.access {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.access__application {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  width: 6rem;
  min-height: 2rem;
  font-size: var(--text-sm);
  font-weight: 700;
}

.access .cfg-chips {
  flex: 1 1 0;
  min-width: 0;
  gap: var(--space-2);
}

.access__chip {
  max-width: 100%;
  min-height: 2rem;
}

.access__administers {
  align-self: center;
  min-width: 0;
}

/* A role breaks between the product and the role, and inside one of them only when it has no room of its own. */
.chip__part {
  display: inline-block;
  overflow-wrap: anywhere;
}

/* A finger needs the whole target. */
@media (pointer: coarse) {
  .access__chip :deep(.chip__action) {
    min-width: var(--tap);
    min-height: var(--tap);
  }
}

@media (max-width: 47.99rem) {
  .access {
    gap: var(--space-2);
  }

  .access__application {
    width: 4.25rem;
  }
}

@media (max-width: 22rem) {
  .access {
    flex-direction: column;
    gap: var(--space-1);
  }

  .access .cfg-chips {
    flex: none;
  }
}
</style>
