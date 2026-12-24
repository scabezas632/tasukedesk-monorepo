<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Agent } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { ConfigAction } from '../../utils/config-actions';
import type { InvitationProvider, IssuedInvitation } from '../../utils/agent-invitations';
import { formatDate } from '../../utils/format';
import { problemMessageKey } from '../../utils/problem';
import { agentRows, AVATAR_REMOVAL_REASONS, cleanAgentName, cleanEmail, cleanSubject, grantableProducts, isAvatarRemovalReason } from '../../utils/platform-admin';
import type { AgentRow, DeskRole, DojoRole, ProductChoice } from '../../utils/platform-admin';
import type { ApplicationId } from '../../utils/applications';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiChip from '../ui/UiChip.vue';
import UiFieldHelp from '../ui/UiFieldHelp.vue';
import UiInput from '../ui/UiInput.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiAgentMark from '../ui/UiAgentMark.vue';
import { agentHueOf } from '../../utils/agent-hue';
import { initialsOf } from '../../utils/select-marks';
import InvitationLinkDialog from './InvitationLinkDialog.vue';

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
  /** The application whose roles are shown and given: a person has one in Desk and another in Dojo. */
  application?: ApplicationId;
  providers: ReadonlyArray<{ readonly name: string; readonly label: string }>;
  meId: string | undefined;
  submit: SubmitAction;
  filter: string;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: string;
  /** The rows on screen are the last ones read: a reload failed. */
  stale?: boolean;
  /** Whether the sign-in providers of the panel are being read, were read, or could not be read (a failure is never "none configured"). */
  providersStatus?: 'ready' | 'loading' | 'error';
  providersError?: string;
  /** Issues an invitation (ADR-0069 §10); the link it answers is shown once and kept nowhere. */
  issueInvitation: (agentId: string, provider: string) => Promise<IssuedInvitation>;
  /** The organization's providers an invitation can be bound to (`invitationProvidersOf`), and whether they are being read, were read, or could not be read. */
  inviteProviders?: readonly InvitationProvider[];
  inviteProvidersStatus?: 'ready' | 'loading' | 'error';
  inviteProvidersError?: string;
}>(), { application: 'desk', loadMoreError: undefined, stale: false, providersStatus: 'ready', providersError: undefined, inviteProviders: () => [], inviteProvidersStatus: 'ready', inviteProvidersError: undefined });
const emit = defineEmits<{ 'update:filter': [productId: string]; 'load-more': []; reload: []; 'retry-providers': []; 'retry-invite-providers': []; invited: [] }>();
const { t, te, locale } = useI18n();

const rows = computed(() => agentRows(props.agents, props.products, props.meId, props.application));
const filterOptions = computed(() => [...props.products].sort((a, b) => a.name.localeCompare(b.name)).map((product) => ({ value: product.id, label: product.name })));
const roleLabel = (role: string): string => t(`platform.roles.${role}`);
// ADR-0121 §1: from the least role, the read-only «Lector», up; a new role still starts as AGENT. ADR-0170 §9: Dojo has two of its own, and a new one starts as the least.
const DESK_ROLES: readonly DeskRole[] = ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'];
const DOJO_ROLES: readonly DojoRole[] = ['AUTHOR', 'EDITOR'];
const isDojoRole = (role: DeskRole | DojoRole): role is DojoRole => (DOJO_ROLES as readonly string[]).includes(role);
const inDojo = computed(() => props.application === 'dojo');
const roleOptions = computed(() => (inDojo.value ? DOJO_ROLES : DESK_ROLES).map((value) => ({ value, label: roleLabel(value) })));

// Registering.
const registering = ref(false);
const registerAction = useDialogAction(props.submit);
const newName = ref('');
const newEmail = ref('');
const nameError = ref<string>();
const emailError = ref<string>();
function openRegister(): void {
  newName.value = '';
  newEmail.value = '';
  nameError.value = undefined;
  emailError.value = undefined;
  registerAction.reset();
  registering.value = true;
}
async function register(): Promise<void> {
  const name = cleanAgentName(newName.value);
  if (!name.ok) return void (nameError.value = t(name.reason === 'EMPTY' ? 'platform.agents.nameEmpty' : 'platform.agents.nameTooLong'));
  const email = cleanEmail(newEmail.value);
  emailError.value = email.ok ? undefined : t('platform.agents.emailTooLong');
  nameError.value = undefined;
  if (!email.ok) return;
  // The e-mail goes only when it was filled, and is dropped with the dialog: it is never shown again.
  const sent = await registerAction.run({ kind: 'agent.register', displayName: name.value, ...(email.value === undefined ? {} : { email: email.value }) });
  if (sent) {
    newEmail.value = '';
    registering.value = false;
  }
}

// Giving a role.
const granting = ref<AgentRow>();
const grantAction = useDialogAction(props.submit);
const grantProduct = ref('');
const grantRole = ref<DeskRole | DojoRole>('AGENT');
const grantError = ref<string>();
const grantChoices = computed(() => (granting.value === undefined ? [] : grantableProducts(granting.value, props.products).map((product) => ({ value: product.id, label: product.name }))));
function openGrant(row: AgentRow): void {
  openMenu.value = undefined;
  granting.value = row;
  grantProduct.value = '';
  grantRole.value = inDojo.value ? 'AUTHOR' : 'AGENT';
  grantError.value = undefined;
  grantAction.reset();
}
async function grant(): Promise<void> {
  const row = granting.value;
  if (row === undefined || grantChoices.value.length === 0) return;
  if (grantProduct.value === '') return void (grantError.value = t('platform.agents.productRequired'));
  grantError.value = undefined;
  const [role, target] = [grantRole.value, { agentId: row.id, productId: grantProduct.value }];
  if (await grantAction.run(isDojoRole(role) ? { kind: 'agent.grantKnowledgeRole', ...target, role } : { kind: 'agent.grantRole', ...target, role })) granting.value = undefined;
}

// Changing a role (the same request as giving one: the API changes the role when there is one).
const changing = ref<{ readonly row: AgentRow; readonly role: AgentRow['roles'][number] }>();
const changeAction = useDialogAction(props.submit);
const changeTo = ref<DeskRole | DojoRole>('AGENT');
function openChange(row: AgentRow, role: AgentRow['roles'][number]): void {
  changing.value = { row, role };
  changeTo.value = role.role;
  changeAction.reset();
}
async function changeRole(): Promise<void> {
  const current = changing.value;
  if (current === undefined) return;
  if (changeTo.value === current.role.role) return void (changing.value = undefined);
  const [role, target] = [changeTo.value, { agentId: current.row.id, productId: current.role.productId }];
  if (await changeAction.run(isDojoRole(role) ? { kind: 'agent.changeKnowledgeRole', ...target, role } : { kind: 'agent.changeRole', ...target, role })) changing.value = undefined;
}

// Linking an identity.
const linking = ref<AgentRow>();
const linkAction = useDialogAction(props.submit);
const linkProvider = ref('');
const linkSubject = ref('');
const linkProviderError = ref<string>();
const linkSubjectError = ref<string>();
const providerOptions = computed(() => props.providers.map((provider) => ({ value: provider.name, label: provider.label })));
function openLink(row: AgentRow): void {
  linking.value = row;
  linkProvider.value = '';
  linkSubject.value = '';
  linkProviderError.value = undefined;
  linkSubjectError.value = undefined;
  linkAction.reset();
}
async function link(): Promise<void> {
  const row = linking.value;
  if (row === undefined) return;
  linkProviderError.value = linkProvider.value === '' ? t('platform.agents.providerRequired') : undefined;
  const subject = cleanSubject(linkSubject.value);
  linkSubjectError.value = subject.ok ? undefined : t(subject.reason === 'EMPTY' ? 'platform.agents.subjectEmpty' : 'platform.agents.subjectTooLong');
  if (linkProviderError.value !== undefined || !subject.ok) return;
  if (await linkAction.run({ kind: 'agent.linkIdentity', agentId: row.id, provider: linkProvider.value, subject: subject.value })) linking.value = undefined;
}

// Inviting to link an account (ADR-0069 §10). The link lives in `invitationLink` from the answer of the API until its dialog is left, and nowhere else.
const inviting = ref<AgentRow>();
const inviteBusy = ref(false);
const inviteFailure = ref<string>();
const inviteProvider = ref('');
const inviteProviderError = ref<string>();
const inviteOptions = computed(() => props.inviteProviders.map((provider) => ({ value: provider.name, label: provider.label })));
const invitationLink = ref<{ readonly name: string; readonly link: string; readonly expiresAt: string }>();
// Each opened invite dialog is one attempt: an answer that arrives after its dialog was closed or replaced belongs to no dialog on screen, so it neither shows a link nor
// closes, fails or holds the newer one. The invitation it issued is still real, so the list is read again.
let inviteAttempt = 0;
function openInvite(row: AgentRow): void {
  inviteAttempt += 1;
  inviting.value = row;
  inviteBusy.value = false;
  inviteProvider.value = '';
  inviteProviderError.value = undefined;
  inviteFailure.value = undefined;
}
async function invite(): Promise<void> {
  const row = inviting.value;
  if (row === undefined || inviteBusy.value) return;
  inviteProviderError.value = inviteProvider.value === '' ? t('platform.agents.providerRequired') : undefined;
  if (inviteProviderError.value !== undefined) return;
  const attempt = inviteAttempt;
  const current = (): boolean => attempt === inviteAttempt && inviting.value === row;
  inviteBusy.value = true;
  inviteFailure.value = undefined;
  try {
    const issued = await props.issueInvitation(row.id, inviteProvider.value);
    if (issued.ok) emit('invited');
    if (!current()) return;
    if (!issued.ok) return void (inviteFailure.value = issued.code);
    invitationLink.value = { name: row.name, link: issued.link, expiresAt: issued.expiresAt };
    inviting.value = undefined;
  } catch {
    if (current()) inviteFailure.value = 'UNKNOWN';
  } finally {
    if (current()) inviteBusy.value = false;
  }
}
function closeInvite(): void {
  inviteAttempt += 1;
  inviting.value = undefined;
  inviteBusy.value = false;
}
const invitationSeen = (): void => void (invitationLink.value = undefined);
const expiryOf = (iso: string): string => formatDate(iso, locale.value);

// Removing the image of another agent (ADR-0102 §2.10), with a reason of the closed set: the API keeps it in the audit and tells the agent.
const removingAvatar = ref<AgentRow>();
const removeAvatarAction = useDialogAction(props.submit);
const removalReason = ref('');
const removalReasonError = ref<string>();
const removalReasonOptions = computed(() => AVATAR_REMOVAL_REASONS.map((value) => ({ value, label: t(`platform.agents.avatarRemovalReason.${value}`) })));
function openRemoveAvatar(row: AgentRow): void {
  openMenu.value = undefined;
  removingAvatar.value = row;
  removalReason.value = '';
  removalReasonError.value = undefined;
  removeAvatarAction.reset();
}
async function removeAvatar(): Promise<void> {
  const row = removingAvatar.value;
  if (row === undefined) return;
  const reason = removalReason.value;
  if (!isAvatarRemovalReason(reason)) return void (removalReasonError.value = t('platform.agents.removeAvatarReasonRequired'));
  removalReasonError.value = undefined;
  if (await removeAvatarAction.run({ kind: 'agent.removeAvatar', agentId: row.id, reason })) removingAvatar.value = undefined;
}

// What is asked before it is done: removing a role, the platform mark, deactivating.
interface Confirmation {
  readonly title: string;
  readonly text: string;
  readonly submitLabel: string;
  readonly action: ConfigAction;
}
const confirming = ref<Confirmation>();
const confirmAction = useDialogAction(props.submit);
/** The row whose "more actions" menu is open: one at a time, and it closes when an action in it is chosen. */
const openMenu = ref<string>();
/** An agent with no identity and no pending invitation cannot sign in yet: inviting it is what it needs next, so that action stays in its row. */
const needsInvitation = (row: AgentRow): boolean => row.providers.length === 0 && row.invitationExpiresAt === undefined;
const menuToggled = (id: string, open: boolean): void => {
  if (open) openMenu.value = id;
  else if (openMenu.value === id) openMenu.value = undefined;
};
function confirm(next: Confirmation): void {
  openMenu.value = undefined;
  confirmAction.reset();
  confirming.value = next;
}
function askRevoke(row: AgentRow, role: AgentRow['roles'][number]): void {
  const params = { name: row.name, role: roleLabel(role.role), product: role.productName };
  confirm({ title: t('platform.agents.revokeTitle', params), text: t(isDojoRole(role.role) ? 'platform.agents.revokeTextDojo' : 'platform.agents.revokeText', params), submitLabel: t('platform.agents.revokeSubmit'), action: { kind: isDojoRole(role.role) ? 'agent.revokeKnowledgeRole' : 'agent.revokeRole', agentId: row.id, productId: role.productId } });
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
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <UiSelect
        class="panel__filter"
        data-part="filter"
        :model-value="filter"
        :label="t('platform.agents.filter')"
        :placeholder="t('platform.agents.filterAll')"
        :options="filterOptions"
        @update:model-value="(value) => emit('update:filter', value)"
      />
      <ConfigPageAction>
        <UiButton
          data-part="register"
          @click="openRegister"
        >
          {{ t('platform.agents.register') }}
        </UiButton>
      </ConfigPageAction>
    </div>

    <p
      v-if="inDojo"
      class="cfg-muted panel__help"
      data-part="dojo-help"
    >
      {{ t('platform.agents.dojoHelp') }}
    </p>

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

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="filter === '' ? t('platform.agents.empty.title') : t('platform.agents.emptyFiltered.title')"
      :description="filter === '' ? t('platform.agents.empty.text') : t('platform.agents.emptyFiltered.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.agents.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader" class="cfg-table__col-agent">
            {{ t('platform.agents.columns.agent') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.agents.columns.roles') }}
          </th>
          <th scope="col" role="columnheader" class="cfg-table__col-identities">
            {{ t('platform.agents.columns.identities') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions agents__col-actions"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="row in rows"
          :key="row.id"
          role="row"
        >
          <td role="cell" :data-label="t('platform.agents.columns.agent')">
            <UiAgentMark
              class="agents__mark"
              :initials="initialsOf(row.name)"
              :src="row.avatar"
              :hue="agentHueOf(row.id)"
            />
            <span
              class="cfg-strong"
              data-part="name"
            >{{ row.name }}</span>
            <span
              v-if="row.isMe"
              class="cfg-tag"
              data-part="you"
            >{{ t('platform.agents.you') }}</span>
            <span
              v-if="row.platformAdmin"
              class="cfg-tag"
              data-part="platform-admin"
            >{{ t('platform.agents.platformAdmin') }}</span>
            <span
              v-if="!row.active"
              class="cfg-tag cfg-tag--archived"
              data-part="inactive"
            >{{ t('platform.agents.inactive') }}</span>
          </td>
          <td role="cell" :data-label="t('platform.agents.columns.roles')">
            <ul
              v-if="row.roles.length > 0"
              class="cfg-chips"
            >
              <UiChip
                v-for="role in row.roles"
                :key="`${role.productId}-${role.role}`"
                data-part="role"
                :edit-label="row.canAdminister && !role.inherited ? t('platform.agents.changeRoleOf', { name: row.name, product: role.productName, role: roleLabel(role.role) }) : undefined"
                :remove-label="row.canAdminister && !role.inherited ? t('platform.agents.revokeRoleOf', { name: row.name, role: roleLabel(role.role), product: role.productName }) : undefined"
                edit-part="change-role"
                remove-part="revoke-role"
                @edit="openChange(row, role)"
                @remove="askRevoke(row, role)"
              >
                <span class="chip__text"><span class="chip__part">{{ role.productName }}</span> · <span class="chip__part">{{ roleLabel(role.role) }}</span></span>
              </UiChip>
            </ul>
            <span
              v-else
              class="cfg-muted"
              data-part="no-roles"
            >{{ t(inDojo ? 'platform.agents.noRolesDojo' : 'platform.agents.noRoles') }}</span>
          </td>
          <td role="cell" :data-label="t('platform.agents.columns.identities')">
            <ul
              v-if="row.providers.length > 0 || row.invitationExpiresAt !== undefined"
              class="cfg-chips"
            >
              <UiChip
                v-for="(provider, index) in row.providers"
                :key="`${provider}-${index}`"
                data-part="provider"
              >
                {{ provider }}
              </UiChip>
              <UiChip
                v-if="row.invitationExpiresAt !== undefined"
                data-part="invitation"
                :remove-label="t('platform.agents.revokeInvitationOf', { name: row.name })"
                remove-part="revoke-invitation"
                @remove="askRevokeInvitation(row)"
              >
                {{ t('platform.agents.invitationPending') }} · {{ t('platform.agents.invitationExpires', { date: expiryOf(row.invitationExpiresAt) }) }}
              </UiChip>
            </ul>
            <span
              v-else
              class="cfg-muted"
              data-part="no-identities"
            >{{ t('platform.agents.noIdentities') }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <!-- Your own account keeps its two actions in the row. Any other active agent keeps one in sight, the one it needs next: an invitation while it has no way to sign in, a role once it has one; the rest is in the menu, deactivating last and apart. -->
            <div
              v-if="row.active && !row.canAdminister"
              class="cfg-actions"
              data-part="actions"
            >
              <UiButton
                variant="quiet"
                data-part="link-identity"
                :aria-label="t('platform.agents.linkIdentityOf', { name: row.name })"
                @click="openLink(row)"
              >
                {{ t('platform.agents.linkIdentity') }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="invite"
                :aria-label="t('platform.agents.inviteOf', { name: row.name })"
                @click="openInvite(row)"
              >
                {{ t('platform.agents.invite') }}
              </UiButton>
            </div>
            <div
              v-else-if="row.active"
              class="cfg-actions"
              data-part="actions"
            >
              <UiButton
                v-if="needsInvitation(row)"
                variant="quiet"
                data-part="invite"
                :aria-label="t('platform.agents.inviteOf', { name: row.name })"
                @click="openInvite(row)"
              >
                {{ t('platform.agents.invite') }}
              </UiButton>
              <UiButton
                v-else
                variant="quiet"
                data-part="grant-role"
                :aria-label="t('platform.agents.grantRoleOf', { name: row.name })"
                @click="openGrant(row)"
              >
                {{ t('platform.agents.grantRole') }}
              </UiButton>
              <UiMenu
                :open="openMenu === row.id"
                :label="t('platform.agents.moreActionsOf', { name: row.name })"
                data-part="more-actions"
                floating
                panel-class="more__panel"
                @update:open="(open: boolean) => menuToggled(row.id, open)"
              >
                <template #trigger>
                  <span
                    class="more__dots"
                    aria-hidden="true"
                  >⋯</span>
                </template>
                <template #default="{ choose }">
                  <div class="menu__items">
                    <UiButton
                      variant="quiet"
                      data-part="link-identity"
                      :aria-label="t('platform.agents.linkIdentityOf', { name: row.name })"
                      @click="choose(() => openLink(row))"
                    >
                      {{ t('platform.agents.linkIdentity') }}
                    </UiButton>
                    <UiButton
                      v-if="!needsInvitation(row)"
                      variant="quiet"
                      data-part="invite"
                      :aria-label="t('platform.agents.inviteOf', { name: row.name })"
                      @click="choose(() => openInvite(row))"
                    >
                      {{ t('platform.agents.invite') }}
                    </UiButton>
                    <UiButton
                      v-else
                      variant="quiet"
                      data-part="grant-role"
                      :aria-label="t('platform.agents.grantRoleOf', { name: row.name })"
                      @click="choose(() => openGrant(row))"
                    >
                      {{ t('platform.agents.grantRole') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      data-part="toggle-platform-admin"
                      :aria-label="t(row.platformAdmin ? 'platform.agents.removePlatformAdminOf' : 'platform.agents.makePlatformAdminOf', { name: row.name })"
                      @click="choose(() => askPlatformAdmin(row))"
                    >
                      {{ t(row.platformAdmin ? 'platform.agents.removePlatformAdmin' : 'platform.agents.makePlatformAdmin') }}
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
                        @click="choose(() => openRemoveAvatar(row))"
                      >
                        {{ t('platform.agents.removeAvatar') }}
                      </UiButton>
                      <UiButton
                        variant="quiet"
                        data-part="deactivate"
                        :aria-label="t('platform.agents.deactivateOf', { name: row.name })"
                        @click="choose(() => askDeactivate(row))"
                      >
                        {{ t('platform.agents.deactivate') }}
                      </UiButton>
                    </div>
                  </div>
                </template>
              </UiMenu>
            </div>
            <div
              v-else-if="row.canReactivate"
              class="cfg-actions"
              data-part="actions"
            >
              <UiButton
                variant="secondary"
                data-part="reactivate"
                :aria-label="t('platform.agents.reactivateOf', { name: row.name })"
                @click="askReactivate(row)"
              >
                {{ t('platform.agents.reactivate') }}
              </UiButton>
            </div>
            <p
              v-if="row.isMe"
              class="cfg-muted self"
              data-part="self-note"
            >
              {{ t('platform.agents.selfNote') }}
            </p>
          </td>
        </tr>
      </tbody>
    </table>

    <div
      v-if="hasMore"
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

    <ConfigDialog
      :open="registering"
      :title="t('platform.agents.registerTitle')"
      :submit-label="t('platform.agents.registerSubmit')"
      :busy="registerAction.busy.value"
      :error="registerAction.error.value"
      @submit="register"
      @close="registering = false"
    >
      <UiInput
        v-model="newName"
        :label="t('platform.agents.nameLabel')"
        :maxlength="255"
        required
        :error="nameError"
      />
      <UiInput
        v-model="newEmail"
        data-part="email"
        type="email"
        autocomplete="off"
        :label="t('platform.agents.emailLabel')"
        :maxlength="255"
        :error="emailError"
      >
        <template #help>
          <UiFieldHelp
            :label="t('platform.agents.emailHelpLabel')"
            :text="t('platform.agents.emailHelp')"
          />
        </template>
      </UiInput>
      <p class="cfg-muted">
        {{ t('platform.agents.registerHint') }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="granting !== undefined"
      :title="t(inDojo ? 'platform.agents.grantTitleDojo' : 'platform.agents.grantTitle', { name: granting?.name ?? '' })"
      :submit-label="t('platform.agents.grantSubmit')"
      :busy="grantAction.busy.value"
      :error="grantAction.error.value"
      :disabled="grantChoices.length === 0"
      @submit="grant"
      @close="granting = undefined"
    >
      <p
        v-if="grantChoices.length === 0"
        class="cfg-muted"
        data-part="no-products"
      >
        {{ t('platform.agents.noProducts', { name: granting?.name ?? '' }) }}
      </p>
      <template v-else>
        <UiSelect
          v-model="grantProduct"
          data-part="product"
          :label="t('platform.agents.productLabel')"
          :placeholder="t('platform.agents.productChoose')"
          :options="grantChoices"
        />
        <p
          v-if="grantError"
          class="field-error"
          role="alert"
        >
          {{ grantError }}
        </p>
        <UiSelect
          v-model="grantRole"
          data-part="role"
          :label="t('platform.agents.roleLabel')"
          :options="roleOptions"
        />
      </template>
    </ConfigDialog>

    <ConfigDialog
      :open="changing !== undefined"
      :title="t('platform.agents.changeRoleTitle', { name: changing?.row.name ?? '', product: changing?.role.productName ?? '' })"
      :submit-label="t('platform.agents.changeRoleSubmit')"
      :busy="changeAction.busy.value"
      :error="changeAction.error.value"
      @submit="changeRole"
      @close="changing = undefined"
    >
      <UiSelect
        v-model="changeTo"
        data-part="role"
        :label="t('platform.agents.roleLabel')"
        :options="roleOptions"
      />
    </ConfigDialog>

    <ConfigDialog
      :open="linking !== undefined"
      :title="t('platform.agents.linkTitle', { name: linking?.name ?? '' })"
      :submit-label="t('platform.agents.linkSubmit')"
      :busy="linkAction.busy.value"
      :error="linkAction.error.value"
      :disabled="providersStatus !== 'ready' || providerOptions.length === 0"
      @submit="link"
      @close="linking = undefined"
    >
      <p
        v-if="providersStatus === 'loading'"
        class="cfg-muted"
        data-part="providers-loading"
      >
        {{ t('platform.agents.providersLoading') }}
      </p>
      <div
        v-else-if="providersStatus === 'error'"
        class="providers-error"
        role="alert"
        data-part="providers-error"
      >
        <p>{{ t(problemMessageKey(providersError ?? 'UNKNOWN', (key) => te(key))) }}</p>
        <UiButton
          variant="secondary"
          data-part="retry-providers"
          @click="emit('retry-providers')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </div>
      <p
        v-else-if="providerOptions.length === 0"
        class="cfg-muted"
        data-part="no-providers"
      >
        {{ t('platform.agents.noProviders') }}
      </p>
      <template v-else>
        <UiSelect
          v-model="linkProvider"
          data-part="provider"
          :label="t('platform.agents.providerLabel')"
          :placeholder="t('platform.agents.providerChoose')"
          :options="providerOptions"
        />
        <p
          v-if="linkProviderError"
          class="field-error"
          role="alert"
        >
          {{ linkProviderError }}
        </p>
        <UiInput
          v-model="linkSubject"
          data-part="subject"
          :label="t('platform.agents.subjectLabel')"
          :hint="t('platform.agents.subjectHint')"
          :maxlength="255"
          required
          :error="linkSubjectError"
        />
      </template>
    </ConfigDialog>

    <ConfigDialog
      :open="inviting !== undefined"
      :title="t('platform.agents.inviteTitle', { name: inviting?.name ?? '' })"
      :submit-label="t('platform.agents.inviteSubmit')"
      :busy="inviteBusy"
      :error="inviteFailure"
      :disabled="inviteProvidersStatus !== 'ready' || inviteOptions.length === 0"
      @submit="invite"
      @close="closeInvite"
    >
      <p class="cfg-muted">
        {{ t('platform.agents.inviteHint') }}
      </p>
      <p
        v-if="inviteProvidersStatus === 'loading'"
        class="cfg-muted"
        data-part="invite-providers-loading"
      >
        {{ t('platform.agents.providersLoading') }}
      </p>
      <div
        v-else-if="inviteProvidersStatus === 'error'"
        class="providers-error"
        role="alert"
        data-part="invite-providers-error"
      >
        <p>{{ t(problemMessageKey(inviteProvidersError ?? 'UNKNOWN', (key) => te(key))) }}</p>
        <UiButton
          variant="secondary"
          data-part="retry-invite-providers"
          @click="emit('retry-invite-providers')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </div>
      <p
        v-else-if="inviteOptions.length === 0"
        class="cfg-muted"
        data-part="no-invite-providers"
      >
        {{ t('platform.agents.noInviteProviders') }}
      </p>
      <template v-else>
        <UiSelect
          v-model="inviteProvider"
          data-part="invite-provider"
          :label="t('platform.agents.providerLabel')"
          :placeholder="t('platform.agents.providerChoose')"
          :options="inviteOptions"
        />
        <p
          v-if="inviteProviderError"
          class="field-error"
          role="alert"
        >
          {{ inviteProviderError }}
        </p>
      </template>
    </ConfigDialog>

    <InvitationLinkDialog
      v-if="invitationLink"
      open
      :name="invitationLink.name"
      :link="invitationLink.link"
      :expires-at="invitationLink.expiresAt"
      @done="invitationSeen"
    />

    <ConfigDialog
      :open="removingAvatar !== undefined"
      :title="t('platform.agents.removeAvatarTitle', { name: removingAvatar?.name ?? '' })"
      :submit-label="t('platform.agents.removeAvatarSubmit')"
      :busy="removeAvatarAction.busy.value"
      :error="removeAvatarAction.error.value"
      @submit="removeAvatar"
      @close="removingAvatar = undefined"
    >
      <p>{{ t('platform.agents.removeAvatarText', { name: removingAvatar?.name ?? '' }) }}</p>
      <UiSelect
        v-model="removalReason"
        data-part="avatar-removal-reason"
        :label="t('platform.agents.removeAvatarReasonLabel')"
        :placeholder="t('platform.agents.removeAvatarReasonChoose')"
        :options="removalReasonOptions"
      />
      <p
        v-if="removalReasonError"
        class="field-error"
        role="alert"
        data-part="avatar-removal-reason-error"
      >
        {{ removalReasonError }}
      </p>
    </ConfigDialog>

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
/* «⋯» opens the rest of a row's actions in a panel that floats under it, aligned to the end of the row (the table does not clip it); deactivating sits under a rule of its own. */
.more__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

.panel :deep(.more__panel) {
  inset-inline: auto 0;
  min-width: 16rem;
  padding: var(--space-1);
  text-align: start;
}

.more__danger {
  padding-top: var(--space-1);
  border-top: 1px solid var(--color-line);
}

.panel {
  display: grid;
  gap: var(--space-3);
}

.panel__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: var(--space-3);
}

.panel__help {
  margin: 0;
  max-width: 65ch;
}

.panel__filter {
  flex: 0 1 18rem;
}

/* A role breaks between the product and the role, never inside either. */
.chip__part {
  display: inline-block;
  white-space: nowrap;
}

/*
 * The columns at 1440 px (a 69rem table): agent 14rem and identities 8rem (config.css), actions 19rem, so the roles keep 28rem and the longest role
 * ("Portal Clientes · Administrador del producto" with its two buttons, about 25rem) stays on one line. The actions column fits the one action an
 * agent keeps in the row and «⋯»; your own account's two actions stack there, on one row of the table only.
 */
.cfg-table th.agents__col-actions {
  width: 19rem;
}

.self {
  margin: 0;
  font-size: var(--text-sm);
}

.more {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}

.providers-error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  font-weight: 600;
}

.field-error {
  margin: 0;
  font-weight: 600;
}
</style>
