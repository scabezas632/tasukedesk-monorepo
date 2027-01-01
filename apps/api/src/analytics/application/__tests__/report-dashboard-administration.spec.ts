import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryReportDashboardRepository } from '../../../../test/in-memory/in-memory-report-dashboard.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { inColumn } from '../../../../test/support/report-cards.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { InvalidReportDashboardError, ReportDashboardLimitReachedError, ReportDashboardNotFoundError } from '../../domain/report-dashboard.errors.js';
import type { ReportDashboardCardInput, ReportDashboardContent } from '../../domain/report-dashboard.js';
import { CreateReportDashboard, DeleteReportDashboard, UpdateReportDashboard } from '../report-dashboard-administration.js';
import { GetReportDashboard, ListReportDashboards } from '../report-dashboard-reading.js';
import { ReportDashboardPolicy } from '../report-dashboard.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const AGENT_ID = '00000000-0000-7000-8000-0000000000e1';

const agent = (role: ProductRole | null, over: { tenantAdmin?: boolean; productId?: string } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: AGENT_ID,
  tenantAdmin: over.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: over.productId ?? PRODUCT, role }],
  teamIds: [],
});
const [VIEWER, AGENT, SUPERVISOR, ADMIN] = [agent('VIEWER'), agent('AGENT'), agent('SUPERVISOR'), agent('PRODUCT_ADMIN')];

const card = (over: Partial<ReportDashboardCardInput> = {}): ReportDashboardCardInput => ({
  title: 'Created',
  measure: 'TICKETS_CREATED',
  hours: null,
  groupings: [{ by: 'PRIORITY' }],
  filters: [],
  shape: 'BARS',
  place: { x: 0, y: 0, w: 12, h: 8 },
  ...over,
});
const content = (over: Partial<ReportDashboardContent> = {}): ReportDashboardContent => ({ name: 'Soporte', periodDays: 30, minimumRole: 'SUPERVISOR', cards: [card()], ...over });

function world() {
  const dashboards = new InMemoryReportDashboardRepository();
  const deps = {
    dashboards,
    products: { namesOf: (ids: readonly string[]) => Promise.resolve(new Map(ids.filter((id) => id === PRODUCT || id === OTHER_PRODUCT).map((id) => [id, 'A product']))) },
    policy: new ReportDashboardPolicy(),
    unitOfWork: new InMemoryUnitOfWork(),
    contexts: new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-31T12:00:00.000Z')), new FakeIdGenerator()),
  };
  const [create, update, remove, list, get] = [new CreateReportDashboard(deps), new UpdateReportDashboard(deps), new DeleteReportDashboard(deps), new ListReportDashboards(deps), new GetReportDashboard(deps)];
  return {
    dashboards,
    create: (actor: ActorRef, over: Partial<ReportDashboardContent> = {}, productId = PRODUCT) => create.execute({ actor, productId, content: content(over) }),
    update: (actor: ActorRef, reportDashboardId: string, over: Partial<ReportDashboardContent> = {}, expectedVersion = 1, productId = PRODUCT) =>
      update.execute({ actor, productId, reportDashboardId, expectedVersion, content: content(over) }),
    remove: (actor: ActorRef, reportDashboardId: string, productId = PRODUCT) => remove.execute({ actor, productId, reportDashboardId }),
    list: (actor: ActorRef, productId = PRODUCT) => list.execute({ actor, productId }),
    get: (actor: ActorRef, reportDashboardId: string, productId = PRODUCT) => get.execute({ actor, productId, reportDashboardId }),
    make: async (over: Partial<ReportDashboardContent> = {}, by = ADMIN): Promise<string> => expectOk(await create.execute({ actor: by, productId: PRODUCT, content: content(over) })).reportDashboardId,
  };
}

describe('who creates and changes a report dashboard (ADR-0192 §4)', () => {
  it.each<[string, ActorRef]>([['a supervisor', SUPERVISOR], ['a product admin', ADMIN]])('%s creates it, edits it and deletes it', async (_, actor) => {
    const w = world();
    const made = expectOk(await w.create(actor));
    expect(made).toEqual({ reportDashboardId: expect.any(String) as string, version: 1 });

    expect(expectOk(await w.update(actor, made.reportDashboardId, { name: 'Otro' }))).toEqual({ version: 2 });
    expect(expectOk(await w.get(actor, made.reportDashboardId))).toMatchObject({ name: 'Otro', version: 2 });
    expectOk(await w.remove(actor, made.reportDashboardId));

    expectErr(await w.get(actor, made.reportDashboardId), ReportDashboardNotFoundError);
    expect(w.dashboards.outbox.map(({ type }) => type)).toEqual(['analytics.report-dashboard-created', 'analytics.report-dashboard-updated', 'analytics.report-dashboard-deleted']);
  });

  it.each<[string, ActorRef, string]>([
    ['a viewer', VIEWER, 'SUPERVISOR'],
    ['an agent', AGENT, 'SUPERVISOR'],
    ['an agent of another product', agent('PRODUCT_ADMIN', { productId: OTHER_PRODUCT }), 'PRODUCT_MEMBER'],
    ['an admin of the organization without a role in the product', agent(null, { tenantAdmin: true }), 'PRODUCT_MEMBER'],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }, 'PRODUCT_MEMBER'],
  ])('%s does not', async (_, actor, required) => {
    const w = world();
    const id = await w.make({ minimumRole: 'VIEWER' });
    const written = w.dashboards.outbox.length;

    expect(expectErr(await w.create(actor), ProductAdministrationNotAllowedError).required).toBe(required);
    expect(expectErr(await w.update(actor, id), ProductAdministrationNotAllowedError).required).toBe(required);
    expect(expectErr(await w.remove(actor, id), ProductAdministrationNotAllowedError).required).toBe(required);
    expect(w.dashboards.outbox).toHaveLength(written);
  });

  it('nobody picks a least role above their own', async () => {
    const w = world();
    const id = await w.make();

    expect(expectErr(await w.create(SUPERVISOR, { minimumRole: 'PRODUCT_ADMIN' }), InvalidReportDashboardError)).toMatchObject({ field: 'minimumRole', reason: 'ABOVE_OWN_ROLE' });
    expect(expectErr(await w.update(SUPERVISOR, id, { minimumRole: 'PRODUCT_ADMIN' }), InvalidReportDashboardError)).toMatchObject({ field: 'minimumRole', reason: 'ABOVE_OWN_ROLE' });
    expectOk(await w.create(ADMIN, { minimumRole: 'PRODUCT_ADMIN' }));
  });

  it('a supervisor neither sees nor changes one for admins only', async () => {
    const w = world();
    const id = await w.make({ minimumRole: 'PRODUCT_ADMIN' });

    expect(expectOk(await w.list(SUPERVISOR))).toEqual([]);
    expectErr(await w.get(SUPERVISOR, id), ReportDashboardNotFoundError);
    expectErr(await w.update(SUPERVISOR, id), ReportDashboardNotFoundError);
    expectErr(await w.remove(SUPERVISOR, id), ReportDashboardNotFoundError);
    expectOk(await w.get(ADMIN, id));
  });

  it('refuses an edit of an older version, and writes nothing', async () => {
    const w = world();
    const id = await w.make();
    expectOk(await w.update(ADMIN, id, { name: 'First' }));

    expectErr(await w.update(ADMIN, id, { name: 'Second' }, 1), ConcurrencyError);
    expect(expectOk(await w.get(ADMIN, id)).name).toBe('First');
  });

  it('answers the same version when nothing changed', async () => {
    const w = world();
    const id = await w.make({ cards: [] });

    expect(expectOk(await w.update(ADMIN, id, { cards: [] }))).toEqual({ version: 1 });
    expect(w.dashboards.outbox).toHaveLength(1);
  });

  it('keeps at most twenty in a product, each product its own', async () => {
    const w = world();
    for (let made = 0; made < 20; made += 1) await w.make();

    expect(expectErr(await w.create(ADMIN), ReportDashboardLimitReachedError).limit).toBe(20);
    expectOk(await w.create(agent('PRODUCT_ADMIN', { productId: OTHER_PRODUCT }), {}, OTHER_PRODUCT));
  });

  it('creates none for a product that does not exist', async () => {
    const gone = '00000000-0000-7000-8000-0000000000ac';
    expectErr(await world().create(agent('PRODUCT_ADMIN', { productId: gone }), {}, gone), ProductNotFoundError);
  });

  it('finds nothing of another product, of an unknown id or of a text that is not one', async () => {
    const w = world();
    const id = await w.make({ minimumRole: 'VIEWER' });
    const other = agent('PRODUCT_ADMIN', { productId: OTHER_PRODUCT });

    expectErr(await w.get(other, id, OTHER_PRODUCT), ReportDashboardNotFoundError);
    expectErr(await w.update(other, id, {}, 1, OTHER_PRODUCT), ReportDashboardNotFoundError);
    expectErr(await w.remove(other, id, OTHER_PRODUCT), ReportDashboardNotFoundError);
    expectErr(await w.get(ADMIN, 'not-an-id'), ReportDashboardNotFoundError);
    expectOk(await w.get(ADMIN, id.toUpperCase(), PRODUCT.toUpperCase()));
  });
});

describe('who sees a report dashboard (ADR-0192 §4)', () => {
  it.each<[ProductRole, ProductRole[]]>([
    ['VIEWER', ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']],
    ['AGENT', ['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']],
    ['SUPERVISOR', ['SUPERVISOR', 'PRODUCT_ADMIN']],
    ['PRODUCT_ADMIN', ['PRODUCT_ADMIN']],
  ])('with the least role %s: %s', async (minimumRole, sees) => {
    const w = world();
    const id = await w.make({ minimumRole });

    for (const role of ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const) {
      expect(expectOk(await w.list(agent(role))).map((one) => one.id)).toEqual(sees.includes(role) ? [id] : []);
      if (sees.includes(role)) expectOk(await w.get(agent(role), id));
      else expectErr(await w.get(agent(role), id), ReportDashboardNotFoundError);
    }
  });

  it('nobody without a role in the product, an admin of the organization included', async () => {
    const w = world();
    const id = await w.make({ minimumRole: 'VIEWER' });

    for (const actor of [agent(null, { tenantAdmin: true }), agent('PRODUCT_ADMIN', { productId: OTHER_PRODUCT })]) {
      expectErr(await w.list(actor), ProductAdministrationNotAllowedError);
      expectErr(await w.get(actor, id), ProductAdministrationNotAllowedError);
    }
  });

  it('without the cards about agents below a supervisor, in the list and in the dashboard', async () => {
    const w = world();
    const id = await w.make({
      minimumRole: 'VIEWER',
      cards: inColumn([card({ title: 'All' }), card({ title: 'By agent', groupings: [{ by: 'ASSIGNEE' }] }), card({ title: 'Of one', filters: [{ by: 'ASSIGNEE', values: [AGENT_ID] }] })]),
    });

    for (const actor of [VIEWER, AGENT]) {
      expect(expectOk(await w.get(actor, id)).cards.map(({ title }) => title)).toEqual(['All']);
      expect(expectOk(await w.list(actor))[0]?.cardCount).toBe(1);
    }
    for (const actor of [SUPERVISOR, ADMIN]) {
      expect(expectOk(await w.get(actor, id)).cards).toHaveLength(3);
      expect(expectOk(await w.list(actor))[0]?.cardCount).toBe(3);
    }
  });

  it('lists them in the order they were created', async () => {
    const w = world();
    const made = [await w.make({ name: 'B' }), await w.make({ name: 'A' })];

    expect(expectOk(await w.list(ADMIN)).map(({ id }) => id)).toEqual(made);
  });
});
