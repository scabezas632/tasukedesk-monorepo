import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import type { DefaultStatusKey } from '../../domain/status-catalog.js';
import { Team } from '../../domain/team.js';
import { InvalidWorkflowDataError, ReopenStatusNotReferencedError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from '../../domain/workflow.errors.js';
import { Workflow } from '../../domain/workflow.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { PublishWorkflowVersion } from '../publish-workflow-version.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
const SERVICE: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] };
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };
const adminOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' = 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, platformAdmin: false, memberships: [{ productId, role }], teamIds: [] });

describe('PublishWorkflowVersion (ADR-0002, ADR-0017, ADR-0020: every change creates the next version)', () => {
  let catalogs: InMemoryStatusCatalogRepository;
  let workflows: InMemoryWorkflowRepository;
  let teams: InMemoryTeamRepository;
  let publish: PublishWorkflowVersion;
  let ids: Readonly<Record<DefaultStatusKey, string>>;
  let ownTeam: string;
  let foreignTeam: string;
  let contexts: DefaultDomainContextFactory;
  const admin = adminOf(PRODUCT);
  const edge = (from: DefaultStatusKey, to: DefaultStatusKey, extra: Record<string, unknown> = {}) => ({ fromStatusId: ids[from], toStatusId: ids[to], ...extra });
  const events = () => workflows.outbox.map((e) => e.type);

  beforeEach(async () => {
    catalogs = new InMemoryStatusCatalogRepository();
    workflows = new InMemoryWorkflowRepository();
    teams = new InMemoryTeamRepository();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const seeded = StatusCatalog.seed(PRODUCT, system);
    ids = seeded.ids;
    expectOk(await catalogs.save(seeded.catalog));
    expectOk(await workflows.save(Workflow.seedDefault(PRODUCT, ids, seeded.catalog, system)));
    for (const [productId, name] of [[PRODUCT, 'Own'], [OTHER_PRODUCT, 'Foreign']] as const) {
      const team = expectOk(Team.create({ productId, name, level: 2 }, system));
      expectOk(await teams.save(team));
      if (productId === PRODUCT) ownTeam = team.id;
      else foreignTeam = team.id;
    }
    workflows.outbox.length = 0;
    publish = new PublishWorkflowVersion(workflows, catalogs, teams, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
  });

  it('publishes the next number on top of the version the admin edited, leaving the previous one as it was, and records it', async () => {
    const before = (await workflows.findVersion(PRODUCT, 1)).unwrap().toSnapshot();
    const { number } = expectOk(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS'), edge('IN_PROGRESS', 'SOLVED', { validators: ['NO_OPEN_ESCALATIONS'] })], correlationId: 'corr-1' }));
    expect(number).toBe(2);
    expect((await workflows.findCurrent(PRODUCT)).unwrap().toSnapshot().transitions).toHaveLength(2);
    expect((await workflows.findVersion(PRODUCT, 1)).unwrap().toSnapshot()).toEqual(before);
    expect(workflows.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['products.workflow-version-published', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', expect.objectContaining({ productId: PRODUCT, from: 1, to: 2 })],
    ]);
  });

  // The ids of the HTTP route arrive as the caller typed them: UUID text is case insensitive, so any spelling of an id is that id, and the version keeps the canonical one.
  it('takes the product, the statuses and the teams by any spelling of their ids, and stores the canonical ones', async () => {
    const loud = (id: string): string => id.toUpperCase();
    const transitions = [
      { fromStatusId: loud(ids.NEW), toStatusId: loud(ids.IN_PROGRESS), conditions: { minimumRole: 'SUPERVISOR' as const, teamIds: [loud(ownTeam)] } },
      { fromStatusId: loud(ids.IN_PROGRESS), toStatusId: loud(ids.SOLVED), validators: ['NO_OPEN_ESCALATIONS'] },
    ];
    expectOk(await publish.execute({ actor: admin, productId: loud(PRODUCT), basedOnVersion: 1, transitions }));
    const stored = (await workflows.findCurrent(PRODUCT)).unwrap().toSnapshot();
    expect(stored.productId).toBe(PRODUCT);
    expect(stored.transitions.map((t) => [t.fromStatusId, t.toStatusId, t.conditions.teamIds])).toEqual([[ids.NEW, ids.IN_PROGRESS, [ownTeam]], [ids.IN_PROGRESS, ids.SOLVED, []]]);
  });

  it('answers a product that is not an id as a product that does not exist, to an admin who holds a role in it, without repeating it', async () => {
    const refused = expectErr(await publish.execute({ actor: adminOf('ada@example.test'), productId: 'ada@example.test', basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS')] }), ProductNotFoundError);
    expect(refused.message).not.toContain('ada@example.test');
  });

  it('accepts conditions on teams of the product', async () => {
    expectOk(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS', { conditions: { minimumRole: 'SUPERVISOR', teamIds: [ownTeam] } })] }));
  });

  it.each([
    ['a team of another product', () => foreignTeam],
    ['a team that does not exist', () => GHOST],
  ])('rejects a condition on %s, writing nothing', async (_, teamId) => {
    expect(expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS', { conditions: { teamIds: [teamId()] } })] }), InvalidWorkflowDataError).field).toBe('conditions');
    expect(events()).toEqual([]);
  });

  it('refuses to publish on top of a version that is no longer the current one: another admin got there first', async () => {
    expectOk(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS')] }));
    workflows.outbox.length = 0;
    expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'CLOSED')] }), ConcurrencyError);
    expect((await workflows.findCurrent(PRODUCT)).unwrap().number).toBe(2);
    expect(events()).toEqual([]);
  });

  it('hands back the refusal of the repository when a concurrent publication won after the check passed', async () => {
    vi.spyOn(workflows, 'save').mockResolvedValue(Err(new ConcurrencyError('Workflow', PRODUCT)));
    expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS')] }), ConcurrencyError);
  });

  it('rejects a way into SOLVED without the validator (golden rule 6) and an empty graph, publishing nothing', async () => {
    expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('IN_PROGRESS', 'SOLVED')] }), SolvedTransitionRequiresValidatorError);
    expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [] }), InvalidWorkflowDataError);
    expect((await workflows.findCurrent(PRODUCT)).unwrap().number).toBe(1);
    expect(events()).toEqual([]);
  });

  // ADR-0035: a version that does not know the status a customer message reopens a ticket into would leave that ticket stuck.
  it('rejects a version that does not reference the status with the REOPEN role, publishing nothing, and accepts one that does', async () => {
    expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'WAITING_CUSTOMER'), edge('SOLVED', 'CLOSED')] }), ReopenStatusNotReferencedError);
    expect((await workflows.findCurrent(PRODUCT)).unwrap().number).toBe(1);
    expect(events()).toEqual([]);
    expect(expectOk(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'WAITING_CUSTOMER'), edge('IN_PROGRESS', 'CLOSED')] })).number).toBe(2);
  });

  it('rejects a transition into a status that was archived after the previous version was published, publishing nothing', async () => {
    const catalog = (await catalogs.findByProduct(PRODUCT)).unwrap();
    const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'x' } })));
    expectOk(catalog.archiveStatus(extra, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'x' } })));
    expectOk(await catalogs.save(catalog));
    expectErr(await publish.execute({ actor: admin, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS', { toStatusId: extra })] }), TransitionStatusNotAvailableError);
    expect(events()).toEqual([]);
  });

  it('answers a product that has no workflow as a product that does not exist: CreateProduct always seeds one', async () => {
    expectErr(await publish.execute({ actor: adminOf(GHOST), productId: GHOST, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS')] }), ProductNotFoundError);
  });

  // ADR-0017: only the PRODUCT_ADMIN of THAT product; the policy answers before anything is read.
  it.each([
    ['a SUPERVISOR of the product', adminOf(PRODUCT, 'SUPERVISOR')],
    ['a PRODUCT_ADMIN of another product', adminOf(OTHER_PRODUCT)],
    ['a platform admin without a membership', PLATFORM_ADMIN],
    ['a service', SERVICE],
    ['the system', SYSTEM],
  ])('rejects %s, publishing nothing', async (_, actor) => {
    expectErr(await publish.execute({ actor, productId: PRODUCT, basedOnVersion: 1, transitions: [edge('NEW', 'IN_PROGRESS')] }), ProductAdministrationNotAllowedError);
    expect(events()).toEqual([]);
  });
});
