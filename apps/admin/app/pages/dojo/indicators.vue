<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicators, TicketTopicCounts } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../components/config/ConfigPageAction.vue';
import ArticlesToImprove from '../../components/dojo/ArticlesToImprove.vue';
import IndicatorFigures from '../../components/dojo/IndicatorFigures.vue';
import IndicatorTable from '../../components/dojo/IndicatorTable.vue';
import UncoveredTopics from '../../components/dojo/UncoveredTopics.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiDateRange from '../../components/ui/UiDateRange.vue';
import UiState from '../../components/ui/UiState.vue';
import { useReportPeriod } from '../../composables/useReportPeriod';
import { articleAccessAllows } from '../../utils/article-access';
import { headline, periodDays, uncoveredTopics } from '../../utils/article-indicators';
import type { IndicatorSay } from '../../utils/article-indicators';
import { memberOfProduct } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import { isPeriodTooLong } from '../../utils/satisfaction-report';

/**
 * ADR-0170 §4: for who publishes the articles of the product in use, first what to write and what to improve, then how the articles did in a period. The topics with tickets and no article are
 * of Desk's tickets: whoever has no role there in the product is told nothing of them, and a failed read of theirs concerns their card only. The figures of a period are hidden while another
 * one is read.
 */
const { t } = useI18n();
useHead({ title: () => t('dojo.indicators.title') });

const api = useApi();
const { me, agent } = useWorkspace();
const { catalog, product, productId } = useDojo();
const { today, range, period } = useReportPeriod();
const publishes = computed(() => articleAccessAllows(product.value?.access, 'EDITOR'));
const seesTickets = computed(() => agent.value !== undefined && memberOfProduct(agent.value, productId.value));

/** What is asked, once there is somebody to ask for and a period to ask of. */
const asked = computed(() => (productId.value === undefined || !publishes.value || period.value === undefined ? undefined : { productId: productId.value, ...period.value }));
const key = (name: string): string => `${name}-${asked.value?.productId ?? ''}-${asked.value?.from ?? ''}-${asked.value?.to ?? ''}`;
const indicators = useAsyncData(
  () => key('dojo-indicators'),
  async (): Promise<ArticleIndicators | null> => {
    if (asked.value === undefined) return null;
    const { productId: id, from, to } = asked.value;
    return api<ArticleIndicators>(`/api/knowledge/products/${encodeURIComponent(id)}/indicators`, { query: { from, to } });
  },
  { watch: [asked] },
);
const counts = useAsyncData(
  () => `${key('dojo-topic-counts')}-${seesTickets.value}`,
  async (): Promise<TicketTopicCounts | null> => {
    if (asked.value === undefined || !seesTickets.value) return null;
    const { productId: id, from, to } = asked.value;
    return api<TicketTopicCounts>('/api/tickets/topic-counts', { query: { productId: id, createdFrom: from, createdTo: to } });
  },
  { watch: [asked, seesTickets] },
);
const topics = useDojoTopics(productId);

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  return publishes.value ? 'ready' : 'forbidden';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh()]);

const unread = computed<unknown>(() => indicators.error.value ?? undefined);
const tooLong = computed(() => unread.value !== undefined && isPeriodTooLong(unread.value));
const read = computed(() => (indicators.status.value === 'pending' ? undefined : (indicators.data.value ?? undefined)));
const topicsUnread = computed<unknown>(() => counts.error.value ?? topics.error.value ?? undefined);
const readTopicsAgain = (): Promise<unknown> => Promise.all([counts.refresh(), topics.refresh()]);
const topicsRead = computed(() => (counts.status.value === 'pending' || !counts.data.value || !topics.data.value ? undefined : { counts: counts.data.value.counts, topics: topics.data.value }));

/** Nothing published and nothing counted: there are no figures to give yet, and writing is all there is to do. */
const unwritten = computed(() => {
  if (read.value === undefined) return false;
  const { totals, items } = read.value;
  return totals.shown + totals.opened + totals.academy.opened === 0 && !items.some(({ published }) => published);
});

const say: IndicatorSay = (name, named = {}, count) => (count === undefined ? t(name, named) : t(name, named, count));
/** What there is to write and to improve, once both are known; nothing while they are being read, or the figures cannot be. */
const sentence = computed(() => {
  if (read.value === undefined || period.value === undefined) return undefined;
  if (seesTickets.value && !topicsUnread.value && !topicsRead.value) return undefined;
  const uncovered = seesTickets.value && !topicsUnread.value && topicsRead.value ? uncoveredTopics(topicsRead.value.counts, topicsRead.value.topics, read.value.items, Infinity).length : undefined;
  return headline(say, { days: periodDays(period.value), topics: uncovered, articles: read.value.items.filter(({ improve }) => improve.length > 0).length });
});
</script>

<template>
  <ConfigPage
    :title="t('dojo.indicators.title')"
    :description="sentence ?? t('dojo.indicators.description')"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    :forbidden="{ title: t('dojo.indicators.forbidden.title'), text: t('dojo.indicators.forbidden.text', { product: product?.name ?? '' }) }"
    @retry="retry"
  >
    <ConfigPageAction>
      <UiDateRange
        v-model="range"
        :label="t('config.satisfactionReport.range.label')"
        hide-label
        open-end="today"
        :clearable="false"
        :max="today"
        :today="today"
        :error="period === undefined ? t('config.satisfactionReport.range.invalid') : tooLong ? t('config.satisfactionReport.range.tooLong') : undefined"
        part="indicators-range"
      />
    </ConfigPageAction>
    <div class="indicators">
      <p
        class="sr-only"
        role="status"
      >
        {{ sentence }}
      </p>
      <template v-if="period && !tooLong">
        <UiState
          v-if="unread"
          kind="error"
          :code="problemCode(unread)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="indicators.refresh()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="!read"
          kind="loading"
          :title="t('common.loading')"
        />
        <template v-else>
          <div
            v-if="seesTickets || !unwritten"
            class="indicators__work"
            :class="{ 'indicators__work--both': seesTickets && !unwritten }"
          >
            <UncoveredTopics
              v-if="seesTickets"
              :read="topicsUnread ? undefined : topicsRead"
              :articles="read.items"
            >
              <UiState
                v-if="topicsUnread"
                kind="error"
                compact
                :code="problemCode(topicsUnread)"
              >
                <template #actions>
                  <UiButton
                    variant="secondary"
                    @click="readTopicsAgain()"
                  >
                    {{ t('common.retry') }}
                  </UiButton>
                </template>
              </UiState>
              <UiState
                v-else
                kind="loading"
                compact
                :title="t('common.loading')"
              />
            </UncoveredTopics>
            <ArticlesToImprove
              v-if="!unwritten"
              :articles="read.items"
            />
          </div>
          <UiState
            v-if="unwritten"
            kind="empty"
            :title="t('dojo.indicators.unwritten.title')"
            :description="t('dojo.indicators.unwritten.text', { product: product?.name ?? '' })"
          />
          <template v-else>
            <IndicatorFigures
              :totals="read.totals"
              :suggests-articles="read.suggestsArticles"
              :product-name="product?.name ?? ''"
              :settings-to="articleAccessAllows(product?.access, 'ADMIN') ? '/dojo/settings' : undefined"
            />
            <IndicatorTable :items="read.items" />
          </template>
        </template>
      </template>
      <p
        class="indicators__period"
        data-part="indicators-period"
      >
        {{ t('dojo.indicators.rangeHint') }}
      </p>
    </div>
  </ConfigPage>
</template>

<style scoped>
.indicators {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
  container-type: inline-size;
}
.indicators__work {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: var(--space-4);
}
@container (min-width: 56rem) {
  .indicators__work--both {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
  }
}
.indicators__period {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
