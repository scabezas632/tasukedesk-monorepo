import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryWorkflowReader } from '../../../../test/in-memory/in-memory-workflow.reader.js';
import { InMemoryWorkflowRepository } from '../../../../test/in-memory/in-memory-workflow.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeNumberCursor } from '../../../shared/application/page-query.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { StatusCatalog } from '../../domain/status-catalog.js';
import { WorkflowVersionNotFoundError } from '../../domain/workflow.errors.js';
import { Workflow } from '../../domain/workflow.js';
import { GetWorkflowVersion } from '../get-workflow-version.js';
import { ListWorkflowVersions } from '../list-workflow-versions.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-00000000ab0a'; // an id WITH letters: its upper case is another text
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  platformAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});
const adminOfProduct = agentWith([PRODUCT, 'PRODUCT_ADMIN']);

/**
 * Reading the workflow versions (ADR-0017, ADR-0027): the flow is configuration of the product, so it is read by everybody who holds a role in the product (ADR-0038: tickets keep
 * the version they were created with). The platform mark does not run a product it has no membership in. The policy answers before the store is asked.
 */
describe('reading the workflow versions: ListWorkflowVersions and GetWorkflowVersion', () => {
  let repository: InMemoryWorkflowRepository;
  let reader: InMemoryWorkflowReader;
  let list: ListWorkflowVersions;
  let get: GetWorkflowVersion;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryWorkflowRepository();
    reader = new InMemoryWorkflowReader(repository);
    const policy = new ProductMemberReadPolicy();
    list = new ListWorkflowVersions(reader, policy);
    get = new GetWorkflowVersion(reader, policy);
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  /** Stores version 1 of a product and `more` versions on top: answers their numbers. */
  const seed = async (productId = PRODUCT, more = 0): Promise<number[]> => {
    const seeded = StatusCatalog.seed(productId, ctx);
    expectOk(await repository.save(Workflow.seedDefault(productId, seeded.ids, seeded.catalog, ctx)));
    for (let basedOn = 1; basedOn <= more; basedOn += 1) {
      const next = expectOk(Workflow.publish({ productId, basedOn, transitions: [{ fromStatusId: seeded.ids.NEW, toStatusId: seeded.ids.IN_PROGRESS }] }, seeded.catalog, ctx));
      expectOk(await repository.save(next));
    }
    return Array.from({ length: more + 1 }, (_, i) => i + 1);
  };

  describe('who may', () => {
    it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR']])('answers every version, in a list and by number, to %s of the product (ADR-0038)', async (_, role) => {
      await seed(PRODUCT, 1);
      const actor = agentWith([PRODUCT, role]);
      expect(expectOk(await list.execute({ actor, productId: PRODUCT })).items.map((row) => row.number)).toEqual([2, 1]);
      expect(expectOk(await get.execute({ actor, productId: PRODUCT, number: '1' })).number).toBe(1);
    });

    it.each<[string, ActorRef]>([
      ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
      ['a platform admin without a membership', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: true, memberships: [], teamIds: [] }],
      ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
      ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
    ])('refuses %s, before the store is asked', async (_, actor) => {
      await seed();
      const asked = [vi.spyOn(reader, 'page'), vi.spyOn(reader, 'findVersion')];
      expect(expectErr(await list.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
      expectErr(await get.execute({ actor, productId: PRODUCT, number: '1' }), ProductAdministrationNotAllowedError);
      for (const spy of asked) expect(spy).not.toHaveBeenCalled();
    });

    it('refuses the same way a product that does not exist: it is no oracle for outsiders', async () => {
      const ghost = '00000000-0000-7000-8000-0000000000ee';
      expectErr(await list.execute({ actor: agentWith([OTHER, 'PRODUCT_ADMIN']), productId: ghost }), ProductAdministrationNotAllowedError);
      expectErr(await get.execute({ actor: agentWith([OTHER, 'PRODUCT_ADMIN']), productId: ghost, number: '1' }), ProductAdministrationNotAllowedError);
    });
  });

  describe('ListWorkflowVersions', () => {
    it('answers the versions of the product newest first, a page at a time, none of another product, with a cursor to the rest and none after the last page', async () => {
      await seed(PRODUCT, 2); // 1, 2, 3
      await seed(OTHER, 1);
      const first = expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT, limit: 2 }));
      expect(first.items.map((row) => row.number)).toEqual([3, 2]);
      expect(first.nextCursor).toBe(encodeNumberCursor(2));
      const second = expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT, limit: 2, ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }) }));
      expect(second.items.map((row) => row.number)).toEqual([1]);
      expect(second.nextCursor).toBeNull();
    });

    it('answers an empty page for a product that has no version', async () => {
      expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT }))).toEqual({ items: [], nextCursor: null });
    });

    it('finds the product by any spelling of its id', async () => {
      await seed(PRODUCT, 1);
      expect(expectOk(await list.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT.toUpperCase() })).items.map((row) => row.number)).toEqual([2, 1]);
    });

    it.each([
      ['a limit of zero', { limit: 0 }, 'limit'],
      ['a limit over 100', { limit: 101 }, 'limit'],
      ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
    ] as const)('refuses %s naming the field and never the value', async (_, query, field) => {
      const refused = expectErr(await list.execute({ actor: adminOfProduct, productId: PRODUCT, ...query }), InvalidListQueryError);
      expect(refused.field).toBe(field);
      expect(refused.message).not.toContain('not-a-cursor');
    });
  });

  describe('GetWorkflowVersion', () => {
    it('answers one version in full, to the PRODUCT_ADMIN of its product, by the number of the version as text', async () => {
      await seed(PRODUCT, 1);
      const version = expectOk(await get.execute({ actor: adminOfProduct, productId: PRODUCT, number: '2' }));
      expect([version.number, version.transitions.length]).toEqual([2, 1]);
      expect(expectOk(await get.execute({ actor: adminOfProduct, productId: PRODUCT, number: '1' })).transitions).toHaveLength(11);
    });

    it('finds the product by any spelling of its id', async () => {
      await seed(PRODUCT);
      expect(expectOk(await get.execute({ actor: agentWith([PRODUCT, 'PRODUCT_ADMIN']), productId: PRODUCT.toUpperCase(), number: '1' })).productId).toBe(PRODUCT);
    });

    it.each(['2', '0', '-1', '1.5', '01', '1e0', ' 1', '1 ', 'one', '', '9007199254740993', 'ada@example.test'])('answers WorkflowVersionNotFoundError for the number %j, without asking the store about what is not a number or repeating it', async (number) => {
      await seed(PRODUCT);
      const asked = vi.spyOn(reader, 'findVersion');
      const refused = expectErr(await get.execute({ actor: adminOfProduct, productId: PRODUCT, number }), WorkflowVersionNotFoundError);
      expect(refused.message).not.toContain('ada@example.test');
      if (!/^[1-9]\d{0,14}$/.test(number)) expect(asked).not.toHaveBeenCalled();
    });

    it('answers WorkflowVersionNotFoundError for a product that is not an id, without asking the store', async () => {
      const asked = vi.spyOn(reader, 'findVersion');
      const odd = agentWith(['ada@example.test', 'PRODUCT_ADMIN']);
      expect(expectErr(await get.execute({ actor: odd, productId: 'ada@example.test', number: '1' }), WorkflowVersionNotFoundError).message).not.toContain('ada@example.test');
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
