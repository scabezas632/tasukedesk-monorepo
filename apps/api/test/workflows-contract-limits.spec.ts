import { publishWorkflowVersionRequestSchema, workflowVersionSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { StatusCatalog } from '../src/products/domain/status-catalog.js';
import { TransitionValidator, Workflow } from '../src/products/domain/workflow.js';
import type { TransitionInput } from '../src/products/domain/workflow.js';
import { ProductRole, WORKING_PRODUCT_ROLES } from '../src/shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers and the sets they check are written twice. This is the gate between them: a request the
 * schema lets in is never refused by the domain for its size or its vocabulary alone (a 422 the contract did not announce), and where the wire is stricter on purpose (the
 * teams of an edge), the difference is pinned.
 */
describe('the limits of the workflows contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  /** A catalog with 40 more active OPEN statuses than the seed, so that a thousand different edges exist between them. */
  const world = (() => {
    const seeded = StatusCatalog.seed(PRODUCT, ctx);
    const snapshot = seeded.catalog.toSnapshot();
    const extra = Array.from({ length: 40 }, (_, i) => ({ id: `00000000-0000-7000-8000-${(0x1000 + i).toString(16).padStart(12, '0')}`, name: `Extra ${i}`, category: 'OPEN' as const, archived: false, syncRole: null }));
    const catalog = StatusCatalog.fromSnapshot({ ...snapshot, statuses: [...snapshot.statuses, ...extra] });
    const statusIds = catalog.toSnapshot().statuses.map((s) => s.id);
    return { catalog, ids: seeded.ids, statusIds };
  })();
  const edges = (count: number): TransitionInput[] => {
    const all: TransitionInput[] = [{ fromStatusId: world.ids.NEW, toStatusId: world.ids.IN_PROGRESS }]; // the REOPEN status is referenced
    for (const from of world.statusIds) {
      for (const to of world.statusIds) {
        if (from !== to && all.length < count && !(from === world.ids.NEW && to === world.ids.IN_PROGRESS) && !world.catalog.activeCategoryOf(to)?.startsWith('SOLVED')) all.push({ fromStatusId: from, toStatusId: to });
      }
    }
    return all;
  };
  const publishes = (transitions: TransitionInput[]): boolean => Workflow.publish({ productId: PRODUCT, basedOn: 1, transitions }, world.catalog, ctx).isOk();
  const wirePublishes = (transitions: unknown): boolean => publishWorkflowVersionRequestSchema.safeParse({ basedOnVersion: 1, transitions }).success;

  it('edges: a thousand, and not one more', () => {
    for (const [count, accepted] of [[1000, true], [1001, false]] as const) {
      expect(edges(count)).toHaveLength(count);
      expect(publishes(edges(count)), `domain ${count}`).toBe(accepted);
      expect(wirePublishes(edges(count)), `contract ${count}`).toBe(accepted);
    }
    expect(publishes([]), 'domain none').toBe(false);
    expect(wirePublishes([]), 'contract none').toBe(false);
  });

  it('roles: exactly the working roles of a product, in the request and in what is read (never VIEWER, ADR-0121)', () => {
    for (const minimumRole of [...Object.values(ProductRole), null, 'ROOT', 'agent']) {
      const accepted = minimumRole === null || (WORKING_PRODUCT_ROLES as readonly string[]).includes(minimumRole);
      const edge = { fromStatusId: world.ids.NEW, toStatusId: world.ids.IN_PROGRESS, conditions: { minimumRole } };
      expect(publishes([edge as TransitionInput]), `domain ${String(minimumRole)}`).toBe(accepted);
      expect(wirePublishes([edge]), `contract ${String(minimumRole)}`).toBe(accepted);
    }
  });

  it('validators: exactly the validators of the domain, in the request and in what is read', () => {
    for (const validator of [...Object.values(TransitionValidator), 'ANY']) {
      const accepted = (Object.values(TransitionValidator) as string[]).includes(validator);
      const edge = { fromStatusId: world.ids.NEW, toStatusId: world.ids.IN_PROGRESS, validators: [validator] };
      expect(publishes([edge]), `domain ${validator}`).toBe(accepted);
      expect(wirePublishes([edge]), `contract ${validator}`).toBe(accepted);
      const read = { id: PRODUCT, productId: PRODUCT, number: 1, publishedAt: '2026-10-07T12:00:00.000Z', transitions: [{ ...edge, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } }] };
      expect(workflowVersionSchema.safeParse(read).success, `read ${validator}`).toBe(accepted);
    }
  });

  // Where the wire is stricter on purpose: the domain has no bound on the teams of an edge (the use case checks that each one is the product's), the wire bounds it at 100.
  it('teams of an edge: the domain takes any number of different ones, the wire at most a hundred', () => {
    const teamIds = (count: number): string[] => Array.from({ length: count }, (_, i) => `00000000-0000-7000-8000-${(0x2000 + i).toString(16).padStart(12, '0')}`);
    const edge = (count: number) => ({ fromStatusId: world.ids.NEW, toStatusId: world.ids.IN_PROGRESS, conditions: { teamIds: teamIds(count) } });
    for (const [count, wire] of [[100, true], [101, false]] as const) {
      expect(publishes([edge(count)]), `domain ${count}`).toBe(true);
      expect(wirePublishes([edge(count)]), `contract ${count}`).toBe(wire);
    }
  });
});
