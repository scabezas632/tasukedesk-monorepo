<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { ZendeskCatalog, ZendeskImportTargetProduct, ZendeskMapping } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import { priorityMark, statusMark } from '../../utils/select-marks';
import UiSelect from '../ui/UiSelect.vue';
import UiNotice from '../ui/UiNotice.vue';

type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
type ZendeskPriority = 'low' | 'normal' | 'high' | 'urgent';

/**
 * ADR-0079 §3, «Mapear» (presentational): each Zendesk brand → a product and a connected mailbox of that product, optional groups → teams and custom statuses → statuses of the
 * mapped products, and the priorities. A brand without a product is flagged: its tickets are left out. The mapping is emitted whole (`save`), or read from a file of the
 * `import zendesk` command and handed over as it is (`importFile`); the API checks it either way. `targets` are the products that take tickets with their connected
 * mailbox addresses, teams and statuses, which the organization administrator reads without a role in any product.
 */
const props = withDefaults(
  defineProps<{
    catalog: ZendeskCatalog;
    mapping: ZendeskMapping | null;
    savedAt: string | null;
    targets: readonly ZendeskImportTargetProduct[];
    busy?: boolean;
  }>(),
  { busy: false },
);
const emit = defineEmits<{ save: [mapping: ZendeskMapping]; importFile: [file: unknown]; unmapped: [count: number] }>();
const { t, locale } = useI18n();

const MAX_FILE_BYTES = 256 * 1024;
const ZENDESK_PRIORITIES: readonly ZendeskPriority[] = ['low', 'normal', 'high', 'urgent'];
const DEFAULT_PRIORITY: Readonly<Record<ZendeskPriority, Priority>> = { low: 'LOW', normal: 'NORMAL', high: 'HIGH', urgent: 'URGENT' };
const PRIORITIES: readonly Priority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

const brands = reactive<Record<string, { productId: string; mailboxAddress: string }>>({});
const groups = reactive<Record<string, string>>({});
const statuses = reactive<Record<string, string>>({});
const priorities = reactive<Record<ZendeskPriority, Priority>>({ ...DEFAULT_PRIORITY });
const tried = ref(false);
/** Groups, statuses and priorities fold away under the brands, and open by themselves when a saved mapping holds a choice in them. It follows the agent's toggle, so a new revision opens them again. */
const optionalOpen = ref(false);
const fileError = ref<string | undefined>();
const replace = <V,>(target: Record<string, V>, entries: Record<string, V>): void => {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, entries);
};
/** The form starts over from a saved mapping, as the other configuration panels do: a new revision (the setup saved again, a file imported) replaces what is shown. */
const load = (saved: ZendeskMapping | null): void => {
  replace(brands, Object.fromEntries(Object.entries(saved?.brands ?? {}).map(([id, brand]) => [id, { productId: brand.productId, mailboxAddress: brand.mailboxAddress }])));
  replace(groups, { ...(saved?.groups ?? {}) });
  replace(statuses, { ...(saved?.customStatuses ?? {}) });
  Object.assign(priorities, { ...DEFAULT_PRIORITY, ...(saved?.priorities ?? {}) });
  tried.value = false;
  optionalOpen.value = [saved?.groups, saved?.customStatuses, saved?.priorities].some((section) => Object.keys(section ?? {}).length > 0);
};
/**
 * The saved revision (when it was saved, and what it holds): the parent reading the setup again hands over a new object of the same revision, which must not discard
 * unsaved edits; a new revision (saved again, a file imported) reloads the form.
 */
const revision = computed(() => JSON.stringify([props.savedAt, props.mapping]));
watch(revision, () => load(props.mapping), { immediate: true });

/** The brands of the account, and those of the mapping the account no longer lists (a file may name one), by their id. */
const brandRows = computed(() => [
  ...props.catalog.brands.map((brand) => ({ id: brand.id, name: brand.active === false ? t('zendeskImport.map.inactive', { name: brand.name }) : brand.name })),
  ...Object.keys(brands)
    .filter((id) => !props.catalog.brands.some((brand) => brand.id === id))
    .map((id) => ({ id, name: `#${id}` })),
]);
const brandOf = (id: string): { productId: string; mailboxAddress: string } => brands[id] ?? { productId: '', mailboxAddress: '' };
const productOptions = computed(() => props.targets.map((product) => ({ value: product.id, label: product.name })));
const mailboxOptions = (productId: string): Array<{ value: string; label: string }> =>
  (props.targets.find((product) => product.id === productId)?.mailboxes ?? []).map(({ address }) => ({ value: address, label: address }));

function chooseProduct(brandId: string, productId: string): void {
  if (productId === '') {
    delete brands[brandId];
    return;
  }
  const only = mailboxOptions(productId);
  brands[brandId] = { productId, mailboxAddress: only.length === 1 ? (only[0]?.value ?? '') : '' };
}
function chooseMailbox(brandId: string, address: string): void {
  const brand = brands[brandId];
  if (brand !== undefined) brand.mailboxAddress = address;
}
const isMapped = (id: string): boolean => brandOf(id).productId !== '' && brandOf(id).mailboxAddress !== '';
const incomplete = computed(() => props.catalog.brands.filter((brand) => !isMapped(brand.id)).length);
watch(incomplete, (count) => emit('unmapped', count), { immediate: true });
const missingMailbox = (id: string): boolean => brandOf(id).productId !== '' && brandOf(id).mailboxAddress === '';

/** The products the brands go to, in the order of the targets: their teams and statuses are what groups and statuses may go to. */
const mappedProducts = computed(() => props.targets.filter((product) => Object.values(brands).some((brand) => brand.productId === product.id)));
const teamOptions = computed(() => mappedProducts.value.flatMap((product) => product.teams.map((team) => ({ value: team.id, label: t('zendeskImport.map.option', { product: product.name, name: team.name }) }))));
const statusOptions = computed(() => mappedProducts.value.flatMap((product) => product.statuses.map((status) => ({ value: status.id, label: t('zendeskImport.map.option', { product: product.name, name: status.name }), mark: statusMark(status.category) }))));
const priorityOptions = computed(() => PRIORITIES.map((priority) => ({ value: priority, label: t(`tickets.priority.${priority}`), mark: priorityMark(priority) })));
const setChoice = (section: Record<string, string>, id: string, value: string): void => {
  if (value === '') delete section[id];
  else section[id] = value;
};

/** The choices whose team or status belongs to a product a brand still maps: one of a product no brand maps any more is dropped (the API would refuse it). */
const offered = (section: Readonly<Record<string, string>>, options: ReadonlyArray<{ value: string }>): Record<string, string> =>
  Object.fromEntries(Object.entries(section).filter(([, id]) => options.some((option) => option.value === id)));

/** The mapping in the command's format: the mapped brands, the groups and statuses with a choice still offered, and the priorities that differ from the default. */
function mappingOf(): ZendeskMapping {
  const differing = ZENDESK_PRIORITIES.filter((priority) => priorities[priority] !== DEFAULT_PRIORITY[priority]);
  const chosenGroups = offered(groups, teamOptions.value);
  const chosenStatuses = offered(statuses, statusOptions.value);
  return {
    brands: Object.fromEntries(Object.entries(brands).filter(([id]) => isMapped(id)).map(([id, brand]) => [id, { productId: brand.productId, mailboxAddress: brand.mailboxAddress }])),
    ...(Object.keys(chosenGroups).length === 0 ? {} : { groups: chosenGroups }),
    ...(Object.keys(chosenStatuses).length === 0 ? {} : { customStatuses: chosenStatuses }),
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
    class="zd-map"
    :title="t('zendeskImport.map.title')"
    :purpose="t('zendeskImport.map.brands.text')"
    :state="mapping === null ? 'off' : 'configured'"
    data-part="zendesk-mapping"
  >
    <p
      v-if="brandRows.length === 0"
      class="zd-map__text"
    >
      {{ t('zendeskImport.map.brands.none') }}
    </p>
    <table
      v-else
      class="cfg-table zd-map__table"
      role="table"
      data-part="brands-table"
      :aria-label="t('zendeskImport.map.brands.title')"
    >
      <colgroup>
        <col class="zd-map__col-brand">
        <col>
        <col>
      </colgroup>
      <thead role="rowgroup">
        <tr role="row">
          <th
            role="columnheader"
            scope="col"
          >
            {{ t('zendeskImport.map.brands.columns.brand') }}
          </th>
          <th
            role="columnheader"
            scope="col"
          >
            {{ t('zendeskImport.map.brands.columns.product') }}
          </th>
          <th
            role="columnheader"
            scope="col"
          >
            {{ t('zendeskImport.map.brands.columns.mailbox') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="brand in brandRows"
          :key="brand.id"
          role="row"
          :data-part="`brand-${brand.id}`"
        >
          <td role="cell">
            <p class="zd-map__name">
              <span>{{ brand.name }}</span>
              <span
                v-if="!isMapped(brand.id)"
                class="zd-map__flag"
                data-part="brand-flag"
              >
                <UiIcon
                  name="triangle-alert"
                  :size="14"
                />
                {{ t('zendeskImport.map.brands.incomplete') }}
              </span>
            </p>
          </td>
          <td
            role="cell"
            :data-label="t('zendeskImport.map.brands.columns.product')"
          >
            <UiSelect
              :data-part="`brand-product-${brand.id}`"
              :label="t('zendeskImport.map.brands.product', { brand: brand.name })"
              hide-label
              :model-value="brandOf(brand.id).productId"
              :options="productOptions"
              :placeholder="t('zendeskImport.map.brands.noProduct')"
              @update:model-value="chooseProduct(brand.id, $event)"
            />
          </td>
          <td
            role="cell"
            :class="{ 'zd-map__mailbox--waiting': brandOf(brand.id).productId === '' }"
            :data-label="t('zendeskImport.map.brands.columns.mailbox')"
          >
            <p
              v-if="brandOf(brand.id).productId === ''"
              class="zd-map__text"
            >
              {{ t('zendeskImport.map.brands.chooseProductFirst') }}
            </p>
            <template v-else>
              <UiSelect
                v-if="mailboxOptions(brandOf(brand.id).productId).length > 0"
                :data-part="`brand-mailbox-${brand.id}`"
                :label="t('zendeskImport.map.brands.mailbox', { brand: brand.name })"
                hide-label
                :model-value="brandOf(brand.id).mailboxAddress"
                :options="mailboxOptions(brandOf(brand.id).productId)"
                :placeholder="t('zendeskImport.map.brands.chooseMailbox')"
                @update:model-value="chooseMailbox(brand.id, $event)"
              />
              <UiNotice
                v-else
                tone="error"
                compact
              >
                {{ t('zendeskImport.map.brands.noMailbox') }}
              </UiNotice>
              <p
                v-if="tried && missingMailbox(brand.id) && mailboxOptions(brandOf(brand.id).productId).length > 0"
                class="zd-map__error"
                role="alert"
              >
                {{ t('zendeskImport.map.brands.chooseMailbox') }}
              </p>
            </template>
          </td>
        </tr>
      </tbody>
    </table>

    <details
      class="zd-map__optional"
      data-part="zendesk-mapping-optional"
      :open="optionalOpen"
      @toggle="optionalOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary>{{ t('zendeskImport.map.optional') }}</summary>
      <div class="zd-map__optional-body">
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
      </div>
    </details>

    <div
      class="cfg-card__foot zd-map__foot"
      data-part="zendesk-mapping-foot"
    >
      <p
        class="zd-map__saved"
        data-part="zendesk-mapping-saved"
      >
        {{ savedAt === null ? t('zendeskImport.map.notSaved') : t('zendeskImport.map.savedAt', { date: formatDateTime(savedAt, locale) }) }}
      </p>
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
/* The table runs the whole card, edge to edge, so a mapping keeps its columns; the sentences keep their own measure. */
.zd-map {
  --config-card-measure: none;
  --zd-map-inset: var(--space-5);
}

.zd-map__section {
  display: grid;
  gap: var(--space-2);
}

.zd-map__section h3 {
  font-size: var(--text-md);
}

.zd-map__text,
.zd-map__saved {
  max-width: 60ch;
  color: var(--color-ink-muted);
}

.zd-map__table.cfg-table {
  width: calc(100% + 2 * var(--zd-map-inset));
  margin-inline: calc(-1 * var(--zd-map-inset));
  background: none;
  border-inline: 0;
  border-block: 1px solid var(--color-line);
  border-radius: 0;
  box-shadow: none;
}

/* The sheet is the card's: the corners a table on its own would round stay square here. */
.zd-map__table.cfg-table thead tr:first-child th,
.zd-map__table.cfg-table tbody tr:last-child td {
  border-radius: 0;
}

.zd-map__table.cfg-table th:first-child,
.zd-map__table.cfg-table td:first-child {
  padding-inline-start: var(--zd-map-inset);
}

.zd-map__table.cfg-table th:last-child,
.zd-map__table.cfg-table td:last-child {
  padding-inline-end: var(--zd-map-inset);
}

.zd-map__col-brand {
  width: 32%;
}

.zd-map__table :deep(select) {
  field-sizing: fixed;
  width: 100%;
}

.zd-map__name {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  font-weight: 600;
}

.zd-map__flag {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  white-space: nowrap;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.zd-map__optional summary {
  display: flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  cursor: pointer;
}

.zd-map__optional summary::before {
  content: '';
  flex: none;
  width: 1rem;
  height: 1rem;
  margin-inline-end: var(--space-2);
  background: currentcolor;
  mask: var(--chevron-down) center / contain no-repeat;
  transform: rotate(-90deg);
}

.zd-map__optional[open] summary::before {
  transform: none;
}

.zd-map__optional-body {
  display: grid;
  gap: var(--space-4);
  padding-block: var(--space-2);
}

.zd-map__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
  gap: var(--space-3);
}

.zd-map__foot {
  justify-content: space-between;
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
  color: var(--color-action-text);
  font-weight: 600;
}

@media (max-width: 47.99rem) {
  .zd-map {
    --zd-map-inset: var(--space-4);
  }

  /* A brand is a block here, as in the other tables on a phone, with the same inset on every cell. */
  .zd-map__table.cfg-table td {
    padding-inline: var(--zd-map-inset);
  }

  /* No product yet, so nothing to choose: the block keeps its name and its one select. */
  .zd-map__mailbox--waiting {
    display: none;
  }
}
</style>
