<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ApiKey } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { CreatedApiKey, NewApiKey } from '../../utils/api-keys';
import { formatDate } from '../../utils/format';
import { cleanKeyLabel, keyRows, scopeChoices } from '../../utils/platform-admin';
import type { KeyRow, ProductChoice } from '../../utils/platform-admin';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiChip from '../ui/UiChip.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import SecretDialog from './SecretDialog.vue';

/**
 * The API keys of the platform: who has one, for which product and with which permissions, whether it works and when it was last used. A platform administrator creates one (its secret is
 * shown once, in a dialog of its own, and kept nowhere) and revokes one (it stops working at once). The list never holds a secret: the API does not return one after creation.
 */
const props = defineProps<{
  keys: readonly ApiKey[];
  products: readonly ProductChoice[];
  submit: SubmitAction;
  createKey: (input: NewApiKey) => Promise<CreatedApiKey>;
  filter: string;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: string;
  /** The rows on screen are the last ones read: a reload failed. */
  stale?: boolean;
}>();
const emit = defineEmits<{ 'update:filter': [productId: string]; 'load-more': []; created: []; reload: [] }>();
const { t, locale } = useI18n();

const rows = computed(() => keyRows(props.keys, props.products));
const byName = (a: ProductChoice, b: ProductChoice): number => a.name.localeCompare(b.name);
const filterOptions = computed(() => [...props.products].sort(byName).map((product) => ({ value: product.id, label: product.name })));
const productChoices = computed(() => props.products.filter((product) => product.active).sort(byName).map((product) => ({ value: product.id, label: product.name })));
const date = (iso: string | null): string => (iso === null ? '' : formatDate(iso, locale.value));

// Creating. The secret lives here, in this ref, from the answer of the API until the dialog is left, and nowhere else.
const creating = ref(false);
const busy = ref(false);
const failure = ref<string>();
const label = ref('');
const productId = ref('');
const scopes = ref<string[]>([]);
const labelError = ref<string>();
const productError = ref<string>();
const scopesError = ref<string>();
const secret = ref<{ readonly label: string; readonly key: string }>();

function openCreate(): void {
  label.value = '';
  productId.value = '';
  scopes.value = [];
  labelError.value = productError.value = scopesError.value = failure.value = undefined;
  creating.value = true;
}
const scopeChecked = (scope: string): boolean => scopes.value.includes(scope);
const toggleScope = (scope: string, checked: boolean): void => {
  scopes.value = checked ? [...scopes.value, scope] : scopes.value.filter((existing) => existing !== scope);
};

async function create(): Promise<void> {
  if (busy.value) return;
  const name = cleanKeyLabel(label.value);
  labelError.value = name.ok ? undefined : t(name.reason === 'EMPTY' ? 'platform.keys.labelEmpty' : 'platform.keys.labelTooLong');
  productError.value = productId.value === '' ? t('platform.keys.productRequired') : undefined;
  scopesError.value = scopes.value.length === 0 ? t('platform.keys.scopesRequired') : undefined;
  if (!name.ok || productError.value !== undefined || scopesError.value !== undefined) return;
  busy.value = true;
  failure.value = undefined;
  try {
    const created = await props.createKey({ label: name.value, productId: productId.value, scopes: scopeChoices.filter((scope) => scopes.value.includes(scope)) });
    if (!created.ok) {
      failure.value = created.code;
      return;
    }
    secret.value = { label: name.value, key: created.key };
    creating.value = false;
    emit('created');
  } finally {
    busy.value = false;
  }
}
const secretSeen = (): void => void (secret.value = undefined);

// Revoking.
const revoking = ref<KeyRow>();
const revokeAction = useDialogAction(props.submit);
function openRevoke(row: KeyRow): void {
  revokeAction.reset();
  revoking.value = row;
}
async function revoke(): Promise<void> {
  const row = revoking.value;
  if (row !== undefined && (await revokeAction.run({ kind: 'apiKey.revoke', keyId: row.id }))) revoking.value = undefined;
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <UiSelect
        class="panel__filter"
        data-part="filter"
        :model-value="filter"
        :label="t('platform.keys.filter')"
        :placeholder="t('platform.keys.filterAll')"
        :options="filterOptions"
        @update:model-value="(value) => emit('update:filter', value)"
      />
      <ConfigPageAction>
        <UiButton
          data-part="create"
          @click="openCreate"
        >
          {{ t('platform.keys.create') }}
        </UiButton>
      </ConfigPageAction>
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
      :title="filter === '' ? t('platform.keys.empty.title') : t('platform.keys.emptyFiltered.title')"
      :description="filter === '' ? t('platform.keys.empty.text') : t('platform.keys.emptyFiltered.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.keys.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader" class="keys__col-key">
            {{ t('platform.keys.columns.key') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.keys.columns.product') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.keys.columns.scopes') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.keys.columns.use') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions keys__col-actions"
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
          <td role="cell" :data-label="t('platform.keys.columns.key')">
            <span class="key__title">
              <span
                class="cfg-strong"
                data-part="label"
              >{{ row.label }}</span>
              <span
                class="cfg-tag"
                :class="{ 'cfg-tag--archived': row.state === 'revoked' }"
                data-part="state"
              >{{ t(row.state === 'active' ? 'platform.keys.active' : 'platform.keys.revoked') }}</span>
            </span>
            <span
              class="cfg-muted prefix"
              data-part="prefix"
            >{{ t('platform.keys.prefix', { prefix: row.prefix }) }}</span>
          </td>
          <td role="cell" :data-label="t('platform.keys.columns.product')">
            <span data-part="product">{{ row.productName }}</span>
          </td>
          <td role="cell" :data-label="t('platform.keys.columns.scopes')">
            <ul class="cfg-chips">
              <UiChip
                v-for="scope in row.scopes"
                :key="scope"
                data-part="scope"
              >
                {{ t(`platform.keys.scope.${scope}`) }}
              </UiChip>
            </ul>
          </td>
          <td role="cell" :data-label="t('platform.keys.columns.use')">
            <span data-part="use">{{ row.state === 'revoked' ? t('platform.keys.revokedOn', { date: date(row.revokedAt) }) : row.used ? t('platform.keys.usedOn', { date: date(row.lastUsedAt) }) : t('platform.keys.neverUsed') }}</span>
            <span class="cfg-muted created">{{ t('platform.keys.createdOn', { date: date(row.createdAt) }) }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                v-if="row.state === 'active'"
                variant="quiet"
                data-part="revoke"
                :aria-label="t('platform.keys.revokeOf', { label: row.label })"
                @click="openRevoke(row)"
              >
                {{ t('platform.keys.revoke') }}
              </UiButton>
            </div>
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
      :open="creating"
      :title="t('platform.keys.createTitle')"
      :submit-label="t('platform.keys.createSubmit')"
      :busy="busy"
      :error="failure"
      @submit="create"
      @close="creating = false"
    >
      <UiInput
        v-model="label"
        data-part="label"
        :label="t('platform.keys.labelLabel')"
        :hint="t('platform.keys.labelHint')"
        :maxlength="100"
        required
        :error="labelError"
      />
      <UiSelect
        v-model="productId"
        data-part="product"
        :label="t('platform.keys.productLabel')"
        :placeholder="t('platform.keys.productChoose')"
        :options="productChoices"
      />
      <p
        v-if="productError"
        class="field-error"
        role="alert"
      >
        {{ productError }}
      </p>
      <fieldset class="scopes">
        <legend>{{ t('platform.keys.scopesLegend') }}</legend>
        <UiCheckbox
          v-for="scope in scopeChoices"
          :key="scope"
          :data-scope="scope"
          :model-value="scopeChecked(scope)"
          :label="t(`platform.keys.scopeChoice.${scope}`)"
          @update:model-value="(checked) => toggleScope(scope, checked)"
        />
        <p
          v-if="scopesError"
          class="field-error"
          role="alert"
        >
          {{ scopesError }}
        </p>
      </fieldset>
    </ConfigDialog>

    <SecretDialog
      v-if="secret"
      open
      :label="secret.label"
      :secret="secret.key"
      @done="secretSeen"
    />

    <ConfigDialog
      :open="revoking !== undefined"
      :title="t('platform.keys.revokeTitle', { label: revoking?.label ?? '' })"
      :submit-label="t('platform.keys.revokeSubmit')"
      :busy="revokeAction.busy.value"
      :error="revokeAction.error.value"
      @submit="revoke"
      @close="revoking = undefined"
    >
      <p>{{ t('platform.keys.revokeText') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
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

/* The key's name and its state: the tag never breaks, and when the name is too long for the column the whole tag goes to the next line, at its start. */
.key__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

.key__title .cfg-tag {
  margin-inline-start: 0;
}

/* The key column takes the room the one action does not need: «Revocar» fits in 10rem, the name and «Activa» share 20rem. */
.cfg-table th.keys__col-key {
  width: 20rem;
}

.cfg-table th.keys__col-actions {
  width: 10rem;
}

.prefix,
.created {
  display: block;
  font-size: var(--text-sm);
}

.scopes {
  display: grid;
  gap: 0;
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.scopes legend {
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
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
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.field-error {
  margin: 0;
  font-weight: 600;
}
</style>
