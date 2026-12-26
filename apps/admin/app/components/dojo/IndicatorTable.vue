<script setup lang="ts">
import { ref, useId } from 'vue';
import type { ArticleIndicator, ArticleTally } from '@tasuke/sdk';
import { resolvedPercent, unanswered } from '../../utils/article-indicators';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

/** ADR-0170 §3, §4: article by article, presentational, closed until it is asked for. The two places are never added up: each has its own columns under its name. */
defineProps<{ items: readonly ArticleIndicator[] }>();
const { t } = useI18n();
const titleId = useId();
const panelId = useId();
const open = ref(false);

type Answers = Pick<ArticleTally, 'opened' | 'resolved' | 'unresolved'>;
/** The cells of one article in one place: a number, or the share of «Sí» with how many answers it comes from. */
const cells = (tally: Answers, before: readonly number[], after: readonly number[]) => [
  ...before.map((value) => ({ value })),
  { value: tally.opened },
  { percent: resolvedPercent(tally), yes: tally.resolved, count: tally.resolved + tally.unresolved },
  { value: unanswered(tally) },
  ...after.map((value) => ({ value })),
];
const rowOf = (item: ArticleIndicator) => [...cells(item, [item.shown], [item.tickets]), ...cells(item.academy, [], [])];
const WIDGET = ['shown', 'opened', 'resolved', 'unanswered', 'tickets'];
const ACADEMY = ['opened', 'helped', 'unanswered'];
</script>

<template>
  <section
    class="by-article"
    data-part="indicator-table"
  >
    <header class="by-article__head">
      <div class="by-article__title">
        <h2 :id="titleId">
          {{ t('dojo.indicators.table.title') }}
        </h2>
        <span>{{ t('dojo.indicators.table.count', { count: items.length }, items.length) }}</span>
      </div>
      <UiButton
        variant="quiet"
        :aria-expanded="open"
        :aria-controls="panelId"
        @click="open = !open"
      >
        <UiIcon
          :name="open ? 'chevron-up' : 'chevron-down'"
          :size="18"
        />
        {{ t(`dojo.indicators.table.${open ? 'hide' : 'show'}`) }}
      </UiButton>
    </header>
    <div
      v-show="open"
      :id="panelId"
      class="by-article__panel"
    >
      <div
        class="by-article__scroll"
        role="region"
        tabindex="0"
        :aria-labelledby="titleId"
      >
        <table :aria-labelledby="titleId">
          <thead>
            <tr>
              <th
                scope="col"
                rowspan="2"
              >
                {{ t('dojo.indicators.table.article') }}
              </th>
              <th
                scope="colgroup"
                :colspan="WIDGET.length"
              >
                {{ t('dojo.indicators.suggested') }}
              </th>
              <th
                scope="colgroup"
                :colspan="ACADEMY.length"
                class="by-article__from"
              >
                {{ t('dojo.indicators.academy.title') }}
              </th>
            </tr>
            <tr>
              <th
                v-for="figure in WIDGET"
                :key="figure"
                scope="col"
              >
                {{ t(`dojo.indicators.table.${figure}`) }}
              </th>
              <th
                v-for="(figure, index) in ACADEMY"
                :key="figure"
                scope="col"
                :class="{ 'by-article__from': index === 0 }"
              >
                {{ t(`dojo.indicators.table.${figure}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in items"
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
              <td
                v-for="(cell, index) in rowOf(item)"
                :key="index"
                :class="{ 'by-article__from': index === WIDGET.length }"
              >
                <template v-if="'value' in cell">
                  {{ cell.value }}
                </template>
                <template v-else-if="cell.percent === null">
                  <span aria-hidden="true">{{ t('config.satisfactionReport.noValue') }}</span>
                  <span class="sr-only">{{ t('config.satisfactionReport.noData') }}</span>
                </template>
                <template v-else>
                  {{ t('config.satisfactionReport.percent', { value: cell.percent }) }}
                  <span class="by-article__answers">{{ t('dojo.indicators.table.answers', { yes: cell.yes, count: cell.count }) }}</span>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="by-article__note">
        {{ t('dojo.indicators.table.note') }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.by-article {
  min-width: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.by-article__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
  min-height: 3.75rem;
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-5);
}

/* At the end of the row, also where it falls under the title. */
.by-article__head > :last-child {
  margin-inline-start: auto;
}

.by-article__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.by-article h2,
.by-article__note {
  margin: 0;
}

.by-article h2 {
  font-size: var(--text-md);
}

.by-article__title span,
.by-article__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.by-article__panel {
  display: grid;
  gap: var(--space-3);
  padding: 0 var(--space-5) var(--space-4);
}

.by-article__scroll {
  position: relative; /* holds the words for a screen reader in the columns out of sight, which would widen the page */
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

th,
td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  text-align: right;
  white-space: nowrap;
}

tbody th,
thead th[rowspan] {
  min-width: min(11rem, 34vw); /* a phone keeps room for a column of figures beside it */
  text-align: left;
  white-space: normal;
}

thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  vertical-align: bottom;
}

/* At the start of its columns: centred over five of them, a phone would not show it until scrolled. */
thead th[scope='colgroup'] {
  text-align: left;
}

/* Where the academy's columns begin. */
.by-article__from {
  border-inline-start: 1px solid var(--color-line);
}

tbody th {
  font-weight: 400;
}

/* On a phone the mark falls under the title, flush with it. */
.cfg-tag {
  margin-inline-start: 0;
}

.by-article__answers {
  margin-inline-start: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
