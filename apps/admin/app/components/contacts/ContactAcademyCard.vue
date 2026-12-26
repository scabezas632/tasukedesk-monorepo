<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue';
import type { ContactArticleReading, ContactArticleReadingList, Product, ReaderData, ReaderDataList } from '@tasuke/sdk';
import { answerOf, markOf } from '../../utils/article-readings';
import { formatDateTime } from '../../utils/format';
import { problemCode } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * ADR-0170 §10: what a contact read in the academy, one card per product where the agent has a role in Desk (`products`, in the agent's order; with none it asks nothing). Whoever
 * administers a product (`administered`) also learns how much its academy keeps of the contact, and erases it: in the dialog, or, once the readings are gone, from a row that says so.
 * A card shows only with something to say, so no card at all means that there is nothing, and a failed read is said. After an erasure the card stays to say so and takes the focus, whose
 * button is gone.
 */
type AcademyProduct = Pick<Product, 'id' | 'name'> & { readonly administered: boolean };
const props = defineProps<{ contactId: string; name: string; products: readonly AcademyProduct[] }>();
const { t, locale } = useI18n();
const api = useApi();
const uid = useId();

interface Academy {
  readonly readings: readonly ContactArticleReading[];
  readonly kept: readonly ReaderData[];
}
const data = shallowRef<Academy>();
const failed = ref(false);
/** The products whose academy forgot the contact while the page was open. */
const erased = shallowRef<ReadonlySet<string>>(new Set());
/** The product asked about in the open dialog. */
const erasing = shallowRef<AcademyProduct>();
const busy = ref(false);
const refusal = ref<string>();

/** What there is of each kind, joined as the language joins a list: readings and attempts at exams are erased with time, and the rest is not. */
const said = ({ readings, completed, attempts, passed, certificates }: ReaderData): string =>
  new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(
    (
      [
        ['count', readings],
        ['completed', completed],
        ['attempts', attempts],
        ['passed', passed],
        ['certificates', certificates],
      ] as const
    ).flatMap(([kind, count]) => (count > 0 ? [t(`contacts.articleReadings.${kind}`, { count }, count)] : [])),
  );
const cards = computed(() =>
  props.products.flatMap((product) => {
    const readings = data.value?.readings.filter((reading) => reading.productId === product.id) ?? [];
    const kept = product.administered ? data.value?.kept.find((counts) => counts.productId === product.id) : undefined;
    const forgot = erased.value.has(product.id);
    return readings.length > 0 || kept !== undefined || forgot ? [{ product, readings, kept, forgot }] : [];
  }),
);
const keptByErasing = computed(() => data.value?.kept.find((counts) => counts.productId === erasing.value?.id));

let generation = 0;
async function load(): Promise<void> {
  const mine = ++generation;
  const reader = `/api/knowledge/readers/${encodeURIComponent(props.contactId)}`;
  try {
    const [readings, kept] = await Promise.all([
      api<ContactArticleReadingList>(`${reader}/readings`),
      props.products.some((product) => product.administered) ? api<ReaderDataList>(reader) : { items: [] },
    ]);
    if (mine !== generation) return;
    data.value = { readings: readings.items, kept: kept.items };
    failed.value = false;
  } catch {
    if (mine !== generation) return;
    data.value = undefined;
    failed.value = true;
  }
}
watch(
  () => [props.contactId, props.products.map((product) => `${product.id}:${product.administered}`).join()],
  () => {
    generation++;
    data.value = undefined;
    failed.value = false;
    erased.value = new Set();
    erasing.value = undefined;
    if (props.products.length > 0) void load();
  },
  { immediate: true },
);

const headings = new Map<string, HTMLElement>();
const holdHeading = (productId: string, element: unknown): void => {
  if (element instanceof HTMLElement) headings.set(productId, element);
  else headings.delete(productId);
};

function ask(product: AcademyProduct): void {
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
  erased.value = new Set([...erased.value, product.id]);
  await load();
  await nextTick();
  headings.get(product.id)?.focus();
}
</script>

<template>
  <div
    v-if="failed || cards.length > 0"
    class="academy"
  >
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
    <section
      v-for="card in cards"
      :key="card.product.id"
      class="cfg-card academy__card"
      data-part="contact-academy"
      :aria-labelledby="`${uid}-${card.product.id}`"
    >
      <header class="academy__head">
        <h2
          :id="`${uid}-${card.product.id}`"
          :ref="(element) => holdHeading(card.product.id, element)"
          tabindex="-1"
        >
          {{ t('contacts.articleReadings.title') }}<span
            v-if="cards.length > 1"
            class="sr-only"
          >, {{ card.product.name }}</span>
        </h2>
        <p
          v-if="card.readings.length > 0"
          class="cfg-muted"
        >
          {{ t('contacts.articleReadings.text', { product: card.product.name }) }}
        </p>
        <p
          v-else-if="card.kept"
          class="cfg-muted"
        >
          {{ t('contacts.articleReadings.keptText', { product: card.product.name }) }}
        </p>
      </header>
      <UiNotice
        v-if="card.forgot"
        class="academy__erased"
        tone="success"
        data-part="academy-erased"
      >
        {{ t('contacts.articleReadings.erased', { product: card.product.name, name }) }}
      </UiNotice>
      <ul
        v-if="card.readings.length > 0"
        class="academy__list"
      >
        <li
          v-for="item in card.readings"
          :key="item.articleId"
          class="academy__row"
          data-part="academy-reading"
        >
          <span class="academy__what">
            <NuxtLink
              v-if="item.published"
              class="academy__article"
              :to="`/dojo/articles/${item.articleId}`"
            >{{ item.title }}</NuxtLink>
            <span
              v-else
              class="academy__article"
            >{{ item.title }}</span>
          </span>
          <span class="academy__answer">
            <UiIcon
              class="academy__mark"
              :class="`academy__mark--${markOf(item.resolved).tone}`"
              data-part="answer-mark"
              :data-tone="markOf(item.resolved).tone"
              :name="markOf(item.resolved).icon"
              :size="16"
            />
            <span>{{ answerOf(item, t) }}</span>
          </span>
          <span class="academy__done">
            <UiStateTag
              v-if="item.completed"
              state="on"
              :label="t('contacts.articleReadings.completedMark')"
            />
          </span>
          <span class="academy__when cfg-muted">{{ formatDateTime(item.readAt, locale) }}</span>
        </li>
      </ul>
      <p
        v-else-if="card.kept"
        class="academy__kept"
        data-part="academy-kept"
      >
        {{ t('contacts.articleReadings.keptOnly', { kept: said(card.kept) }) }}
      </p>
      <footer
        v-if="card.readings.length > 0 || card.kept"
        class="academy__foot"
      >
        <span
          class="cfg-muted"
          data-part="academy-retention"
        >{{ t(card.kept ? 'contacts.articleReadings.keptRetention' : 'contacts.articleReadings.retention') }}</span>
        <UiButton
          v-if="card.kept"
          class="academy__erase"
          variant="quiet"
          data-part="academy-erase"
          :aria-label="t('contacts.articleReadings.eraseDataOf', { product: card.product.name })"
          @click="ask(card.product)"
        >
          <UiIcon
            name="trash"
            :size="18"
          />
          {{ t('contacts.articleReadings.erase') }}
        </UiButton>
      </footer>
    </section>
    <ConfigDialog
      :open="erasing !== undefined"
      :title="t('contacts.articleReadings.eraseOf', { product: erasing?.name ?? '' })"
      :submit-label="t('contacts.articleReadings.confirm')"
      :busy="busy"
      :error="refusal"
      @submit="erase"
      @close="erasing = undefined"
    >
      <p
        v-if="keptByErasing"
        class="academy__question"
      >
        {{ t('contacts.articleReadings.keptSummary', { kept: said(keptByErasing) }) }}
      </p>
      <p class="academy__question">
        {{ t('contacts.articleReadings.question', { product: erasing?.name ?? '', name }) }}
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.academy {
  display: grid;
  gap: var(--space-4);
  margin-top: var(--space-6);
}

/* The rows and the foot run from edge to edge of the card, so each part keeps its own padding. */
.academy__card {
  container-type: inline-size;
  padding: 0;
  overflow: hidden;
}

.academy__head {
  padding: var(--space-4) var(--space-5) var(--space-3);
}

.academy__head h2,
.academy__head p,
.academy__kept,
.academy__question {
  margin: 0;
}

.academy__head h2 {
  font-size: var(--text-md);
}

.academy__erased {
  margin: 0 var(--space-5) var(--space-4);
}

.academy__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Stacked where the card is narrow; in columns, the same in every row, where it has room for them. */
.academy__row {
  display: grid;
  justify-items: start;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-5) var(--space-3);
  border-top: 1px solid var(--color-line);
}

.academy__what {
  min-width: 0;
  max-width: 100%;
}

.academy__article {
  display: inline-flex;
  align-items: center;
  font-weight: 700;
  overflow-wrap: anywhere;
}

a.academy__article {
  min-height: var(--tap);
}

.academy__answer {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.academy__mark {
  flex: none;
}

.academy__mark--warning {
  color: var(--color-warning-line);
}

.academy__mark--success {
  color: var(--color-success-line);
}

.academy__mark--none {
  color: var(--color-ink-muted);
}

.academy__done:empty {
  display: none;
}

@container (min-width: 44rem) {
  .academy__row {
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 0.6fr) 11rem;
    align-items: center;
    gap: var(--space-4);
    min-height: 3.75rem;
    padding-block: var(--space-2);
  }

  .academy__done:empty {
    display: block;
  }

  .academy__when {
    justify-self: end;
  }
}

.academy__kept {
  padding: var(--space-4) var(--space-5);
  border-top: 1px solid var(--color-line);
}

.academy__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 3.5rem;
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-5);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border-top: 1px solid var(--color-line);
}

.academy__erase {
  margin-inline-start: auto;
}
</style>
