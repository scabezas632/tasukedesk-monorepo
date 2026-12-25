<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicators, TicketTopicCounts } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ArticleIndicatorsReport from '../../components/dojo/ArticleIndicators.vue';
import UncoveredTopics from '../../components/dojo/UncoveredTopics.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiDateRange from '../../components/ui/UiDateRange.vue';
import UiState from '../../components/ui/UiState.vue';
import { useReportPeriod } from '../../composables/useReportPeriod';
import { articleAccessAllows } from '../../utils/article-access';
import { memberOfProduct } from '../../utils/navigation';
import { problemCode } from '../../utils/problem';
import { isPeriodTooLong } from '../../utils/satisfaction-report';

/**
 * ADR-0170 §4: how the articles of the product in use did in a period, for who publishes them. Under them, the topics with tickets and no article: the tickets are Desk's, so whoever has no
 * role there in the product is told nothing of them, and a failed read of theirs leaves the rest in sight. The figures of a period are hidden while another one is read.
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
</script>

<template>
  <ConfigPage
    :title="t('dojo.indicators.title')"
    :description="t('dojo.indicators.description')"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    :forbidden="{ title: t('dojo.indicators.forbidden.title'), text: t('dojo.indicators.forbidden.text', { product: product?.name ?? '' }) }"
    @retry="retry"
  >
    <div class="indicators">
      <UiDateRange
        v-model="range"
        :label="t('config.satisfactionReport.range.label')"
        open-end="today"
        :clearable="false"
        :max="today"
        :today="today"
        :hint="t('dojo.indicators.rangeHint')"
        :error="period === undefined ? t('config.satisfactionReport.range.invalid') : tooLong ? t('config.satisfactionReport.range.tooLong') : undefined"
        part="indicators-range"
      />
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
          <ArticleIndicatorsReport
            :indicators="read"
            :product-name="product?.name ?? ''"
            :settings-to="articleAccessAllows(product?.access, 'ADMIN') ? '/dojo/settings' : undefined"
          />
          <section
            v-if="seesTickets"
            class="cfg-card indicators__topics"
            aria-labelledby="indicators-topics"
            data-part="uncovered-topics"
          >
            <h2 id="indicators-topics">
              {{ t('dojo.indicators.topics.title') }}
            </h2>
            <p>{{ t('dojo.indicators.topics.text') }}</p>
            <UiState
              v-if="topicsUnread"
              kind="error"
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
              v-else-if="!topicsRead"
              kind="loading"
              :title="t('common.loading')"
            />
            <UncoveredTopics
              v-else
              :counts="topicsRead.counts"
              :topics="topicsRead.topics"
              :articles="read.items"
            />
          </section>
        </template>
      </template>
    </div>
  </ConfigPage>
</template>

<style scoped>
.indicators {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
}
.indicators__topics {
  display: grid;
  gap: var(--space-3);
}
.indicators__topics h2,
.indicators__topics p {
  margin: 0;
}
.indicators__topics h2 {
  font-size: var(--text-md);
}
.indicators__topics p {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
