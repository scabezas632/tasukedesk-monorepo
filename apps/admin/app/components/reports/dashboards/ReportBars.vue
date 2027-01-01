<script setup lang="ts">
import { computed, toRef, useTemplateRef } from 'vue';
import { useReportMarks } from '../../../composables/useReportMarks';
import type { ReportChartModel, ReportMark, ReportRow } from '../../../utils/report-chart';
import { opens } from '../../../utils/report-plot';
import type { MarkPlace } from '../../../utils/report-plot';
import ReportTip from './ReportTip.vue';

/**
 * A measure by topic, company, agent…: bars that lie down, each with its whole name at the start and its figure at the tip (ADR-0192 §1; DESIGN.md, «Charts»). Parts of a row that add up are one bar in
 * pieces; the others are a bar each, one under the other. A piece with something behind it opens its tickets. Where the rows do not fit
 * they scroll, and what is said of a piece stays over them.
 */
const props = defineProps<{ model: ReportChartModel; label: string }>();
const emit = defineEmits<{ open: [mark: ReportMark, place: MarkPlace] }>();
const { t } = useI18n();

const frame = useTemplateRef<HTMLElement>('frame');
/** A percentage is out of 100, whatever the largest one is. */
const top = computed(() => (props.model.kind === 'RATIO' ? 100 : Math.max(props.model.max, 1)));
const several = computed(() => props.model.series.length > 1);
/** A card that is not saved opens nothing, and its bars are drawn all the same. */
const isDrawn = (mark: ReportMark): boolean => (mark.value ?? 0) > 0 || opens(mark);
const lengthOf = (mark: ReportMark): string => `calc((100% - 4.5rem) * ${(mark.value ?? 0) / top.value})`;
/** The bars of a row: one, in pieces, or one for each series. */
const barsOf = (row: ReportRow) => {
  const pieces = row.marks.flatMap((mark, series) => (mark === undefined ? [] : [{ mark, series }]));
  return props.model.stacked ? [{ pieces: pieces.filter(({ mark }) => isDrawn(mark)), text: row.total ?? pieces[0]?.mark.text ?? '' }] : pieces.map((piece) => ({ pieces: [piece], text: piece.mark.text }));
};

function open({ row, series }: MarkPlace): void {
  const mark = props.model.rows[row]?.marks[series];
  if (opens(mark)) emit('open', mark, { row, series });
}
const { stop, active, activeRow, is, onKey, onFocus } = useReportMarks(toRef(props, 'model'), frame, 'down', open);

/** Under the bars of its row, wherever the rows are scrolled to. */
const tipStyle = computed(() => {
  const row = active.value === undefined ? undefined : frame.value?.children[active.value.row];
  const bars = row?.lastElementChild;
  if (!(bars instanceof HTMLElement) || frame.value === null) return {};
  return { insetBlockStart: `${bars.offsetTop + bars.offsetHeight - frame.value.scrollTop + 4}px`, insetInlineStart: `${bars.offsetLeft}px` };
});

const nameOf = (row: ReportRow, series: number, mark: ReportMark): string =>
  [[row.name, props.model.series[series]?.name].filter(Boolean).join(', '), [mark.text, mark.detail].filter(Boolean).join('. ')].join(': ');
</script>

<template>
  <div class="lying-bars">
    <ul
      ref="frame"
      class="lying-bars__rows"
      :aria-label="label"
      @keydown="onKey"
      @mouseleave="active = undefined"
      @scroll="active = undefined"
    >
      <li
        v-for="(row, index) in model.rows"
        :key="row.key"
        class="lying-bars__row"
      >
        <span
          class="lying-bars__name"
          :title="row.name"
        >{{ row.name }}</span>
        <div class="lying-bars__bars">
          <div
            v-for="(bar, at) in barsOf(row)"
            :key="at"
            class="lying-bars__bar"
            :class="{ 'lying-bars__bar--thin': several && !model.stacked }"
          >
            <template
              v-for="{ mark, series } in bar.pieces"
              :key="series"
            >
              <button
                v-if="opens(mark)"
                type="button"
                class="lying-bars__piece"
                :class="{ 'lying-bars__piece--quiet': active?.row === index && several && !is(active, index, series) }"
                :style="{ inlineSize: lengthOf(mark), background: model.series[series]?.color }"
                :tabindex="is(stop, index, series) ? 0 : -1"
                :aria-label="nameOf(row, series, mark)"
                data-part="report-mark"
                :data-mark="`${index}-${series}`"
                @click="open({ row: index, series })"
                @focus="onFocus(index, series)"
                @blur="active = undefined"
                @mouseenter="active = { row: index, series }"
              />
              <div
                v-else-if="isDrawn(mark)"
                class="lying-bars__piece lying-bars__piece--still"
                :style="{ inlineSize: lengthOf(mark), background: model.series[series]?.color }"
                role="img"
                :aria-label="nameOf(row, series, mark)"
                data-part="report-bar"
              />
            </template>
            <span
              class="lying-bars__value"
              aria-hidden="true"
            >{{ bar.text }}</span>
          </div>
        </div>
      </li>
    </ul>
    <ReportTip
      v-if="active && activeRow && (several || activeRow.marks[active.series]?.detail)"
      :style="tipStyle"
      :row="activeRow"
      :series="model.series"
      :active="active.series"
      :total="t('analytics.dashboards.table.total')"
    />
  </div>
</template>

<style scoped>
.lying-bars {
  position: relative;
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.lying-bars__rows {
  display: grid;
  gap: var(--space-2);
  min-block-size: 0;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}

.lying-bars__row {
  display: grid;
  grid-template-columns: minmax(6rem, 32%) minmax(0, 1fr);
  align-items: center;
  gap: var(--space-3);
}

.lying-bars__name {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
  font-size: var(--text-sm);
  line-height: var(--leading-tight);
  color: var(--color-ink);
}

.lying-bars__bars {
  display: grid;
  gap: 2px;
  min-inline-size: 0;
}

.lying-bars__bar {
  display: flex;
  align-items: center;
  gap: 2px;
  min-block-size: 1.25rem;
}

.lying-bars__piece {
  flex: none;
  min-inline-size: 3px; /* a figure that is not zero is always seen, and can be pressed */
  block-size: 1.25rem;
  padding: 0;
  border: 0;
  cursor: pointer;
}

.lying-bars__piece--still {
  cursor: auto;
}

.lying-bars__bar--thin {
  min-block-size: 0.875rem;
}

.lying-bars__bar--thin .lying-bars__piece {
  block-size: 0.75rem;
}

.lying-bars__piece:last-of-type {
  border-start-end-radius: 4px;
  border-end-end-radius: 4px;
}

.lying-bars__piece--quiet {
  opacity: 0.55;
}

.lying-bars__value {
  padding-inline-start: var(--space-1);
  white-space: nowrap;
  font-size: var(--text-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-ink);
}
</style>
