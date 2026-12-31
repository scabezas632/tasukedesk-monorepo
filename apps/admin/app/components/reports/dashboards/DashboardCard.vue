<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ReportCardDefinition, ReportCardResult } from '@tasuke/sdk';
import { saveBlob } from '../../../utils/attachments';
import { problemCode } from '../../../utils/problem';
import { chartModel } from '../../../utils/report-chart';
import type { ReportChartModel, ReportMark } from '../../../utils/report-chart';
import { reportCsv, reportFileName } from '../../../utils/report-csv';
import type { MarkPlace } from '../../../utils/report-plot';
import { detailText, groupingName, kindOf, summaryText, tableModel, valueOf, figureText } from '../../../utils/report-results';
import type { ReportOpened, ReportTableRow } from '../../../utils/report-results';
import UiButton from '../../ui/UiButton.vue';
import UiMenu from '../../ui/UiMenu.vue';
import UiState from '../../ui/UiState.vue';
import ReportBars from './ReportBars.vue';
import ReportFigure from './ReportFigure.vue';
import ReportLegend from './ReportLegend.vue';
import ReportTable from './ReportTable.vue';
import ReportTimeChart from './ReportTimeChart.vue';

/**
 * One card of a dashboard (ADR-0192): it reads its own figures (`load`, again when `loadKey` changes), so a card that fails or takes long never holds the others, and draws them in the form it was
 * given. Any chart is also a table and a CSV file. While new days are read the figures of the old ones are hidden, never shown under the new dates. `open` asks for the tickets behind a figure; a
 * `preview` of a card that is not saved has none to open.
 */
const props = defineProps<{ card: Omit<ReportCardDefinition, 'filters'> & { readonly filters: readonly unknown[] }; load: () => Promise<ReportCardResult>; loadKey: string; preview?: boolean }>();
const emit = defineEmits<{ open: [opened: ReportOpened] }>();
const { t, locale } = useI18n();
const words = computed(() => ({ t, locale: locale.value }));

const result = ref<ReportCardResult>();
const error = ref<unknown>();
let generation = 0;
async function read(): Promise<void> {
  const mine = ++generation;
  result.value = undefined;
  error.value = undefined;
  try {
    const answer = await props.load();
    if (mine === generation) result.value = answer;
  } catch (failure) {
    if (mine === generation) error.value = failure;
  }
}
watch(() => props.loadKey, read, { immediate: true });

const kind = computed(() => kindOf(props.card.measure));
const summary = computed(() => summaryText(result.value ?? props.card, words.value));
const figures = computed(() => result.value?.figures ?? undefined);
/** With nothing behind it, no figure opens anything. */
const closed = <T extends { readonly count: number } | undefined>(item: T): T => (props.preview && item !== undefined ? { ...item, count: 0 } : item);
const chart = computed<ReportChartModel | undefined>(() => {
  const model = result.value === undefined ? undefined : chartModel(result.value, words.value);
  return model === undefined ? undefined : { ...model, rows: model.rows.map((row) => ({ ...row, marks: row.marks.map(closed) })) };
});
const table = computed(() => {
  const model = result.value === undefined ? undefined : tableModel(result.value, words.value);
  return model === undefined ? undefined : { ...model, rows: model.rows.map(closed) };
});
const tooLarge = computed(() => problemCode(error.value) === 'REPORT_PERIOD_TOO_LARGE');
const figure = computed(() => {
  const total = figures.value?.total;
  if (total === undefined) return undefined;
  const value = valueOf(kind.value, total);
  return { text: figureText(kind.value, value, words.value), detail: value === null ? t('analytics.dashboards.noData') : detailText(kind.value, total, words.value), count: props.preview ? 0 : total.count };
});

const drawsChart = computed(() => props.card.shape === 'BARS' || props.card.shape === 'LINE');
const chosenTable = ref(false);
const asTable = computed(() => props.card.shape === 'TABLE' || (drawsChart.value && chosenTable.value));
const notes = computed(() => {
  const shown = figures.value;
  if (shown === undefined || props.card.shape === 'FIGURE') return [];
  return [
    ...(shown.overlaps ? [t('analytics.dashboards.note.overlaps')] : []),
    ...(shown.importedLeftOut ? [t('analytics.dashboards.note.imported')] : []),
    ...(shown.groupsLeftOut > 0 && asTable.value ? [t('analytics.dashboards.note.groupsLeftOut', { count: shown.groupsLeftOut }, shown.groupsLeftOut)] : []),
  ];
});
const importedNote = computed(() => props.card.shape === 'FIGURE' && figures.value?.importedLeftOut === true);
/** What the card groups or filters by and the product no longer has: the figures would be of something else, so there are none. */
const missing = computed(() => (result.value?.missing ?? []).map((item) => t(`analytics.dashboards.missing.${item.part}`, { what: t(`analytics.dashboards.dimension.${item.by}`).toLocaleLowerCase(locale.value) })));

function openMark(mark: ReportMark, { row, series }: MarkPlace): void {
  const names = [chart.value?.rows[row]?.name, chart.value?.series[series]?.name].filter((name): name is string => name !== undefined && name !== '');
  emit('open', { group: mark.id, about: names.join(' · '), figure: mark.text });
}
const openRow = (row: ReportTableRow): void => emit('open', { group: row.id, about: row.names.join(' · '), figure: row.figures[0]?.text ?? '' });
const openTotal = (): void => emit('open', { about: '', figure: figure.value?.text ?? '' });

function download(): void {
  if (result.value !== undefined) saveBlob(new Blob([reportCsv(result.value, words.value)], { type: 'text/csv;charset=utf-8' }), reportFileName(props.card.title, result.value));
}
const chartLabel = computed(() => {
  const first = result.value?.groupings[0];
  return t(props.preview ? 'analytics.dashboards.editor.previewOf' : 'analytics.dashboards.chartOf', { title: props.card.title, by: first === undefined ? '' : groupingName(first, words.value) });
});
</script>

<template>
  <article
    class="cfg-card dash-card"
    :class="`dash-card--${card.width.toLowerCase()}`"
    data-part="dashboard-card"
  >
    <header class="dash-card__head">
      <div class="dash-card__title">
        <h2>{{ card.title }}</h2>
        <p
          v-if="summary !== card.title || card.filters.length > 0"
          class="dash-card__summary"
          data-part="card-summary"
        >
          {{ summary }}<template v-if="card.filters.length > 0">
            · {{ t('analytics.dashboards.filtered', { count: card.filters.length }, card.filters.length) }}
          </template>
        </p>
      </div>
      <UiMenu
        v-if="figures"
        variant="icon"
        part="card-menu"
        haspopup="menu"
        panel-role="menu"
        layer
        focus-on-open
        :label="t('config.moreActionsOf', { name: card.title })"
      >
        <template #trigger>
          <span
            class="dash-card__dots"
            aria-hidden="true"
          >⋯</span>
        </template>
        <template #default="{ choose }">
          <div class="menu__items">
            <UiButton
              v-if="drawsChart"
              variant="quiet"
              role="menuitem"
              data-part="card-as-table"
              @click="choose(() => (chosenTable = !chosenTable))"
            >
              {{ t(chosenTable ? 'analytics.dashboards.asChart' : 'analytics.dashboards.asTable') }}
            </UiButton>
            <UiButton
              variant="quiet"
              role="menuitem"
              data-part="card-csv"
              @click="choose(download)"
            >
              {{ t('analytics.dashboards.download') }}
            </UiButton>
          </div>
        </template>
      </UiMenu>
    </header>

    <div class="dash-card__body">
      <p
        v-if="tooLarge"
        class="dash-card__empty"
        role="status"
      >
        {{ t('analytics.dashboards.tooLarge') }}
      </p>
      <UiState
        v-else-if="error"
        kind="error"
        :code="problemCode(error)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="read"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="!result"
        kind="loading"
        :title="t('common.loading')"
      />
      <div
        v-else-if="!figures"
        class="dash-card__empty"
        data-part="card-missing"
      >
        <p
          v-for="line in missing"
          :key="line"
        >
          {{ line }}
        </p>
      </div>
      <ReportFigure
        v-else-if="card.shape === 'FIGURE' && figure"
        :text="figure.text"
        :detail="figure.detail"
        :opens="figure.count > 0"
        :label="t('analytics.dashboards.openFigure', { title: card.title, figure: figure.text })"
        @open="openTotal"
      />
      <p
        v-else-if="!chart"
        class="dash-card__empty"
        data-part="card-empty"
      >
        {{ t('analytics.dashboards.empty') }}
      </p>
      <ReportTable
        v-else-if="asTable && table"
        :table="table"
        :label="t('analytics.dashboards.tableOf', { title: card.title })"
        :total="t('analytics.dashboards.table.total')"
        @open="openRow"
      />
      <template v-else>
        <ReportLegend
          :series="chart.series"
          :label="t('analytics.dashboards.legend')"
        />
        <ReportTimeChart
          v-if="chart.inTime"
          :model="chart"
          :shape="card.shape === 'LINE' ? 'LINE' : 'BARS'"
          :label="chartLabel"
          @open="openMark"
        />
        <ReportBars
          v-else
          :model="chart"
          :label="chartLabel"
          @open="openMark"
        />
      </template>
    </div>
    <p
      v-if="notes.length > 0 || importedNote"
      class="dash-card__notes"
      data-part="card-notes"
    >
      {{ importedNote ? t('analytics.dashboards.note.imported') : notes.join(' ') }}
    </p>
  </article>
</template>

<style scoped>
.dash-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-inline-size: 0;
}

.dash-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.dash-card__title {
  display: grid;
  gap: 2px;
  min-inline-size: 0;
}

.dash-card__title h2 {
  margin: 0;
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.dash-card__summary,
.dash-card__notes {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.dash-card__dots {
  font-size: var(--text-md);
  line-height: 1;
}

.dash-card__body {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  flex: 1;
  min-inline-size: 0;
}

.dash-card__empty {
  margin: 0;
  padding-block: var(--space-4);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.dash-card__empty p {
  margin: 0;
}
</style>
