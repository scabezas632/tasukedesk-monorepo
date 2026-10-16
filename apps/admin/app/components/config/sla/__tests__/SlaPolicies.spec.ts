// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { SlaPolicy } from '@tasuke/sdk';
import es from '../../../../../i18n/locales/es.json';
import type { PolicyOutcome } from '../../../../utils/sla-policies';
import SlaPolicies from '../SlaPolicies.vue';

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
const policy = (id: string, name: string, isDefault = false): SlaPolicy => ({ id, name, isDefault, ...TARGETS });
const STANDARD = policy('pol-0', 'Estándar', true);
const PREMIUM = policy('pol-1', 'Premium');
const text = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const copy = es.config.sla.policies;

function actions(outcome: PolicyOutcome = { ok: true }) {
  return {
    create: vi.fn(() => Promise.resolve(outcome)),
    update: vi.fn(() => Promise.resolve(outcome)),
    remove: vi.fn(() => Promise.resolve(outcome)),
    setDefault: vi.fn(() => Promise.resolve(outcome)),
  };
}
function make(options: { policies?: SlaPolicy[]; readOnly?: boolean; outcome?: PolicyOutcome } = {}) {
  const calls = actions(options.outcome);
  const policies = options.policies ?? [STANDARD, PREMIUM];
  const wrapper = mount(SlaPolicies, { props: { policies, defaultPolicyId: policies.find((p) => p.isDefault)?.id ?? '', readOnly: options.readOnly ?? false, actions: calls }, attachTo: document.body });
  return { wrapper, calls };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, id: string) => wrapper.get(`[data-part="sla-policy"][data-policy-id="${id}"]`);
const byLabel = (wrapper: W, label: string) => wrapper.get(`[aria-label="${label}"]`);
const submitDialog = async (wrapper: W): Promise<void> => {
  wrapper.get('[data-part="sla-policy-delete-dialog"]').element.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};

describe('the SLA policies of a product (ADR-0060)', () => {
  it('lists every policy by name, marks the default one in words and counts them against the limit of 20', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="sla-policy"] h3').map((heading) => heading.text())).toEqual(['Estándar', 'Premium']);
    expect(row(wrapper, 'pol-0').get('[data-part="sla-policy-default"]').text()).toBe(copy.default);
    expect(row(wrapper, 'pol-1').find('[data-part="sla-policy-default"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="sla-policy-count"]').text()).toBe(text(copy.count, { count: 2, max: 20 }));
    expect(wrapper.get('[data-part="sla-policy-notice"]').text()).toBe(copy.notice);
    wrapper.unmount();
  });

  it('shows the targets of each policy in words on demand', () => {
    const { wrapper } = make();
    const details = row(wrapper, 'pol-1').get('details');
    expect(details.get('summary').text()).toBe(copy.showTargets);
    expect(details.get('[data-part="sla-summary-customer"] [data-priority="URGENT"]').text()).toContain(text(es.config.sla.summary.hours, { hours: 1 }));
    wrapper.unmount();
  });

  it('offers to edit any policy, and to mark as default or delete only the others: the default one is never deleted', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'pol-0').findAll('button').map((button) => button.attributes('aria-label'))).toEqual([text(copy.editOf, { name: 'Estándar' })]);
    expect(row(wrapper, 'pol-1').findAll('button').map((button) => button.attributes('aria-label'))).toEqual([
      text(copy.editOf, { name: 'Premium' }),
      text(copy.makeDefaultOf, { name: 'Premium' }),
      text(copy.removeOf, { name: 'Premium' }),
    ]);
    wrapper.unmount();
  });

  it('creates a policy in a form that starts from the default targets, and goes back to the list when it is saved', async () => {
    const { wrapper, calls } = make();
    await wrapper.get('[data-part="sla-policy-add"]').trigger('click');
    expect(wrapper.find('[data-part="sla-policy-list"]').exists()).toBe(false);
    await wrapper.get('[data-part="sla-policy-name"] input').setValue('Crítica');
    await wrapper.get('[data-part="sla-policy-form"]').trigger('submit');
    await flushPromises();
    expect(calls.create).toHaveBeenCalledWith({ name: 'Crítica', ...TARGETS });
    expect(wrapper.find('[data-part="sla-policy-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="sla-policy-list"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('edits a policy by its id, and a cancel goes back to the list without saving', async () => {
    const { wrapper, calls } = make();
    await byLabel(wrapper, text(copy.editOf, { name: 'Premium' })).trigger('click');
    await wrapper.get('[data-part="sla-policy-cancel"]').trigger('click');
    expect(wrapper.find('[data-part="sla-policy-list"]').exists()).toBe(true);
    await byLabel(wrapper, text(copy.editOf, { name: 'Premium' })).trigger('click');
    await wrapper.get('[data-part="sla-policy-form"]').trigger('submit');
    await flushPromises();
    expect(calls.update).toHaveBeenCalledWith('pol-1', { name: 'Premium', ...TARGETS });
    wrapper.unmount();
  });

  it('cannot create a 21st policy, and says why', () => {
    const many = [STANDARD, ...Array.from({ length: 19 }, (_, index) => policy(`pol-${String(index + 1)}`, `P${String(index + 1)}`))];
    const { wrapper } = make({ policies: many });
    const add = wrapper.get('[data-part="sla-policy-add"]');
    expect(add.attributes('aria-disabled')).toBe('true');
    expect(add.text()).toContain(text(copy.limitReached, { max: 20 }));
    wrapper.unmount();
  });

  it('marks another policy as the default one', async () => {
    const { wrapper, calls } = make();
    await byLabel(wrapper, text(copy.makeDefaultOf, { name: 'Premium' })).trigger('click');
    await flushPromises();
    expect(calls.setDefault).toHaveBeenCalledWith('pol-1');
    wrapper.unmount();
  });

  it('asks before deleting, saying that its companies get the default policy, and deletes once confirmed', async () => {
    const { wrapper, calls } = make();
    await byLabel(wrapper, text(copy.removeOf, { name: 'Premium' })).trigger('click');
    const dialog = wrapper.get('[data-part="sla-policy-delete-dialog"]');
    expect(dialog.text()).toContain(text(copy.delete.companies, { name: 'Estándar' }));
    expect(dialog.text()).toContain(copy.delete.notRetroactive);
    expect(calls.remove).not.toHaveBeenCalled();
    await submitDialog(wrapper);
    expect(calls.remove).toHaveBeenCalledWith('pol-1');
    expect(wrapper.find('[data-part="sla-policy-delete-dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the dialog open and says why when the API refuses the deletion', async () => {
    const { wrapper } = make({ outcome: { ok: false, code: 'DEFAULT_SLA_POLICY_NOT_DELETABLE' } });
    await byLabel(wrapper, text(copy.removeOf, { name: 'Premium' })).trigger('click');
    await submitDialog(wrapper);
    expect(wrapper.find('[data-part="sla-policy-delete-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.DEFAULT_SLA_POLICY_NOT_DELETABLE);
    wrapper.unmount();
  });

  it('says next to the list why the default could not be changed', async () => {
    const { wrapper } = make({ outcome: { ok: false, code: 'SLA_POLICY_NOT_FOUND' } });
    await byLabel(wrapper, text(copy.makeDefaultOf, { name: 'Premium' })).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="sla-policies-error"]').text()).toBe(es.errors.SLA_POLICY_NOT_FOUND);
    wrapper.unmount();
  });

  it('shows a member who does not administer the product the policies to read, with nothing to change', () => {
    const { wrapper } = make({ readOnly: true });
    expect(wrapper.findAll('[data-part="sla-policy"] h3').map((heading) => heading.text())).toEqual(['Estándar', 'Premium']);
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.find('input, select').exists()).toBe(false);
    wrapper.unmount();
  });

  // R3: an action whose call rejects (the network failed, or an error the action did not map) is said in words, never left unhandled.
  it.each([
    ['the network failed', new TypeError('Failed to fetch'), 'UNKNOWN'],
    ['an error with a code the action did not map', Object.assign(new Error('gone'), { data: { data: { code: 'SLA_POLICY_NOT_FOUND' } } }), 'SLA_POLICY_NOT_FOUND'],
  ])('says next to the list why the default could not be changed when %s', async (_label, failure, code) => {
    const { wrapper, calls } = make();
    calls.setDefault.mockImplementation(() => Promise.reject(failure));
    await byLabel(wrapper, text(copy.makeDefaultOf, { name: 'Premium' })).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="sla-policies-error"]').text()).toBe(es.errors[code as 'UNKNOWN']);
    expect(row(wrapper, 'pol-1').get('button').attributes('aria-busy')).not.toBe('true');
    wrapper.unmount();
  });

  it.each([
    ['the network failed', new TypeError('Failed to fetch'), 'UNKNOWN'],
    ['an error with a code the action did not map', Object.assign(new Error('refused'), { data: { data: { code: 'DEFAULT_SLA_POLICY_NOT_DELETABLE' } } }), 'DEFAULT_SLA_POLICY_NOT_DELETABLE'],
  ])('keeps the delete dialog open and says why when %s', async (_label, failure, code) => {
    const { wrapper, calls } = make();
    calls.remove.mockImplementation(() => Promise.reject(failure));
    await byLabel(wrapper, text(copy.removeOf, { name: 'Premium' })).trigger('click');
    await submitDialog(wrapper);
    expect(wrapper.find('[data-part="sla-policy-delete-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors[code as 'UNKNOWN']);
    wrapper.unmount();
  });
});
