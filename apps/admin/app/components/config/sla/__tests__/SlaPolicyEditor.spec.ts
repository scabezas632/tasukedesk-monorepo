// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { CreateSlaPolicyRequest, SlaPolicy } from '@tasuke/sdk';
import es from '../../../../../i18n/locales/es.json';
import type { PolicyOutcome } from '../../../../utils/sla-policies';
import SlaPolicyEditor from '../SlaPolicyEditor.vue';

const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const TARGETS = {
  customerTargets: {
    URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
    NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
    LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
  },
  defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
  levelTargets: [],
};
const PREMIUM: SlaPolicy = { id: 'pol-1', name: 'Premium', isDefault: false, ...TARGETS };
const text = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const sla = es.config.sla;
const target = (name: string, priority: keyof typeof es.tickets.priority): string => text(sla.targets.targetOf, { target: name, priority: es.tickets.priority[priority] });
const hoursOf = (name: string) => text(sla.targets.hoursOf, { target: name });
const minutesOf = (name: string) => text(sla.targets.minutesOf, { target: name });

type Save = (request: CreateSlaPolicyRequest) => Promise<PolicyOutcome>;
function make(policy: SlaPolicy | null = PREMIUM, save = vi.fn<Save>(() => Promise.resolve({ ok: true }))) {
  const wrapper = mount(SlaPolicyEditor, { props: { policy: policy ?? undefined, defaults: TARGETS, save }, attachTo: document.body });
  return { wrapper, save };
}
type W = ReturnType<typeof make>['wrapper'];
const byLabel = (wrapper: W, label: string) => wrapper.get(`[aria-label="${label}"]`);
const nameField = (wrapper: W) => wrapper.get('[data-part="sla-policy-name"] input');
const lastRequest = (save: ReturnType<typeof make>['save']): CreateSlaPolicyRequest => save.mock.calls.at(-1)?.[0] as CreateSlaPolicyRequest;
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('[data-part="sla-policy-form"]').trigger('submit');
  await flushPromises();
};

describe('the form of an SLA policy (ADR-0060)', () => {
  it('opens a policy with its name and its targets in hours and minutes, under a heading that names it', () => {
    const { wrapper } = make();
    expect(wrapper.get('h3').text()).toBe(text(sla.policies.editTitle, { name: 'Premium' }));
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('Premium');
    const first = target(sla.targets.firstResponse, 'URGENT');
    expect((byLabel(wrapper, hoursOf(first)).element as HTMLInputElement).value).toBe('1');
    expect((byLabel(wrapper, minutesOf(first)).element as HTMLInputElement).value).toBe('0');
    expect(wrapper.get('[data-part="sla-policy-save"]').text()).toBe(sla.policies.save);
    wrapper.unmount();
  });

  it('starts a new policy with no name and the targets of the default one', () => {
    const { wrapper } = make(null);
    expect(wrapper.get('h3').text()).toBe(sla.policies.newTitle);
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('');
    expect((byLabel(wrapper, hoursOf(target(sla.targets.resolution, 'LOW'))).element as HTMLInputElement).value).toBe('45');
    expect(wrapper.get('[data-part="sla-policy-save"]').text()).toBe(sla.policies.create);
    wrapper.unmount();
  });

  it('sends the name and the targets as whole minutes, then says it is done', async () => {
    const { wrapper, save } = make();
    await nameField(wrapper).setValue('Premium Plus');
    const first = target(sla.targets.firstResponse, 'URGENT');
    await byLabel(wrapper, hoursOf(first)).setValue('0');
    await byLabel(wrapper, minutesOf(first)).setValue('30');
    await submit(wrapper);
    expect(lastRequest(save)).toEqual({ ...TARGETS, name: 'Premium Plus', customerTargets: { ...TARGETS.customerTargets, URGENT: { firstResponseMinutes: 30, resolutionMinutes: 480 } } });
    expect(wrapper.emitted('done')).toHaveLength(1);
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
    expect(lastRequest(save).levelTargets).toEqual([{ level: 3, targets: { ...TARGETS.defaultLevelTargets, URGENT: level(15, 240) } }]);

    await byLabel(wrapper, text(sla.levels.remove, { level: 3 })).trigger('click');
    await submit(wrapper);
    expect(lastRequest(save).levelTargets).toEqual([]);
    wrapper.unmount();
  });

  it('says next to the name and to a target what is wrong, ties the words to the field, and sends nothing', async () => {
    const { wrapper, save } = make();
    await nameField(wrapper).setValue('   ');
    const resolution = target(sla.targets.resolution, 'HIGH');
    await byLabel(wrapper, hoursOf(resolution)).setValue('');
    await byLabel(wrapper, minutesOf(resolution)).setValue('');
    await submit(wrapper);

    expect(save).not.toHaveBeenCalled();
    expect(nameField(wrapper).attributes('aria-invalid')).toBe('true');
    expect(document.getElementById(nameField(wrapper).attributes('aria-describedby')?.split(' ')[0] ?? '')?.textContent).toBe(sla.policies.nameRequired);
    const hours = byLabel(wrapper, hoursOf(resolution));
    expect(hours.attributes('aria-invalid')).toBe('true');
    expect(document.getElementById(hours.attributes('aria-describedby') ?? '')?.textContent).toContain(sla.durationInvalid);
    expect(wrapper.get('[data-part="sla-policy-error"]').text()).toBe(sla.fixErrors);
    expect(wrapper.emitted('done')).toBeUndefined();
    wrapper.unmount();
  });

  it.each(['SLA_POLICY_NAME_TAKEN', 'INVALID_SLA_POLICY_NAME'] as const)('says %s on the name and keeps what was typed', async (code) => {
    const { wrapper } = make(PREMIUM, vi.fn<Save>(() => Promise.resolve({ ok: false, code, section: 'name' })));
    await nameField(wrapper).setValue('Estándar');
    await submit(wrapper);
    expect(nameField(wrapper).attributes('aria-invalid')).toBe('true');
    expect(wrapper.get('[data-part="sla-policy-name"]').text()).toContain(es.errors[code]);
    expect((nameField(wrapper).element as HTMLInputElement).value).toBe('Estándar');
    expect(wrapper.emitted('done')).toBeUndefined();
    wrapper.unmount();
  });

  it('says invalid targets on the section the API names, and for the form as a whole', async () => {
    const { wrapper } = make(PREMIUM, vi.fn<Save>(() => Promise.resolve({ ok: false, code: 'INVALID_SLA_SETTINGS', section: 'levelTargets', problem: 'DUPLICATE_LEVEL' })));
    await submit(wrapper);
    expect(wrapper.get('[data-part="sla-error-levelTargets"]').text()).toBe(sla.problem.DUPLICATE_LEVEL);
    expect(wrapper.get('[data-part="sla-policy-error"]').text()).toBe(es.errors.INVALID_SLA_SETTINGS);
    wrapper.unmount();
  });

  it('says a refusal that names no field for the form, such as the limit of policies', async () => {
    const { wrapper } = make(null, vi.fn<Save>(() => Promise.resolve({ ok: false, code: 'SLA_POLICY_LIMIT_REACHED' })));
    await nameField(wrapper).setValue('Crítica');
    await submit(wrapper);
    expect(wrapper.get('[data-part="sla-policy-error"]').text()).toBe(es.errors.SLA_POLICY_LIMIT_REACHED);
    wrapper.unmount();
  });

  it('goes back without saving on cancel', async () => {
    const { wrapper, save } = make();
    await wrapper.get('[data-part="sla-policy-cancel"]').trigger('click');
    expect(wrapper.emitted('cancel')).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('groups each priority under its own name', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="sla-customer-targets"] fieldset > legend').map((legend) => legend.text())).toEqual(['URGENT', 'HIGH', 'NORMAL', 'LOW'].map((priority) => es.tickets.priority[priority as 'URGENT']));
    wrapper.unmount();
  });
});

describe('the policy form of a product that does not measure the first response (ADR-0135 §1)', () => {
  const makeOff = (save = vi.fn<Save>(() => Promise.resolve({ ok: true }))) => {
    const wrapper = mount(SlaPolicyEditor, { props: { policy: PREMIUM, defaults: TARGETS, measureFirstResponse: false, save }, attachTo: document.body });
    return { wrapper, save };
  };

  it('keeps the first-response targets, disabled, with the text once, and the resolution ones editable', () => {
    const { wrapper } = makeOff();
    const first = target(sla.targets.firstResponse, 'URGENT');
    expect((byLabel(wrapper, hoursOf(first)).element as HTMLInputElement).value).toBe('1');
    expect((byLabel(wrapper, hoursOf(first)).element as HTMLInputElement).disabled).toBe(true);
    expect((byLabel(wrapper, minutesOf(first)).element as HTMLInputElement).disabled).toBe(true);
    expect((byLabel(wrapper, hoursOf(target(sla.targets.resolution, 'URGENT'))).element as HTMLInputElement).disabled).toBe(false);
    expect(wrapper.findAll('[data-part="sla-not-measured"]')).toHaveLength(1);
    expect(wrapper.get('[data-part="sla-not-measured"]').text()).toBe(sla.targets.notMeasured);
    wrapper.unmount();
  });

  it('still sends the kept first-response targets on save', async () => {
    const { wrapper, save } = makeOff();
    await submit(wrapper);
    expect(lastRequest(save).customerTargets.URGENT.firstResponseMinutes).toBe(60);
    wrapper.unmount();
  });

  it('still validates them: a kept target the API would refuse is said, and nothing is sent', async () => {
    const invalid: SlaPolicy = { ...PREMIUM, customerTargets: { ...PREMIUM.customerTargets, URGENT: { firstResponseMinutes: 0, resolutionMinutes: 480 } } };
    const save = vi.fn<Save>(() => Promise.resolve({ ok: true }));
    const wrapper = mount(SlaPolicyEditor, { props: { policy: invalid, defaults: TARGETS, measureFirstResponse: false, save }, attachTo: document.body });
    await submit(wrapper);
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="sla-policy-form"]').text()).toContain(sla.fixErrors);
    wrapper.unmount();
  });

  it('leaves every input enabled and shows no text while the product measures it', () => {
    const { wrapper } = make();
    expect((byLabel(wrapper, hoursOf(target(sla.targets.firstResponse, 'URGENT'))).element as HTMLInputElement).disabled).toBe(false);
    expect(wrapper.find('[data-part="sla-not-measured"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
