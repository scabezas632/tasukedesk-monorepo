import { computed } from 'vue';
import type { Ref } from 'vue';
import { addDays, isDay } from '../utils/calendar';
import type { DayRange } from '../utils/calendar';
import { defaultReportRange } from '../utils/satisfaction-report';

/** The most days a dashboard is read for (ADR-0192 §3). */
export const MAX_DASHBOARD_DAYS = 366;
const FIRST_DAY = '2000-01-01';

/**
 * The days a dashboard is read for: the ones in its address (`?from=&to=`, so a link opens the same figures), or its own usual ones, the last `periodDays` through today. They are days of the product,
 * not instants: the API reads them in its time zone. `period` is undefined while the days make none.
 */
export function useDashboardPeriod(periodDays: Ref<number>) {
  const route = useRoute();
  const router = useRouter();
  const today = defaultReportRange(new Date()).end;
  const dayOf = (value: unknown): string | undefined => (typeof value === 'string' && isDay(value) ? value : undefined);

  const range = computed<DayRange>({
    get: () => {
      const from = dayOf(route.query.from);
      if (from === undefined) return { start: addDays(today, 1 - periodDays.value), end: today };
      const to = dayOf(route.query.to);
      return { start: from, ...(to === undefined ? {} : { end: to }) };
    },
    set: ({ start, end }) => {
      // An undefined one leaves the address.
      void router.replace({ query: { ...route.query, from: start, to: end } });
    },
  });
  const period = computed(() => {
    const from = range.value.start;
    const to = range.value.end ?? today;
    if (from === undefined || from > to || from < FIRST_DAY || to > addDays(from, MAX_DASHBOARD_DAYS - 1)) return undefined;
    return { from, to };
  });
  return { today, range, period };
}
