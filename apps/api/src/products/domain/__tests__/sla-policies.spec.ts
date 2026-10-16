import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../product.js';
import { DefaultSlaPolicyNotDeletableError, InvalidSlaPolicyNameError, InvalidSlaSettingsError, SlaCompanyNotFoundError, SlaPolicyLimitReachedError, SlaPolicyNameTakenError, SlaPolicyNotFoundError } from '../product.errors.js';
import { DEFAULT_CUSTOMER_SLA_TARGETS, DEFAULT_LEVEL_SLA_TARGETS } from '../product-sla.js';
import { DEFAULT_SLA_POLICY_NAME, MAX_SLA_POLICIES } from '../sla-policy.js';
import type { SlaPolicyTargets } from '../sla-policy.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const COMPANY = '00000000-0000-7000-8000-0000000000c1';
const GHOST = '00000000-0000-7000-8000-0000000000ee';

const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};
const DEFAULTS: SlaPolicyTargets = { customerTargets: DEFAULT_CUSTOMER_SLA_TARGETS, defaultLevelTargets: DEFAULT_LEVEL_SLA_TARGETS, levelTargets: [] };
const PREMIUM: SlaPolicyTargets = { ...DEFAULTS, customerTargets: { ...DEFAULT_CUSTOMER_SLA_TARGETS, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } } };
const events = (p: Product) => p.peekEvents().map((e) => [e.type, e.payload]);

describe('the SLA policies of a product (ADR-0060)', () => {
  describe('at creation and for a product stored before them (§8.1)', () => {
    it('has one default policy «Estándar» with the product targets, whose id is the product id', () => {
      const p = product();
      expect(p.slaPolicies).toEqual({ defaultPolicyId: p.id, policies: [{ id: p.id, name: DEFAULT_SLA_POLICY_NAME, ...DEFAULTS }] });
    });

    it('reads the targets of a product stored before ADR-0060 as its «Estándar» policy, marked default', () => {
      const created = product();
      const sla = { ...created.sla, customerTargets: PREMIUM.customerTargets };
      const legacy = Product.fromSnapshot({ ...created.toSnapshot(), sla, slaPolicies: null });
      expect(legacy.slaPolicies).toEqual({ defaultPolicyId: legacy.id, policies: [{ id: legacy.id, name: 'Estándar', ...PREMIUM }] });
      expect(legacy.sla.customerTargets).toEqual(PREMIUM.customerTargets);
    });
  });

  describe('createSlaPolicy', () => {
    it('adds a named policy with its targets, not default, recording its id only', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: '  Premium ', targets: PREMIUM }, ctx));
      expect(p.slaPolicies.policies.at(-1)).toEqual({ id, name: 'Premium', ...PREMIUM });
      expect(p.slaPolicies.defaultPolicyId).toBe(p.id);
      expect(events(p)).toEqual([['products.sla-policy-created', { productId: p.id, policyId: id }]]);
    });

    it.each([
      ['an empty name', '   '],
      ['a name longer than 60 characters', 'x'.repeat(61)],
    ])('refuses %s', (_, name) => {
      const p = product();
      expect(expectErr(p.createSlaPolicy({ name, targets: PREMIUM }, ctx), InvalidSlaPolicyNameError).code).toBe('INVALID_SLA_POLICY_NAME');
      expect(p.peekEvents()).toEqual([]);
    });

    it('takes a name of exactly 60 characters', () => {
      expectOk(product().createSlaPolicy({ name: 'é'.repeat(60), targets: PREMIUM }, ctx));
    });

    it('refuses a name another policy of the product has, whatever its letter case', () => {
      const p = product();
      expectErr(p.createSlaPolicy({ name: 'ESTÁNDAR', targets: PREMIUM }, ctx), SlaPolicyNameTakenError);
    });

    it('refuses targets the SLA cannot keep, naming the field', () => {
      const bad = { ...PREMIUM, levelTargets: [{ level: 1, targets: DEFAULT_LEVEL_SLA_TARGETS }] };
      expect(expectErr(product().createSlaPolicy({ name: 'Premium', targets: bad }, ctx), InvalidSlaSettingsError)).toMatchObject({ field: 'levelTargets', reason: 'INVALID_LEVEL' });
    });

    it(`keeps at most ${MAX_SLA_POLICIES} policies per product`, () => {
      const p = product();
      for (let i = 2; i <= MAX_SLA_POLICIES; i += 1) expectOk(p.createSlaPolicy({ name: `Policy ${i}`, targets: PREMIUM }, ctx));
      expect(p.slaPolicies.policies).toHaveLength(MAX_SLA_POLICIES);
      expectErr(p.createSlaPolicy({ name: 'One too many', targets: PREMIUM }, ctx), SlaPolicyLimitReachedError);
    });
  });

  describe('updateSlaPolicy', () => {
    it('renames a policy and replaces its targets; idempotent', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: DEFAULTS }, ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.updateSlaPolicy(id, { name: 'Gold', targets: PREMIUM }, ctx));
      expect(p.slaPolicies.policies.find((policy) => policy.id === id)).toEqual({ id, name: 'Gold', ...PREMIUM });
      expect(events(p)).toEqual([['products.sla-policy-updated', { productId: p.id, policyId: id }]]);
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.updateSlaPolicy(id.toUpperCase(), { name: 'Gold', targets: PREMIUM }, ctx));
      expect(p.peekEvents()).toEqual([]);
    });

    it('lets a policy keep its own name in another letter case, but not take another policy\'s', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: DEFAULTS }, ctx));
      expectOk(p.updateSlaPolicy(id, { name: 'PREMIUM', targets: DEFAULTS }, ctx));
      expectErr(p.updateSlaPolicy(id, { name: 'estándar', targets: DEFAULTS }, ctx), SlaPolicyNameTakenError);
    });

    it('changes what the SLA of the product reads when the policy is the default one', () => {
      const p = product();
      expectOk(p.updateSlaPolicy(p.id, { name: 'Estándar', targets: PREMIUM }, ctx));
      expect(p.sla.customerTargets).toEqual(PREMIUM.customerTargets);
    });

    it('answers SlaPolicyNotFoundError for a policy the product does not have', () => {
      expectErr(product().updateSlaPolicy(GHOST, { name: 'Gold', targets: PREMIUM }, ctx), SlaPolicyNotFoundError);
    });
  });

  describe('setDefaultSlaPolicy', () => {
    it('marks another policy as the default; the SLA of the product reads its targets; idempotent', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: PREMIUM }, ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.setDefaultSlaPolicy(id, ctx));
      expect(p.slaPolicies.defaultPolicyId).toBe(id);
      expect(p.sla.customerTargets).toEqual(PREMIUM.customerTargets);
      expect(events(p)).toEqual([['products.default-sla-policy-changed', { productId: p.id, policyId: id, previousPolicyId: p.id }]]);
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.setDefaultSlaPolicy(id, ctx));
      expect(p.peekEvents()).toEqual([]);
    });

    it('answers SlaPolicyNotFoundError for a policy the product does not have', () => {
      expectErr(product().setDefaultSlaPolicy(GHOST, ctx), SlaPolicyNotFoundError);
    });
  });

  describe('deleteSlaPolicy', () => {
    it('removes a policy that is not the default, recording the default its companies fall back to', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: PREMIUM }, ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.deleteSlaPolicy(id, ctx));
      expect(p.slaPolicies.policies.map((policy) => policy.id)).toEqual([p.id]);
      expect(events(p)).toEqual([['products.sla-policy-deleted', { productId: p.id, policyId: id, defaultPolicyId: p.id }]]);
    });

    it('never deletes the default policy (§8.3): another one has to be marked default first', () => {
      const p = product();
      expectErr(p.deleteSlaPolicy(p.id, ctx), DefaultSlaPolicyNotDeletableError);
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: PREMIUM }, ctx));
      expectOk(p.setDefaultSlaPolicy(id, ctx));
      expectOk(p.deleteSlaPolicy(p.id, ctx));
      expect(p.slaPolicies).toEqual({ defaultPolicyId: id, policies: [{ id, name: 'Premium', ...PREMIUM }] });
    });

    it('answers SlaPolicyNotFoundError for a policy the product does not have', () => {
      expectErr(product().deleteSlaPolicy(GHOST, ctx), SlaPolicyNotFoundError);
    });
  });

  describe('assignCompanySlaPolicy and effectiveSlaPolicy (§3, §8.2)', () => {
    it('records the assignment of a company with ids only, and the clearing of it', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: PREMIUM }, ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.assignCompanySlaPolicy(COMPANY, id.toUpperCase(), ctx));
      expectOk(p.assignCompanySlaPolicy(COMPANY, null, ctx));
      expect(events(p)).toEqual([
        ['products.company-sla-policy-assigned', { productId: p.id, companyId: COMPANY, policyId: id }],
        ['products.company-sla-policy-assigned', { productId: p.id, companyId: COMPANY, policyId: null }],
      ]);
    });

    it('records the canonical id of a company typed in another letter case', () => {
      const p = product();
      expectOk(p.assignCompanySlaPolicy(COMPANY.toUpperCase(), null, ctx));
      expect(events(p)).toEqual([['products.company-sla-policy-assigned', { productId: p.id, companyId: COMPANY, policyId: null }]]);
    });

    it.each(['acme', '', '00000000-0000-7000-8000-00000000000'])('refuses a company id that is not one (%j), recording nothing', (companyId) => {
      const p = product();
      expect(expectErr(p.assignCompanySlaPolicy(companyId, p.id, ctx), SlaCompanyNotFoundError).code).toBe('COMPANY_NOT_FOUND');
      expect(p.peekEvents()).toEqual([]);
    });

    it('refuses a policy the product does not have', () => {
      const p = product();
      expectErr(p.assignCompanySlaPolicy(COMPANY, GHOST, ctx), SlaPolicyNotFoundError);
      expect(p.peekEvents()).toEqual([]);
    });

    it('resolves an assigned policy, and the default for none or for a policy deleted since', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: PREMIUM }, ctx));
      expect(p.effectiveSlaPolicy(id).name).toBe('Premium');
      expect(p.effectiveSlaPolicy(null).id).toBe(p.id);
      expectOk(p.deleteSlaPolicy(id, ctx));
      expect(p.effectiveSlaPolicy(id).id).toBe(p.id);
    });
  });

  describe('the SLA of the product (GET/PUT /sla) after ADR-0060', () => {
    it('writes the targets of a replaced SLA into the default policy', () => {
      const p = product();
      const premium = expectOk(p.createSlaPolicy({ name: 'Premium', targets: DEFAULTS }, ctx));
      expectOk(p.configureSla({ ...p.sla, customerTargets: PREMIUM.customerTargets }, ctx));
      expect(p.slaPolicies.policies.map((policy) => [policy.id, policy.customerTargets])).toEqual([[p.id, PREMIUM.customerTargets], [premium, DEFAULTS.customerTargets]]);
    });

    it('records nothing when the SLA it is sent is the one it reads, after the default policy was edited', () => {
      const p = product();
      expectOk(p.updateSlaPolicy(p.id, { name: 'Estándar', targets: PREMIUM }, ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.configureSla(p.sla, ctx));
      expect(p.peekEvents()).toEqual([]);
    });

    it('takes the settings stored before a default policy edit as a real change: the old targets come back to the default policy', () => {
      const p = product();
      const before = p.sla;
      expectOk(p.updateSlaPolicy(p.id, { name: 'Estándar', targets: PREMIUM }, ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.configureSla(before, ctx));
      expect(events(p)).toEqual([['products.sla-configured', { productId: p.id }]]);
      expect(p.slaPolicies.policies[0]?.customerTargets).toEqual(DEFAULTS.customerTargets);
      expect(p.sla.customerTargets).toEqual(DEFAULTS.customerTargets);
    });

    it('keeps the policies through a snapshot', () => {
      const p = product();
      const id = expectOk(p.createSlaPolicy({ name: 'Premium', targets: PREMIUM }, ctx));
      expectOk(p.setDefaultSlaPolicy(id, ctx));
      const back = Product.fromSnapshot(p.toSnapshot());
      expect(back.slaPolicies).toEqual(p.slaPolicies);
      expect(back.toSnapshot().sla?.customerTargets).toEqual(PREMIUM.customerTargets);
    });
  });
});
