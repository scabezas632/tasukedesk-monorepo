<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProductChoice } from '../../utils/platform-admin';
import { cleanPrefix, cleanProductName, productFieldOf } from '../../utils/products';
import type { CreatedProduct, NewProduct } from '../../utils/products';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';

/**
 * The products of the organization, for its administrator (ADR-0017), who creates them here: a name, the prefix of its ticket numbers (2 to 5 letters, unique in the organization and never
 * changed, ADR-0018) and whether the creator becomes its initial owner (ADR-0030 §4, ticked by default). The form checks what it can before asking (the same rules as the API); a prefix another
 * product already has is said next to the prefix. The API decides who may create one.
 */
const props = defineProps<{ products: readonly ProductChoice[]; createProduct: (input: NewProduct) => Promise<CreatedProduct> }>();
const emit = defineEmits<{ created: [product: { readonly id: string; readonly ownerMembership: boolean }] }>();
const { t, te } = useI18n();

const rows = computed(() => [...props.products].sort((a, b) => a.name.localeCompare(b.name)));

const creating = ref(false);
const busy = ref(false);
const name = ref('');
const prefix = ref('');
const owner = ref(true);
const nameError = ref<string>();
const prefixError = ref<string>();
const formError = ref<string>();

function openCreate(): void {
  name.value = '';
  prefix.value = '';
  owner.value = true;
  nameError.value = undefined;
  prefixError.value = undefined;
  formError.value = undefined;
  creating.value = true;
}

const NAME_REASON = { EMPTY: 'platform.products.nameEmpty', TOO_LONG: 'platform.products.nameTooLong' } as const;
const PREFIX_REASON = { EMPTY: 'platform.products.prefixEmpty', FORMAT: 'platform.products.prefixFormat', RESERVED: 'platform.products.prefixReserved' } as const;

async function create(): Promise<void> {
  if (busy.value) return;
  const cleanName = cleanProductName(name.value);
  const cleanedPrefix = cleanPrefix(prefix.value);
  nameError.value = cleanName.ok ? undefined : t(NAME_REASON[cleanName.reason]);
  prefixError.value = cleanedPrefix.ok ? undefined : t(PREFIX_REASON[cleanedPrefix.reason]);
  formError.value = undefined;
  if (!cleanName.ok || !cleanedPrefix.ok) return;
  busy.value = true;
  try {
    const ownerMembership = owner.value;
    const outcome = await props.createProduct({ name: cleanName.value, prefix: cleanedPrefix.value, ownerMembership });
    if (outcome.ok) {
      creating.value = false;
      emit('created', { id: outcome.id, ownerMembership });
      return;
    }
    // A refusal that belongs to a field is said next to it; any other one for the form as a whole.
    if (productFieldOf(outcome.code) === 'prefix') prefixError.value = t(te(`errors.${outcome.code}`) ? `errors.${outcome.code}` : 'errors.UNKNOWN');
    else formError.value = outcome.code;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="panel">
    <div class="panel__bar">
      <UiButton
        data-part="new-product"
        @click="openCreate"
      >
        {{ t('platform.products.create') }}
      </UiButton>
    </div>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="t('platform.products.empty.title')"
      :description="t('platform.products.empty.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.products.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.products.columns.product') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.products.columns.prefix') }}
          </th>
          <th
            scope="col"
            role="columnheader"
          >
            {{ t('platform.products.columns.state') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="product in rows"
          :key="product.id"
          role="row"
        >
          <td
            role="cell"
            :data-label="t('platform.products.columns.product')"
          >
            <span
              class="cfg-strong"
              data-part="name"
            >{{ product.name }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('platform.products.columns.prefix')"
          >
            <span
              class="prefix"
              data-part="prefix"
            >{{ product.prefix }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('platform.products.columns.state')"
          >
            <span
              :class="{ 'cfg-muted': !product.active }"
              data-part="state"
            >{{ product.active ? t('platform.products.active') : t('platform.products.inactive') }}</span>
          </td>
        </tr>
      </tbody>
    </table>

    <ConfigDialog
      :open="creating"
      :title="t('platform.products.createTitle')"
      :submit-label="t('platform.products.createSubmit')"
      :busy="busy"
      :error="formError"
      @submit="create"
      @close="creating = false"
    >
      <UiInput
        v-model="name"
        :label="t('platform.products.nameLabel')"
        required
        :error="nameError"
      />
      <UiInput
        v-model="prefix"
        class="prefix-field"
        :label="t('platform.products.prefixLabel')"
        :hint="t('platform.products.prefixHint')"
        :maxlength="5"
        autocomplete="off"
        required
        :error="prefixError"
      />
      <div class="owner">
        <UiCheckbox
          v-model="owner"
          :label="t('platform.products.ownerLabel')"
        />
        <p
          class="owner__help"
          data-part="owner-help"
        >
          {{ t('platform.products.ownerHelp') }}
        </p>
      </div>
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
  justify-content: flex-end;
}

.prefix {
  font-family: var(--font-title);
  letter-spacing: 0.06em;
}

/* What is typed is shown as it will be kept: the API keeps the prefix in uppercase. */
.prefix-field :deep(input) {
  text-transform: uppercase;
}

.owner {
  display: grid;
  gap: var(--space-1);
}

.owner__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
