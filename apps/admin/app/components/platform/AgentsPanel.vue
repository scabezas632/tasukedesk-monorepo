<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Agent } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { InvitationProvider, IssuedInvitation } from '../../utils/agent-invitations';
import type { ApplicationId } from '../../utils/applications';
import type { ConfigAction } from '../../utils/config-actions';
import { agentRows, isDojoRole } from '../../utils/platform-admin';
import type { AgentRow, PersonAct, ProductChoice, RoleOfRow } from '../../utils/platform-admin';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import PeopleFilters from './PeopleFilters.vue';
import PeopleList from './PeopleList.vue';
import PeopleRegisterDialog from './PeopleRegisterDialog.vue';
import PersonAvatarDialog from './PersonAvatarDialog.vue';
import PersonGrantDialog from './PersonGrantDialog.vue';
import PersonInviteDialog from './PersonInviteDialog.vue';
import PersonLinkDialog from './PersonLinkDialog.vue';
import PersonRoleDialog from './PersonRoleDialog.vue';

/**
 * The people of the organization («Personas», ADR-0170 §9) and what its administrator does to them: register one, link the identity they sign in with, give or remove a role per product, make or unmake a platform
 * administrator, deactivate, and hand them a one-time link to link the account they sign in with themselves (ADR-0069). On your own account no role is given, changed or removed,
 * the platform mark is not toggled and it is not deactivated; linking an identity and inviting to link one are offered on it as on any active agent
 * (ADR-0069 §1). The image of another active agent can be removed, never replaced, with a reason the agent is told (ADR-0102 §2.10); your own is removed from your
 * profile. A deactivated agent is offered only its reactivation. Each agent is told by name and each product by its name; no e-mail
 * is ever asked for or shown. The API decides every rule and a refusal is said in words where it happened.
 */
const props = withDefaults(defineProps<{
  agents: readonly Agent[];
  products: readonly ProductChoice[];
  providers: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  meId: string | undefined;
  submit: SubmitAction;
  search: string;
  application: ApplicationId | '';
  productId: string;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: string;
  /** The rows on screen are the last ones read: a reload failed. */
  stale?: boolean;
  /** Another search is being read, or could not be: the filters stay and the list makes way. */
  loading?: boolean;
  error?: string;
  /** Whether the sign-in providers of the panel are being read, were read, or could not be read (a failure is never "none configured"). */
  providersStatus?: 'ready' | 'loading' | 'error';
  providersError?: string;
  /** Issues an invitation (ADR-0069 §10); the link it answers is shown once and kept nowhere. */
  issueInvitation: (agentId: string, provider: string) => Promise<IssuedInvitation>;
  /** The organization's providers an invitation can be bound to (`invitationProvidersOf`), and whether they are being read, were read, or could not be read. */
  inviteProviders?: readonly InvitationProvider[];
  inviteProvidersStatus?: 'ready' | 'loading' | 'error';
  inviteProvidersError?: string;
}>(), { loadMoreError: undefined, stale: false, loading: false, error: undefined, providersStatus: 'ready', providersError: undefined, inviteProviders: () => [], inviteProvidersStatus: 'ready', inviteProvidersError: undefined });
const emit = defineEmits<{
  'update:search': [text: string];
  'update:application': [application: ApplicationId | ''];
  'update:productId': [productId: string];
  'load-more': [];
  reload: [];
  retry: [];
  'retry-providers': [];
  'retry-invite-providers': [];
  invited: [];
}>();
const { t } = useI18n();

const rows = computed(() => agentRows(props.agents, props.products, props.meId));
const narrowed = computed(() => props.search.trim() !== '' || props.application !== '' || props.productId !== '');

// The dialogs: each holds the person it is about while it is open.
const registering = ref(false);
const granting = ref<AgentRow>();
const changing = ref<{ readonly row: AgentRow; readonly role: RoleOfRow }>();
const linking = ref<AgentRow>();
const inviting = ref<AgentRow>();
const removingAvatar = ref<AgentRow>();

// What is asked before it is done: removing a role, the platform mark, deactivating.
interface Confirmation {
  readonly title: string;
  readonly text: string;
  readonly submitLabel: string;
  readonly action: ConfigAction;
}
const confirming = ref<Confirmation>();
const confirmAction = useDialogAction(props.submit);
function confirm(next: Confirmation): void {
  confirmAction.reset();
  confirming.value = next;
}
function askRevoke(row: AgentRow, role: RoleOfRow): void {
  if (role.role === 'PUBLISHER') {
    const params = { name: row.name };
    return confirm({ title: t('platform.agents.revokeTitle', params), text: t('platform.agents.revokeTextPublisher', params), submitLabel: t('platform.agents.revokeSubmit'), action: { kind: 'agent.revokePublisher', agentId: row.id } });
  }
  const dojo = isDojoRole(role.role);
  const params = { name: row.name, role: t(`platform.roles.${role.role}`), product: role.productName };
  confirm({ title: t('platform.agents.revokeTitle', params), text: t(dojo ? 'platform.agents.revokeTextDojo' : 'platform.agents.revokeText', params), submitLabel: t('platform.agents.revokeSubmit'), action: { kind: dojo ? 'agent.revokeKnowledgeRole' : 'agent.revokeRole', agentId: row.id, productId: role.productId } });
}
function askPlatformAdmin(row: AgentRow): void {
  const prefix = row.platformAdmin ? 'unmark' : 'mark';
  confirm({
    title: t(`platform.agents.${prefix}Title`, { name: row.name }),
    text: t(`platform.agents.${prefix}Text`),
    submitLabel: t(`platform.agents.${prefix}Submit`),
    action: { kind: 'agent.platformAdmin', agentId: row.id, platformAdmin: !row.platformAdmin },
  });
}
function askPrivacyOfficer(row: AgentRow): void {
  const prefix = row.privacyOfficer ? 'unmarkPrivacy' : 'markPrivacy';
  confirm({
    title: t(`platform.agents.${prefix}Title`, { name: row.name }),
    text: t(`platform.agents.${prefix}Text`),
    submitLabel: t(`platform.agents.${prefix}Submit`),
    action: { kind: 'agent.privacyOfficer', agentId: row.id, privacyOfficer: !row.privacyOfficer },
  });
}
function askDeactivate(row: AgentRow): void {
  confirm({ title: t('platform.agents.deactivateTitle', { name: row.name }), text: t('platform.agents.deactivateText'), submitLabel: t('platform.agents.deactivateSubmit'), action: { kind: 'agent.deactivate', agentId: row.id } });
}
function askRevokeInvitation(row: AgentRow): void {
  confirm({
    title: t('platform.agents.revokeInvitationTitle', { name: row.name }),
    text: t('platform.agents.revokeInvitationText'),
    submitLabel: t('platform.agents.revokeInvitationSubmit'),
    action: { kind: 'agent.revokeInvitation', agentId: row.id },
  });
}
function askReactivate(row: AgentRow): void {
  confirm({ title: t('platform.agents.reactivateTitle', { name: row.name }), text: t('platform.agents.reactivateText'), submitLabel: t('platform.agents.reactivateSubmit'), action: { kind: 'agent.reactivate', agentId: row.id } });
}
async function runConfirmed(): Promise<void> {
  const current = confirming.value;
  if (current !== undefined && (await confirmAction.run(current.action))) confirming.value = undefined;
}

const ACTS: Readonly<Record<PersonAct, (row: AgentRow) => void>> = {
  grant: (row) => (granting.value = row),
  link: (row) => (linking.value = row),
  invite: (row) => (inviting.value = row),
  revokeInvitation: askRevokeInvitation,
  platformAdmin: askPlatformAdmin,
  privacyOfficer: askPrivacyOfficer,
  removeAvatar: (row) => (removingAvatar.value = row),
  deactivate: askDeactivate,
  reactivate: askReactivate,
};
</script>

<template>
  <div class="panel">
    <ConfigPageAction>
      <UiButton
        data-part="register"
        @click="registering = true"
      >
        {{ t('platform.agents.register') }}
      </UiButton>
    </ConfigPageAction>

    <UiNotice
      v-if="stale"
      tone="warning"
      data-part="stale"
    >
      {{ t('platform.more.stale') }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="reload"
          @click="emit('reload')"
        >
          {{ t('platform.more.reload') }}
        </UiButton>
      </template>
    </UiNotice>

    <div
      class="panel__card"
      data-part="people"
    >
      <PeopleFilters
        :search="search"
        :application="application"
        :product-id="productId"
        :products="products"
        @update:search="(text) => emit('update:search', text)"
        @update:application="(next) => emit('update:application', next)"
        @update:product-id="(next) => emit('update:productId', next)"
      />
      <UiState
        v-if="loading"
        kind="loading"
        :title="t('config.loading')"
      />
      <UiState
        v-else-if="error"
        kind="error"
        :code="error"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="retry"
            @click="emit('retry')"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="rows.length === 0"
        kind="empty"
        :title="narrowed ? t('platform.agents.emptyFiltered.title') : t('platform.agents.empty.title')"
        :description="narrowed ? t('platform.agents.emptyFiltered.text') : t('platform.agents.empty.text')"
      />
      <PeopleList
        v-else
        :rows="rows"
        @act="(act, row) => ACTS[act](row)"
        @change="(row, role) => (changing = { row, role })"
        @revoke="askRevoke"
      />
    </div>

    <div
      v-if="hasMore && !loading && !error"
      class="more"
    >
      <p
        v-if="loadMoreError"
        role="alert"
        data-part="load-more-error"
      >
        {{ t('platform.more.failed') }}
      </p>
      <UiButton
        variant="secondary"
        data-part="load-more"
        :busy="loadingMore"
        @click="emit('load-more')"
      >
        {{ t(loadMoreError ? 'platform.more.retry' : 'platform.more.load') }}
      </UiButton>
    </div>

    <PeopleRegisterDialog
      :open="registering"
      :submit="submit"
      @close="registering = false"
    />
    <PersonGrantDialog
      :row="granting"
      :products="products"
      :initial-application="application"
      :submit="submit"
      @close="granting = undefined"
    />
    <PersonRoleDialog
      :changing="changing"
      :submit="submit"
      @close="changing = undefined"
    />
    <PersonLinkDialog
      :row="linking"
      :providers="providers"
      :status="providersStatus"
      :error="providersError"
      :submit="submit"
      @close="linking = undefined"
      @retry="emit('retry-providers')"
    />
    <PersonInviteDialog
      :row="inviting"
      :issue-invitation="issueInvitation"
      :providers="inviteProviders"
      :status="inviteProvidersStatus"
      :error="inviteProvidersError"
      @close="inviting = undefined"
      @invited="emit('invited')"
      @retry="emit('retry-invite-providers')"
    />
    <PersonAvatarDialog
      :row="removingAvatar"
      :submit="submit"
      @close="removingAvatar = undefined"
    />
    <ConfigDialog
      :open="confirming !== undefined"
      :title="confirming?.title ?? ''"
      :submit-label="confirming?.submitLabel ?? ''"
      :busy="confirmAction.busy.value"
      :error="confirmAction.error.value"
      @submit="runConfirmed"
      @close="confirming = undefined"
    >
      <p>{{ confirming?.text }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
}

/* The filters and the list are one raised surface; on a phone each person is a card of its own (PeopleList). */
.panel__card {
  min-width: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

@media (max-width: 47.99rem) {
  .panel__card {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    background: transparent;
    border: 0;
    box-shadow: none;
  }
}

.more {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
</style>
