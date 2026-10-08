<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Agent } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { ConfigAction } from '../../utils/config-actions';
import { problemMessageKey } from '../../utils/problem';
import { agentRows, cleanAgentName, cleanEmail, cleanSubject, grantableProducts } from '../../utils/platform-admin';
import type { AgentRow, ProductChoice } from '../../utils/platform-admin';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiFieldHelp from '../ui/UiFieldHelp.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';

/**
 * The agents of the platform and what a platform administrator does to them: register one, link the identity they sign in with, give or remove a role per product, make or unmake a platform
 * administrator, deactivate. Nothing is offered on your own account (the API refuses it too) nor on a deactivated agent. Each agent is told by name and each product by its name; no e-mail
 * is ever asked for or shown. The API decides every rule and a refusal is said in words where it happened.
 */
const props = withDefaults(defineProps<{
  agents: readonly Agent[];
  products: readonly ProductChoice[];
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
}>(), { loadMoreError: undefined, stale: false, providersStatus: 'ready', providersError: undefined });
const emit = defineEmits<{ 'update:filter': [productId: string]; 'load-more': []; reload: []; 'retry-providers': [] }>();
const { t, te } = useI18n();

const rows = computed(() => agentRows(props.agents, props.products, props.meId));
const filterOptions = computed(() => [...props.products].sort((a, b) => a.name.localeCompare(b.name)).map((product) => ({ value: product.id, label: product.name })));
const roleLabel = (role: string): string => t(`platform.roles.${role}`);
const ROLES = ['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const;
const roleOptions = ROLES.map((value) => ({ value, label: roleLabel(value) }));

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
const grantRole = ref<(typeof ROLES)[number]>('AGENT');
const grantError = ref<string>();
const grantChoices = computed(() => (granting.value === undefined ? [] : grantableProducts(granting.value, props.products).map((product) => ({ value: product.id, label: product.name }))));
function openGrant(row: AgentRow): void {
  openMenu.value = undefined;
  granting.value = row;
  grantProduct.value = '';
  grantRole.value = 'AGENT';
  grantError.value = undefined;
  grantAction.reset();
}
async function grant(): Promise<void> {
  const row = granting.value;
  if (row === undefined || grantChoices.value.length === 0) return;
  if (grantProduct.value === '') return void (grantError.value = t('platform.agents.productRequired'));
  grantError.value = undefined;
  if (await grantAction.run({ kind: 'agent.grantRole', agentId: row.id, productId: grantProduct.value, role: grantRole.value })) granting.value = undefined;
}

// Changing a role (the same request as giving one: the API changes the role when there is one).
const changing = ref<{ readonly row: AgentRow; readonly role: AgentRow['roles'][number] }>();
const changeAction = useDialogAction(props.submit);
const changeTo = ref<(typeof ROLES)[number]>('AGENT');
function openChange(row: AgentRow, role: AgentRow['roles'][number]): void {
  changing.value = { row, role };
  changeTo.value = role.role;
  changeAction.reset();
}
async function changeRole(): Promise<void> {
  const current = changing.value;
  if (current === undefined) return;
  if (changeTo.value === current.role.role) return void (changing.value = undefined);
  if (await changeAction.run({ kind: 'agent.changeRole', agentId: current.row.id, productId: current.role.productId, role: changeTo.value })) changing.value = undefined;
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
  confirm({ title: t('platform.agents.revokeTitle', params), text: t('platform.agents.revokeText', params), submitLabel: t('platform.agents.revokeSubmit'), action: { kind: 'agent.revokeRole', agentId: row.id, productId: role.productId } });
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
      <UiButton
        data-part="register"
        @click="openRegister"
      >
        {{ t('platform.agents.register') }}
      </UiButton>
    </div>

    <p
      v-if="stale"
      class="stale"
      role="status"
      data-part="stale"
    >
      {{ t('platform.more.stale') }}
      <UiButton
        variant="secondary"
        data-part="reload"
        @click="emit('reload')"
      >
        {{ t('platform.more.reload') }}
      </UiButton>
    </p>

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
            class="cfg-table__actions cfg-table__actions--many"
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
              <li
                v-for="role in row.roles"
                :key="role.productId"
                class="cfg-chip"
                :class="{ 'cfg-chip--plain': !row.canAdminister }"
                data-part="role"
              >
                <span class="chip__text"><span class="chip__part">{{ role.productName }}</span> · <span class="chip__part">{{ roleLabel(role.role) }}</span></span>
                <button
                  v-if="row.canAdminister"
                  class="cfg-chip__remove"
                  type="button"
                  data-part="change-role"
                  :aria-label="t('platform.agents.changeRoleOf', { name: row.name, product: role.productName, role: roleLabel(role.role) })"
                  @click="openChange(row, role)"
                >
                  <UiIcon
                    name="edit"
                    :size="16"
                  />
                </button>
                <button
                  v-if="row.canAdminister"
                  class="cfg-chip__remove"
                  type="button"
                  data-part="revoke-role"
                  :aria-label="t('platform.agents.revokeRoleOf', { name: row.name, role: roleLabel(role.role), product: role.productName })"
                  @click="askRevoke(row, role)"
                >
                  <UiIcon
                    name="x"
                    :size="16"
                  />
                </button>
              </li>
            </ul>
            <span
              v-else
              class="cfg-muted"
              data-part="no-roles"
            >{{ t('platform.agents.noRoles') }}</span>
          </td>
          <td role="cell" :data-label="t('platform.agents.columns.identities')">
            <ul
              v-if="row.providers.length > 0"
              class="cfg-chips"
            >
              <li
                v-for="(provider, index) in row.providers"
                :key="`${provider}-${index}`"
                class="cfg-chip cfg-chip--plain"
                data-part="provider"
              >
                {{ provider }}
              </li>
            </ul>
            <span
              v-else
              class="cfg-muted"
              data-part="no-identities"
            >{{ t('platform.agents.noIdentities') }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div
              v-if="row.active"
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
              <template v-if="row.canAdminister">
                <UiButton
                  variant="quiet"
                  data-part="grant-role"
                  :aria-label="t('platform.agents.grantRoleOf', { name: row.name })"
                  @click="openGrant(row)"
                >
                  {{ t('platform.agents.grantRole') }}
                </UiButton>
                <details
                  class="more"
                  data-part="more-actions"
                  :open="openMenu === row.id"
                  @toggle="(event) => menuToggled(row.id, (event.target as HTMLDetailsElement).open)"
                  @keydown.esc="openMenu = undefined"
                >
                  <summary
                    class="more__summary"
                    :aria-label="t('platform.agents.moreActionsOf', { name: row.name })"
                  >
                    {{ t('platform.agents.moreActions') }}
                  </summary>
                  <div class="more__list">
                    <UiButton
                      variant="quiet"
                      data-part="toggle-platform-admin"
                      :aria-label="t(row.platformAdmin ? 'platform.agents.removePlatformAdminOf' : 'platform.agents.makePlatformAdminOf', { name: row.name })"
                      @click="askPlatformAdmin(row)"
                    >
                      {{ t(row.platformAdmin ? 'platform.agents.removePlatformAdmin' : 'platform.agents.makePlatformAdmin') }}
                    </UiButton>
                    <div
                      class="more__danger"
                      data-part="danger-zone"
                    >
                      <UiButton
                        variant="quiet"
                        data-part="deactivate"
                        :aria-label="t('platform.agents.deactivateOf', { name: row.name })"
                        @click="askDeactivate(row)"
                      >
                        {{ t('platform.agents.deactivate') }}
                      </UiButton>
                    </div>
                  </div>
                </details>
              </template>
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
      :title="t('platform.agents.grantTitle', { name: granting?.name ?? '' })"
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
.more {
  position: relative;
  align-self: center;
}

.more__summary {
  display: inline-flex;
  align-items: center;
  min-height: 2rem;
  padding: 0 var(--space-2);
  font-weight: 600;
  color: var(--color-action);
  border-radius: var(--radius-md);
  cursor: pointer;
  white-space: nowrap;
}

.more__summary:hover {
  background: var(--color-surface-sunken);
}

/* The menu opens inside the row (no floating layer to be clipped by the table): what it holds is one press away, and deactivating sits under a rule of its own. */
.more__list {
  display: grid;
  justify-items: end;
  gap: var(--space-1);
  padding-top: var(--space-1);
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

.panel__filter {
  flex: 0 1 18rem;
}

/* A role breaks between the product and the role, never inside either. */
.chip__part {
  display: inline-block;
  white-space: nowrap;
}

.cfg-chip--plain {
  padding: 0 var(--space-2);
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

.stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg) var(--hatch);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-weight: 600;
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
