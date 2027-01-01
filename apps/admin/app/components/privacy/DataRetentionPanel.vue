<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ConfigureDataRetentionRequest, DataRetention, DataRetentionPreview, PreviewDataRetentionRequest, Product } from '@tasuke/sdk';
import { asksToConfirm, formOf, longestTicketMonths, parseMonths, raisedAudit, RETENTION_MONTHS, termsOf } from '../../utils/data-retention';
import type { DataRetentionForm } from '../../utils/data-retention';
import { formatDate } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import ConfigCard from '../config/ConfigCard.vue';
import ConfigFirstUse from '../config/ConfigFirstUse.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0191 §6, «Plazos de los datos» (presentational): how long each thing is kept and from when it counts. Nothing is deleted until the administrator of the organization saves it.
 * Saving first counts the tickets it reaches today (`previewOf`) and asks with that number; the page saves what comes out. Without `editable` it shows the periods and offers nothing.
 */
const props = withDefaults(
  defineProps<{
    retention: DataRetention;
    /** The products that the agent sees: all of them for who may change this. */
    products: ReadonlyArray<Pick<Product, 'id' | 'name'>>;
    /** What the proposed periods reach today; read only while nobody saved them. */
    currentPreview?: DataRetentionPreview | null;
    editable: boolean;
    /** Whether the files have a period of their own, in the card beside this one. */
    files: boolean;
    previewOf: (terms: PreviewDataRetentionRequest) => Promise<DataRetentionPreview>;
    busy?: boolean;
  }>(),
  { currentPreview: null, busy: false },
);
const emit = defineEmits<{ save: [value: ConfigureDataRetentionRequest] }>();
const { t, te, locale } = useI18n();

const months = (count: number): string => t('dataRetention.months', { count }, count);
const days = (count: number): string => t('dataRetention.days', { count }, count);
const nameOf = (productId: string): string => props.products.find(({ id }) => id === productId)?.name ?? t('dataRetention.otherProduct');
const periods = computed(() => {
  const { ticketMonths, auditMonths, products, fixed } = props.retention;
  const row = (id: string, period: string) => ({ id, name: t(`dataRetention.periods.${id}.name`), period, from: t(`dataRetention.periods.${id}.from`), own: false });
  return [
    row('tickets', months(ticketMonths)),
    ...products.map(({ productId, ticketMonths: own }) => ({ id: productId, name: nameOf(productId), period: months(own), from: '', own: true })),
    row('discarded', days(fixed.discardedTicketDays)),
    row('contacts', months(fixed.contactMonths)),
    props.files ? row('files', t('dataRetention.withTheTicket')) : { ...row('files', t('dataRetention.withTheTicket')), from: '' },
    row('audit', months(auditMonths)),
    row('events', days(fixed.deliveredEventDays)),
  ];
});

/** What is being changed; `undefined` while the card only shows the periods. */
const form = ref<DataRetentionForm>();
const submitted = ref(false);
const raised = ref(false);
const failure = ref<string>();
function start(): void {
  form.value = formOf(props.retention, props.products.map(({ id }) => id));
  [submitted.value, raised.value, failure.value] = [false, false, undefined];
}
const change = (next: Partial<DataRetentionForm>): void => {
  if (form.value === undefined) return;
  form.value = { ...form.value, ...next };
  if ('audit' in next) {
    raised.value = false;
    return;
  }
  const audit = raisedAudit(form.value);
  if (audit === undefined) return;
  form.value = { ...form.value, audit };
  raised.value = true;
};
const withoutOwn = computed(() => props.products.filter(({ id }) => form.value?.products.every(({ productId }) => productId !== id)).map(({ id, name }) => ({ value: id, label: name })));
const addProduct = (productId: string): void => {
  if (productId !== '' && form.value !== undefined) change({ products: [...form.value.products, { productId, months: form.value.tickets }] });
};
const ownProducts = computed(() => form.value?.products ?? []);
const changeProduct = (productId: string, text: string): void => change({ products: ownProducts.value.map((product) => (product.productId === productId ? { productId, months: text } : product)) });
const removeProduct = (productId: string): void => change({ products: ownProducts.value.filter((product) => product.productId !== productId) });

const errorOf = (text: string): string | undefined => (submitted.value && parseMonths(text) === undefined ? t('dataRetention.invalid', RETENTION_MONTHS) : undefined);
const auditError = computed(() => {
  if (form.value === undefined || !submitted.value) return undefined;
  const [audit, longest] = [parseMonths(form.value.audit), longestTicketMonths(form.value)];
  return audit !== undefined && audit < longest ? t('dataRetention.audit.short', { count: longest }, longest) : errorOf(form.value.audit);
});
const limits = { min: String(RETENTION_MONTHS.min), max: String(RETENTION_MONTHS.max), inputmode: 'numeric' };

const counting = ref(false);
/** The periods and the count that the dialog asks about; `undefined` while it is closed. */
const pending = ref<{ terms: PreviewDataRetentionRequest; preview: DataRetentionPreview }>();
const save = (terms: PreviewDataRetentionRequest, preview: DataRetentionPreview): void => emit('save', { ...terms, expectedVersion: props.retention.version, confirmedTickets: preview.tickets });
async function review(): Promise<void> {
  submitted.value = true;
  failure.value = undefined;
  const terms = form.value === undefined ? undefined : termsOf(form.value);
  if (terms === undefined) return;
  counting.value = true;
  try {
    const preview = await props.previewOf(terms);
    if (asksToConfirm(props.retention, terms, preview)) pending.value = { terms, preview };
    else save(terms, preview);
  } catch (error) {
    failure.value = t(problemMessageKey(problemCode(error), (key) => te(key)));
  } finally {
    counting.value = false;
  }
}
function confirm(): void {
  if (pending.value === undefined) return;
  const { terms, preview } = pending.value;
  pending.value = undefined;
  save(terms, preview);
}
</script>

<template>
  <ConfigCard
    :title="t('dataRetention.title')"
    :purpose="t('dataRetention.purpose')"
    :state="retention.configuredAt === null ? 'off' : 'configured'"
  >
    <div
      class="data-retention"
      data-part="data-retention"
    >
      <dl class="data-retention__periods">
        <div
          v-for="period in periods"
          :key="period.id"
          class="data-retention__period"
          :class="{ 'data-retention__period--own': period.own }"
          data-part="data-period"
        >
          <dt>{{ period.name }}</dt>
          <dd>
            <strong>{{ period.period }}</strong>
            <span
              v-if="period.from"
              class="data-retention__hint"
            >{{ ` ${period.from}` }}</span>
          </dd>
        </div>
      </dl>
      <p
        v-if="retention.configuredAt"
        class="data-retention__hint"
      >
        {{ t('dataRetention.configuredAt', { date: formatDate(retention.configuredAt, locale) }) }}
      </p>

      <ConfigFirstUse
        v-if="retention.configuredAt === null && form === undefined"
        :text="t('dataRetention.notConfigured')"
        data-part="data-retention-not-configured"
      >
        <div class="data-retention__start">
          <p
            v-if="currentPreview"
            data-part="data-retention-proposed"
          >
            {{ t('dataRetention.proposed', { count: currentPreview.tickets }, currentPreview.tickets) }}
          </p>
          <UiButton
            v-if="editable"
            variant="secondary"
            data-part="data-retention-change"
            @click="start"
          >
            {{ t('dataRetention.start') }}
          </UiButton>
        </div>
      </ConfigFirstUse>
      <p
        v-if="!editable"
        class="data-retention__hint"
        data-part="data-retention-read-only"
      >
        {{ t('dataRetention.readOnly') }}
      </p>
    </div>

    <div
      v-if="editable && form === undefined && retention.configuredAt !== null"
      class="cfg-card__foot"
    >
      <UiButton
        variant="secondary"
        data-part="data-retention-change"
        @click="start"
      >
        {{ t('dataRetention.change') }}
      </UiButton>
    </div>

    <form
      v-if="editable && form"
      class="data-retention__form"
      data-part="data-retention-form"
      novalidate
      @submit.prevent="review"
    >
      <UiInput
        :model-value="form.tickets"
        :label="t('dataRetention.tickets.label')"
        :hint="t('dataRetention.tickets.hint', RETENTION_MONTHS)"
        :error="errorOf(form.tickets)"
        :control-attrs="limits"
        type="number"
        class="data-retention__months"
        data-part="data-retention-tickets"
        @update:model-value="(text) => change({ tickets: text })"
      />
      <fieldset class="data-retention__group">
        <legend>{{ t('dataRetention.products.legend') }}</legend>
        <p class="data-retention__hint">
          {{ t('dataRetention.products.hint') }}
        </p>
        <div
          v-for="product in form.products"
          :key="product.productId"
          class="data-retention__product"
          :data-part="`data-retention-product-${product.productId}`"
        >
          <span class="data-retention__name">{{ nameOf(product.productId) }}</span>
          <UiInput
            :model-value="product.months"
            :label="t('dataRetention.products.months', { product: nameOf(product.productId) })"
            :error="errorOf(product.months)"
            :control-attrs="limits"
            type="number"
            hide-label
            class="data-retention__months"
            @update:model-value="(text) => changeProduct(product.productId, text)"
          />
          <span
            class="data-retention__hint"
            aria-hidden="true"
          >{{ t('dataRetention.unit') }}</span>
          <UiButton
            variant="icon"
            :aria-label="t('dataRetention.products.remove', { product: nameOf(product.productId) })"
            @click="removeProduct(product.productId)"
          >
            <UiIcon name="x" />
          </UiButton>
        </div>
        <UiSelect
          v-if="withoutOwn.length > 0"
          model-value=""
          controlled
          :label="t('dataRetention.products.add')"
          :placeholder="t('dataRetention.products.choose')"
          :options="withoutOwn"
          data-part="data-retention-add-product"
          @update:model-value="addProduct"
        />
      </fieldset>
      <UiInput
        :model-value="form.audit"
        :label="t('dataRetention.audit.label')"
        :hint="t('dataRetention.audit.hint')"
        :error="auditError"
        :control-attrs="limits"
        type="number"
        class="data-retention__months"
        data-part="data-retention-audit"
        @update:model-value="(text) => change({ audit: text })"
      />
      <UiNotice
        v-if="raised"
        tone="fact"
        data-part="data-retention-raised"
      >
        {{ t('dataRetention.audit.raised', { count: Number(form.audit) }, Number(form.audit)) }}
      </UiNotice>
      <p
        v-if="failure"
        class="data-retention__error"
        role="alert"
        data-part="data-retention-error"
      >
        {{ failure }}
      </p>
      <div class="cfg-card__foot">
        <UiButton
          type="submit"
          data-part="data-retention-save"
          :busy="counting || busy"
        >
          {{ t('dataRetention.save') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="data-retention-cancel"
          @click="form = undefined"
        >
          {{ t('common.cancel') }}
        </UiButton>
      </div>
    </form>

    <UiDialog
      v-if="editable"
      :open="pending !== undefined"
      :title="t('dataRetention.confirm.title')"
      @close="pending = undefined"
    >
      <div
        v-if="pending"
        class="data-retention"
        data-part="data-retention-confirm"
      >
        <p>{{ t('dataRetention.confirm.tickets', { count: pending.preview.tickets }, pending.preview.tickets) }}</p>
        <p>{{ t('dataRetention.confirm.rest', { contacts: months(retention.fixed.contactMonths), audit: months(pending.terms.auditMonths), events: days(retention.fixed.deliveredEventDays) }) }}</p>
        <p>{{ t('dataRetention.confirm.daily') }}</p>
      </div>
      <template #footer>
        <UiButton
          variant="secondary"
          data-part="data-retention-confirm-cancel"
          @click="pending = undefined"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="data-retention-confirm-save"
          @click="confirm"
        >
          {{ t('dataRetention.confirm.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </ConfigCard>
</template>

<style scoped>
.data-retention,
.data-retention__form {
  display: grid;
  gap: var(--space-4);
}

.data-retention p {
  margin: 0;
}

.data-retention__start {
  display: grid;
  justify-items: start;
  gap: var(--space-3);
}

/* A number of three digits at most: the same field for the organization and for each product. */
.data-retention__months :deep(.field__control) {
  max-width: 7rem;
}

.data-retention__periods {
  display: grid;
  margin: 0;
}

.data-retention__period {
  display: grid;
  grid-template-columns: minmax(0, 15rem) minmax(0, 1fr);
  gap: var(--space-1) var(--space-4);
  padding-block: var(--space-2);
  border-bottom: 1px solid var(--color-line);
}

.data-retention__period:last-child {
  border-bottom: 0;
}

.data-retention__period--own dt {
  padding-inline-start: var(--space-4);
  color: var(--color-ink-muted);
}

.data-retention__period dd {
  margin: 0;
}

.data-retention__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.data-retention__group {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.data-retention__group legend {
  margin-bottom: var(--space-1);
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.data-retention__product {
  display: grid;
  grid-template-columns: minmax(0, 14rem) 7rem auto auto;
  align-items: center;
  gap: var(--space-2);
}

.data-retention__name {
  overflow-wrap: anywhere;
}

/* The sentence of an error takes its own line, under the whole row: the column of the number is too narrow for it. */
.data-retention__product .data-retention__months {
  display: contents;
}

.data-retention__product :deep(.field__error) {
  order: 1;
  grid-column: 1 / -1;
}

.data-retention__error {
  font-weight: 600;
}

@media (max-width: 47.99rem) {
  .data-retention__period {
    grid-template-columns: minmax(0, 1fr);
  }

  .data-retention__period--own {
    padding-inline-start: var(--space-4);
  }

  .data-retention__period--own dt {
    padding-inline-start: 0;
  }

  .data-retention__product {
    grid-template-columns: minmax(0, 1fr) 5.5rem auto auto;
    width: 100%;
  }
}
</style>
