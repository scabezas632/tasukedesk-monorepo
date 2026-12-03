import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../../domain/product.js';
import { DEFAULT_CUSTOMER_SLA_TARGETS, DEFAULT_LEVEL_SLA_TARGETS } from '../../domain/product-sla.js';
import { levelTargetsOf } from '../../application/ports/product-sla.reader.js';
import { ProductsSlaReader } from '../product-sla.directory.js';
import { InMemoryCompanySlaAssignments } from '../../../../test/in-memory/in-memory-company-sla-assignments.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('ProductsSlaReader: the effective SLA of a product, for the clocks of ticketing and escalations (ADR-0058)', () => {
  let products: InMemoryProductRepository;
  let reader: ProductsSlaReader;
  let assignments: InMemoryCompanySlaAssignments;
  beforeEach(() => {
    products = new InMemoryProductRepository();
    assignments = new InMemoryCompanySlaAssignments();
    reader = new ProductsSlaReader(products, assignments);
  });

  describe('slaFor: the SLA a clock starts with for a company (ADR-0060 §3, §4)', () => {
    const ACME = '00000000-0000-7000-8000-0000000000c1';
    const PREMIUM = { ...DEFAULT_CUSTOMER_SLA_TARGETS, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } };
    const seed = async (): Promise<{ product: Product; premium: string }> => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      const premium = expectOk(product.createSlaPolicy({ name: 'Premium', targets: { customerTargets: PREMIUM, defaultLevelTargets: DEFAULT_LEVEL_SLA_TARGETS, levelTargets: [] } }, ctx));
      expectOk(await products.save(product));
      return { product, premium };
    };

    it('answers the policy assigned to the company, with its id and name, the calendar and the switch of the product', async () => {
      const { product, premium } = await seed();
      await assignments.assign(product.id, ACME, premium);
      const sla = (await reader.slaFor(product.id.toUpperCase(), ACME.toUpperCase())).unwrap();
      expect(sla).toMatchObject({ productId: product.id, policyId: premium, policyName: 'Premium', enabled: true, customerTargets: PREMIUM });
      expect(sla.calendar.timeZone).toBe('America/Santiago');
    });

    it('answers the default policy for no company, a company without an assignment, or one assigned a policy deleted since', async () => {
      const { product, premium } = await seed();
      const asDefault = { policyId: product.id, policyName: 'Estándar', customerTargets: DEFAULT_CUSTOMER_SLA_TARGETS };
      expect((await reader.slaFor(product.id, null)).unwrap()).toMatchObject(asDefault);
      expect((await reader.slaFor(product.id, ACME)).unwrap()).toMatchObject(asDefault);
      await assignments.assign(product.id, ACME, premium);
      const stored = (await products.findById(product.id)).unwrap();
      expectOk(stored.deleteSlaPolicy(premium, ctx));
      expectOk(await products.save(stored));
      expect((await reader.slaFor(product.id, ACME)).unwrap()).toMatchObject(asDefault);
      expect((await reader.slaFor(product.id, 'not-an-id')).unwrap()).toMatchObject(asDefault);
    });

    it('answers None for a product that does not exist', async () => {
      expect((await reader.slaFor('00000000-0000-7000-8000-0000000000ee', ACME)).isNone()).toBe(true);
    });
    it('names the live policies of a product by id, for the clocks that keep the id of a policy deleted since (§8.6, §8.8)', async () => {
      const { product, premium } = await seed();
      expect(await reader.policyNamesOf(product.id.toUpperCase())).toEqual(new Map([[product.id, 'Estándar'], [premium, 'Premium']]));
      const stored = (await products.findById(product.id)).unwrap();
      expectOk(stored.deleteSlaPolicy(premium, ctx));
      expectOk(await products.save(stored));
      expect(await reader.policyNamesOf(product.id)).toEqual(new Map([[product.id, 'Estándar']]));
      expect((await reader.policyNamesOf('00000000-0000-7000-8000-0000000000ee')).size).toBe(0);
      expect((await reader.policyNamesOf('not-an-id')).size).toBe(0);
    });
  });

  it('answers the flags, a business calendar built from what is stored, and the targets', async () => {
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    const level3 = { ...DEFAULT_LEVEL_SLA_TARGETS, LOW: { takeMinutes: 600, resolveMinutes: 2400 } };
    expectOk(product.configureSla({ ...product.sla, pauseOnHold: true, calendar: { ...product.sla.calendar, holidays: ['2026-09-18'] }, levelTargets: [{ level: 3, targets: level3 }] }, ctx));
    expectOk(await products.save(product));

    const sla = (await reader.slaOf(product.id.toUpperCase())).unwrap();
    expect(sla).toMatchObject({ productId: product.id, enabled: true, pauseOnHold: true, customerTargets: DEFAULT_CUSTOMER_SLA_TARGETS, defaultLevelTargets: DEFAULT_LEVEL_SLA_TARGETS });
    expect(sla.calendar).toBeInstanceOf(BusinessCalendar);
    expect([sla.calendar.timeZone, sla.calendar.holidays]).toEqual(['America/Santiago', ['2026-09-18']]);
    expect(sla.calendar.isOpenAt(new Date('2026-09-17T13:00:00Z'))).toBe(true); // Thursday 10:00 in Santiago
    expect(sla.calendar.isOpenAt(new Date('2026-09-18T13:00:00Z'))).toBe(false); // the holiday
    expect(levelTargetsOf(sla, 3)).toEqual(level3);
    expect(levelTargetsOf(sla, 2)).toEqual(DEFAULT_LEVEL_SLA_TARGETS);
    expect(levelTargetsOf(sla, 1)).toBeUndefined();
    for (const level of [0, -2, 2.5, Number.NaN]) expect(levelTargetsOf(sla, level), `level ${level}`).toBeUndefined();
  });

  it('answers the first-response switch, the same for every policy, on by default (ADR-0135 §1)', async () => {
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(product));
    expect((await reader.slaOf(product.id)).unwrap().measureFirstResponse).toBe(true);
    const stored = (await products.findById(product.id)).unwrap();
    expectOk(stored.configureSla({ ...stored.sla, measureFirstResponse: false }, ctx));
    expectOk(await products.save(stored));
    expect((await reader.slaOf(product.id)).unwrap().measureFirstResponse).toBe(false);
    expect((await reader.slaFor(product.id, null)).unwrap().measureFirstResponse).toBe(false);
  });

  it('answers the teams without a take clock, the same for every policy, none by default (ADR-0136 §1)', async () => {
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
    expectOk(await products.save(product));
    expect((await reader.slaOf(product.id)).unwrap().unmeasuredTakeTeamIds).toEqual([]);
    const team = '00000000-0000-7000-8000-0000000000b2';
    const stored = (await products.findById(product.id)).unwrap();
    expectOk(stored.configureSla({ ...stored.sla, unmeasuredTakeTeamIds: [team] }, ctx));
    expectOk(await products.save(stored));
    expect((await reader.slaOf(product.id)).unwrap().unmeasuredTakeTeamIds).toEqual([team]);
    expect((await reader.slaFor(product.id, null)).unwrap().unmeasuredTakeTeamIds).toEqual([team]);
  });

  it('answers a product stored before ADR-0058 as off, so no clock starts', async () => {
    const legacy = { ...expectOk(Product.create({ name: 'Finance', prefix: 'FIN', timeZone: 'Europe/Madrid' }, ctx)).toSnapshot(), sla: null };
    expectOk(await products.save(Product.fromSnapshot(legacy)));
    expect((await reader.slaOf(legacy.id)).unwrap().enabled).toBe(false);
  });

  it('answers None for a product that does not exist or an id that is not one', async () => {
    expect((await reader.slaOf('00000000-0000-7000-8000-0000000000ee')).isNone()).toBe(true);
    expect((await reader.slaOf('not-an-id')).isNone()).toBe(true);
  });

  it('answers when the SLA was enabled (none while off) and the calendar a change replaced, with its instant (ADR-0059)', async () => {
    const created = expectOk(Product.create({ name: 'Ops', prefix: 'OPS', timeZone: 'UTC' }, { ...ctx, now: new Date('2026-10-01T00:00:00Z') }));
    expectOk(created.configureSla({ ...created.sla, calendar: { ...created.sla.calendar, holidays: ['2026-10-12'] } }, { ...ctx, now: new Date('2026-10-05T00:00:00Z') }));
    expectOk(await products.save(created));
    const sla = (await reader.slaOf(created.id)).unwrap();
    expect(sla.enabledAt).toEqual(new Date('2026-10-01T00:00:00Z'));
    expect(sla.calendarHistory.map((change) => [change.until, change.calendar.holidays])).toEqual([[new Date('2026-10-05T00:00:00Z'), []]]);
    expect(sla.calendar.holidays).toEqual(['2026-10-12']);

    const off = (await products.findById(created.id)).unwrap();
    expectOk(off.configureSla({ ...off.sla, enabled: false }, ctx));
    expectOk(await products.save(off));
    expect((await reader.slaOf(created.id)).unwrap().enabledAt).toBeNull();
  });
});
