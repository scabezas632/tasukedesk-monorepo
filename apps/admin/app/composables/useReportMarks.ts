import { computed, nextTick, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { ReportChartModel } from '../utils/report-chart';
import { firstMark, lastMark, opens, stepMark } from '../utils/report-plot';
import type { MarkPlace } from '../utils/report-plot';

/**
 * The marks of a chart as things that open their tickets (ADR-0192 §6). The chart is one stop of the keyboard: the arrows go from a mark to the next, Home and End to the first and the last, and
 * Enter opens the one with the focus. `over` is the way the slices go on screen: across for columns and lines, down for bars that lie.
 */
export function useReportMarks(model: Ref<ReportChartModel>, root: Ref<HTMLElement | null>, over: 'across' | 'down', open: (at: MarkPlace) => void) {
  /** The one the keyboard is on, or enters by. */
  const stop = ref(firstMark(model.value));
  /** The one that is pointed at or has the focus: what the tip says. */
  const active = ref<MarkPlace>();
  watch(model, (next) => {
    active.value = undefined;
    const at = stop.value;
    if (at === undefined || !opens(next.rows[at.row]?.marks[at.series])) stop.value = firstMark(next);
  });

  const is = (place: MarkPlace | undefined, row: number, series: number): boolean => place?.row === row && place.series === series;
  const [ahead, back, up, down] = over === 'across' ? ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'] : ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'];

  function onKey(event: KeyboardEvent): void {
    const at = stop.value;
    if (at === undefined) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open(at);
      return;
    }
    const next =
      event.key === ahead ? stepMark(model.value, at, 'row', 1)
      : event.key === back ? stepMark(model.value, at, 'row', -1)
      : event.key === up ? stepMark(model.value, at, 'series', 1)
      : event.key === down ? stepMark(model.value, at, 'series', -1)
      : event.key === 'Home' ? firstMark(model.value)
      : event.key === 'End' ? lastMark(model.value)
      : undefined;
    if (next === undefined) return;
    event.preventDefault();
    stop.value = next;
    void nextTick(() => root.value?.querySelector<HTMLElement | SVGElement>(`[data-mark="${next.row}-${next.series}"]`)?.focus());
  }

  function onFocus(row: number, series: number): void {
    stop.value = { row, series };
    active.value = { row, series };
  }

  return { stop, active, activeRow: computed(() => (active.value === undefined ? undefined : model.value.rows[active.value.row])), is, onKey, onFocus };
}
