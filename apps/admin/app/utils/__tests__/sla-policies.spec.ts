import { describe, expect, it, vi } from 'vitest';
import type { SlaPolicy } from '@tasuke/sdk';
import {
  MAX_POLICIES,
  assignPolicy,
  canAddPolicy,
  companyPolicyRows,
  createPolicy,
  newPolicyForm,
  policyForm,
  policyRefusal,
  policyRequest,
  removePolicy,
  setDefaultPolicy,
  updatePolicy,
} from '../sla-policies';

const refusal = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { statusCode: 409, data: { data: { code, ...extra } } });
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

describe('the form of an SLA policy (ADR-0060)', () => {
  it('turns a policy into its name and targets, and back into the request that replaces it', () => {
    const form = policyForm(policy('pol-1', 'Premium'));
    expect(form.name).toBe('Premium');
    expect(policyRequest(form)).toEqual({ ok: true, request: { name: 'Premium', ...TARGETS } });
  });

  it('starts a new policy with no name and the targets of the default one, copied', () => {
    const defaults = policy('pol-0', 'Estándar', true);
    const form = newPolicyForm(defaults);
    expect(form.name).toBe('');
    form.customerTargets.URGENT.firstResponse.hours = '9';
    expect(defaults.customerTargets.URGENT.firstResponseMinutes).toBe(60);
  });

  it('sends the name trimmed', () => {
    const form = { ...policyForm(policy('pol-1', 'x')), name: '  Premium  ' };
    expect(policyRequest(form)).toMatchObject({ ok: true, request: { name: 'Premium' } });
  });

  it.each([
    ['empty', '   ', 'config.sla.policies.nameRequired'],
    ['longer than 60 characters', 'P'.repeat(61), 'config.sla.policies.nameTooLong'],
  ])('asks again for a name that is %s, with the targets checked too', (_label, name, key) => {
    const form = { ...policyForm(policy('pol-1', 'x')), name };
    form.customerTargets.LOW.resolution = { hours: 'x', minutes: '' };
    expect(policyRequest(form)).toEqual({ ok: false, errors: { name: key, 'customerTargets.LOW.resolution': 'config.sla.durationInvalid' } });
  });

  it('counts a name in characters, so 60 accented letters are a name', () => {
    const form = { ...policyForm(policy('pol-1', 'x')), name: 'é'.repeat(60) };
    expect(policyRequest(form).ok).toBe(true);
  });
});

describe('a refusal of a policy', () => {
  it.each([
    ['INVALID_SLA_POLICY_NAME', 'name'],
    ['SLA_POLICY_NAME_TAKEN', 'name'],
  ])('says %s on the name', (code, section) => {
    expect(policyRefusal(refusal(code))).toEqual({ code, section });
  });

  it('says invalid targets on the section the API names', () => {
    expect(policyRefusal(refusal('INVALID_SLA_SETTINGS', { detail: 'Invalid SLA settings: levelTargets (DUPLICATE_LEVEL)' }))).toEqual({ code: 'INVALID_SLA_SETTINGS', section: 'levelTargets', problem: 'DUPLICATE_LEVEL' });
  });

  it.each(['SLA_POLICY_LIMIT_REACHED', 'DEFAULT_SLA_POLICY_NOT_DELETABLE', 'SLA_POLICY_NOT_FOUND'])('says %s by its code only', (code) => {
    expect(policyRefusal(refusal(code))).toEqual({ code });
  });
});

describe('the limit of policies', () => {
  it('lets a product add policies up to 20, and no more', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => policy(`pol-${String(index)}`, `P${String(index)}`));
    expect(MAX_POLICIES).toBe(20);
    expect(canAddPolicy(many(19))).toBe(true);
    expect(canAddPolicy(many(20))).toBe(false);
  });
});

describe('the policy calls through the BFF', () => {
  const PRODUCT = 'p 1';
  const request = { name: 'Premium', ...TARGETS };

  it('creates a policy and answers its id', async () => {
    const api = vi.fn(() => Promise.resolve({ id: 'pol-9' }));
    expect(await createPolicy(api, PRODUCT, request)).toEqual({ ok: true, id: 'pol-9' });
    expect(api).toHaveBeenCalledWith('/api/products/p%201/sla/policies', { method: 'POST', body: request });
  });

  it('replaces a policy, deletes one, marks the default and assigns a company', async () => {
    const api = vi.fn(() => Promise.resolve(undefined));
    expect(await updatePolicy(api, PRODUCT, 'pol/1', request)).toEqual({ ok: true });
    expect(await removePolicy(api, PRODUCT, 'pol/1')).toEqual({ ok: true });
    expect(await setDefaultPolicy(api, PRODUCT, 'pol/1')).toEqual({ ok: true });
    expect(await assignPolicy(api, PRODUCT, 'co/1', null)).toEqual({ ok: true });
    expect(api.mock.calls).toEqual([
      ['/api/products/p%201/sla/policies/pol%2F1', { method: 'PUT', body: request }],
      ['/api/products/p%201/sla/policies/pol%2F1', { method: 'DELETE' }],
      ['/api/products/p%201/sla/default-policy', { method: 'PUT', body: { policyId: 'pol/1' } }],
      ['/api/products/p%201/sla/companies/co%2F1', { method: 'PUT', body: { policyId: null } }],
    ]);
  });

  it('answers a refusal with its code and section, never throwing', async () => {
    const api = vi.fn(() => Promise.reject(refusal('SLA_POLICY_NAME_TAKEN')));
    expect(await createPolicy(api, PRODUCT, request)).toEqual({ ok: false, code: 'SLA_POLICY_NAME_TAKEN', section: 'name' });
    expect(await removePolicy(api, PRODUCT, 'pol-1')).toEqual({ ok: false, code: 'SLA_POLICY_NAME_TAKEN', section: 'name' });
  });
});

describe('the companies of the «Empresas» tab', () => {
  const companies = [
    { id: 'c1', name: 'Zeta', domains: ['zeta.test'] },
    { id: 'c2', name: 'Álamo', domains: [] },
    { id: 'c3', name: 'Beta', domains: [] },
  ];
  const assignments = [{ companyId: 'c3', companyName: 'Beta', policyId: 'pol-1', policyName: 'Premium' }];

  it('lists every company of the registry by name, with its assigned policy or none (the default applies)', () => {
    expect(companyPolicyRows(companies, assignments, '')).toEqual([
      { id: 'c2', name: 'Álamo', policyId: null },
      { id: 'c3', name: 'Beta', policyId: 'pol-1' },
      { id: 'c1', name: 'Zeta', policyId: null },
    ]);
  });

  it('keeps only the companies whose name has what was typed, ignoring case and accents', () => {
    expect(companyPolicyRows(companies, assignments, 'ALAMO').map((row) => row.id)).toEqual(['c2']);
  });
});
