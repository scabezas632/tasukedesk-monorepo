import { flushPromises } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';

/**
 * Picks days on the calendar of the `UiDateRange` whose `data-part` is `part`, as a person does: opens it when it is closed, moves to the month of each day with its buttons, and
 * presses the day. What each press makes of the range is the calendar's (a start, an end, or a new start).
 */
export async function pickDays(wrapper: VueWrapper, part: string, ...days: string[]): Promise<void> {
  const field = wrapper.get(`[data-part="${part}"]`);
  for (const day of days) {
    if (!field.find('[data-part="calendar"]').exists()) {
      await field.get('[data-part="date-range-trigger"]').trigger('click');
      await flushPromises();
    }
    for (let turns = 0; !field.find(`[data-day="${day}"]`).exists(); turns += 1) {
      if (turns > 240) throw new Error(`no month of the calendar shows ${day}`);
      const shown = field.get('[data-day]').attributes('data-day') ?? '';
      await field.get(day < shown ? '[data-part="calendar-previous"]' : '[data-part="calendar-next"]').trigger('click');
    }
    await field.get(`[data-day="${day}"]`).trigger('click');
    await flushPromises();
  }
}

/** The words on the button of the `UiDateRange` whose `data-part` is `part`. */
export const rangeText = (wrapper: VueWrapper, part: string): string => wrapper.get(`[data-part="${part}"] [data-part="date-range-trigger"]`).text();
