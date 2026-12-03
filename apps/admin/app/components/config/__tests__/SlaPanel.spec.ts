// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { ProductSla, Team, UpdateProductSlaRequest } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { SlaSaveOutcome } from '../../../utils/sla';
import SlaPanel from '../SlaPanel.vue';

const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const day = [{ start: '09:00', end: '18:00' }];
const SLA: ProductSla = {
  enabled: false,
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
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

const team = (id: string, name: string, level: number): Team => ({ id, name, level, helpDesk: level === 1, memberIds: [], productId: 'p1' });
const TEAMS: Team[] = [team('t-help', 'Mesa de ayuda', 1), team('t-tech', 'Tecnología', 2), team('t-onb', 'Incorporación', 2), team('t-ops', 'Operaciones', 3)];

function make(settings: ProductSla = SLA, save = vi.fn<(request: UpdateProductSlaRequest) => Promise<SlaSaveOutcome>>(() => Promise.resolve({ ok: true })), teams: Team[] = TEAMS) {
  const wrapper = mount(SlaPanel, { props: { productId: 'p1', productName: 'Acme', settings, save, teams }, attachTo: document.body });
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
  it('opens with the switch in a card of its own, with the title and the state tag', () => {
    const { wrapper } = make();
    const first = wrapper.get('[data-part="sla-form"]').element.firstElementChild;
    expect(first?.getAttribute('data-part')).toBe('sla-measurement');
    const card = wrapper.get('[data-part="sla-measurement"]');
    expect(card.classes()).toContain('cfg-card');
    expect(card.get('h2').text()).toBe(sla.measurementTitle);
    expect(sla.measurementPurpose).toBeTruthy();
    expect(card.get('[data-part="card-purpose"]').text()).toBe(sla.measurementPurpose);
    expect(card.find('[data-part="sla-enabled"]').exists()).toBe(true);
  });

  it('the state tag says the saved state, not the unsaved tick of the switch', async () => {
    const { wrapper } = make();
    const tag = () => wrapper.get('[data-part="sla-measurement"] [data-part="state-tag"]');
    expect(tag().text()).toBe(es.common.stateTag.off);
    await wrapper.get('[data-part="sla-enabled"] input').setValue(true);
    expect(tag().text()).toBe(es.common.stateTag.off);
    await wrapper.setProps({ settings: { ...SLA, enabled: true } });
    expect(tag().text()).toBe(es.common.stateTag.on);
  });

  it('puts the targets line and the calendar on surfaces of their own', () => {
    const { wrapper } = make();
    const surfaces = wrapper.findAll('[data-part="sla-form"] .cfg-card');
    expect(surfaces).toHaveLength(3);
    expect(surfaces[1]?.find('[data-part="sla-targets-moved"]').exists()).toBe(true);
    expect(surfaces[2]?.get('h2').text()).toBe(sla.calendar.title);
    expect(surfaces[2]?.find('[data-part="sla-time-zone"]').exists()).toBe(true);
  });

  it('shows how changes apply in the shared notice, right before the save button', () => {
    const { wrapper } = make();
    const notice = wrapper.get('[data-part="sla-notice"]');
    expect(notice.classes()).toContain('notice--info');
    expect(notice.text()).toContain(sla.notice.title);
    expect(wrapper.get('[data-part="sla-save"]').element.previousElementSibling).toBe(notice.element);
  });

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

  it('shows what the API read: off, no pause while on hold, the zone, each weekday and the holidays', () => {
    const { wrapper } = make();
    expect((wrapper.get('[data-part="sla-enabled"] input').element as HTMLInputElement).checked).toBe(false);
    expect((wrapper.get('[data-part="sla-pause"] input').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('[data-part="sla-pause-hint"]').text()).toBe(sla.pauseOnHoldHint);
    expect((wrapper.get('[data-part="sla-time-zone"] select').element as HTMLSelectElement).value).toBe('America/Santiago');
    expect(wrapper.get('[data-part="sla-day-MONDAY"] legend').text()).toBe(sla.weekday.MONDAY);
    expect(wrapper.findAll('[data-part="sla-day-MONDAY"] [data-part="sla-interval"]')).toHaveLength(2);
    expect(wrapper.get('[data-part="sla-day-SATURDAY"]').text()).toContain(sla.calendar.closed);
    expect(wrapper.get('[data-part="sla-holidays"]').text()).toContain('2026-12-25');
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

  it('saves the whole SLA: turned on, hours on Saturday until midnight and a new holiday', async () => {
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
    await submit(wrapper);

    const request = lastRequest(save);
    expect(request.enabled).toBe(true);
    expect(request.pauseOnHold).toBe(true);
    expect(request.calendar.weeklySchedule.SATURDAY).toEqual([{ start: '10:00', end: '24:00' }]);
    expect(request.calendar.weeklySchedule.MONDAY).toEqual([{ start: '09:00', end: '13:00' }]);
    expect(request.calendar.holidays).toEqual(['2026-09-18']);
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

  it('groups each weekday under its own name', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="sla-schedule"] fieldset legend').map((legend) => legend.text())).toEqual(Object.values(sla.weekday));
    wrapper.unmount();
  });

  // ADR-0060 §2: the targets belong to the policies; the switch, the pause and the calendar stay the product's. The PUT still carries the default policy's targets, sent as the API read them.
  it('has no target fields: it says the targets are in the policies and sends those of the default policy unchanged', async () => {
    const { wrapper, save } = make({ ...SLA, levelTargets: [{ level: 3, targets: SLA.defaultLevelTargets }] });
    expect(wrapper.find('[data-part="sla-customer-targets"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="sla-level-targets"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="sla-targets-moved"]').text()).toBe(sla.general.targetsMoved);
    await wrapper.get('[data-part="sla-pause"] input').setValue(true);
    await submit(wrapper);
    const request = lastRequest(save);
    expect(request.pauseOnHold).toBe(true);
    expect({ customerTargets: request.customerTargets, defaultLevelTargets: request.defaultLevelTargets, levelTargets: request.levelTargets }).toEqual({
      customerTargets: SLA.customerTargets,
      defaultLevelTargets: SLA.defaultLevelTargets,
      levelTargets: [{ level: 3, targets: SLA.defaultLevelTargets }],
    });
    wrapper.unmount();
  });

  it('keeps what the administrator typed when only the targets read again change (a policy was edited in its tab)', async () => {
    const { wrapper, save } = make();
    await wrapper.get('[data-part="sla-pause"] input').setValue(true);
    const edited = { ...SLA, customerTargets: { ...SLA.customerTargets, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } } };
    await wrapper.setProps({ settings: edited });
    expect((wrapper.get('[data-part="sla-pause"] input').element as HTMLInputElement).checked).toBe(true);
    await submit(wrapper);
    expect(lastRequest(save).customerTargets.URGENT).toEqual({ firstResponseMinutes: 15, resolutionMinutes: 120 });
    wrapper.unmount();
  });

  // R3: a new reading of another product with the same switch, pause and calendar is still a new form: nothing typed, refused or pending for the first product survives.
  it('starts over when the SLA of another product arrives, even with the same general settings', async () => {
    const save = vi.fn<(request: UpdateProductSlaRequest) => Promise<SlaSaveOutcome>>(() => Promise.resolve({ ok: false, code: 'INVALID_SLA_SETTINGS', section: 'timeZone', problem: 'UNKNOWN_TIME_ZONE' }));
    const { wrapper } = make({ ...SLA, enabled: true }, save);
    await submit(wrapper);
    expect(wrapper.find('[data-part="sla-error"]').exists()).toBe(true);
    await wrapper.get('[data-part="sla-pause"] input').setValue(true);
    await wrapper.get('[data-part="sla-enabled"] input').setValue(false);
    await submit(wrapper);
    expect(wrapper.find('[data-part="sla-disable-dialog"]').exists()).toBe(true);

    await wrapper.setProps({ productId: 'p2', productName: 'Other', settings: { ...SLA, enabled: true } });
    expect((wrapper.get('[data-part="sla-pause"] input').element as HTMLInputElement).checked).toBe(false);
    expect((wrapper.get('[data-part="sla-enabled"] input').element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.find('[data-part="sla-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="sla-disable-dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0135 §1: a product switch, on by default, next to the SLA switch and built like the pause one.
describe('the «Medir la primera respuesta» switch (ADR-0135 §1)', () => {
  it('shows the switch with its label and its help text next to the other two', () => {
    const { wrapper } = make();
    expect(sla.measureFirstResponse).toBe('Medir la primera respuesta');
    expect(sla.measureFirstResponseHint).toBe('Apágalo si la mesa de ayuda de este producto no le responde al cliente por un canal público. La primera respuesta solo se cumple con una respuesta pública entregada.');
    expect(wrapper.get('[data-part="sla-measure-first-response"]').text()).toContain(sla.measureFirstResponse);
    expect((wrapper.get('[data-part="sla-measure-first-response"] input').element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.get('[data-part="sla-measure-first-response-hint"]').text()).toBe(sla.measureFirstResponseHint);
    wrapper.unmount();
  });

  it('shows it off when the API read it off, and sends it with the rest on save', async () => {
    const { wrapper, save } = make({ ...SLA, measureFirstResponse: false });
    expect((wrapper.get('[data-part="sla-measure-first-response"] input').element as HTMLInputElement).checked).toBe(false);
    await submit(wrapper);
    expect(lastRequest(save).measureFirstResponse).toBe(false);
    await wrapper.get('[data-part="sla-measure-first-response"] input').setValue(true);
    await submit(wrapper);
    expect(lastRequest(save).measureFirstResponse).toBe(true);
    wrapper.unmount();
  });

  it('starts the form over when another reading of the same product changes only this switch', async () => {
    const { wrapper } = make();
    await wrapper.setProps({ settings: { ...SLA, measureFirstResponse: false } });
    expect((wrapper.get('[data-part="sla-measure-first-response"] input').element as HTMLInputElement).checked).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0136 §1: one switch per escalated team under «Medir la primera respuesta»; on unless the team id is in the list the API read.
describe('the «Medir el tiempo para tomar» switch of each escalated team (ADR-0136 §1)', () => {
  const takeSwitch = (wrapper: W, teamId: string) => wrapper.get(`[data-part="sla-take-team-${teamId}"] input`);
  const checked = (wrapper: W, teamId: string) => (takeSwitch(wrapper, teamId).element as HTMLInputElement).checked;

  it('shows the section right after the first-response switch, with the exact title, label and hint', () => {
    const { wrapper } = make();
    expect(sla.takeTeams.title).toBe('Tiempo para tomar por equipo');
    expect(sla.takeTeams.measure).toBe('Medir el tiempo para tomar');
    expect(sla.takeTeams.hint).toBe('Apágalo en los equipos que reparten las derivaciones con “Asignar” y no usan “Tomar”. “Resolver” se sigue midiendo.');
    const section = wrapper.get('[data-part="sla-take-teams"]');
    expect(section.get('h3').text()).toBe(sla.takeTeams.title);
    expect(section.get('[data-part="sla-take-teams-hint"]').text()).toBe(sla.takeTeams.hint);
    const previous = wrapper.get('[data-part="sla-measure-first-response"]').element.parentElement?.nextElementSibling;
    expect(previous).toBe(section.element);
    wrapper.unmount();
  });

  it('lists only the escalated teams, by level and then by name, and never the help desk', () => {
    const { wrapper } = make();
    const rows = wrapper.findAll('[data-part^="sla-take-team-"]');
    expect(rows.map((row) => row.attributes('data-part'))).toEqual(['sla-take-team-t-onb', 'sla-take-team-t-tech', 'sla-take-team-t-ops']);
    expect(rows.map((row) => row.text())).toEqual([expect.stringContaining('Incorporación'), expect.stringContaining('Tecnología'), expect.stringContaining('Operaciones')]);
    expect(wrapper.find('[data-part="sla-take-team-t-help"]').exists()).toBe(false);
    for (const row of rows) expect(row.text()).toContain(sla.takeTeams.measure);
    wrapper.unmount();
  });

  it('is on for a team unless its id is in the list the API read', () => {
    const { wrapper } = make({ ...SLA, unmeasuredTakeTeamIds: ['t-tech'] });
    expect(checked(wrapper, 't-tech')).toBe(false);
    expect(checked(wrapper, 't-onb')).toBe(true);
    expect(checked(wrapper, 't-ops')).toBe(true);
    wrapper.unmount();
  });

  it('turning a switch off adds the team to the list the next save sends, and turning it on removes it', async () => {
    const { wrapper, save } = make({ ...SLA, unmeasuredTakeTeamIds: ['t-ops'] });
    await takeSwitch(wrapper, 't-tech').setValue(false);
    await submit(wrapper);
    expect(lastRequest(save).unmeasuredTakeTeamIds).toEqual(['t-ops', 't-tech']);
    await takeSwitch(wrapper, 't-ops').setValue(true);
    await submit(wrapper);
    expect(lastRequest(save).unmeasuredTakeTeamIds).toEqual(['t-tech']);
    wrapper.unmount();
  });

  it('sends the list as it was read when no switch is touched, with the rest of the form unchanged', async () => {
    const { wrapper, save } = make({ ...SLA, unmeasuredTakeTeamIds: ['t-ops'] });
    await submit(wrapper);
    expect(lastRequest(save)).toMatchObject({ enabled: false, pauseOnHold: false, measureFirstResponse: true, unmeasuredTakeTeamIds: ['t-ops'] });
    expect(lastRequest(save).calendar.timeZone).toBe('America/Santiago');
    wrapper.unmount();
  });

  it('hides the section when the product has no escalated team', () => {
    const { wrapper } = make(SLA, undefined, [team('t-help', 'Mesa de ayuda', 1)]);
    expect(wrapper.find('[data-part="sla-take-teams"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="sla-measure-first-response"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('starts the form over when another reading of the same product changes only the list', async () => {
    const { wrapper } = make();
    await wrapper.setProps({ settings: { ...SLA, unmeasuredTakeTeamIds: ['t-tech'] } });
    expect(checked(wrapper, 't-tech')).toBe(false);
    wrapper.unmount();
  });

  it('says a refusal naming the list on the section, in neutral Spanish', async () => {
    expect(sla.problem.INVALID_TEAM).toBe('Algún equipo no es un equipo derivado de este producto.');
    const save = vi.fn<(request: UpdateProductSlaRequest) => Promise<SlaSaveOutcome>>(() => Promise.resolve({ ok: false, code: 'INVALID_SLA_SETTINGS', section: 'unmeasuredTakeTeamIds', problem: 'INVALID_TEAM' }));
    const { wrapper } = make(SLA, save);
    await submit(wrapper);
    expect(wrapper.get('[data-part="sla-take-teams"] [data-part="sla-error-unmeasuredTakeTeamIds"]').text()).toBe(sla.problem.INVALID_TEAM);
    wrapper.unmount();
  });
});
