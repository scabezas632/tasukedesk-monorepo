// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { ProductSla, UpdateProductSlaRequest } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { SlaSaveOutcome } from '../../../utils/sla';
import SlaPanel from '../SlaPanel.vue';

const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const day = [{ start: '09:00', end: '18:00' }];
const SLA: ProductSla = {
  enabled: false,
  pauseOnHold: false,
  calendar: {
    timeZone: 'America/Santiago',
    weeklySchedule: { MONDAY: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }], TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: day, SATURDAY: [], SUNDAY: [] },
    holidays: ['2026-12-25'],
  },
  customerTargets: {
    URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
    NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
    LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
  },
  defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
  levelTargets: [],
};
const text = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const sla = es.config.sla;
const target = (name: string, priority: keyof typeof es.tickets.priority): string => text(sla.targets.targetOf, { target: name, priority: es.tickets.priority[priority] });
const hoursOf = (name: string) => text(sla.targets.hoursOf, { target: name });
const minutesOf = (name: string) => text(sla.targets.minutesOf, { target: name });

function make(settings: ProductSla = SLA, save = vi.fn<(request: UpdateProductSlaRequest) => Promise<SlaSaveOutcome>>(() => Promise.resolve({ ok: true }))) {
  const wrapper = mount(SlaPanel, { props: { productId: 'p1', productName: 'Acme', settings, save }, attachTo: document.body });
  return { wrapper, save };
}
type W = ReturnType<typeof make>['wrapper'];
const byLabel = (wrapper: W, label: string) => wrapper.get(`[aria-label="${label}"]`);
const lastRequest = (save: ReturnType<typeof make>['save']): UpdateProductSlaRequest => save.mock.calls.at(-1)?.[0] as UpdateProductSlaRequest;
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('[data-part="sla-form"]').trigger('submit');
  await flushPromises();
};

describe('the SLA configuration of a product (ADR-0058)', () => {
  it('says how changes apply: not to tickets created before, targets only for clocks that start later, the calendar to the time still to run (ADR-0059)', () => {
    const { wrapper } = make();
    const notice = wrapper.get('[data-part="sla-notice"]');
    expect(notice.text()).toContain(sla.notice.notRetroactive);
    expect(notice.text()).toContain(sla.notice.targets);
    expect(notice.text()).toContain(sla.notice.calendar);
    expect(wrapper.find('[data-part="sla-notice-enabling"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('adds that it starts counting from now when the administrator turns it on', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="sla-enabled"] input').setValue(true);
    expect(wrapper.get('[data-part="sla-notice-enabling"]').text()).toBe(sla.notice.enabling);
    wrapper.unmount();
  });

  it('shows what the API read: off, no pause while on hold, the zone, each weekday, the holidays and the targets in hours and minutes', () => {
    const { wrapper } = make();
    expect((wrapper.get('[data-part="sla-enabled"] input').element as HTMLInputElement).checked).toBe(false);
    expect((wrapper.get('[data-part="sla-pause"] input').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('[data-part="sla-pause-hint"]').text()).toBe(sla.pauseOnHoldHint);
    expect((wrapper.get('[data-part="sla-time-zone"] select').element as HTMLSelectElement).value).toBe('America/Santiago');
    expect(wrapper.get('[data-part="sla-day-MONDAY"] legend').text()).toBe(sla.weekday.MONDAY);
    expect(wrapper.findAll('[data-part="sla-day-MONDAY"] [data-part="sla-interval"]')).toHaveLength(2);
    expect(wrapper.get('[data-part="sla-day-SATURDAY"]').text()).toContain(sla.calendar.closed);
    expect(wrapper.get('[data-part="sla-holidays"]').text()).toContain('2026-12-25');
    const first = target(sla.targets.firstResponse, 'URGENT');
    expect((byLabel(wrapper, hoursOf(first)).element as HTMLInputElement).value).toBe('1');
    expect((byLabel(wrapper, minutesOf(first)).element as HTMLInputElement).value).toBe('0');
    wrapper.unmount();
  });

  it('offers every zone the browser knows, the current one chosen', () => {
    const { wrapper } = make({ ...SLA, calendar: { ...SLA.calendar, timeZone: 'UTC' } });
    const options = wrapper.findAll('[data-part="sla-time-zone"] option').map((option) => option.attributes('value'));
    expect(options).toContain('UTC');
    expect(options).toContain('Europe/Madrid');
    expect((wrapper.get('[data-part="sla-time-zone"] select').element as HTMLSelectElement).value).toBe('UTC');
    wrapper.unmount();
  });

  it('saves the whole SLA: turned on, hours on Saturday until midnight, a new holiday and targets as whole minutes', async () => {
    const { wrapper, save } = make();
    await wrapper.get('[data-part="sla-enabled"] input').setValue(true);
    await wrapper.get('[data-part="sla-pause"] input').setValue(true);
    await byLabel(wrapper, text(sla.calendar.addIntervalTo, { day: sla.weekday.SATURDAY })).trigger('click');
    await byLabel(wrapper, text(sla.calendar.intervalStart, { day: sla.weekday.SATURDAY, n: 1 })).setValue('10:00');
    await byLabel(wrapper, text(sla.calendar.intervalEnd, { day: sla.weekday.SATURDAY, n: 1 })).setValue('24:00');
    await byLabel(wrapper, text(sla.calendar.removeInterval, { day: sla.weekday.MONDAY, n: 2 })).trigger('click');
    await wrapper.get('[data-part="sla-holiday-date"]').setValue('2026-09-18');
    await wrapper.get('[data-part="sla-holiday-add"]').trigger('click');
    await byLabel(wrapper, text(sla.calendar.removeHoliday, { date: '2026-12-25' })).trigger('click');
    const first = target(sla.targets.firstResponse, 'URGENT');
    await byLabel(wrapper, hoursOf(first)).setValue('2');
    await byLabel(wrapper, minutesOf(first)).setValue('30');
    await submit(wrapper);

    const request = lastRequest(save);
    expect(request.enabled).toBe(true);
    expect(request.pauseOnHold).toBe(true);
    expect(request.calendar.weeklySchedule.SATURDAY).toEqual([{ start: '10:00', end: '24:00' }]);
    expect(request.calendar.weeklySchedule.MONDAY).toEqual([{ start: '09:00', end: '13:00' }]);
    expect(request.calendar.holidays).toEqual(['2026-09-18']);
    expect(request.customerTargets.URGENT).toEqual({ firstResponseMinutes: 150, resolutionMinutes: 480 });
    wrapper.unmount();
  });

  it('proposes a second interval an hour after the first one ends, never an empty one', async () => {
    const { wrapper, save } = make();
    await byLabel(wrapper, text(sla.calendar.addIntervalTo, { day: sla.weekday.MONDAY })).trigger('click');
    await submit(wrapper);
    expect(lastRequest(save).calendar.weeklySchedule.MONDAY).toEqual([
      { start: '09:00', end: '13:00' },
      { start: '14:00', end: '18:00' },
      { start: '19:00', end: '20:00' },
    ]);
    wrapper.unmount();
  });

  it('cannot add an interval to a day that already runs until 24:00, and says why', async () => {
    const { wrapper } = make({ ...SLA, calendar: { ...SLA.calendar, weeklySchedule: { ...SLA.calendar.weeklySchedule, FRIDAY: [{ start: '09:00', end: '24:00' }] } } });
    const add = byLabel(wrapper, text(sla.calendar.addIntervalTo, { day: sla.weekday.FRIDAY }));
    expect(add.attributes('aria-disabled')).toBe('true');
    expect(document.getElementById(add.attributes('aria-describedby') ?? '')?.textContent).toContain(sla.calendar.dayFull);
    await add.trigger('click');
    expect(wrapper.findAll('[data-part="sla-day-FRIDAY"] [data-part="sla-interval"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('adds targets of their own for a level, starting from the defaults, and takes them away', async () => {
    const { wrapper, save } = make();
    await wrapper.get('[data-part="sla-level-add"]').trigger('click');
    const row = wrapper.get('[data-part="sla-level-row"]');
    expect((row.get('[data-part="sla-level-number"] input').element as HTMLInputElement).value).toBe('2');
    await row.get('[data-part="sla-level-number"] input').setValue('3');
    const take = text(sla.targets.targetIn, { target: sla.targets.take, priority: es.tickets.priority.URGENT, scope: text(sla.levels.levelOf, { level: 3 }) });
    await byLabel(wrapper, minutesOf(take)).setValue('15');
    await submit(wrapper);
    expect(lastRequest(save).levelTargets).toEqual([{ level: 3, targets: { ...SLA.defaultLevelTargets, URGENT: level(15, 240) } }]);

    await byLabel(wrapper, text(sla.levels.remove, { level: 3 })).trigger('click');
    await submit(wrapper);
    expect(lastRequest(save).levelTargets).toEqual([]);
    wrapper.unmount();
  });

  it('says next to a target that it is not whole minutes, ties the words to the field, and sends nothing', async () => {
    const { wrapper, save } = make();
    const resolution = target(sla.targets.resolution, 'HIGH');
    await byLabel(wrapper, hoursOf(resolution)).setValue('');
    await byLabel(wrapper, minutesOf(resolution)).setValue('');
    await submit(wrapper);

    expect(save).not.toHaveBeenCalled();
    const hours = byLabel(wrapper, hoursOf(resolution));
    expect(hours.attributes('aria-invalid')).toBe('true');
    const described = hours.attributes('aria-describedby') ?? '';
    expect(document.getElementById(described)?.textContent).toContain(sla.durationInvalid);
    expect(wrapper.get('[data-part="sla-error"]').text()).toBe(sla.fixErrors);
    wrapper.unmount();
  });

  it('says a refusal of the API on the section it names, and for the form as a whole', async () => {
    const { wrapper } = make(SLA, vi.fn(() => Promise.resolve<SlaSaveOutcome>({ ok: false, code: 'INVALID_SLA_SETTINGS', section: 'weeklySchedule', problem: 'OVERLAPPING_INTERVALS' })));
    await submit(wrapper);

    const schedule = wrapper.get('[data-part="sla-schedule"]');
    expect(schedule.attributes('aria-invalid')).toBe('true');
    expect(document.getElementById(schedule.attributes('aria-describedby') ?? '')?.textContent).toContain(sla.problem.OVERLAPPING_INTERVALS);
    expect(wrapper.get('[data-part="sla-error"]').text()).toBe(es.errors.INVALID_SLA_SETTINGS);
    wrapper.unmount();
  });

  it('says an unknown time zone next to the zone', async () => {
    const { wrapper } = make(SLA, vi.fn(() => Promise.resolve<SlaSaveOutcome>({ ok: false, code: 'INVALID_SLA_SETTINGS', section: 'timeZone', problem: 'UNKNOWN_TIME_ZONE' })));
    await submit(wrapper);
    const zone = wrapper.get('[data-part="sla-time-zone"] select');
    expect(zone.attributes('aria-invalid')).toBe('true');
    expect(document.getElementById(zone.attributes('aria-describedby')?.split(' ')[0] ?? '')?.textContent).toContain(sla.problem.UNKNOWN_TIME_ZONE);
    wrapper.unmount();
  });

  it('says a refusal that names no section only for the form', async () => {
    const { wrapper } = make(SLA, vi.fn(() => Promise.resolve<SlaSaveOutcome>({ ok: false, code: 'INVALID_SLA_SETTINGS' })));
    await submit(wrapper);
    expect(wrapper.get('[data-part="sla-error"]').text()).toBe(es.errors.INVALID_SLA_SETTINGS);
    expect(wrapper.find('[aria-invalid="true"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('asks before turning the SLA off, and a cancel keeps the form and saves nothing', async () => {
    const { wrapper, save } = make({ ...SLA, enabled: true });
    await wrapper.get('[data-part="sla-enabled"] input').setValue(false);
    await submit(wrapper);
    expect(save).not.toHaveBeenCalled();
    const dialog = wrapper.get('[data-part="sla-disable-dialog"]');
    expect(dialog.text()).toContain(sla.disable.stops);
    expect(dialog.text()).toContain(sla.disable.notRetroactive);
    await wrapper.get('[data-part="cancel"]').trigger('click');
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="sla-disable-dialog"]').exists()).toBe(false);
    expect((wrapper.get('[data-part="sla-enabled"] input').element as HTMLInputElement).checked).toBe(false);
    wrapper.unmount();
  });

  it('turns the SLA off once the administrator confirms', async () => {
    const { wrapper, save } = make({ ...SLA, enabled: true });
    await wrapper.get('[data-part="sla-enabled"] input').setValue(false);
    await submit(wrapper);
    // The confirm button submits the dialog's form (it sits in the footer, tied to the form by its id).
    wrapper.get('[data-part="sla-disable-dialog"]').element.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(lastRequest(save).enabled).toBe(false);
    wrapper.unmount();
  });

  it('does not ask when the SLA stays on or stays off', async () => {
    const on = make({ ...SLA, enabled: true });
    await submit(on.wrapper);
    expect(on.save).toHaveBeenCalledTimes(1);
    expect(on.wrapper.find('[data-part="sla-disable-dialog"]').exists()).toBe(false);
    on.wrapper.unmount();
    const off = make();
    await submit(off.wrapper);
    expect(off.save).toHaveBeenCalledTimes(1);
    off.wrapper.unmount();
  });

  it('groups each weekday and each priority under its own name', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="sla-schedule"] fieldset legend').map((legend) => legend.text())).toEqual(Object.values(sla.weekday));
    expect(wrapper.findAll('[data-part="sla-customer-targets"] fieldset > legend').map((legend) => legend.text())).toEqual(['URGENT', 'HIGH', 'NORMAL', 'LOW'].map((priority) => es.tickets.priority[priority as 'URGENT']));
    wrapper.unmount();
  });
});
