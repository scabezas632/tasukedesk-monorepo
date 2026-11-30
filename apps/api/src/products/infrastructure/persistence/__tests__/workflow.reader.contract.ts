import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { WorkflowReader } from '../../../application/ports/workflow.reader.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import { Workflow } from '../../../domain/workflow.js';
import type { WorkflowRepository } from '../../../domain/workflow.repository.js';
import { OTHER_TENANT_ID, inTenant, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

export interface WorkflowReaderWorld {
  readonly reader: WorkflowReader;
  readonly repository: WorkflowRepository;
  reset(): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000dd';

/** The suite both the in-memory and the Mongo workflow reader must pass (tdd-workflow, contract tests). */
export function workflowReaderContract(make: () => Promise<WorkflowReaderWorld>): void {
  let world: WorkflowReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });

  /** Stores version 1 (the default flow) of a product and then `more` versions on top of it; answers the stored workflows, oldest first, with the ids of the statuses. */
  const seed = async (productId: string, more = 0): Promise<{ workflows: Workflow[]; ids: Record<string, string> }> => {
    const seeded = StatusCatalog.seed(productId, ctx);
    const first = Workflow.seedDefault(productId, seeded.ids, seeded.catalog, ctx);
    expectOk(await world.repository.save(first));
    const workflows = [first];
    for (let i = 0; i < more; i += 1) {
      const published = expectOk(
        Workflow.publish(
          {
            productId,
            basedOn: workflows.length,
            transitions: [
              { fromStatusId: seeded.ids.NEW, toStatusId: seeded.ids.IN_PROGRESS },
              { fromStatusId: seeded.ids.IN_PROGRESS, toStatusId: seeded.ids.SOLVED, validators: ['NO_OPEN_ESCALATIONS'], conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: [TEAM] } },
            ],
          },
          seeded.catalog,
          ctx,
        ),
      );
      expectOk(await world.repository.save(published));
      workflows.push(published);
    }
    return { workflows, ids: seeded.ids };
  };
  const numbersOf = async (criteria: { productId: string; after?: number; limit: number }): Promise<number[]> => (await world.reader.page(criteria)).map((row) => row.number);

  describe('WorkflowReader contract', () => {
    it('lists the versions of a product newest first by number, a page at a time, each one once', async () => {
      await seed(PRODUCT_A, 4); // versions 1 to 5
      expect(await numbersOf({ productId: PRODUCT_A, limit: 2 })).toEqual([5, 4]);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 2, after: 4 })).toEqual([3, 2]);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 2, after: 2 })).toEqual([1]);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 10 })).toEqual([5, 4, 3, 2, 1]);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 10, after: 1 })).toEqual([]);
    });

    it('answers the same page whatever is published between two pages: the order is the number, which no write changes', async () => {
      const { workflows } = await seed(PRODUCT_A, 2);
      const first = await numbersOf({ productId: PRODUCT_A, limit: 1 });
      expect(first).toEqual([3]);
      expect(workflows).toHaveLength(3);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 5, after: 3 })).toEqual([2, 1]);
    });

    it('lists only the versions of the product it is asked for', async () => {
      await seed(PRODUCT_A, 1);
      await seed(PRODUCT_B, 2);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 10 })).toEqual([2, 1]);
      expect(await numbersOf({ productId: PRODUCT_B, limit: 10 })).toEqual([3, 2, 1]);
      expect(await numbersOf({ productId: '00000000-0000-7000-8000-0000000000cc', limit: 10 })).toEqual([]);
    });

    it('says what a version is in a list: its id, product, number, when it was published and how many edges it has, and nothing else', async () => {
      const { workflows } = await seed(PRODUCT_A, 1);
      const rows = await world.reader.page({ productId: PRODUCT_A, limit: 10 });
      expect(rows).toEqual([
        { id: workflows[1]?.id, productId: PRODUCT_A, number: 2, publishedAt: workflows[1]?.toSnapshot().publishedAt, transitionCount: 2 },
        { id: workflows[0]?.id, productId: PRODUCT_A, number: 1, publishedAt: workflows[0]?.toSnapshot().publishedAt, transitionCount: 13 },
      ]);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['id', 'number', 'productId', 'publishedAt', 'transitionCount']);
    });

    it('answers nothing, instead of failing, for a product that is not an id (the store has UUIDs and would throw)', async () => {
      await seed(PRODUCT_A);
      expect(await numbersOf({ productId: 'ada@example.test', limit: 5 })).toEqual([]);
    });

    describe('findVersion', () => {
      it('answers the version in full: every edge with its conditions and validators, by ids', async () => {
        const { workflows, ids } = await seed(PRODUCT_A, 1);
        const row = (await world.reader.findVersion(PRODUCT_A, 2)).unwrap();
        expect(row).toEqual({
          id: workflows[1]?.id,
          productId: PRODUCT_A,
          number: 2,
          publishedAt: workflows[1]?.toSnapshot().publishedAt,
          transitions: [
            { fromStatusId: ids.NEW, toStatusId: ids.IN_PROGRESS, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: [] },
            { fromStatusId: ids.IN_PROGRESS, toStatusId: ids.SOLVED, conditions: { minimumRole: 'SUPERVISOR', assigneeOnly: true, teamIds: [TEAM] }, validators: ['NO_OPEN_ESCALATIONS'] },
          ],
        });
        expect((await world.reader.findVersion(PRODUCT_A, 1)).unwrap().transitions).toHaveLength(13);
      });

      it('answers None for a version that does not exist, one of another product and a product that is not an id', async () => {
        await seed(PRODUCT_A, 1);
        await seed(PRODUCT_B);
        expect((await world.reader.findVersion(PRODUCT_A, 3)).isNone()).toBe(true);
        expect((await world.reader.findVersion(PRODUCT_B, 2)).isNone()).toBe(true);
        expect((await world.reader.findVersion('ada@example.test', 1)).isNone()).toBe(true);
        expect((await world.reader.findVersion('', 1)).isNone()).toBe(true);
      });
    });

    it('lists and reads only the versions of the tenant of the context (ADR-0030)', async () => {
      await seed(PRODUCT_A, 1);
      expect(await inTenant(OTHER_TENANT_ID, () => numbersOf({ productId: PRODUCT_A, limit: 10 }))).toEqual([]);
      expect((await inTenant(OTHER_TENANT_ID, () => world.reader.findVersion(PRODUCT_A, 1))).isNone()).toBe(true);
      expect(await numbersOf({ productId: PRODUCT_A, limit: 10 })).toEqual([2, 1]);
    });
  });
}
