import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryOrganizationReportDashboardRepository } from '../../../../test/in-memory/in-memory-organization-report-dashboard.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import type { OrganizationReportDashboardContent } from '../../domain/organization-report-dashboard.js';
import { InvalidReportDashboardError, ReportDashboardLimitReachedError, ReportDashboardNotFoundError } from '../../domain/report-dashboard.errors.js';
import { CreateOrganizationReportDashboard, DeleteOrganizationReportDashboard, UpdateOrganizationReportDashboard } from '../organization-report-dashboard-administration.js';
import { GetOrganizationReportDashboard, ListOrganizationReportDashboards } from '../organization-report-dashboard-reading.js';
import { ReportDashboardPolicy } from '../report-dashboard.policy.js';

const [SUPPORT, BILLING, SALES, GHOST] = ['a1', 'a2', 'a3', 'af'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string, string];

/** An agent with a role in each product it names, in the order Support, Billing, Sales. */
const agent = (roles: Partial<Record<'support' | 'billing' | 'sales' | 'ghost', ProductRole>>, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-0000000000e1',
  tenantAdmin,
  memberships: Object.entries(roles).map(([name, role]) => ({ productId: { support: SUPPORT, billing: BILLING, sales: SALES, ghost: GHOST }[name] as string, role })),
  teamIds: [],
});
const SUPERVISOR = agent({ support: 'SUPERVISOR', billing: 'SUPERVISOR' });
const ADMIN = agent({ support: 'PRODUCT_ADMIN', billing: 'PRODUCT_ADMIN' });
const EVERYWHERE = agent({ support: 'PRODUCT_ADMIN', billing: 'PRODUCT_ADMIN', sales: 'PRODUCT_ADMIN' });
const CONTACT: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'not an agent' };

const content = (over: Partial<OrganizationReportDashboardContent> = {}): OrganizationReportDashboardContent => ({
  productIds: [SUPPORT, BILLING],
  name: 'Todos',
  periodDays: 30,
  minimumRole: 'SUPERVISOR',
  cards: [{ title: 'Created', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'OWN_PRODUCT' }], filters: [], shape: 'BARS', place: { x: 0, y: 0, w: 12, h: 8 } }],
  ...over,
});

function world() {
  const dashboards = new InMemoryOrganizationReportDashboardRepository();
  const deps = {
    dashboards,
    products: { namesOf: (ids: readonly string[]) => Promise.resolve(new Map(ids.filter((id) => id !== GHOST).map((id) => [id, 'A product']))) },
    policy: new ReportDashboardPolicy(),
    unitOfWork: new InMemoryUnitOfWork(),
    contexts: new DefaultDomainContextFactory(new FakeClock(new Date('2027-01-01T12:00:00.000Z')), new FakeIdGenerator()),
  };
  const [create, update, remove] = [new CreateOrganizationReportDashboard(deps), new UpdateOrganizationReportDashboard(deps), new DeleteOrganizationReportDashboard(deps)];
  const [list, get] = [new ListOrganizationReportDashboards(deps), new GetOrganizationReportDashboard(deps)];
  return {
    dashboards,
    create: (actor: ActorRef, over: Partial<OrganizationReportDashboardContent> = {}) => create.execute({ actor, content: content(over) }),
    update: (actor: ActorRef, reportDashboardId: string, over: Partial<OrganizationReportDashboardContent> = {}, expectedVersion = 1) =>
      update.execute({ actor, reportDashboardId, expectedVersion, content: content(over) }),
    remove: (actor: ActorRef, reportDashboardId: string) => remove.execute({ actor, reportDashboardId }),
    names: async (actor: ActorRef) => (await list.execute({ actor })).map(({ name }) => name),
    list: (actor: ActorRef) => list.execute({ actor }),
    get: (actor: ActorRef, reportDashboardId: string) => get.execute({ actor, reportDashboardId }),
    make: async (over: Partial<OrganizationReportDashboardContent> = {}) => expectOk(await create.execute({ actor: EVERYWHERE, content: content(over) })).reportDashboardId,
  };
}

describe('who creates and changes a dashboard of several products (ADR-0192 §8)', () => {
  it.each<[string, ActorRef]>([
    ['a supervisor of all of them', SUPERVISOR],
    ['an admin of all of them', ADMIN],
    ['a supervisor of one and admin of the other', agent({ support: 'SUPERVISOR', billing: 'PRODUCT_ADMIN' })],
  ])('%s creates it, edits it and deletes it', async (_, actor) => {
    const w = world();
    const made = expectOk(await w.create(actor));
    expect(made.version).toBe(1);
    expect(expectOk(await w.update(actor, made.reportDashboardId.toUpperCase(), { name: 'Edited' }))).toEqual({ version: 2 });
    expect(expectOk(await w.get(actor, made.reportDashboardId))).toMatchObject({ name: 'Edited', productIds: [SUPPORT, BILLING] });
    expectOk(await w.remove(actor, made.reportDashboardId));
    expect(await w.names(actor)).toEqual([]);
  });

  it.each<[string, ActorRef]>([
    ['an admin of only one of them', agent({ support: 'PRODUCT_ADMIN' })],
    ['an agent in one of them', agent({ support: 'PRODUCT_ADMIN', billing: 'AGENT' })],
    ['an admin of the organization without a role in them', agent({}, true)],
    ['an admin of the organization with a role in one', agent({ support: 'PRODUCT_ADMIN' }, true)],
    ['who is not an agent', CONTACT],
  ])('%s creates none, and nothing is stored', async (_, actor) => {
    const w = world();
    expectErr(await w.create(actor), ProductAdministrationNotAllowedError);
    expect(w.dashboards.outbox).toEqual([]);
  });

  it('is not changed by who sees it with a lesser role in one of its products', async () => {
    const w = world();
    const id = await w.make({ minimumRole: 'AGENT' });
    const reader = agent({ support: 'PRODUCT_ADMIN', billing: 'AGENT' });
    expectOk(await w.get(reader, id));
    expectErr(await w.update(reader, id, { minimumRole: 'AGENT' }), ProductAdministrationNotAllowedError);
    expectErr(await w.remove(reader, id), ProductAdministrationNotAllowedError);
    expect(w.dashboards.outbox).toHaveLength(1);
  });

  it('asks for the role in the products it had and in the ones it gets', async () => {
    const w = world();
    const id = await w.make();
    expectErr(await w.update(SUPERVISOR, id, { productIds: [SUPPORT, BILLING, SALES] }), ProductAdministrationNotAllowedError);
    expectErr(await w.update(agent({ billing: 'SUPERVISOR', sales: 'SUPERVISOR' }), id, { productIds: [BILLING, SALES] }), ReportDashboardNotFoundError);
    expectOk(await w.update(EVERYWHERE, id, { productIds: [BILLING, SALES] }));
    expect(await w.names(SUPERVISOR)).toEqual([]);
  });

  it('is published for the least of the roles of its author at most', async () => {
    const w = world();
    const mixed = agent({ support: 'PRODUCT_ADMIN', billing: 'SUPERVISOR' });
    const above = { field: 'minimumRole', reason: 'ABOVE_OWN_ROLE' };
    expect(expectErr(await w.create(mixed, { minimumRole: 'PRODUCT_ADMIN' }), InvalidReportDashboardError).problemField).toEqual(above);
    const { reportDashboardId } = expectOk(await w.create(mixed));
    expect(expectErr(await w.update(mixed, reportDashboardId, { minimumRole: 'PRODUCT_ADMIN' }), InvalidReportDashboardError).problemField).toEqual(above);
  });

  it('takes no product where its author has less than the least role it keeps', async () => {
    const w = world();
    const id = await w.make({ minimumRole: 'PRODUCT_ADMIN' });
    const lesserInSales = agent({ support: 'PRODUCT_ADMIN', billing: 'PRODUCT_ADMIN', sales: 'SUPERVISOR' });
    expectErr(await w.update(lesserInSales, id, { minimumRole: 'PRODUCT_ADMIN', productIds: [SUPPORT, BILLING, SALES] }), InvalidReportDashboardError);
  });

  it('says what is wrong with the list before who may have it', async () => {
    const w = world();
    for (const [productIds, reason] of [[[], 'TOO_FEW'], [[SUPPORT], 'TOO_FEW'], [[SUPPORT, SUPPORT], 'REPEATED'], [[SUPPORT, 'x'], 'INVALID']] as const) {
      expect(expectErr(await w.create(EVERYWHERE, { productIds }), InvalidReportDashboardError).problemField).toEqual({ field: 'productIds', reason });
    }
  });

  it('never names a product that does not exist, whatever the role says', async () => {
    const w = world();
    const ghost = agent({ support: 'PRODUCT_ADMIN', billing: 'PRODUCT_ADMIN', ghost: 'PRODUCT_ADMIN' });
    expectErr(await w.create(ghost, { productIds: [SUPPORT, GHOST] }), ProductNotFoundError);
    const id = await w.make();
    expectErr(await w.update(ghost, id, { productIds: [SUPPORT, BILLING, GHOST] }), ProductNotFoundError);
  });

  it('refuses an edit of an older version, and writes nothing when nothing changed', async () => {
    const w = world();
    const id = await w.make({ cards: [] });
    expect(expectOk(await w.update(ADMIN, id, { cards: [] }))).toEqual({ version: 1 });
    expectOk(await w.update(ADMIN, id, { cards: [], name: 'First' }));
    expectErr(await w.update(ADMIN, id, { cards: [], name: 'Second' }), ConcurrencyError);
    expect(w.dashboards.outbox).toHaveLength(2);
  });

  it('keeps twenty in the organization, whoever sees them', async () => {
    const w = world();
    for (let n = 0; n < 20; n += 1) await w.make({ productIds: [SUPPORT, SALES] });
    expect(await w.names(ADMIN)).toEqual([]);
    expect(expectErr(await w.create(ADMIN), ReportDashboardLimitReachedError).message).toBe('The organization already keeps 20 report dashboards');
  });
});

describe('who sees a dashboard of several products (ADR-0192 §8)', () => {
  it.each<[string, ActorRef, boolean]>([
    ['whoever reaches its least role in all of them', agent({ support: 'AGENT', billing: 'PRODUCT_ADMIN' }), true],
    ['not who reaches it in only one', agent({ support: 'PRODUCT_ADMIN', billing: 'VIEWER' }), false],
    ['not who has no role in one', agent({ support: 'PRODUCT_ADMIN' }), false],
    ['not an admin of the organization without a role', agent({}, true), false],
    ['not who is not an agent', CONTACT, false],
  ])('%s', async (_, actor, sees) => {
    const w = world();
    const id = await w.make({ minimumRole: 'AGENT' });
    expect(await w.names(actor)).toEqual(sees ? ['Todos'] : []);
    const got = await w.get(actor, id);
    if (sees) expect(expectOk(got).cards).toHaveLength(1);
    else {
      expectErr(got, ReportDashboardNotFoundError);
      expectErr(await w.update(actor, id), ReportDashboardNotFoundError);
      expectErr(await w.remove(actor, id), ReportDashboardNotFoundError);
    }
  });

  it('lists them in the order they were created, with how many cards each one has', async () => {
    const w = world();
    await w.make({ name: 'B', cards: [] });
    await w.make({ name: 'A' });
    expect((await w.list(ADMIN)).map(({ name, cardCount, productIds }) => [name, cardCount, productIds])).toEqual([['B', 0, [SUPPORT, BILLING]], ['A', 1, [SUPPORT, BILLING]]]);
  });

  it('answers the same for one that does not exist', async () => {
    const w = world();
    expectErr(await w.get(ADMIN, '00000000-0000-7000-8000-0000000000ff'), ReportDashboardNotFoundError);
    expectErr(await w.get(ADMIN, 'not-an-id'), ReportDashboardNotFoundError);
  });

  it('hides one whose products are all gone', async () => {
    const w = world();
    const id = await w.make();
    w.dashboards.withdraw(SUPPORT);
    expect((await w.list(ADMIN)).map(({ productIds }) => productIds)).toEqual([[BILLING]]);
    w.dashboards.withdraw(BILLING);
    expectErr(await w.get(EVERYWHERE, id), ReportDashboardNotFoundError);
  });
});
