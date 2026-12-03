import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamReader } from '../../../../test/in-memory/in-memory-team.reader.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidSlaSettingsError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { Team } from '../../domain/team.js';
import type { ProductSlaSettings } from '../../domain/product-sla.js';
import { GetProductSla, UpdateProductSla } from '../product-sla.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

describe('the SLA of a product (ADR-0058): UpdateProductSla and GetProductSla', () => {
  let products: InMemoryProductRepository;
  let teams: InMemoryTeamRepository;
  let update: UpdateProductSla;
  let get: GetProductSla;
  let productId: string;
  let seeded: ProductSlaSettings;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    teams = new InMemoryTeamRepository();
    update = new UpdateProductSla(products, new InMemoryTeamReader(teams), new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    get = new GetProductSla(products, new InMemoryTeamReader(teams), new ProductReadPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    seeded = product.sla;
    products.outbox.length = 0;
  });
  const changed = (): ProductSlaSettings => ({ ...seeded, pauseOnHold: true, calendar: { ...seeded.calendar, holidays: ['2026-09-18'] } });

  it('lets the PRODUCT_ADMIN replace it, recording the change with the id only', async () => {
    expectOk(await update.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), settings: changed(), correlationId: 'corr-1' }));
    expect((await products.findById(productId)).unwrap().sla).toEqual(changed());
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.sla-configured', { productId }, 'corr-1']]);
  });

  it('lets the PRODUCT_ADMIN turn the first-response switch off alone (ADR-0135 §1), keeping the targets, and records the change with the id only', async () => {
    expect(seeded.measureFirstResponse).toBe(true); // on by default
    expectOk(await update.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, settings: { ...seeded, measureFirstResponse: false } }));
    const read = expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId }));
    expect(read).toEqual({ ...seeded, measureFirstResponse: false });
    expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.sla-configured', { productId }]]);
  });

  describe('the teams without a take clock (ADR-0136 §1, §5)', () => {
    const admin = (): ActorRef => member(productId, 'PRODUCT_ADMIN');
    const seedTeam = async (level: number, ofProduct = productId): Promise<string> => {
      const team = expectOk(Team.create({ productId: ofProduct, name: `Level ${level}`, level }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
      expectOk(await teams.save(team));
      return team.id;
    };

    it('is empty by default and reads a PUT without it as empty (ADR-0136 §5)', async () => {
      expect(expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId })).unmeasuredTakeTeamIds).toEqual([]);
      const level2 = await seedTeam(2);
      expectOk(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level2] } }));
      const without = Object.fromEntries(Object.entries(seeded).filter(([key]) => key !== 'unmeasuredTakeTeamIds')) as unknown as ProductSlaSettings;
      expectOk(await update.execute({ actor: admin(), productId, settings: without }));
      expect(expectOk(await get.execute({ actor: admin(), productId })).unmeasuredTakeTeamIds).toEqual([]);
    });

    it('turns the take off for an escalated team and back on, recording the change with the id only', async () => {
      const level2 = await seedTeam(2);
      const level3 = await seedTeam(3);
      expectOk(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level3.toUpperCase(), level2] } }));
      expect(expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId })).unmeasuredTakeTeamIds).toEqual([level2, level3].sort());
      expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.sla-configured', { productId }]]); // the list alone emits the event that schedules the walk
      products.outbox.length = 0;
      expectOk(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level2] } }));
      expect(expectOk(await get.execute({ actor: admin(), productId })).unmeasuredTakeTeamIds).toEqual([level2]);
      expect(products.outbox.map((e) => e.type)).toEqual(['products.sla-configured']);
      products.outbox.length = 0;
      expectOk(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level2] } }));
      expect(products.outbox).toEqual([]); // the same list is no change
    });

    it('refuses the help desk and a team of another product, as INVALID_SLA_SETTINGS, writing nothing', async () => {
      const level2 = await seedTeam(2);
      for (const id of [await seedTeam(1), await seedTeam(2, OTHER_PRODUCT)]) {
        const refused = expectErr(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level2, id] } }), InvalidSlaSettingsError);
        expect([refused.field, refused.reason]).toEqual(['unmeasuredTakeTeamIds', 'INVALID_TEAM']);
      }
      expect(products.outbox).toEqual([]);
      expect(expectOk(await get.execute({ actor: admin(), productId })).unmeasuredTakeTeamIds).toEqual([]);
    });

    it('drops an id that is no team on save, and does not show a team that stopped being escalated (ADR-0136 §5)', async () => {
      const level2 = await seedTeam(2);
      expectOk(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level2, GHOST] } }));
      expect((await products.findById(productId)).unwrap().sla.unmeasuredTakeTeamIds).toEqual([level2]);
      // The team becomes the help desk: the stored id has no effect, is not read, and goes out with the next save.
      const team = (await teams.findById(level2)).unwrap();
      expectOk(team.changeLevel(1, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
      expectOk(await teams.save(team));
      expect(expectOk(await get.execute({ actor: admin(), productId })).unmeasuredTakeTeamIds).toEqual([]);
      expect((await products.findById(productId)).unwrap().sla.unmeasuredTakeTeamIds).toEqual([level2]);
      products.outbox.length = 0;
      expectOk(await update.execute({ actor: admin(), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [] } }));
      expect((await products.findById(productId)).unwrap().sla.unmeasuredTakeTeamIds).toEqual([]);
      expect(products.outbox.map((e) => e.type)).toEqual(['products.sla-configured']);
    });

    it('is changed only by the PRODUCT_ADMIN (ADR-0136 §1)', async () => {
      const level2 = await seedTeam(2);
      expectErr(await update.execute({ actor: member(productId, 'SUPERVISOR'), productId, settings: { ...seeded, unmeasuredTakeTeamIds: [level2] } }), ProductAdministrationNotAllowedError);
      expect(products.outbox).toEqual([]);
    });
  });

  it('refuses the switch to anyone but the PRODUCT_ADMIN, changing nothing (ADR-0135 §1)', async () => {
    expectErr(await update.execute({ actor: member(productId, 'SUPERVISOR'), productId, settings: { ...seeded, measureFirstResponse: false } }), ProductAdministrationNotAllowedError);
    expect(expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId })).measureFirstResponse).toBe(true);
    expect(products.outbox).toEqual([]);
  });

  it('stores the SLA of a product created before ADR-0058, which read as off, once its PRODUCT_ADMIN sets it', async () => {
    const legacy = Product.fromSnapshot({ ...expectOk(Product.create({ name: 'Finance', prefix: 'FIN', timeZone: 'UTC' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } }))).toSnapshot(), sla: null });
    expectOk(await products.save(legacy));
    products.outbox.length = 0;
    expect(expectOk(await get.execute({ actor: member(legacy.id, 'AGENT'), productId: legacy.id })).enabled).toBe(false);

    expectOk(await update.execute({ actor: member(legacy.id, 'PRODUCT_ADMIN'), productId: legacy.id, settings: { ...seeded, enabled: true } }));
    expect((await products.findById(legacy.id)).unwrap().toSnapshot().sla).toEqual({ ...seeded, enabled: true });
    expect(products.outbox.map((e) => e.type)).toEqual(['products.sla-configured']);
  });

  it('writes nothing when the same settings are saved again', async () => {
    expectOk(await update.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, settings: seeded }));
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).unwrap().version).toBe(1);
  });

  it.each<[string, (productId: string) => ActorRef]>([
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['the PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ['a tenant admin without a role in it', () => member(OTHER_PRODUCT, null, true)],
    ['a customer of the product', (id) => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: id, companyScope: false })],
  ])('refuses %s, writing nothing', async (_, actorFor) => {
    expectErr(await update.execute({ actor: actorFor(productId), productId, settings: changed() }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
  });

  it('refuses settings the product cannot keep, and an unknown product, writing nothing', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    const refused = expectErr(await update.execute({ actor: admin, productId, settings: { ...seeded, calendar: { ...seeded.calendar, timeZone: 'Nowhere/City' } } }), InvalidSlaSettingsError);
    expect([refused.field, refused.reason]).toEqual(['calendar', 'UNKNOWN_TIME_ZONE']);
    expectErr(await update.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, settings: seeded }), ProductNotFoundError);
    expectErr(await update.execute({ actor: member('not-an-id', 'PRODUCT_ADMIN'), productId: 'not-an-id', settings: seeded }), ProductNotFoundError);
    expect(products.outbox).toEqual([]);
  });

  it.each<[string, ActorRef | ((productId: string) => ActorRef)]>([
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['the PRODUCT_ADMIN', (id) => member(id, 'PRODUCT_ADMIN')],
    ['the tenant admin', member(OTHER_PRODUCT, null, true)],
  ])('lets %s read it (ADR-0038)', async (_, who) => {
    const actor = typeof who === 'function' ? who(productId) : who;
    expect(expectOk(await get.execute({ actor, productId }))).toEqual(seeded);
  });

  it('tells an agent of another product they may not read it, and a member that the product does not exist when it does not', async () => {
    expectErr(await get.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: member(GHOST, 'AGENT'), productId: GHOST }), ProductNotFoundError);
  });
});
