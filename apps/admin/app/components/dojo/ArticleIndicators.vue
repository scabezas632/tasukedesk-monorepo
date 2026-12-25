<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicators, ArticleTally } from '@tasuke/sdk';
import { resolvedPercent, unanswered } from '../../utils/article-indicators';
import ReportTiles from '../reports/ReportTiles.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';

/**
 * ADR-0170 §3, §4: how the articles offered before a ticket did in a period, presentational: the totals, then article by article, the most shown first. Whoever left without answering is
 * counted apart, never as a yes. A period with nothing to count says why instead of showing zeros: the product does not suggest its articles, has none published, or showed none.
 * `settingsTo`: where the suggestions are turned on, for who may do it.
 */
const props = defineProps<{ indicators: ArticleIndicators; productName: string; settingsTo?: string | undefined }>();
const { t } = useI18n();

const percent = (tally: ArticleTally): string | null => {
  const value = resolvedPercent(tally);
  return value === null ? null : t('config.satisfactionReport.percent', { value });
};
const answers = ({ resolved, unresolved }: ArticleTally): { yes: number; count: number } => ({ yes: resolved, count: resolved + unresolved });

const reason = computed(() => {
  const { suggestsArticles, totals, items } = props.indicators;
  if (totals.shown + totals.opened > 0) return undefined;
  if (!suggestsArticles) return 'off';
  return items.some((item) => item.published) ? 'empty' : 'unwritten';
});
const tiles = computed(() => {
  const { totals } = props.indicators;
  const { yes, count } = answers(totals);
  return [
    { part: 'indicators-shown', label: t('dojo.indicators.tiles.shown.label'), hint: t('dojo.indicators.tiles.shown.hint'), value: totals.shown },
    { part: 'indicators-opened', label: t('dojo.indicators.tiles.opened.label'), hint: t('dojo.indicators.tiles.opened.hint'), value: totals.opened },
    { part: 'indicators-resolved', label: t('dojo.indicators.tiles.resolved.label'), hint: count === 0 ? undefined : t('dojo.indicators.tiles.resolved.hint', { yes, count }, count), value: percent(totals) },
    { part: 'indicators-unanswered', label: t('dojo.indicators.tiles.unanswered.label'), hint: t('dojo.indicators.tiles.unanswered.hint'), value: unanswered(totals) },
    { part: 'indicators-tickets', label: t('dojo.indicators.tiles.tickets.label'), hint: t('dojo.indicators.tiles.tickets.hint'), value: totals.tickets },
  ];
});
const COLUMNS = ['shown', 'opened', 'resolved', 'unanswered', 'tickets'] as const;
</script>

<template>
  <UiState
    v-if="reason"
    kind="empty"
    :title="t(`dojo.indicators.${reason}.title`)"
    :description="t(`dojo.indicators.${reason}.text`, { product: productName })"
  >
    <template
      v-if="reason === 'off' && settingsTo"
      #actions
    >
      <NuxtLink :to="settingsTo">
        {{ t('dojo.indicators.off.settings') }}
      </NuxtLink>
    </template>
  </UiState>
  <div
    v-else
    class="did"
  >
    <UiNotice
      v-if="!indicators.suggestsArticles"
      tone="info"
      silent
      data-part="indicators-off"
    >
      {{ t('dojo.indicators.off.notice', { product: productName }) }}
    </UiNotice>
    <ReportTiles :tiles="tiles" />
    <section
      class="cfg-card did__articles"
      aria-labelledby="indicators-articles"
    >
      <h2 id="indicators-articles">
        {{ t('dojo.indicators.table.title') }}
      </h2>
      <div class="did__scroll">
        <table class="did__table">
          <thead>
            <tr>
              <th scope="col">
                {{ t('dojo.indicators.table.article') }}
              </th>
              <th
                v-for="column in COLUMNS"
                :key="column"
                scope="col"
              >
                {{ t(`dojo.indicators.table.${column}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in indicators.items"
              :key="item.articleId"
              data-part="indicators-row"
            >
              <th scope="row">
                <NuxtLink :to="`/dojo/articles/${item.articleId}`">
                  {{ item.title }}
                </NuxtLink> <span
                  v-if="!item.published"
                  class="cfg-tag"
                >{{ t('dojo.indicators.table.unpublished') }}</span>
              </th>
              <td>{{ item.shown }}</td>
              <td>{{ item.opened }}</td>
              <td>
                <template v-if="percent(item) === null">
                  <span aria-hidden="true">{{ t('config.satisfactionReport.noValue') }}</span>
                  <span class="sr-only">{{ t('config.satisfactionReport.noData') }}</span>
                </template>
                <template v-else>
                  {{ percent(item) }}
                  <span class="did__answers">{{ t('dojo.indicators.table.answers', answers(item)) }}</span>
                </template>
              </td>
              <td>{{ unanswered(item) }}</td>
              <td>{{ item.tickets }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="did__note">
        {{ t('dojo.indicators.table.note') }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.did,
.did__articles {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
.did__articles {
  gap: var(--space-3);
}
.did__articles h2 {
  margin: 0;
  font-size: var(--text-md);
}
.did__scroll {
  position: relative; /* holds the words for a screen reader in the columns out of sight, which would widen the page */
  overflow-x: auto;
}
.did__table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.did__table th,
.did__table td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  text-align: right;
  white-space: nowrap;
}
.did__table th:first-child {
  min-width: 11rem;
  text-align: left;
  white-space: normal;
}
.did__table thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}
.did__table tbody th {
  font-weight: 400;
}
/* On a phone the mark falls under the title, flush with it. */
.did__table .cfg-tag {
  margin-inline-start: 0;
}
.did__answers {
  margin-inline-start: var(--space-1);
}
.did__answers,
.did__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.did__note {
  margin: 0;
}
</style>
