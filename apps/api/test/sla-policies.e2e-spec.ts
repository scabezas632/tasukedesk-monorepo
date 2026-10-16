import { companySlaAssignmentListSchema, companySlaPoliciesSchema, slaPolicyListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const customerTargets = {
  URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
  HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
  NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
  LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
};
const levelTargets = {
  URGENT: { takeMinutes: 30, resolveMinutes: 240 },
  HIGH: { takeMinutes: 120, resolveMinutes: 540 },
  NORMAL: { takeMinutes: 240, resolveMinutes: 1080 },
  LOW: { takeMinutes: 540, resolveMinutes: 2160 },
};
const DEFAULTS = { customerTargets, defaultLevelTargets: levelTargets, levelTargets: [] };
const PREMIUM = { customerTargets: { ...customerTargets, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } }, defaultLevelTargets: levelTargets, levelTargets: [{ level: 3, targets: levelTargets }] };

/** The SLA policies of a product through the real app (ADR-0060): set by its PRODUCT_ADMIN, read by its members, audited with ids only. */
describe('products through the app: /v1/products/:productId/sla/policies and company assignments', () => {
  const world = configurationWorld();
  const { w } = world;
  const policies = (who: Headers, productId = w.productA) => w.as(w.http.get(`/v1/products/${productId}/sla/policies`), who);
  const create = (who: Headers, body: object, productId = w.productA) => w.as(w.http.post(`/v1/products/${productId}/sla/policies`), who).send(body);
  const update = (who: Headers, policyId: string, body: object) => w.as(w.http.put(`/v1/products/${w.productA}/sla/policies/${policyId}`), who).send(body);
  const remove = (who: Headers, policyId: string) => w.as(w.http.delete(`/v1/products/${w.productA}/sla/policies/${policyId}`), who);
  const setDefault = (who: Headers, policyId: string) => w.as(w.http.put(`/v1/products/${w.productA}/sla/default-policy`), who).send({ policyId });
  const assign = (who: Headers, companyId: string, policyId: string | null) => w.as(w.http.put(`/v1/products/${w.productA}/sla/companies/${companyId}`), who).send({ policyId });
  const assignments = (who: Headers, query = '') => w.as(w.http.get(`/v1/products/${w.productA}/sla/companies${query}`), who);
  const ofCompany = (who: Headers, companyId: string) => w.as(w.http.get(`/v1/companies/${companyId}/sla-policies`), who);
  const company = async (name: string): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;

  it('is born with «Estándar» as the default policy (§8.1), with the targets the SLA of the product reads', async () => {
    const list = slaPolicyListSchema.parse((await policies(w.agent(w.ada)).expect(200)).body);
    expect(list).toEqual({ defaultPolicyId: list.items[0]?.id, items: [{ id: list.defaultPolicyId, name: 'Estándar', isDefault: true, ...DEFAULTS }] });
  });

  it('lets the PRODUCT_ADMIN create, edit, mark default and delete policies, audited with ids only; the SLA of the product reads the default', async () => {
    const admin = await world.productAdminOf(w.productA);
    const standard = slaPolicyListSchema.parse((await policies(admin).expect(200)).body).defaultPolicyId;
    const premium = ((await create(admin, { name: 'Premium', ...DEFAULTS }).expect(201)).body as { id: string }).id;
    await update(admin, premium, { name: 'Gold', ...PREMIUM }).expect(204);
    await setDefault(admin, premium).expect(204);
    expect((await w.as(w.http.get(`/v1/products/${w.productA}/sla`), admin).expect(200)).body).toMatchObject({ customerTargets: PREMIUM.customerTargets, levelTargets: PREMIUM.levelTargets });
    await remove(admin, standard).expect(204);
    expect(slaPolicyListSchema.parse((await policies(w.agent(w.sam)).expect(200)).body)).toEqual({ defaultPolicyId: premium, items: [{ id: premium, name: 'Gold', isDefault: true, ...PREMIUM }] });

    await w.dispatcher.drain();
    const audited = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType.includes('sla-policy'));
    expect(audited.map((e) => [e.eventType, e.facts])).toEqual([
      ['products.sla-policy-created', { productId: w.productA, policyId: premium }],
      ['products.sla-policy-updated', { productId: w.productA, policyId: premium }],
      ['products.default-sla-policy-changed', { productId: w.productA, policyId: premium, previousPolicyId: standard }],
      ['products.sla-policy-deleted', { productId: w.productA, policyId: standard, defaultPolicyId: premium }],
    ]);
    expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain('Gold');
  });

  it('keeps the old PUT /sla working: it replaces the calendar, the switch and the default policy targets, never another policy', async () => {
    const admin = await world.productAdminOf(w.productA);
    const premium = ((await create(admin, { name: 'Premium', ...PREMIUM }).expect(201)).body as { id: string }).id;
    const sla = (await w.as(w.http.get(`/v1/products/${w.productA}/sla`), admin).expect(200)).body as Record<string, unknown>;
    await w.as(w.http.put(`/v1/products/${w.productA}/sla`), admin).send({ ...sla, pauseOnHold: true, customerTargets: { ...customerTargets, LOW: { firstResponseMinutes: 2000, resolutionMinutes: 3000 } } }).expect(204);
    const items = slaPolicyListSchema.parse((await policies(admin).expect(200)).body).items;
    expect(items.map((p) => [p.name, p.customerTargets.LOW.firstResponseMinutes])).toEqual([['Estándar', 2000], ['Premium', 1080]]);
    expect(items.find((p) => p.id === premium)?.customerTargets).toEqual(PREMIUM.customerTargets);
  });

  it('assigns companies to policies and lists them; the page of a company shows its policy in each product of the caller', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [acme, globex] = [await company('Acme'), await company('Globex')];
    const premium = ((await create(admin, { name: 'Premium', ...PREMIUM }).expect(201)).body as { id: string }).id;
    await assign(admin, acme, premium).expect(204);
    await assign(admin, globex, premium).expect(204);
    await assign(admin, globex, null).expect(204);

    expect(companySlaAssignmentListSchema.parse((await assignments(w.agent(w.ada)).expect(200)).body)).toEqual({
      items: [{ companyId: acme, companyName: 'Acme', policyId: premium, policyName: 'Premium' }],
      nextCursor: null,
    });
    expect(companySlaPoliciesSchema.parse((await ofCompany(w.agent(w.ada), acme).expect(200)).body)).toEqual({
      items: [{ productId: w.productA, productName: 'Product AAA', policyId: premium, policyName: 'Premium', assigned: true }],
    });
    expect((await ofCompany(w.agent(w.bob), acme).expect(200)).body).toEqual({ items: [{ productId: w.productB, productName: 'Product BBB', policyId: w.productB, policyName: 'Estándar', assigned: false }] });

    // §8.2: deleting the policy gives its companies the default one.
    await remove(admin, premium).expect(204);
    expect((await assignments(admin).expect(200)).body).toEqual({ items: [], nextCursor: null });
    expect((await ofCompany(admin, acme).expect(200)).body).toMatchObject({ items: [{ policyName: 'Estándar', assigned: false }] });

    await w.dispatcher.drain();
    const audited = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.company-sla-policy-assigned');
    expect(audited.map((e) => e.facts)).toEqual([
      { productId: w.productA, companyId: acme, policyId: premium },
      { productId: w.productA, companyId: globex, policyId: premium },
      { productId: w.productA, companyId: globex, policyId: null },
    ]);
    expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain('Acme');
  });

  it('is the PRODUCT_ADMIN\'s to change: everybody else gets a 403 and nothing changes', async () => {
    const acme = await company('Acme');
    const standard = slaPolicyListSchema.parse((await policies(w.agent(w.ada)).expect(200)).body).defaultPolicyId;
    for (const who of await world.notAdminsOfA()) {
      expect(w.problem(await create(who, { name: 'Premium', ...DEFAULTS }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await update(who, standard, { name: 'Gold', ...DEFAULTS }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await setDefault(who, standard).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await remove(who, standard).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await assign(who, acme, standard).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    expect(await w.connection.collection('company_sla_policies').countDocuments()).toBe(0);
    expect(slaPolicyListSchema.parse((await policies(w.agent(w.ada)).expect(200)).body).items.map((p) => p.name)).toEqual(['Estándar']);
  });

  it('is read by the members of the product only', async () => {
    for (const who of (await world.notMembersOfA()).slice(0, 3)) {
      expect(w.problem(await policies(who).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await assignments(who).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
  });

  it.each([
    ['a name another policy has', { name: 'ESTÁNDAR', ...DEFAULTS }, 409, 'SLA_POLICY_NAME_TAKEN'],
    ['a blank name', { name: '   ', ...DEFAULTS }, 422, 'INVALID_SLA_POLICY_NAME'],
    ['one level twice', { name: 'Premium', ...DEFAULTS, levelTargets: [{ level: 2, targets: levelTargets }, { level: 2, targets: levelTargets }] }, 422, 'INVALID_SLA_SETTINGS'],
    ['a key the policy does not have', { name: 'Premium', ...DEFAULTS, isDefault: true }, 422, 'VALIDATION_FAILED'],
  ])('refuses %s', async (_, body, status, code) => {
    expect(w.problem(await create(await world.productAdminOf(w.productA), body).expect(status)).code).toBe(code);
  });

  it('answers the rules of the set and unknown ids as problems', async () => {
    const admin = await world.productAdminOf(w.productA);
    const standard = slaPolicyListSchema.parse((await policies(admin).expect(200)).body).defaultPolicyId;
    const ghost = '019a0000-0000-7000-8000-00000000dead';
    expect(w.problem(await remove(admin, standard).expect(409)).code).toBe('DEFAULT_SLA_POLICY_NOT_DELETABLE');
    expect(w.problem(await remove(admin, ghost).expect(404)).code).toBe('SLA_POLICY_NOT_FOUND');
    expect(w.problem(await setDefault(admin, 'nope').expect(404)).code).toBe('SLA_POLICY_NOT_FOUND');
    expect(w.problem(await assign(admin, ghost, standard).expect(404)).code).toBe('COMPANY_NOT_FOUND');
    expect(w.problem(await assign(admin, await company('Acme'), ghost).expect(404)).code).toBe('SLA_POLICY_NOT_FOUND');
    expect(w.problem(await ofCompany(admin, ghost).expect(404)).code).toBe('COMPANY_NOT_FOUND');
    for (let i = 2; i <= 20; i += 1) await create(admin, { name: `Policy ${i}`, ...DEFAULTS }).expect(201);
    expect(w.problem(await create(admin, { name: 'One too many', ...DEFAULTS }).expect(409)).code).toBe('SLA_POLICY_LIMIT_REACHED');
    expect(w.problem(await assignments(admin, '?limit=0').expect(422)).code).toBe('VALIDATION_FAILED');
  });
});
