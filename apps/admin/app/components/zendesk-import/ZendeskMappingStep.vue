<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { ZendeskCatalog, ZendeskMapping } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiSelect from '../ui/UiSelect.vue';

/** What a product offers to the mapping: its teams and statuses, or why they cannot be read (ADR-0038 reads them to its members only). */
export type MappingTargets =
  | { readonly kind: 'ready'; readonly teams: ReadonlyArray<{ id: string; name: string }>; readonly statuses: ReadonlyArray<{ id: string; name: string; category: string }> }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'unavailable' };
export interface MappingMailbox {
  readonly address: string;
  readonly productId: string | null;
  readonly status: 'NOT_CONNECTED' | 'CONNECTED' | 'DISCONNECTED';
}
type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
type ZendeskPriority = 'low' | 'normal' | 'high' | 'urgent';

/**
 * ADR-0079 §3, «Mapear» (presentational): each Zendesk brand → a product and a connected mailbox of that product, optional groups → teams and custom statuses → statuses of the
 * mapped products, and the priorities. A brand without a product is flagged: its tickets are left out. The mapping is emitted whole (`save`), or read from a file of the
 * `import zendesk` command and handed over as it is (`importFile`); the API checks it either way. `needTargets` asks the parent for the teams and statuses of a product.
 */
const props = withDefaults(
  defineProps<{
    catalog: ZendeskCatalog;
    mapping: ZendeskMapping | null;
    savedAt: string | null;
    products: ReadonlyArray<{ id: string; name: string }>;
    mailboxes: readonly MappingMailbox[];
    targets: Readonly<Record<string, MappingTargets | undefined>>;
    busy?: boolean;
  }>(),
  { busy: false },
);
const emit = defineEmits<{ save: [mapping: ZendeskMapping]; importFile: [file: unknown]; needTargets: [productId: string] }>();
const { t, locale } = useI18n();

const MAX_FILE_BYTES = 256 * 1024;
const ZENDESK_PRIORITIES: readonly ZendeskPriority[] = ['low', 'normal', 'high', 'urgent'];
const DEFAULT_PRIORITY: Readonly<Record<ZendeskPriority, Priority>> = { low: 'LOW', normal: 'NORMAL', high: 'HIGH', urgent: 'URGENT' };
const PRIORITIES: readonly Priority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

const saved = props.mapping;
const brands = reactive<Record<string, { productId: string; mailboxAddress: string }>>(
  Object.fromEntries(Object.entries(saved?.brands ?? {}).map(([id, brand]) => [id, { productId: brand.productId, mailboxAddress: brand.mailboxAddress }])),
);
const groups = reactive<Record<string, string>>({ ...(saved?.groups ?? {}) });
const statuses = reactive<Record<string, string>>({ ...(saved?.customStatuses ?? {}) });
const priorities = reactive<Record<ZendeskPriority, Priority>>({ ...DEFAULT_PRIORITY, ...(saved?.priorities ?? {}) });
const tried = ref(false);
const fileError = ref<string | undefined>();
for (const productId of new Set(Object.values(brands).map((brand) => brand.productId))) emit('needTargets', productId);

/** The brands of the account, and those of the mapping the account no longer lists (a file may name one), by their id. */
const brandRows = computed(() => [
  ...props.catalog.brands.map((brand) => ({ id: brand.id, name: brand.active === false ? t('zendeskImport.map.inactive', { name: brand.name }) : brand.name })),
  ...Object.keys(brands)
    .filter((id) => !props.catalog.brands.some((brand) => brand.id === id))
    .map((id) => ({ id, name: `#${id}` })),
]);
const brandOf = (id: string): { productId: string; mailboxAddress: string } => brands[id] ?? { productId: '', mailboxAddress: '' };
const productOptions = computed(() => props.products.map((product) => ({ value: product.id, label: product.name })));
const mailboxOptions = (productId: string): Array<{ value: string; label: string }> =>
  props.mailboxes.filter((mailbox) => mailbox.productId === productId && mailbox.status === 'CONNECTED').map((mailbox) => ({ value: mailbox.address, label: mailbox.address }));

function chooseProduct(brandId: string, productId: string): void {
  if (productId === '') {
    delete brands[brandId];
    return;
  }
  const only = mailboxOptions(productId);
  brands[brandId] = { productId, mailboxAddress: only.length === 1 ? (only[0]?.value ?? '') : '' };
  emit('needTargets', productId);
}
function chooseMailbox(brandId: string, address: string): void {
  const brand = brands[brandId];
  if (brand !== undefined) brand.mailboxAddress = address;
}
const isMapped = (id: string): boolean => brandOf(id).productId !== '' && brandOf(id).mailboxAddress !== '';
const incomplete = computed(() => props.catalog.brands.filter((brand) => !isMapped(brand.id)).length);
const missingMailbox = (id: string): boolean => brandOf(id).productId !== '' && brandOf(id).mailboxAddress === '';

/** The products the brands go to, in the order of the products list: the teams and statuses of those are what groups and statuses may go to. */
const mappedProducts = computed(() => props.products.filter((product) => Object.values(brands).some((brand) => brand.productId === product.id)));
const readyTargets = computed(() => mappedProducts.value.flatMap((product) => {
  const targets = props.targets[product.id];
  return targets?.kind === 'ready' ? [{ product, targets }] : [];
}));
const teamOptions = computed(() => readyTargets.value.flatMap(({ product, targets }) => targets.teams.map((team) => ({ value: team.id, label: t('zendeskImport.map.option', { product: product.name, name: team.name }) }))));
const statusOptions = computed(() => readyTargets.value.flatMap(({ product, targets }) => targets.statuses.map((status) => ({ value: status.id, label: t('zendeskImport.map.option', { product: product.name, name: status.name }) }))));
const targetNotices = computed(() =>
  mappedProducts.value.flatMap((product) => {
    const kind = props.targets[product.id]?.kind;
    if (kind === 'forbidden') return [t('zendeskImport.map.targetsForbidden', { product: product.name })];
    if (kind === 'unavailable') return [t('zendeskImport.map.targetsUnavailable', { product: product.name })];
    return [];
  }),
);
const priorityOptions = computed(() => PRIORITIES.map((priority) => ({ value: priority, label: t(`tickets.priority.${priority}`) })));
const setChoice = (section: Record<string, string>, id: string, value: string): void => {
  if (value === '') delete section[id];
  else section[id] = value;
};

/** The mapping in the command's format: the mapped brands, the groups and statuses with a choice, and the priorities that differ from the default. */
function mappingOf(): ZendeskMapping {
  const differing = ZENDESK_PRIORITIES.filter((priority) => priorities[priority] !== DEFAULT_PRIORITY[priority]);
  return {
    brands: Object.fromEntries(Object.entries(brands).filter(([id]) => isMapped(id)).map(([id, brand]) => [id, { productId: brand.productId, mailboxAddress: brand.mailboxAddress }])),
    ...(Object.keys(groups).length === 0 ? {} : { groups: { ...groups } }),
    ...(Object.keys(statuses).length === 0 ? {} : { customStatuses: { ...statuses } }),
    ...(differing.length === 0 ? {} : { priorities: Object.fromEntries(differing.map((priority) => [priority, priorities[priority]])) }),
  };
}
function save(): void {
  tried.value = true;
  if (Object.keys(brands).some(missingMailbox)) return;
  emit('save', mappingOf());
}

async function readFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  fileError.value = undefined;
  if (file === undefined) return;
  if (file.size > MAX_FILE_BYTES) {
    fileError.value = t('zendeskImport.errors.ZENDESK_MAPPING_TOO_LARGE');
    input.value = '';
    return;
  }
  try {
    emit('importFile', JSON.parse(await file.text()) as unknown);
  } catch {
    fileError.value = t('zendeskImport.errors.ZENDESK_MAPPING_UNREADABLE');
  }
  input.value = '';
}
</script>

<template>
  <ConfigCard
    :title="t('zendeskImport.map.title')"
    :purpose="t('zendeskImport.map.purpose')"
    :state="mapping === null ? 'off' : 'configured'"
    data-part="zendesk-mapping"
  >
    <p
      class="zd-map__saved"
      data-part="zendesk-mapping-saved"
    >
      {{ savedAt === null ? t('zendeskImport.map.notSaved') : t('zendeskImport.map.savedAt', { date: formatDateTime(savedAt, locale) }) }}
    </p>

    <section class="zd-map__section">
      <h3>{{ t('zendeskImport.map.brands.title') }}</h3>
      <p class="zd-map__text">
        {{ t('zendeskImport.map.brands.text') }}
      </p>
      <p
        v-if="brandRows.length === 0"
        class="zd-map__text"
      >
        {{ t('zendeskImport.map.brands.none') }}
      </p>
      <p
        v-if="incomplete > 0"
        class="zd-map__warning"
        data-part="brands-incomplete"
      >
        {{ t('zendeskImport.map.brands.incompleteCount', { count: incomplete }, incomplete) }}
      </p>
      <ul class="zd-map__rows">
        <li
          v-for="brand in brandRows"
          :key="brand.id"
          class="zd-map__row"
          :data-part="`brand-${brand.id}`"
        >
          <p class="zd-map__name">
            <span>{{ brand.name }}</span>
            <span
              v-if="!isMapped(brand.id)"
              class="zd-map__flag"
            >{{ t('zendeskImport.map.brands.incomplete') }}</span>
          </p>
          <UiSelect
            :data-part="`brand-product-${brand.id}`"
            :label="t('zendeskImport.map.brands.product', { brand: brand.name })"
            :model-value="brandOf(brand.id).productId"
            :options="productOptions"
            :placeholder="t('zendeskImport.map.brands.noProduct')"
            @update:model-value="chooseProduct(brand.id, $event)"
          />
          <template v-if="brandOf(brand.id).productId !== ''">
            <UiSelect
              v-if="mailboxOptions(brandOf(brand.id).productId).length > 0"
              :data-part="`brand-mailbox-${brand.id}`"
              :label="t('zendeskImport.map.brands.mailbox', { brand: brand.name })"
              :model-value="brandOf(brand.id).mailboxAddress"
              :options="mailboxOptions(brandOf(brand.id).productId)"
              :placeholder="t('zendeskImport.map.brands.chooseMailbox')"
              @update:model-value="chooseMailbox(brand.id, $event)"
            />
            <p
              v-else
              class="zd-map__error"
              role="alert"
            >
              {{ t('zendeskImport.map.brands.noMailbox') }}
            </p>
            <p
              v-if="tried && missingMailbox(brand.id) && mailboxOptions(brandOf(brand.id).productId).length > 0"
              class="zd-map__error"
              role="alert"
            >
              {{ t('zendeskImport.map.brands.chooseMailbox') }}
            </p>
          </template>
        </li>
      </ul>
    </section>

    <p
      v-for="notice in targetNotices"
      :key="notice"
      class="zd-map__warning"
      data-part="targets-notice"
    >
      {{ notice }}
    </p>

    <section class="zd-map__section">
      <h3>{{ t('zendeskImport.map.groups.title') }}</h3>
      <p class="zd-map__text">
        {{ catalog.groups.length === 0 ? t('zendeskImport.map.groups.none') : t('zendeskImport.map.groups.text') }}
      </p>
      <div class="zd-map__grid">
        <UiSelect
          v-for="group in catalog.groups"
          :key="group.id"
          :data-part="`group-${group.id}`"
          :label="t('zendeskImport.map.groups.team', { group: group.name })"
          :model-value="groups[group.id] ?? ''"
          :options="teamOptions"
          :placeholder="t('zendeskImport.map.groups.noTeam')"
          @update:model-value="setChoice(groups, group.id, $event)"
        />
      </div>
    </section>

    <section class="zd-map__section">
      <h3>{{ t('zendeskImport.map.statuses.title') }}</h3>
      <p class="zd-map__text">
        {{ catalog.customStatuses.length === 0 ? t('zendeskImport.map.statuses.none') : t('zendeskImport.map.statuses.text') }}
      </p>
      <div class="zd-map__grid">
        <UiSelect
          v-for="status in catalog.customStatuses"
          :key="status.id"
          :data-part="`status-${status.id}`"
          :label="t('zendeskImport.map.statuses.status', { status: status.name })"
          :model-value="statuses[status.id] ?? ''"
          :options="statusOptions"
          :placeholder="t('zendeskImport.map.statuses.noStatus')"
          @update:model-value="setChoice(statuses, status.id, $event)"
        />
      </div>
    </section>

    <section class="zd-map__section">
      <h3>{{ t('zendeskImport.map.priorities.title') }}</h3>
      <p class="zd-map__text">
        {{ t('zendeskImport.map.priorities.text') }}
      </p>
      <div class="zd-map__grid">
        <UiSelect
          v-for="priority in ZENDESK_PRIORITIES"
          :key="priority"
          v-model="priorities[priority]"
          :data-part="`priority-${priority}`"
          :label="t('zendeskImport.map.priorities.label', { priority: t(`zendeskImport.map.priorities.zendesk.${priority}`) })"
          :options="priorityOptions"
        />
      </div>
    </section>

    <div class="cfg-card__foot zd-map__foot">
      <UiButton
        data-part="zendesk-save-mapping"
        :busy="busy"
        @click="save"
      >
        {{ t('zendeskImport.map.save') }}
      </UiButton>
    </div>

    <section class="zd-map__section">
      <h3>{{ t('zendeskImport.map.file.title') }}</h3>
      <p class="zd-map__text">
        {{ t('zendeskImport.map.file.text') }}
      </p>
      <div class="zd-map__file">
        <label class="zd-map__upload">
          <span>{{ t('zendeskImport.map.file.import') }}</span>
          <input
            type="file"
            accept="application/json,.json"
            data-part="zendesk-mapping-file"
            :disabled="busy"
            @change="readFile"
          >
        </label>
        <a
          v-if="mapping !== null"
          class="zd-map__export"
          href="/api/imports/zendesk/setup/export"
          download
          data-part="zendesk-export-mapping"
        >{{ t('zendeskImport.map.file.export') }}</a>
      </div>
      <p
        v-if="fileError"
        class="zd-map__error"
        role="alert"
        data-part="zendesk-mapping-file-error"
      >
        {{ fileError }}
      </p>
    </section>
  </ConfigCard>
</template>

<style scoped>
.zd-map__section {
  display: grid;
  gap: var(--space-2);
}

.zd-map__section h3 {
  font-size: var(--text-md);
}

.zd-map__text,
.zd-map__saved {
  color: var(--color-ink-muted);
}

.zd-map__rows {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.zd-map__row {
  display: grid;
  gap: var(--space-2);
  padding-block-end: var(--space-3);
  border-block-end: 1px solid var(--color-line);
}

.zd-map__name {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
  font-weight: 600;
}

.zd-map__flag {
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.zd-map__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
  gap: var(--space-3);
}

.zd-map__warning {
  padding: var(--space-2) var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.zd-map__error {
  font-weight: 600;
}

.zd-map__file {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}

.zd-map__upload {
  display: grid;
  gap: var(--space-1);
  font-weight: 600;
}

.zd-map__export {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  color: var(--color-action);
  font-weight: 600;
}
</style>
