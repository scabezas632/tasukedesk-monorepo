// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import UiDateRange from '../UiDateRange.vue';
import type { DayRange } from '../../../utils/calendar';

/** Every field is attached to the body (its calendar is a layer that listens on the document), so each one is unmounted after its test. */
const mounted: VueWrapper[] = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
});

/** A field whose parent keeps what it answers, as `v-model` does. Today is Wednesday 9 December 2026. */
const field = (props: Record<string, unknown> = {}): VueWrapper => {
  const wrapper: VueWrapper = mount(UiDateRange, {
    props: { label: 'Periodo', modelValue: {}, today: '2026-12-09', ...props, 'onUpdate:modelValue': (value: DayRange) => wrapper.setProps({ modelValue: value }) },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
};
const trigger = (wrapper: VueWrapper) => wrapper.get('[data-part="date-range-trigger"]');
const open = async (wrapper: VueWrapper): Promise<void> => {
  await trigger(wrapper).trigger('click');
  await flushPromises();
};
const calendar = (wrapper: VueWrapper) => wrapper.find('[data-part="calendar"]');
const day = (wrapper: VueWrapper, value: string) => wrapper.get(`[data-day="${value}"]`);
const month = (wrapper: VueWrapper): string => wrapper.get('[data-part="calendar-month"]').text();
const answers = (wrapper: VueWrapper): unknown[] => (wrapper.emitted('update:modelValue') ?? []).map(([value]) => value);
const focusedDay = (): string | null => (document.activeElement as HTMLElement | null)?.getAttribute('data-day') ?? null;
const press = async (wrapper: VueWrapper, key: string): Promise<void> => {
  await wrapper.get(`[data-day="${focusedDay() ?? ''}"]`).trigger('keydown', { key });
  await flushPromises();
};

describe('the date range field', () => {
  it('is a field with its label whose button says the range in words and opens a calendar of the month of the start, the focus on that day', async () => {
    const wrapper = field({ modelValue: { start: '2026-12-01', end: '2026-12-09' } });
    expect(wrapper.get('[data-part="date-range-label"]').text()).toBe('Periodo');
    expect(trigger(wrapper).text()).toBe('1 dic 2026 – 9 dic 2026');
    expect(trigger(wrapper).attributes('aria-label')).toBe('Periodo: 1 dic 2026 – 9 dic 2026');
    expect(trigger(wrapper).attributes('aria-haspopup')).toBe('dialog');
    expect(calendar(wrapper).exists()).toBe(false);

    await open(wrapper);
    expect(calendar(wrapper).attributes('role')).toBe('dialog');
    expect(calendar(wrapper).attributes('aria-label')).toBe('Calendario: Periodo');
    expect(month(wrapper)).toBe('diciembre de 2026');
    expect(focusedDay()).toBe('2026-12-01');
    expect(day(wrapper, '2026-12-01').attributes('aria-label')).toBe('martes, 1 de diciembre de 2026 (primer día)');
    expect(day(wrapper, '2026-12-09').attributes('aria-label')).toBe('miércoles, 9 de diciembre de 2026 (último día)');
    const selected = wrapper.findAll('[role="gridcell"][aria-selected="true"] [data-day]').map((cell) => cell.attributes('data-day'));
    expect(selected).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']);
    expect(wrapper.findAll('[role="columnheader"]').map((cell) => cell.text())).toEqual(['L', 'M', 'X', 'J', 'V', 'S', 'D']);
  });

  it('says a range with one end as the field asks: from a day on, through today, or until a day; and one day as that day', () => {
    expect(trigger(field({ modelValue: {} })).text()).toBe('cualquier fecha');
    expect(trigger(field({ modelValue: { start: '2026-12-01' } })).text()).toBe('desde 1 dic 2026');
    expect(trigger(field({ modelValue: { start: '2026-12-01' }, openEnd: 'today' })).text()).toBe('1 dic 2026 – hoy');
    expect(trigger(field({ modelValue: { end: '2026-11-30' } })).text()).toBe('hasta 30 nov 2026');
    expect(trigger(field({ modelValue: { start: '2026-12-01', end: '2026-12-01' } })).text()).toBe('1 dic 2026');
  });

  it('wears its label on the button instead of above it when asked (a bar of filters): the label alone while nothing is picked', () => {
    const empty = field({ hideLabel: true, label: 'Creado' });
    expect(empty.find('[data-part="date-range-label"]').exists()).toBe(false);
    expect(trigger(empty).text()).toBe('Creado');
    expect(trigger(empty).attributes('aria-label')).toBe('Creado');
    const picked = field({ hideLabel: true, label: 'Creado', modelValue: { start: '2026-12-01' } });
    expect(trigger(picked).text()).toBe('Creado: desde 1 dic 2026');
  });

  it('takes the first day picked as the start and stays open, the end optional; a second day on or after it is the end, and it closes', async () => {
    const wrapper = field();
    await open(wrapper);
    expect(month(wrapper)).toBe('diciembre de 2026');
    expect(focusedDay()).toBe('2026-12-09');
    expect(wrapper.get('[data-part="calendar-status"]').text()).toBe('Elige el primer día.');

    await day(wrapper, '2026-12-03').trigger('click');
    expect(answers(wrapper)).toEqual([{ start: '2026-12-03' }]);
    expect(calendar(wrapper).exists()).toBe(true);
    expect(wrapper.get('[data-part="calendar-status"]').text()).toBe('Sin fin. Elige el último día si lo necesitas.');

    await day(wrapper, '2026-12-10').trigger('click');
    await flushPromises();
    expect(answers(wrapper).at(-1)).toEqual({ start: '2026-12-03', end: '2026-12-10' });
    expect(calendar(wrapper).exists()).toBe(false);
    expect(document.activeElement).toBe(trigger(wrapper).element);
  });

  it('keeps a start alone when «Listo» closes it, and starts a new range from a day picked when the range has both ends', async () => {
    const wrapper = field({ modelValue: { start: '2026-12-01', end: '2026-12-09' } });
    await open(wrapper);
    expect(wrapper.get('[data-part="calendar-status"]').text()).toBe('Ambos días incluidos.');
    await day(wrapper, '2026-12-05').trigger('click');
    expect(answers(wrapper)).toEqual([{ start: '2026-12-05' }]);
    await wrapper.get('[data-part="calendar-done"]').trigger('click');
    await flushPromises();
    expect(calendar(wrapper).exists()).toBe(false);
    expect(answers(wrapper)).toEqual([{ start: '2026-12-05' }]);
  });

  it('says what an open end means through today, and completes a range that had only its end', async () => {
    const today = field({ modelValue: { start: '2026-12-01' }, openEnd: 'today' });
    await open(today);
    expect(today.get('[data-part="calendar-status"]').text()).toBe('Hasta hoy. Elige el último día si quieres otro.');
    const until = field({ modelValue: { end: '2026-11-30' } });
    await open(until);
    expect(month(until)).toBe('noviembre de 2026');
    await day(until, '2026-11-02').trigger('click');
    expect(answers(until)).toEqual([{ start: '2026-11-02', end: '2026-11-30' }]);
  });

  it('moves the focus a day with the side arrows, a week with up and down, to the ends of the week with Home and End, and a month with Page Down and Page Up', async () => {
    const wrapper = field({ modelValue: { start: '2026-12-01' } });
    await open(wrapper);
    await press(wrapper, 'ArrowRight');
    expect(focusedDay()).toBe('2026-12-02');
    await press(wrapper, 'ArrowDown');
    expect(focusedDay()).toBe('2026-12-09');
    await press(wrapper, 'End');
    expect(focusedDay()).toBe('2026-12-13');
    await press(wrapper, 'Home');
    expect(focusedDay()).toBe('2026-12-07');
    await press(wrapper, 'ArrowUp');
    expect(focusedDay()).toBe('2026-11-30');
    expect(month(wrapper)).toBe('noviembre de 2026');
    await press(wrapper, 'PageDown');
    expect(focusedDay()).toBe('2026-12-30');
    await press(wrapper, 'PageUp');
    expect(focusedDay()).toBe('2026-11-30');
    await press(wrapper, 'ArrowLeft');
    expect(focusedDay()).toBe('2026-11-29');
    expect(wrapper.findAll('[data-day][tabindex="0"]').map((button) => button.attributes('data-day'))).toEqual(['2026-11-29']);
    expect(answers(wrapper)).toEqual([]);
  });

  it('changes the month with its buttons, which keep the focus', async () => {
    const wrapper = field();
    await open(wrapper);
    await wrapper.get('[data-part="calendar-next"]').trigger('click');
    expect(month(wrapper)).toBe('enero de 2027');
    await wrapper.get('[data-part="calendar-previous"]').trigger('click');
    await wrapper.get('[data-part="calendar-previous"]').trigger('click');
    expect(month(wrapper)).toBe('noviembre de 2026');
    expect(wrapper.get('[data-part="calendar-previous"]').attributes('aria-label')).toBe('Mes anterior');
  });

  it('clears the range with «Limpiar» when it may be empty, and offers no clearing when it may not', async () => {
    const clearable = field({ modelValue: { start: '2026-12-01' } });
    await open(clearable);
    await clearable.get('[data-part="calendar-clear"]').trigger('click');
    await flushPromises();
    expect(answers(clearable)).toEqual([{}]);
    expect(calendar(clearable).exists()).toBe(false);
    const required = field({ modelValue: { start: '2026-12-01' }, clearable: false });
    await open(required);
    expect(required.find('[data-part="calendar-clear"]').exists()).toBe(false);
    expect(field({ modelValue: {} }).find('[data-part="calendar-clear"]').exists()).toBe(false);
  });

  it('marks today, and lets no day after `max` be picked nor a month after it be shown', async () => {
    const wrapper = field({ max: '2026-12-09' });
    await open(wrapper);
    expect(day(wrapper, '2026-12-09').attributes('aria-current')).toBe('date');
    expect(day(wrapper, '2026-12-08').attributes('aria-current')).toBeUndefined();
    expect(day(wrapper, '2026-12-10').attributes('aria-disabled')).toBe('true');
    await day(wrapper, '2026-12-10').trigger('click');
    expect(answers(wrapper)).toEqual([]);
    expect(wrapper.get('[data-part="calendar-next"]').attributes('disabled')).toBeDefined();
  });

  it('opens on `max` when the range starts after it', async () => {
    const wrapper = field({ modelValue: { start: '2027-02-01' }, max: '2026-12-09' });
    await open(wrapper);
    expect(month(wrapper)).toBe('diciembre de 2026');
    expect(focusedDay()).toBe('2026-12-09');
  });

  it('ties its hint and its error to the button', () => {
    const wrapper = field({ hint: 'Ambos días incluidos, en tu zona horaria.', error: 'El periodo puede abarcar hasta 366 días.' });
    const described = (trigger(wrapper).attributes('aria-describedby') ?? '').split(' ');
    expect(described).toHaveLength(2);
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual(['El periodo puede abarcar hasta 366 días.', 'Ambos días incluidos, en tu zona horaria.']);
    expect(wrapper.get('[data-part="error"]').text()).toBe('El periodo puede abarcar hasta 366 días.');
  });
});
