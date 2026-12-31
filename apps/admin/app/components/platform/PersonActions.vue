<script setup lang="ts">
import { computed } from 'vue';
import type { AgentRow, PersonAct } from '../../utils/platform-admin';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';

/**
 * What can be done with a person. One action stays in sight, the one an agent in that state needs next: an invitation while they have no way to sign in, a role once they have
 * one; the rest is in «Más acciones», deactivating last and apart. Your own account has only the menu, with linking and inviting and why the rest is not there (ADR-0069 §1).
 * A deactivated person is only offered their way back.
 */
const props = defineProps<{ row: AgentRow; open: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; act: [act: PersonAct] }>();
const { t } = useI18n();

const needsInvitation = computed(() => props.row.providers.length === 0 && props.row.invitationExpiresAt === undefined);
</script>

<template>
  <div
    v-if="row.active"
    class="person-actions"
    data-part="actions"
  >
    <UiButton
      v-if="row.canAdminister && needsInvitation"
      class="person-actions__main"
      variant="quiet"
      data-part="invite"
      :aria-label="t('platform.agents.inviteOf', { name: row.name })"
      @click="emit('act', 'invite')"
    >
      {{ t('platform.agents.inviteShort') }}
    </UiButton>
    <UiButton
      v-else-if="row.canAdminister"
      class="person-actions__main"
      variant="quiet"
      data-part="grant-role"
      :aria-label="t('platform.agents.grantRoleOf', { name: row.name })"
      @click="emit('act', 'grant')"
    >
      <span class="person-actions__words">
        <UiIcon
          name="plus"
          :size="18"
        />
        {{ t('platform.agents.grantRole') }}
      </span>
    </UiButton>
    <UiMenu
      class="person-actions__menu"
      :open="open"
      :label="t('platform.agents.moreActionsOf', { name: row.name })"
      data-part="more-actions"
      layer
      panel-class="more__panel"
      @update:open="(next: boolean) => emit('update:open', next)"
    >
      <template #trigger>
        <UiIcon name="more" />
      </template>
      <template #default="{ choose }">
        <div class="menu__items">
          <UiButton
            variant="quiet"
            data-part="link-identity"
            :aria-label="t('platform.agents.linkIdentityOf', { name: row.name })"
            @click="choose(() => emit('act', 'link'))"
          >
            {{ t('platform.agents.linkIdentity') }}
          </UiButton>
          <UiButton
            v-if="!row.canAdminister || !needsInvitation"
            variant="quiet"
            data-part="invite"
            :aria-label="t('platform.agents.inviteOf', { name: row.name })"
            @click="choose(() => emit('act', 'invite'))"
          >
            {{ t('platform.agents.invite') }}
          </UiButton>
          <UiButton
            v-if="row.invitationExpiresAt !== undefined"
            variant="quiet"
            data-part="revoke-invitation"
            :aria-label="t('platform.agents.revokeInvitationOf', { name: row.name })"
            @click="choose(() => emit('act', 'revokeInvitation'))"
          >
            {{ t('platform.agents.revokeInvitation') }}
          </UiButton>
          <template v-if="row.canAdminister">
            <UiButton
              v-if="needsInvitation"
              variant="quiet"
              data-part="grant-role"
              :aria-label="t('platform.agents.grantRoleOf', { name: row.name })"
              @click="choose(() => emit('act', 'grant'))"
            >
              {{ t('platform.agents.grantRole') }}
            </UiButton>
            <UiButton
              variant="quiet"
              data-part="toggle-platform-admin"
              :aria-label="t(row.platformAdmin ? 'platform.agents.removePlatformAdminOf' : 'platform.agents.makePlatformAdminOf', { name: row.name })"
              @click="choose(() => emit('act', 'platformAdmin'))"
            >
              {{ t(row.platformAdmin ? 'platform.agents.removePlatformAdmin' : 'platform.agents.makePlatformAdmin') }}
            </UiButton>
            <UiButton
              variant="quiet"
              data-part="toggle-privacy-officer"
              :aria-label="t(row.privacyOfficer ? 'platform.agents.removePrivacyOfficerOf' : 'platform.agents.makePrivacyOfficerOf', { name: row.name })"
              @click="choose(() => emit('act', 'privacyOfficer'))"
            >
              {{ t(row.privacyOfficer ? 'platform.agents.removePrivacyOfficer' : 'platform.agents.makePrivacyOfficer') }}
            </UiButton>
            <div
              class="more__danger"
              data-part="danger-zone"
            >
              <UiButton
                v-if="row.avatar !== undefined"
                variant="quiet"
                data-part="remove-avatar"
                :aria-label="t('platform.agents.removeAvatarOf', { name: row.name })"
                @click="choose(() => emit('act', 'removeAvatar'))"
              >
                {{ t('platform.agents.removeAvatar') }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="deactivate"
                :aria-label="t('platform.agents.deactivateOf', { name: row.name })"
                @click="choose(() => emit('act', 'deactivate'))"
              >
                {{ t('platform.agents.deactivate') }}
              </UiButton>
            </div>
          </template>
          <p
            v-else
            class="cfg-muted person-actions__self"
            data-part="self-note"
          >
            {{ t('platform.agents.selfNote') }}
          </p>
        </div>
      </template>
    </UiMenu>
  </div>
  <div
    v-else-if="row.canReactivate"
    class="person-actions"
    data-part="actions"
  >
    <UiButton
      variant="secondary"
      data-part="reactivate"
      :aria-label="t('platform.agents.reactivateOf', { name: row.name })"
      @click="emit('act', 'reactivate')"
    >
      {{ t('platform.agents.reactivate') }}
    </UiButton>
  </div>
</template>

<style scoped>
.person-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1);
}

.person-actions__words {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.person-actions :deep(.more__panel) {
  width: max-content; /* the same width wherever the layer lands */
  min-width: 16rem;
  max-width: calc(100vw - var(--space-6));
  padding: var(--space-1);
  text-align: start;
}

.more__danger {
  padding-top: var(--space-1);
  border-top: 1px solid var(--color-line);
}

.person-actions__self {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  border-top: 1px solid var(--color-line);
}

/* On a phone the menu sits at the top corner of the person's card and the action stays at its foot. */
@media (max-width: 47.99rem) {
  .person-actions {
    justify-content: flex-start;
  }

  .person-actions__main {
    margin-inline-start: calc(-1 * var(--space-4)); /* its words line up with the card's */
  }

  .person-actions__menu {
    position: absolute;
    inset-block-start: var(--space-2);
    inset-inline-end: var(--space-2);
  }
}
</style>
