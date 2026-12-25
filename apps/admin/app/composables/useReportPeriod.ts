import { computed, ref } from 'vue';
import type { DayRange } from '../utils/calendar';
import { defaultReportRange, reportPeriod } from '../utils/satisfaction-report';

/**
 * The period of a report as the agent picks it on a calendar whose end is optional (`UiDateRange`, `open-end="today"`): the last 30 days at first, and through today while the end is open.
 * `today` is also the last day to offer, and `period` what the API reads, `undefined` while the days make none.
 */
export function useReportPeriod() {
  const initial = defaultReportRange(new Date());
  const today = initial.end;
  const start = ref(initial.start);
  const end = ref<string | undefined>(initial.end);
  return {
    today,
    range: computed<DayRange>({
      get: () => ({ start: start.value, ...(end.value === undefined ? {} : { end: end.value }) }),
      set: (picked) => {
        start.value = picked.start ?? start.value;
        end.value = picked.end;
      },
    }),
    period: computed(() => reportPeriod(start.value, end.value ?? today)),
  };
}
