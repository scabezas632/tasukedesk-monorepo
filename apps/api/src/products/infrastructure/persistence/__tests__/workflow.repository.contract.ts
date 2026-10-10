import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import { Workflow } from '../../../domain/workflow.js';
import type { WorkflowRepository } from '../../../domain/workflow.repository.js';
import { OTHER_TENANT_ID, inTenant, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface WorkflowRepositoryWorld {
  readonly repository: WorkflowRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000dd';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function workflowRepositoryContract(make: () => Promise<WorkflowRepositoryWorld>): void {
  let world: WorkflowRepositoryWorld;
  let ctx: DomainContext;
  let catalog: StatusCatalog;
  let ids: ReturnType<typeof StatusCatalog.seed>['ids'];
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    ({ catalog, ids } = StatusCatalog.seed(PRODUCT, ctx));
  });
  const version = (number: number, productId = PRODUCT, conditions = {}): Workflow =>
    expectOk(Workflow.publish({ productId, basedOn: number === 1 ? null : number - 1, transitions: [{ fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, conditions }] }, catalog, ctx));

  describe('WorkflowRepository contract', () => {
    it('persists and reloads a version with every transition, its conditions and validators, and when it was published', async () => {
      const workflow = expectOk(
        Workflow.publish(
          {
            productId: PRODUCT,
            basedOn: null,
            transitions: [
              { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.SOLVED, validators: ['NO_OPEN_ESCALATIONS'], conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: [TEAM] } },
              { fromStatusId: ids.SOLVED, toStatusId: ids.CLOSED },
            ],
          },
          catalog,
          ctx,
        ),
      );
      expectOk(await world.repository.save(workflow));
      const reloaded = (await world.repository.findVersion(PRODUCT, 1)).unwrap();
      expect(reloaded.toSnapshot()).toEqual({ ...workflow.toSnapshot(), version: 1 });
    });

    it('answers None for a product without versions, and for a version that was never published', async () => {
      expect((await world.repository.findCurrent(PRODUCT)).isNone()).toBe(true);
      expectOk(await world.repository.save(version(1)));
      expect((await world.repository.findVersion(PRODUCT, 2)).isNone()).toBe(true);
    });

    it('answers the highest number as the current version and keeps every older one reachable', async () => {
      for (const number of [1, 2, 3]) expectOk(await world.repository.save(version(number)));
      expect((await world.repository.findCurrent(PRODUCT)).unwrap().number).toBe(3);
      expect((await world.repository.findVersion(PRODUCT, 1)).unwrap().number).toBe(1);
    });

    // ADR-0002: tickets keep the version they were created with, so publishing the next one must leave the others as they were.
    it('does not change an earlier version when the next one is published', async () => {
      expectOk(await world.repository.save(version(1)));
      const before = (await world.repository.findVersion(PRODUCT, 1)).unwrap().toSnapshot();
      expectOk(await world.repository.save(version(2, PRODUCT, { minimumRole: 'AGENT' })));
      expect((await world.repository.findVersion(PRODUCT, 1)).unwrap().toSnapshot()).toEqual(before);
    });

    it('keeps the versions of two products apart: both have a version 1', async () => {
      expectOk(await world.repository.save(version(1)));
      expectOk(await world.repository.save(version(1, OTHER_PRODUCT)));
      expect((await world.repository.findCurrent(OTHER_PRODUCT)).unwrap().productId).toBe(OTHER_PRODUCT);
    });

    it('refuses a second publication of the same number for a product with Err(ConcurrencyError), storing nothing of the second', async () => {
      const first = version(2);
      expectOk(await world.repository.save(first));
      const rival = version(2, PRODUCT, { assigneeOnly: true });
      expectErr(await world.repository.save(rival), ConcurrencyError);
      expect((await world.repository.findVersion(PRODUCT, 2)).unwrap().toSnapshot().id).toBe(first.id);
    });

  describe('WorkflowRepository isolation between tenants (ADR-0030)', () => {
    it('never reads the versions of another tenant, and numbers the versions of a product per tenant', async () => {
      expectOk(await world.repository.save(version(1)));
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findCurrent(PRODUCT)).isNone()).toBe(true);
        expect((await world.repository.findVersion(PRODUCT, 1)).isNone()).toBe(true);
        expectOk(await world.repository.save(version(1))); // the same number in another tenant never clashes
      });
      expect((await world.repository.findCurrent(PRODUCT)).unwrap().number).toBe(1);
    });
  });
  });
}

export { describe };
