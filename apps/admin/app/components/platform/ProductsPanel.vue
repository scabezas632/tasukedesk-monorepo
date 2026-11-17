<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProductUsages } from '@tasuke/sdk';
import type { ProductChoice } from '../../utils/platform-admin';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { browserTimeZone, cleanPrefix, cleanProductName, productFieldOf, timeZoneChoices } from '../../utils/products';
import type { CreatedProduct, NewProduct } from '../../utils/products';
import ConfigDialog from '../config/ConfigDialog.vue';
import ProductDeleteDialog from './ProductDeleteDialog.vue';
import UiButton from '../ui/UiButton.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';

/**
 * The products of the organization, for its administrator (ADR-0017), who creates them here: a name, the prefix of its ticket numbers (2 to 5 letters, unique in the organization and never
 * changed, ADR-0018), the time zone of its SLA calendar (ADR-0058 §8, the browser's zone to start with) and whether the creator becomes its initial owner (ADR-0030 §4,
 * ticked by default). The form checks what it can before asking (the same rules as the API); a prefix another
 * product already has is said next to the prefix. The API decides who may create one. A product is also renamed here: only its name, never its prefix.
 * ADR-0115: a product is deactivated (with how many tickets it has as context) and reactivated here, and an inactive one is deleted (`ProductDeleteDialog`): Desactivar, then Eliminar.
 */
const props = defineProps<{
  products: readonly ProductChoice[];
  createProduct: (input: NewProduct) => Promise<CreatedProduct>;
  submit: SubmitAction;
  loadUsages: (productId: string) => Promise<ProductUsages>;
}>();
const emit = defineEmits<{ created: [product: { readonly id: string; readonly ownerMembership: boolean }] }>();
const { t, te } = useI18n();

const rows = computed(() => [...props.products].sort((a, b) => a.name.localeCompare(b.name)));

const creating = ref(false);
const busy = ref(false);
const name = ref('');
const prefix = ref('');
const owner = ref(true);
const timeZone = ref('');
const zoneError = ref<string>();
const zones = computed(() => timeZoneChoices(timeZone.value).map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })));
const nameError = ref<string>();
const prefixError = ref<string>();
const formError = ref<string>();

function openCreate(): void {
  name.value = '';
  prefix.value = '';
  owner.value = true;
  timeZone.value = browserTimeZone();
  zoneError.value = undefined;
  nameError.value = undefined;
  prefixError.value = undefined;
  formError.value = undefined;
  creating.value = true;
}

const NAME_REASON = { EMPTY: 'platform.products.nameEmpty', TOO_LONG: 'platform.products.nameTooLong' } as const;
const PREFIX_REASON = { EMPTY: 'platform.products.prefixEmpty', FORMAT: 'platform.products.prefixFormat', RESERVED: 'platform.products.prefixReserved' } as const;

// Renaming: the same name rules as creating, and the same name asks for nothing.
const renaming = ref<ProductChoice>();
const renameAction = useDialogAction(props.submit);
const renameDraft = ref('');
const renameError = ref<string>();
function openRename(product: ProductChoice): void {
  renaming.value = product;
  renameDraft.value = product.name;
  renameError.value = undefined;
  renameAction.reset();
}
async function rename(): Promise<void> {
  const product = renaming.value;
  if (product === undefined) return;
  const cleaned = cleanProductName(renameDraft.value);
  if (!cleaned.ok) return void (renameError.value = t(NAME_REASON[cleaned.reason]));
  renameError.value = undefined;
  if (cleaned.value === product.name) return void (renaming.value = undefined); // nothing to ask
  if (await renameAction.run({ kind: 'product.rename', productId: product.id, name: cleaned.value })) renaming.value = undefined;
}

// Deactivating and reactivating (ADR-0115 §4). Deactivating says how many tickets the product has, which keep being read and worked; a count that cannot be read is left out.
const toggling = ref<ProductChoice>();
const toggleAction = useDialogAction(props.submit);
const ticketCount = ref<ProductUsages['tickets']>();
let counting = 0;
async function openToggle(product: ProductChoice): Promise<void> {
  toggling.value = product;
  toggleAction.reset();
  ticketCount.value = undefined;
  if (!product.active) return;
  const turn = ++counting;
  try {
    const usages = await props.loadUsages(product.id);
    if (turn === counting) ticketCount.value = usages.tickets;
  } catch {
    // Only context: deactivating does not depend on it.
  }
}
const ticketsText = computed(() => {
  const tickets = ticketCount.value;
  if (tickets === undefined) return undefined;
  return tickets.capped ? t('platform.products.activationTicketsCapped', { count: tickets.count }) : t('platform.products.activationTickets', { count: tickets.count }, tickets.count);
});
async function toggle(): Promise<void> {
  const product = toggling.value;
  if (product === undefined) return;
  const action = product.active ? ({ kind: 'product.deactivate', productId: product.id } as const) : ({ kind: 'product.reactivate', productId: product.id } as const);
  if (await toggleAction.run(action)) toggling.value = undefined;
}

// Deleting: only an inactive product (the API answers 409 PRODUCT_ACTIVE otherwise).
const deleting = ref<ProductChoice>();
function openDelete(product: ProductChoice): void {
  if (!product.active) deleting.value = product;
}

async function create(): Promise<void> {
  if (busy.value) return;
  const cleanName = cleanProductName(name.value);
  const cleanedPrefix = cleanPrefix(prefix.value);
  nameError.value = cleanName.ok ? undefined : t(NAME_REASON[cleanName.reason]);
  prefixError.value = cleanedPrefix.ok ? undefined : t(PREFIX_REASON[cleanedPrefix.reason]);
  zoneError.value = timeZone.value === '' ? t('platform.products.timeZoneEmpty') : undefined;
  formError.value = undefined;
  if (!cleanName.ok || !cleanedPrefix.ok || timeZone.value === '') return;
  busy.value = true;
  try {
    const ownerMembership = owner.value;
    const outcome = await props.createProduct({ name: cleanName.value, prefix: cleanedPrefix.value, timeZone: timeZone.value, ownerMembership });
    if (outcome.ok) {
      creating.value = false;
      emit('created', { id: outcome.id, ownerMembership });
      return;
    }
    // A refusal that belongs to a field is said next to it; any other one for the form as a whole.
    const fieldOf = productFieldOf(outcome.code, outcome.field);
    const invalid = outcome.code === 'INVALID_PRODUCT_DATA';
    if (fieldOf === 'name') nameError.value = t('platform.products.nameInvalid');
    else if (fieldOf === 'prefix') prefixError.value = invalid ? t('platform.products.prefixFormat') : t(te(`errors.${outcome.code}`) ? `errors.${outcome.code}` : 'errors.UNKNOWN');
    else if (fieldOf === 'timeZone') zoneError.value = t('platform.products.timeZoneUnknown');
    else formError.value = outcome.code;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="panel">
    <ConfigPageAction>
      <UiButton
        data-part="new-product"
        @click="openCreate"
      >
        {{ t('platform.products.create') }}
      </UiButton>
    </ConfigPageAction>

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
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions"
          >
            {{ t('config.actions') }}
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
              v-if="product.active"
              data-part="state"
            >{{ t('platform.products.active') }}</span>
            <span
              v-else
              class="cfg-tag cfg-tag--archived"
              data-part="state"
            >{{ t('platform.products.inactive') }}</span>
          </td>
          <td
            role="cell"
            :data-label="t('config.actions')"
          >
            <div class="cfg-actions">
              <UiButton
                variant="quiet"
                data-part="rename"
                :aria-label="t('platform.products.renameOf', { product: product.name })"
                @click="openRename(product)"
              >
                {{ t('platform.products.rename') }}
              </UiButton>
              <UiButton
                variant="quiet"
                :data-part="product.active ? 'deactivate' : 'reactivate'"
                :aria-label="t(product.active ? 'platform.products.deactivateOf' : 'platform.products.reactivateOf', { product: product.name })"
                @click="openToggle(product)"
              >
                {{ product.active ? t('platform.products.deactivate') : t('platform.products.reactivate') }}
              </UiButton>
              <UiButton
                variant="quiet"
                data-part="delete"
                :aria-label="t('platform.products.deleteOf', { product: product.name })"
                :blocked="product.active"
                :blocked-reason="product.active ? t('platform.products.deleteNeedsInactive') : undefined"
                @click="openDelete(product)"
              >
                {{ t('platform.products.delete') }}
              </UiButton>
            </div>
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
      <div class="zone">
        <UiSelect
          v-model="timeZone"
          :label="t('platform.products.timeZoneLabel')"
          :options="zones"
          :placeholder="timeZone === '' ? t('platform.products.timeZonePlaceholder') : undefined"
        />
        <p
          class="zone__help"
          data-part="time-zone-help"
        >
          {{ t('platform.products.timeZoneHint') }}
        </p>
        <p
          v-if="zoneError !== undefined"
          class="zone__error"
          data-part="zone-error"
          aria-live="polite"
        >
          {{ zoneError }}
        </p>
      </div>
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

    <ConfigDialog
      :open="toggling !== undefined"
      :title="t(toggling?.active === false ? 'platform.products.reactivateTitle' : 'platform.products.deactivateTitle', { product: toggling?.name ?? '' })"
      :submit-label="t(toggling?.active === false ? 'platform.products.reactivateSubmit' : 'platform.products.deactivateSubmit')"
      :busy="toggleAction.busy.value"
      :error="toggleAction.error.value"
      @submit="toggle"
      @close="toggling = undefined"
    >
      <div
        v-if="toggling !== undefined"
        class="activation"
        data-part="activation"
      >
        <p>{{ toggling.active ? t('platform.products.deactivateText') : t('platform.products.reactivateText') }}</p>
        <template v-if="toggling.active">
          <p
            v-if="ticketsText !== undefined"
            data-part="activation-tickets"
          >
            {{ ticketsText }}
          </p>
          <p
            v-else
            class="cfg-muted"
          >
            {{ t('platform.products.activationLoading') }}
          </p>
        </template>
      </div>
    </ConfigDialog>

    <ProductDeleteDialog
      :product="deleting"
      :load-usages="loadUsages"
      :submit="submit"
      @close="deleting = undefined"
    />

    <ConfigDialog
      :open="renaming !== undefined"
      :title="t('platform.products.renameTitle', { product: renaming?.name ?? '' })"
      :submit-label="t('platform.products.renameSubmit')"
      :busy="renameAction.busy.value"
      :error="renameAction.error.value"
      @submit="rename"
      @close="renaming = undefined"
    >
      <p
        class="cfg-muted"
        data-part="rename-text"
      >
        {{ t('platform.products.renameText', { prefix: renaming?.prefix ?? '' }) }}
      </p>
      <UiInput
        v-model="renameDraft"
        :label="t('platform.products.nameLabel')"
        required
        :error="renameError"
      />
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-3);
}


.activation {
  display: grid;
  gap: var(--space-2);
}

.activation p {
  margin: 0;
}

.prefix {
  font-family: var(--font-title);
  letter-spacing: 0.06em;
}

/* What is typed is shown as it will be kept: the API keeps the prefix in uppercase. */
.prefix-field :deep(input) {
  text-transform: uppercase;
}

.zone,
.owner {
  display: grid;
  gap: var(--space-1);
}

.zone__help,
.owner__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
/* As every field's error: a sentence, not a color. */
.zone__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
</style>
