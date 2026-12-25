<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleTally } from '@tasuke/sdk';
import { resolvedPercent, unanswered } from '../../utils/article-indicators';
import ReportTiles from '../reports/ReportTiles.vue';

type Figure = 'shown' | 'opened' | 'resolved' | 'unanswered' | 'tickets';
type Tally = Pick<ArticleTally, 'opened' | 'resolved' | 'unresolved'> & Partial<Pick<ArticleTally, 'shown' | 'tickets'>>;

/**
 * ADR-0170 §3, §4: how the articles did in one place, presentational: the totals, then article by article in the order given. Whoever left without answering is counted apart, never as a
 * yes, and a share nobody can compute is «no data», never a 0. `copy` is where the words of the place are; `part` names its figures. The slot is a note under the table.
 */
const props = defineProps<{
  copy: 'dojo.indicators' | 'dojo.indicators.academy';
  part: string;
  figures: readonly Figure[];
  totals: Tally;
  items: readonly { readonly articleId: string; readonly title: string; readonly published: boolean; readonly tally: Tally }[];
}>();
const { t } = useI18n();
const titleId = useId();

const percent = (tally: Tally): string | null => {
  const value = resolvedPercent(tally);
  return value === null ? null : t('config.satisfactionReport.percent', { value });
};
const answers = ({ resolved, unresolved }: Tally): { yes: number; count: number } => ({ yes: resolved, count: resolved + unresolved });
const countOf = (figure: Exclude<Figure, 'resolved'>, tally: Tally): number => (figure === 'unanswered' ? unanswered(tally) : (tally[figure] ?? 0));

const tiles = computed(() =>
  props.figures.map((figure) => {
    const words = { part: `${props.part}-${figure}`, label: t(`${props.copy}.tiles.${figure}.label`) };
    if (figure !== 'resolved') return { ...words, hint: t(`${props.copy}.tiles.${figure}.hint`), value: countOf(figure, props.totals) };
    const { yes, count } = answers(props.totals);
    return { ...words, hint: count === 0 ? undefined : t(`${props.copy}.tiles.resolved.hint`, { yes, count }, count), value: percent(props.totals) };
  }),
);
</script>

<template>
  <ReportTiles :tiles="tiles" />
  <div class="cfg-card figures">
    <h3 :id="titleId">
      {{ t('dojo.indicators.table.title') }}
    </h3>
    <div class="figures__scroll">
      <table
        class="figures__table"
        :aria-labelledby="titleId"
      >
        <thead>
          <tr>
            <th scope="col">
              {{ t('dojo.indicators.table.article') }}
            </th>
            <th
              v-for="figure in figures"
              :key="figure"
              scope="col"
            >
              {{ t(`${copy}.table.${figure}`) }}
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
              v-for="figure in figures"
              :key="figure"
            >
              <template v-if="figure !== 'resolved'">
                {{ countOf(figure, item.tally) }}
              </template>
              <template v-else-if="percent(item.tally) === null">
                <span aria-hidden="true">{{ t('config.satisfactionReport.noValue') }}</span>
                <span class="sr-only">{{ t('config.satisfactionReport.noData') }}</span>
              </template>
              <template v-else>
                {{ percent(item.tally) }}
                <span class="figures__answers">{{ t('dojo.indicators.table.answers', answers(item.tally)) }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.figures {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}
.figures h3 {
  margin: 0;
  font-size: var(--text-md);
}
.figures__scroll {
  position: relative; /* holds the words for a screen reader in the columns out of sight, which would widen the page */
  overflow-x: auto;
}
.figures__table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.figures__table th,
.figures__table td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  text-align: right;
  white-space: nowrap;
}
.figures__table th:first-child {
  min-width: 11rem;
  text-align: left;
  white-space: normal;
}
.figures__table thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}
.figures__table tbody th {
  font-weight: 400;
}
/* On a phone the mark falls under the title, flush with it. */
.figures__table .cfg-tag {
  margin-inline-start: 0;
}
.figures__answers {
  margin-inline-start: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
