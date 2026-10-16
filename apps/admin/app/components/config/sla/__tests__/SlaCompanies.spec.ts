// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { SlaPolicy } from '@tasuke/sdk';
import es from '../../../../../i18n/locales/es.json';
import type { PolicyOutcome } from '../../../../utils/sla-policies';
import SlaCompanies from '../SlaCompanies.vue';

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
const POLICIES: SlaPolicy[] = [
  { id: 'pol-0', name: 'Estándar', isDefault: true, ...TARGETS },
  { id: 'pol-1', name: 'Premium', isDefault: false, ...TARGETS },
];
const COMPANIES = [
  { id: 'c1', name: 'Initech', domains: ['initech.test'] },
  { id: 'c2', name: 'Acme', domains: [] },
];
const ASSIGNMENTS = [{ companyId: 'c1', companyName: 'Initech', policyId: 'pol-1', policyName: 'Premium' }];
const text = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const copy = es.config.sla.companies;

function make(options: { readOnly?: boolean; companies?: typeof COMPANIES; outcome?: PolicyOutcome } = {}) {
  const assign = vi.fn<(companyId: string, policyId: string | null) => Promise<PolicyOutcome>>(() => Promise.resolve(options.outcome ?? { ok: true }));
  const wrapper = mount(SlaCompanies, {
    props: { companies: options.companies ?? COMPANIES, assignments: ASSIGNMENTS, policies: POLICIES, defaultPolicyId: 'pol-0', readOnly: options.readOnly ?? false, assign },
    attachTo: document.body,
  });
  return { wrapper, assign };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('[data-part="sla-company"]').find((item) => item.text().includes(name))!;
const select = (wrapper: W, name: string) => row(wrapper, name).get('select');

describe('the policy of each company in the product (ADR-0060 §3)', () => {
  it('lists the companies of the registry by name, each with its policy chosen or the default one', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('[data-part="sla-company-name"]').map((name) => name.text())).toEqual(['Acme', 'Initech']);
    expect((select(wrapper, 'Initech').element as HTMLSelectElement).value).toBe('pol-1');
    expect((select(wrapper, 'Acme').element as HTMLSelectElement).value).toBe('');
    expect(select(wrapper, 'Acme').findAll('option').map((option) => option.text())).toEqual([text(copy.default, { name: 'Estándar' }), 'Estándar', 'Premium']);
    expect(wrapper.get(`label[for="${select(wrapper, 'Acme').attributes('id') ?? ''}"]`).text()).toBe(text(copy.policyOf, { company: 'Acme' }));
    wrapper.unmount();
  });

  it('assigns a policy to a company, and clears it back to the default one', async () => {
    const { wrapper, assign } = make();
    await select(wrapper, 'Acme').setValue('pol-1');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('c2', 'pol-1');
    await select(wrapper, 'Initech').setValue('');
    await flushPromises();
    expect(assign).toHaveBeenCalledWith('c1', null);
    wrapper.unmount();
  });

  it('says on the row why an assignment was refused, and shows the policy the company still has', async () => {
    const { wrapper } = make({ outcome: { ok: false, code: 'COMPANY_NOT_FOUND' } });
    await select(wrapper, 'Acme').setValue('pol-1');
    await flushPromises();
    expect(row(wrapper, 'Acme').get('[data-part="sla-company-error"]').text()).toBe(es.errors.COMPANY_NOT_FOUND);
    expect((select(wrapper, 'Acme').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('finds a company by part of its name, ignoring case and accents, and says when none matches', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="sla-company-search"] input').setValue('ACM');
    expect(wrapper.findAll('[data-part="sla-company-name"]').map((name) => name.text())).toEqual(['Acme']);
    await wrapper.get('[data-part="sla-company-search"] input').setValue('zzz');
    expect(wrapper.find('[data-part="sla-company-list"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(copy.noMatch.title);
    wrapper.unmount();
  });

  it('shows the companies 25 at a time, and the rest on request', async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ id: `c${String(index)}`, name: `Company ${String(index).padStart(2, '0')}`, domains: [] }));
    const { wrapper } = make({ companies: many });
    expect(wrapper.findAll('[data-part="sla-company"]')).toHaveLength(25);
    expect(wrapper.get('[data-part="sla-company-shown"]').text()).toBe(text(copy.shown, { shown: 25, total: 30 }));
    await wrapper.get('[data-part="sla-company-more"]').trigger('click');
    expect(wrapper.findAll('[data-part="sla-company"]')).toHaveLength(30);
    expect(wrapper.find('[data-part="sla-company-more"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says when the registry has no company', () => {
    const { wrapper } = make({ companies: [] });
    expect(wrapper.text()).toContain(copy.empty.title);
    wrapper.unmount();
  });

  it('shows a member who does not administer the product the policy of each company, with nothing to change', () => {
    const { wrapper } = make({ readOnly: true });
    expect(wrapper.find('select').exists()).toBe(false);
    expect(row(wrapper, 'Initech').get('[data-part="sla-company-policy"]').text()).toBe('Premium');
    expect(row(wrapper, 'Acme').get('[data-part="sla-company-policy"]').text()).toBe(text(copy.default, { name: 'Estándar' }));
    wrapper.unmount();
  });

  // R3: a second pick while the first assignment is on its way is never shown as if it were saved.
  it('locks the select of a company while its assignment is on its way, so a second pick cannot be shown unsent', async () => {
    let finish: (outcome: PolicyOutcome) => void = () => undefined;
    const { wrapper, assign } = make();
    assign.mockImplementation(() => new Promise<PolicyOutcome>((resolve) => (finish = resolve)));
    await select(wrapper, 'Acme').setValue('pol-1');
    expect(select(wrapper, 'Acme').attributes('disabled')).toBeDefined();
    await select(wrapper, 'Acme').setValue('pol-0');
    expect(assign).toHaveBeenCalledTimes(1);
    finish({ ok: false, code: 'COMPANY_NOT_FOUND' });
    await flushPromises();
    expect(select(wrapper, 'Acme').attributes('disabled')).toBeUndefined();
    expect((select(wrapper, 'Acme').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });

  it('keeps the select of other companies free while one assignment is on its way', async () => {
    const { wrapper, assign } = make();
    assign.mockImplementation(() => new Promise<PolicyOutcome>(() => undefined));
    await select(wrapper, 'Acme').setValue('pol-1');
    expect(select(wrapper, 'Initech').attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('explains that choosing the current default policy pins it, while the default option follows the default', () => {
    const { wrapper } = make();
    expect(wrapper.get('[data-part="sla-company-default-help"]').text()).toBe(text(copy.defaultHelp, { name: 'Estándar' }));
    wrapper.unmount();
  });
});
