<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef, useTemplateRef } from 'vue';
import { useReportMarks } from '../../../composables/useReportMarks';
import { ticksOf } from '../../../utils/report-chart';
import type { ReportChartModel, ReportMark } from '../../../utils/report-chart';
import { columnPath, columnsOf, labelledRows, linePath, linePoints, markAt, opens, rowAt } from '../../../utils/report-plot';
import type { MarkPlace } from '../../../utils/report-plot';
import ReportTip from './ReportTip.vue';

/**
 * A measure over time, as columns or as a line (ADR-0192 §1; DESIGN.md, «Charts»): slices of time go across, in a plot as wide and as tall as the room its card has for it. The pointer is on the slice under it, wherever its height,
 * and on the nearest series of it, so a thin column or a line is as easy to point at as a thick one. Each mark with something behind it opens its tickets.
 */
const props = defineProps<{ model: ReportChartModel; shape: 'BARS' | 'LINE'; label: string }>();
const emit = defineEmits<{ open: [mark: ReportMark, place: MarkPlace] }>();
const { t, locale } = useI18n();
const words = computed(() => ({ t, locale: locale.value }));

const [ABOVE, BELOW] = [10, 26];
const frame = useTemplateRef<HTMLElement>('frame');
const room = ref(560);
/** From the top of the axis to its base. */
const tall = ref(200);
let watching: ResizeObserver | undefined;
onMounted(() => {
  if (frame.value === null || typeof ResizeObserver === 'undefined') return;
  watching = new ResizeObserver(([entry]) => {
    const width = Math.round(entry?.contentRect.width ?? 0);
    if (width > 0) room.value = width;
    const height = Math.round(entry?.contentRect.height ?? 0) - ABOVE - BELOW;
    if (height > 0) tall.value = height;
  });
  watching.observe(frame.value);
});
onBeforeUnmount(() => watching?.disconnect());

const ticks = computed(() => ticksOf(props.model.kind, props.model.max, words.value));
const gutter = computed(() => Math.max(...ticks.value.map(({ label }) => label.length)) * 7.5 + 10);
const size = computed(() => ({ width: Math.max(room.value - gutter.value, 80), height: tall.value, top: ticks.value.at(-1)?.value ?? 1 }));
const slot = computed(() => size.value.width / props.model.rows.length);
const centre = (row: number): number => (row + 0.5) * slot.value;
const heightOf = (value: number): number => tall.value - (value / size.value.top) * tall.value;
const named = computed(() => labelledRows(props.model.rows.map(({ label }) => label), size.value.width));

const columns = computed(() => (props.shape === 'BARS' ? columnsOf(props.model, size.value) : []));
const lines = computed(() =>
  props.shape === 'LINE'
    ? props.model.series.map((one, series) => {
        const points = linePoints(props.model, series, size.value);
        // A point between two gaps draws no line: its dot is what is seen of it.
        return { ...one, series, path: linePath(points), points: points.flatMap((point, row) => (point === undefined ? [] : [{ ...point, alone: points[row - 1] === undefined && points[row + 1] === undefined }])) };
      })
    : [],
);

const markOf = ({ row, series }: MarkPlace): ReportMark | undefined => props.model.rows[row]?.marks[series];
function open(place: MarkPlace): void {
  const mark = markOf(place);
  if (opens(mark)) emit('open', mark, place);
}
const { stop, active, activeRow, is, onKey, onFocus } = useReportMarks(toRef(props, 'model'), frame, 'across', open);

function pointed(event: MouseEvent): MarkPlace | undefined {
  const box = (event.currentTarget as SVGElement).getBoundingClientRect();
  const x = event.clientX - box.left - gutter.value;
  const row = rowAt(x, size.value.width, props.model.rows.length);
  const series = markAt(props.model, props.shape, row, event.clientY - box.top - ABOVE, size.value, x) ?? 0;
  return props.model.rows[row] === undefined ? undefined : { row, series };
}
function onPointed(event: MouseEvent): void {
  active.value = pointed(event);
}
function onPress(event: MouseEvent): void {
  const place = pointed(event);
  if (place !== undefined) open(place);
}

/** «7 dic, Urgente: 5»: what a mark says of itself, with the rest of its figures. */
function nameOf(row: number, series: number): string {
  const slice = props.model.rows[row];
  const mark = slice?.marks[series];
  return [[slice?.name, props.model.series[series]?.name].filter(Boolean).join(', '), [mark?.text, mark?.detail].filter(Boolean).join('. ')].join(': ');
}
const tipStyle = computed(() => {
  const at = gutter.value + centre(active.value?.row ?? 0);
  // Beside the slice, on the side with more room, and level with the top of the plot.
  const aside = slot.value / 2 > 20 ? 20 : slot.value / 2 + 8;
  return { insetBlockStart: `${ABOVE}px`, ...(at > room.value / 2 ? { insetInlineEnd: `${room.value - at + aside}px` } : { insetInlineStart: `${at + aside}px` }) };
});
</script>

<template>
  <div
    ref="frame"
    class="time-chart"
  >
    <svg
      class="time-chart__plot"
      :class="{ 'time-chart__plot--opens': active && opens(markOf(active)) }"
      :width="room"
      :height="tall + ABOVE + BELOW"
      role="group"
      :aria-label="label"
      @mousemove="onPointed"
      @mouseleave="active = undefined"
      @click="onPress"
      @keydown="onKey"
    >
      <g
        :transform="`translate(${gutter} ${ABOVE})`"
      >
        <g aria-hidden="true">
          <rect
            v-if="active"
            class="time-chart__slice"
            :x="centre(active.row) - slot / 2"
            y="0"
            :width="slot"
            :height="tall"
          />
          <template
            v-for="tick in ticks"
            :key="tick.value"
          >
            <line
              class="time-chart__grid"
              :class="{ 'time-chart__grid--base': tick.value === 0 }"
              x1="0"
              :x2="size.width"
              :y1="heightOf(tick.value)"
              :y2="heightOf(tick.value)"
            />
            <text
              class="time-chart__text"
              x="-8"
              :y="heightOf(tick.value)"
              dy="0.35em"
              text-anchor="end"
            >{{ tick.label }}</text>
          </template>
          <text
            v-for="row in named"
            :key="row"
            class="time-chart__text"
            :x="centre(row)"
            :y="tall + 18"
            text-anchor="middle"
          >{{ model.rows[row]?.label }}</text>
        </g>
        <path
          v-for="column in columns"
          :key="`${column.row}-${column.series}`"
          class="time-chart__mark"
          :class="{ 'time-chart__mark--quiet': active && !is(active, column.row, column.series) && active.row === column.row }"
          :d="columnPath(column)"
          :fill="model.series[column.series]?.color"
          data-part="report-mark"
          :data-mark="`${column.row}-${column.series}`"
          :role="opens(markOf(column)) ? 'button' : 'img'"
          :tabindex="is(stop, column.row, column.series) ? 0 : -1"
          :aria-label="nameOf(column.row, column.series)"
          @focus="onFocus(column.row, column.series)"
          @blur="active = undefined"
          @click.stop="open(column)"
        />
        <g
          v-for="line in lines"
          :key="line.key"
        >
          <path
            class="time-chart__line"
            :d="line.path"
            :stroke="line.color"
          />
          <template
            v-for="point in line.points"
            :key="point.row"
          >
            <circle
              v-if="opens(model.rows[point.row]?.marks[line.series])"
              class="time-chart__mark time-chart__dot"
              :class="{ 'time-chart__dot--shown': point.alone || is(active, point.row, line.series) }"
              :cx="point.x"
              :cy="point.y"
              r="4"
              :fill="line.color"
              data-part="report-mark"
              :data-mark="`${point.row}-${line.series}`"
              role="button"
              :tabindex="is(stop, point.row, line.series) ? 0 : -1"
              :aria-label="nameOf(point.row, line.series)"
              @focus="onFocus(point.row, line.series)"
              @blur="active = undefined"
              @click.stop="open({ row: point.row, series: line.series })"
            />
          </template>
        </g>
      </g>
    </svg>
    <ReportTip
      v-if="active && activeRow"
      :row="activeRow"
      :series="model.series"
      :active="active.series"
      :total="t('analytics.dashboards.table.total')"
      :style="tipStyle"
    />
  </div>
</template>

<style scoped>
/* It takes the height that is left in its card, and its usual one where nothing says how tall the card is. What is in it never makes it grow, so measuring it ends. */
.time-chart {
  position: relative;
  flex: 1 1 14.75rem;
  min-block-size: 6.5rem;
  min-inline-size: 0;
}

.time-chart__plot {
  display: block;
  max-inline-size: 100%;
}

.time-chart__plot--opens {
  cursor: pointer;
}

.time-chart__slice {
  fill: var(--color-surface-sunken);
}

.time-chart__grid {
  stroke: var(--color-line);
  stroke-width: 1;
  shape-rendering: crispedges;
}

.time-chart__grid--base {
  stroke: var(--color-line-strong);
}

.time-chart__text {
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  fill: var(--color-ink-muted);
}

.time-chart__mark {
  outline: none;
}

.time-chart__mark--quiet {
  opacity: 0.55;
}

.time-chart__mark:focus-visible {
  stroke: var(--color-focus);
  stroke-width: 3;
  paint-order: stroke;
}

.time-chart__line {
  fill: none;
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.time-chart__dot {
  opacity: 0;
  stroke: var(--color-surface);
  stroke-width: 2;
}

.time-chart__dot--shown,
.time-chart__dot:focus-visible {
  opacity: 1;
}
</style>
