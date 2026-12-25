<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { Product, ReaderData, ReaderDataList } from '@tasuke/sdk';
import { problemCode } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §10: how much the academy of each product keeps of a contact, and its erasure, for who administers the product (`products`: those the agent administers; with none it asks
 * nothing). It shows only while something is kept, or while it cannot be told: no section at all means that nothing is, so a failed read is said. After an erasure it stays to say so,
 * and takes the focus, whose button is gone.
 */
type ProductName = Pick<Product, 'id' | 'name'>;
const props = defineProps<{ contactId: string; name: string; products: readonly ProductName[] }>();
const { t } = useI18n();
const api = useApi();
const heading = useTemplateRef<HTMLElement>('heading');

const kept = shallowRef<readonly ReaderData[]>([]);
const failed = ref(false);
/** The product whose academy just forgot the contact. */
const erasedFrom = ref<string>();
/** The product asked about in the open dialog. */
const erasing = shallowRef<ProductName>();
const busy = ref(false);
const refusal = ref<string>();

const rows = computed(() =>
  kept.value.flatMap(({ productId, ...counts }) => {
    const product = props.products.find((candidate) => candidate.id === productId);
    return product === undefined ? [] : [{ product, counts }];
  }),
);
/** What there is of each kind: readings and attempts at exams are erased with time, and the rest is not. */
const said = ({ readings, completed, attempts, passed, certificates }: Omit<ReaderData, 'productId'>): string =>
  (
    [
      ['count', readings],
      ['completed', completed],
      ['attempts', attempts],
      ['passed', passed],
      ['certificates', certificates],
    ] as const
  )
    .flatMap(([kind, count]) => (count > 0 ? [t(`contacts.articleReadings.${kind}`, { count }, count)] : []))
    .join(', ');
const shown = computed(() => rows.value.length > 0 || failed.value || erasedFrom.value !== undefined);

let generation = 0;
async function load(): Promise<void> {
  const mine = ++generation;
  try {
    const { items } = await api<ReaderDataList>(`/api/knowledge/readers/${encodeURIComponent(props.contactId)}`);
    if (mine !== generation) return;
    kept.value = items;
    failed.value = false;
  } catch {
    if (mine === generation) failed.value = true;
  }
}
watch(
  () => [props.contactId, props.products.length > 0] as const,
  ([, administers]) => {
    generation++;
    kept.value = [];
    failed.value = false;
    erasedFrom.value = undefined;
    erasing.value = undefined;
    if (administers) void load();
  },
  { immediate: true },
);

function ask(product: ProductName): void {
  refusal.value = undefined;
  erasing.value = product;
}
async function erase(): Promise<void> {
  const [product, contactId] = [erasing.value, props.contactId];
  if (product === undefined) return;
  busy.value = true;
  refusal.value = undefined;
  try {
    await api(`/api/knowledge/products/${encodeURIComponent(product.id)}/readers/${encodeURIComponent(contactId)}`, { method: 'DELETE' });
  } catch (error) {
    refusal.value = problemCode(error);
    return;
  } finally {
    busy.value = false;
  }
  if (contactId !== props.contactId) return; // the page went on to another contact
  erasing.value = undefined;
  erasedFrom.value = product.name;
  await load();
  await nextTick();
  heading.value?.focus();
}
</script>

<template>
  <section
    v-if="shown"
    class="cfg-card readings"
    data-part="contact-article-readings"
    aria-labelledby="contact-article-readings"
  >
    <h2
      id="contact-article-readings"
      ref="heading"
      tabindex="-1"
    >
      {{ t('contacts.articleReadings.title') }}
    </h2>
    <p class="cfg-muted">
      {{ t('contacts.articleReadings.text') }}
    </p>
    <UiNotice
      v-if="erasedFrom !== undefined"
      tone="success"
      data-part="readings-erased"
    >
      {{ t('contacts.articleReadings.erased', { product: erasedFrom, name }) }}
    </UiNotice>
    <UiNotice
      v-if="failed"
      tone="error"
    >
      {{ t('contacts.articleReadings.failed') }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="retry"
          @click="load"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <ul
      v-if="rows.length > 0"
      class="readings__list"
    >
      <li
        v-for="row in rows"
        :key="row.product.id"
        class="readings__row"
        data-part="kept-readings"
      >
        <span class="readings__product">{{ row.product.name }}</span>
        <span class="cfg-muted">{{ said(row.counts) }}</span>
        <UiButton
          class="readings__erase"
          variant="quiet"
          :aria-label="t('contacts.articleReadings.eraseOf', { product: row.product.name })"
          @click="ask(row.product)"
        >
          {{ t('contacts.articleReadings.erase') }}
        </UiButton>
      </li>
    </ul>
    <ConfigDialog
      :open="erasing !== undefined"
      :title="t('contacts.articleReadings.eraseOf', { product: erasing?.name ?? '' })"
      :submit-label="t('contacts.articleReadings.confirm')"
      :busy="busy"
      :error="refusal"
      @submit="erase"
      @close="erasing = undefined"
    >
      <p class="readings__question">
        {{ t('contacts.articleReadings.question', { product: erasing?.name ?? '', name }) }}
      </p>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.readings {
  display: grid;
  gap: var(--space-3);
  margin-top: var(--space-6);
}

.readings p,
.readings h2 {
  margin: 0;
}

.readings__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* The product gives way; what is kept and its button stay whole beside it. A button that does not fit goes under them, at the end. */
.readings__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  padding-block: var(--space-1);
}

.readings__row + .readings__row {
  border-top: 1px solid var(--color-line);
}

.readings__product {
  flex: 1 1 8rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.readings__erase {
  margin-inline-start: auto;
}

.readings__question {
  max-width: 65ch;
}
</style>
