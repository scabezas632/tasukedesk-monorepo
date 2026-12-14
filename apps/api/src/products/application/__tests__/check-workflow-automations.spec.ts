import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import type { DefaultStatusKey } from '../../domain/status-catalog.js';
import { ReopenStatusNotReferencedError, TransitionStatusNotAvailableError } from '../../domain/workflow.errors.js';
import { DEFAULT_TRANSITIONS, Workflow } from '../../domain/workflow.js';
import { CheckWorkflowAutomations } from '../check-workflow-automations.js';
import type { StoppedAutomationRule } from '../ports/workflow-automation-rules.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import type { WorkflowOutline } from '../workflow-outline.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const agent = (role: ProductRole, productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });

describe('CheckWorkflowAutomations (ADR-0144 §5: the rules a draft of the flow would stop)', () => {
  let workflows: InMemoryWorkflowRepository;
  let asked: { productId: string; current: WorkflowOutline; draft: WorkflowOutline }[];
  let stopped: StoppedAutomationRule[];
  let check: CheckWorkflowAutomations;
  let ids: Readonly<Record<DefaultStatusKey, string>>;
  const edge = (from: DefaultStatusKey, to: DefaultStatusKey, extra: Record<string, unknown> = {}) => ({ fromStatusId: ids[from], toStatusId: ids[to], ...extra });

  beforeEach(async () => {
    const catalogs = new InMemoryStatusCatalogRepository();
    workflows = new InMemoryWorkflowRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const seeded = StatusCatalog.seed(PRODUCT, system);
    ids = seeded.ids;
    expectOk(await catalogs.save(seeded.catalog));
    expectOk(await workflows.save(Workflow.seedDefault(PRODUCT, ids, seeded.catalog, system)));
    workflows.outbox.length = 0;
    asked = [];
    stopped = [];
    const rules = {
      listStoppedBy: (productId: string, current: WorkflowOutline, draft: WorkflowOutline) => {
        asked.push({ productId, current, draft });
        return Promise.resolve(stopped);
      },
    };
    check = new CheckWorkflowAutomations(workflows, catalogs, rules, new ProductConfigurationPolicy(), contexts);
  });

  it('answers the rules that stop working, asked with the current version and the draft, and publishes nothing', async () => {
    stopped = [{ id: GHOST, name: 'Urgentes a abierto', statusIds: [ids.NEW] }];
    const transitions = [edge('NEW', 'IN_PROGRESS'), edge('IN_PROGRESS', 'SOLVED', { validators: ['NO_OPEN_ESCALATIONS'], conditions: { teamIds: [TEAM] } }), edge('NEW', 'CLOSED', { conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } })];
    expect(expectOk(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT, transitions }))).toEqual(stopped);
    expect(asked).toHaveLength(1);
    const [{ productId, current, draft }] = asked as [(typeof asked)[number]];
    expect(productId).toBe(PRODUCT);
    expect(current.startStatusId).toBe(ids.NEW);
    expect(current.statuses).toContainEqual({ statusId: ids.INTERNAL_REVIEW, category: 'ON_HOLD' });
    expect(current.transitions).toHaveLength(DEFAULT_TRANSITIONS.length);
    expect(draft).toEqual({
      ...current,
      transitions: [
        { fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, asksWhoMoves: false },
        { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.SOLVED, asksWhoMoves: true },
        { fromStatusId: ids.NEW, toStatusId: ids.CLOSED, asksWhoMoves: false },
      ],
    });
    expect((await workflows.findCurrent(PRODUCT)).unwrap().number).toBe(1);
    expect(workflows.outbox).toEqual([]);
  });

  it('takes the product and the statuses by any spelling of their ids', async () => {
    expectOk(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT.toUpperCase(), transitions: [{ fromStatusId: ids.NEW.toUpperCase(), toStatusId: ids.IN_PROGRESS.toUpperCase() }] }));
    expect(asked[0]?.draft.transitions).toEqual([{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, asksWhoMoves: false }]);
  });

  it('refuses a draft that could not be published, with the refusal of publishing it, asking nothing of the rules', async () => {
    expectErr(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT, transitions: [{ fromStatusId: ids.NEW, toStatusId: GHOST }] }), TransitionStatusNotAvailableError);
    expectErr(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT, transitions: [edge('NEW', 'WAITING_CUSTOMER')] }), ReopenStatusNotReferencedError);
    expect(asked).toEqual([]);
  });

  it.each<[string, ActorRef]>([
    ['a SUPERVISOR of the product', agent('SUPERVISOR')],
    ['an admin of another product', agent('PRODUCT_ADMIN', GHOST)],
  ])('refuses %s, asking nothing', async (_, actor) => {
    expectErr(await check.execute({ actor, productId: PRODUCT, transitions: [edge('NEW', 'IN_PROGRESS')] }), ProductAdministrationNotAllowedError);
    expect(asked).toEqual([]);
  });

  it('answers a product without a flow as not found', async () => {
    expectErr(await check.execute({ actor: agent('PRODUCT_ADMIN', GHOST), productId: GHOST, transitions: [edge('NEW', 'IN_PROGRESS')] }), ProductNotFoundError);
  });
});
