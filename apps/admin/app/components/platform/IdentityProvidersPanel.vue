<script setup lang="ts">
import { computed, ref } from 'vue';
import type { IdentityProvider } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { providerRows } from '../../utils/identity-providers';
import type { ProviderRow } from '../../utils/identity-providers';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiState from '../ui/UiState.vue';
import ClientKeysDialog from './ClientKeysDialog.vue';
import IdentityProviderDialog from './IdentityProviderDialog.vue';

/**
 * The identity providers agents of the organization sign in with (ADR-0046, ADR-0047): kind, name and slug, whether it is enabled, whether the installation's configuration owns it
 * (then it is read-only here), its JIT and, for `private_key_jwt`, the state of its newest certificate. The administrator creates, edits, enables, disables (its open sessions are
 * revoked) and deletes them, and manages the client keys. Which of these the API accepts is the API's: the last way in of an administrator, for one, is refused with a reason said in words.
 */
const props = defineProps<{ providers: readonly IdentityProvider[]; submit: SubmitAction; callbackUrl: string; now: number }>();
const { t } = useI18n();

const rows = computed(() => providerRows(props.providers, props.now));
const kindLabel = (row: ProviderRow): string => (row.kind === undefined ? row.provider.kind : t(`platform.providers.kind.${row.kind}`));

// Creating and editing: one dialog; `editing` is undefined to create.
const formOpen = ref(false);
const editing = ref<IdentityProvider>();
function openCreate(): void {
  editing.value = undefined;
  formOpen.value = true;
}
function openEdit(row: ProviderRow): void {
  editing.value = row.provider;
  formOpen.value = true;
}

// Enabling or disabling, after saying what it does.
const toggling = ref<ProviderRow>();
const toggleAction = useDialogAction(props.submit);
function openToggle(row: ProviderRow): void {
  toggleAction.reset();
  toggling.value = row;
}
async function toggle(): Promise<void> {
  const row = toggling.value;
  if (row !== undefined && (await toggleAction.run({ kind: 'provider.enabled', providerId: row.id, enabled: !row.provider.enabled }))) toggling.value = undefined;
}

// Deleting, after saying what it does.
const removing = ref<ProviderRow>();
const removeAction = useDialogAction(props.submit);
function openRemove(row: ProviderRow): void {
  removeAction.reset();
  removing.value = row;
}
async function remove(): Promise<void> {
  const row = removing.value;
  if (row !== undefined && (await removeAction.run({ kind: 'provider.remove', providerId: row.id }))) removing.value = undefined;
}

// The client keys of one provider. The provider is read from the list each time, so a rotation shows its new key.
const keysOf = ref<string>();
const keysProvider = computed(() => props.providers.find((provider) => provider.id === keysOf.value));
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <p class="cfg-muted panel__help">
        {{ t('platform.providers.help') }}
      </p>
      <ConfigPageAction>
        <UiButton
          data-part="create"
          @click="openCreate"
        >
          {{ t('platform.providers.create') }}
        </UiButton>
      </ConfigPageAction>
    </div>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="t('platform.providers.empty.title')"
      :description="t('platform.providers.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.providers.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {{ t('platform.providers.columns.provider') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.providers.columns.kind') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.providers.columns.state') }}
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
          :data-slug="row.provider.slug"
        >
          <td role="cell" :data-label="t('platform.providers.columns.provider')">
            <span
              class="cfg-strong"
              data-part="name"
            >{{ row.provider.displayName }}</span>
            <span
              v-if="row.managedByEnvironment"
              class="cfg-tag"
              data-part="environment"
            >{{ t('platform.providers.environment') }}</span>
            <span
              class="cfg-muted slug"
              data-part="slug"
            >{{ t('platform.providers.slug', { slug: row.provider.slug }) }}</span>
          </td>
          <td role="cell" :data-label="t('platform.providers.columns.kind')">
            <span data-part="kind">{{ kindLabel(row) }}</span>
          </td>
          <td role="cell" :data-label="t('platform.providers.columns.state')">
            <span
              class="cfg-tag state"
              :class="{ 'cfg-tag--archived': !row.provider.enabled }"
              data-part="state"
            >{{ t(row.provider.enabled ? 'platform.providers.enabled' : 'platform.providers.disabled') }}</span>
            <span
              v-if="row.jit !== 'none'"
              class="cfg-tag"
              data-part="jit"
            >{{ t(row.jit === 'on' ? 'platform.providers.jitOn' : 'platform.providers.jitOff') }}</span>
            <span
              v-if="row.certificate === 'expiring' || row.certificate === 'expired'"
              class="cfg-tag cfg-tag--archived"
              data-part="certificate-warning"
            >{{ t(`platform.providers.keys.certificate.${row.certificate}`) }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <p
              v-if="row.managedByEnvironment"
              class="cfg-muted read-only"
              data-part="read-only"
            >
              {{ t('platform.providers.readOnly') }}
            </p>
            <div
              v-else
              class="cfg-actions"
            >
              <UiButton
                variant="quiet"
                data-part="edit"
                :aria-label="t('platform.providers.editOf', { name: row.provider.displayName })"
                @click="openEdit(row)"
              >
                {{ t('platform.providers.edit') }}
              </UiButton>
              <UiMenu
                :label="t('config.moreActionsOf', { name: row.provider.displayName })"
                part="row-menu"
                floating
                panel-class="row-menu__panel"
              >
                <template #trigger>
                  <span
                    class="row-menu__dots"
                    aria-hidden="true"
                  >⋯</span>
                </template>
                <template #default="{ choose }">
                  <div class="row-menu__items">
                    <UiButton
                      v-if="row.provider.clientAuthMethod === 'private_key_jwt'"
                      variant="quiet"
                      data-part="keys"
                      :aria-label="t('platform.providers.keysOf', { name: row.provider.displayName })"
                      @click="choose(() => (keysOf = row.id))"
                    >
                      {{ t('platform.providers.keys.open') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      data-part="toggle"
                      :aria-label="t(row.provider.enabled ? 'platform.providers.disableOf' : 'platform.providers.enableOf', { name: row.provider.displayName })"
                      @click="choose(() => openToggle(row))"
                    >
                      {{ t(row.provider.enabled ? 'platform.providers.disable' : 'platform.providers.enable') }}
                    </UiButton>
                    <UiButton
                      variant="quiet"
                      data-part="remove"
                      :aria-label="t('platform.providers.removeOf', { name: row.provider.displayName })"
                      @click="choose(() => openRemove(row))"
                    >
                      {{ t('platform.providers.remove') }}
                    </UiButton>
                  </div>
                </template>
              </UiMenu>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <IdentityProviderDialog
      :open="formOpen"
      :provider="editing"
      :submit="submit"
      :callback-url="callbackUrl"
      @close="formOpen = false"
    />

    <ConfigDialog
      :open="toggling !== undefined"
      :title="t(toggling?.provider.enabled ? 'platform.providers.disableTitle' : 'platform.providers.enableTitle', { name: toggling?.provider.displayName ?? '' })"
      :submit-label="t(toggling?.provider.enabled ? 'platform.providers.disableSubmit' : 'platform.providers.enableSubmit')"
      :busy="toggleAction.busy.value"
      :error="toggleAction.error.value"
      @submit="toggle"
      @close="toggling = undefined"
    >
      <p data-part="toggle-text">
        {{ t(toggling?.provider.enabled ? 'platform.providers.disableText' : 'platform.providers.enableText') }}
      </p>
    </ConfigDialog>

    <ConfigDialog
      :open="removing !== undefined"
      :title="t('platform.providers.removeTitle', { name: removing?.provider.displayName ?? '' })"
      :submit-label="t('platform.providers.removeSubmit')"
      :busy="removeAction.busy.value"
      :error="removeAction.error.value"
      @submit="remove"
      @close="removing = undefined"
    >
      <p data-part="remove-text">
        {{ t('platform.providers.removeText', { slug: removing?.provider.slug ?? '' }) }}
      </p>
    </ConfigDialog>

    <ClientKeysDialog
      :open="keysProvider !== undefined"
      :provider="keysProvider"
      :submit="submit"
      :now="now"
      @close="keysOf = undefined"
    />
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-3);
}

/* A row keeps editing in sight; the rest waits behind «⋯», whose panel floats under it aligned to the end of the row. */
.row-menu__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

.panel :deep(.row-menu__panel) {
  inset-inline: auto 0;
  min-width: 14rem;
  padding: var(--space-1);
  text-align: start;
}

.row-menu__items {
  display: grid;
  gap: var(--space-1);
}

.row-menu__items :deep(.btn) {
  justify-content: flex-start;
  width: 100%;
}

.panel__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.panel__help {
  flex: 1 1 20rem;
  margin: 0;
}

.slug {
  display: block;
  font-size: var(--text-sm);
}

.state {
  margin-inline-start: 0;
}

.read-only {
  margin: 0;
  font-size: var(--text-sm);
}
</style>
