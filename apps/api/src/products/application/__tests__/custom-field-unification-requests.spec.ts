import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryCustomFieldUnificationTickets } from '../../../../test/in-memory/in-memory-custom-field-unification-stores.js';
import { InMemoryCustomFieldUnificationRepository } from '../../../../test/in-memory/in-memory-custom-field-unification.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryProductReader } from '../../../../test/in-memory/in-memory-product.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { CustomFieldNotFoundError, CustomFieldUnificationIneligibleError, CustomFieldUnificationNotFoundError, CustomFieldUnifyingError } from '../../domain/custom-field.errors.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { OrganizationCustomFieldArchivedError, OrganizationCustomFieldNotFoundError } from '../../domain/organization-custom-field.errors.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { GetCustomFieldUnification, GetCustomFieldUnifications, RequestCustomFieldUnification } from '../custom-field-unification-requests.js';
import { UNIFY_CUSTOM_FIELD_TASK } from '../custom-field-unification-run.js';
import { ArchiveOrganizationCustomField, ChangeOrganizationCustomField, OrganizationCustomFieldPolicy } from '../organization-custom-field-administration.js';

const GHOST = '00000000-0000-7000-8000-0000000000ee';
const agent = (tenantAdmin: boolean, memberships: { productId: string; role: 'PRODUCT_ADMIN' }[] = []): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad01',
  tenantAdmin,
  memberships,
  teamIds: [],
});
const admin = agent(true);

describe('custom field unification requests (ADR-0120 §5 «Unificar», §6)', () => {
  let organizations: InMemoryOrganizationCustomFieldCatalogRepository;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let products: InMemoryProductRepository;
  let unifications: InMemoryCustomFieldUnificationRepository;
  let tickets: InMemoryCustomFieldUnificationTickets;
  let scheduler: InMemoryScheduler;
  let request: RequestCustomFieldUnification;
  let list: GetCustomFieldUnifications;
  let read: GetCustomFieldUnification;
  let ids: { org: string; archivedOrg: string; product: string; other: string; local: string; otherLocal: string };
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-24T10:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const nothingWritten = () => {
    expect(unifications.outbox).toEqual([]);
    expect(scheduler.tasks).toEqual([]);
  };

  beforeEach(async () => {
    organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    products = new InMemoryProductRepository();
    unifications = new InMemoryCustomFieldUnificationRepository();
    tickets = new InMemoryCustomFieldUnificationTickets();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const org = expectOk(organization.addField({ key: 'Plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'pro', label: 'Pro' }] }, ctx()));
    const archivedOrg = expectOk(organization.addField({ key: 'legacy', label: 'Antiguo', type: 'TEXT' }, ctx()));
    expectOk(organization.archiveField(archivedOrg, ctx()));
    expectOk(await organizations.save(organization));
    const productIds: string[] = [];
    const locals: string[] = [];
    for (const [name, prefix, type] of [['iBuilder', 'IBU', 'SELECT'], ['Obras', 'OBR', 'TEXT']] as const) {
      const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx()));
      expectOk(await products.save(product));
      const catalog = expectOk(CustomFieldCatalog.open(product.id));
      locals.push(expectOk(catalog.addField({ key: 'plan', label: 'Plan', type, ...(type === 'SELECT' ? { options: [{ value: 'pro', label: 'Pro' }] } : {}) }, ctx())));
      expectOk(await catalogs.save(catalog));
      productIds.push(product.id);
    }
    ids = { org, archivedOrg, product: productIds[0] as string, other: productIds[1] as string, local: locals[0] as string, otherLocal: locals[1] as string };
    for (let i = 0; i < 3; i += 1) tickets.hold(`t-${i}`, [{ fieldId: ids.local, key: 'plan', value: 'pro' }]);
    catalogs.outbox.length = 0;
    const policy = new OrganizationCustomFieldPolicy();
    const deps = { organizations, catalogs, products, unifications, tickets, scheduler, policy, unitOfWork: new InMemoryUnitOfWork(), contexts, clock: new FakeClock(new Date('2026-11-24T10:00:00.000Z')) };
    request = new RequestCustomFieldUnification(deps);
    list = new GetCustomFieldUnifications({ ...deps, productNames: new InMemoryProductReader(products) });
    read = new GetCustomFieldUnification(deps);
  });

  describe('RequestCustomFieldUnification', () => {
    it('marks the field as unifying, records the start with how many tickets hold a value, and schedules the task once', async () => {
      const view = expectOk(await request.execute({ actor: admin, fieldId: ids.org.toUpperCase(), productId: ids.product, localFieldId: ids.local, correlationId: 'corr-1' }));
      expect(view).toMatchObject({ productId: ids.product, localFieldId: ids.local, status: 'RUNNING', ticketsAtStart: 3, rewritten: { tickets: 0 } });
      expect((await catalogs.findByProduct(ids.product)).unwrap().field(ids.local)?.unifyingInto).toBe(ids.org);
      expect(unifications.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([
        ['products.organization-custom-field-unification-started', { unificationId: view.id, productId: ids.product, localFieldId: ids.local, fieldId: ids.org, key: 'Plan', tickets: 3 }, 'corr-1'],
      ]);
      expect(scheduler.tasks.map((t) => [t.type, t.payload, t.dedupeKey])).toEqual([[UNIFY_CUSTOM_FIELD_TASK, { unificationId: view.id }, `unify-custom-field:${view.id}`]]);
    });

    it('answers the running unification again for a repeated request, scheduling its task again only when none holds it', async () => {
      const first = expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
      const again = expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
      expect(again.id).toBe(first.id);
      expect(unifications.outbox).toHaveLength(1);
      expect(scheduler.tasks).toHaveLength(1);
    });

    it('answers the unification another request started meanwhile: the store keeps one running per field, and the retry reads the winner', async () => {
      const winner = expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
      const findRunningOf = unifications.findRunningOf.bind(unifications);
      let missed = false;
      unifications.findRunningOf = (id) => {
        if (missed) return findRunningOf(id);
        missed = true; // the first attempt read the store before the winner committed
        return Promise.resolve(None);
      };
      const loser = expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
      expect(loser.id).toBe(winner.id);
      expect(missed).toBe(true);
      expect(unifications.outbox.map((e) => e.type)).toEqual(['products.organization-custom-field-unification-started']);
      expect(new Set(scheduler.tasks.map((t) => t.dedupeKey))).toEqual(new Set([`unify-custom-field:${winner.id}`]));
    });

    it('decides on the organization field as each attempt reads it: a change that won the race makes the retry refuse the pair', async () => {
      const save = catalogs.save.bind(catalogs);
      let raced = false;
      catalogs.save = async (catalog) => {
        if (raced) return save(catalog);
        raced = true; // meanwhile the tenant admin removed the option the product's field has, and this attempt's write conflicts
        const organization = (await organizations.findByTenant(TEST_TENANT_ID)).unwrap();
        expectOk(organization.changeField(ids.org, { label: 'Plan', options: [{ value: 'basic', label: 'Básico' }] }, ctx()));
        expectOk(await organizations.save(organization));
        return Err(new ConcurrencyError('CustomFieldCatalog', catalog.productId));
      };
      expect(expectErr(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }), CustomFieldUnificationIneligibleError).reason).toBe('OPTIONS');
      nothingWritten();
    });

    it.each([
      ['a PRODUCT_ADMIN', () => ({ actor: agent(false, [{ productId: ids.product, role: 'PRODUCT_ADMIN' }]) }), ProductAdministrationNotAllowedError],
      ['an unknown organization field', () => ({ fieldId: GHOST }), OrganizationCustomFieldNotFoundError],
      ['an archived organization field', () => ({ fieldId: ids.archivedOrg }), OrganizationCustomFieldArchivedError],
      ['an unknown product', () => ({ productId: GHOST }), ProductNotFoundError],
      ['an unknown field of the product', () => ({ localFieldId: GHOST }), CustomFieldNotFoundError],
    ])('refuses %s, writing nothing', async (_name, change, error) => {
      expectErr(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local, ...change() }), error as abstract new (...args: never[]) => DomainError);
      nothingWritten();
    });

    it('refuses a field of another type, and one whose tickets hold a value the organization field lacks, naming why', async () => {
      expect(expectErr(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.other, localFieldId: ids.otherLocal }), CustomFieldUnificationIneligibleError).reason).toBe('TYPE');
      tickets.hold('t-old', [{ fieldId: ids.local, key: 'plan', value: 'enterprise' }]);
      expect(expectErr(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }), CustomFieldUnificationIneligibleError).reason).toBe('VALUES');
      expect((await catalogs.findByProduct(ids.product)).unwrap().field(ids.local)?.unifyingInto).toBeUndefined();
      nothingWritten();
    });
  });

  describe('reads (how many tickets, never which)', () => {
    it('lists the products with an own field of the key, eligible or not and why, with their ticket counts, and the unifications into the field', async () => {
      const started = expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
      const view = expectOk(await list.execute({ actor: admin, fieldId: ids.org }));
      expect(view.candidates).toEqual([{ productId: ids.other, name: 'Obras', localFieldId: ids.otherLocal, tickets: 0, eligible: false, reason: 'TYPE' }]);
      expect(view.unifications.map((u) => [u.id, u.status])).toEqual([[started.id, 'RUNNING']]);
      expect(JSON.stringify(view)).not.toMatch(/t-\d/);
    });

    it('offers a product whose field is eligible, with its count', async () => {
      const view = expectOk(await list.execute({ actor: admin, fieldId: ids.org }));
      expect(view.candidates.find((c) => c.productId === ids.product)).toEqual({ productId: ids.product, name: 'iBuilder', localFieldId: ids.local, tickets: 3, eligible: true });
    });

    it('answers a 404 for a unification id that is not an id, without asking the store', async () => {
      let asked = 0;
      const findById = unifications.findById.bind(unifications);
      unifications.findById = (id) => {
        asked += 1;
        return findById(id);
      };
      for (const id of ['not-an-id', '../x', '00000000-0000-7000-8000-0000000000e']) expectErr(await read.execute({ actor: admin, fieldId: ids.org, unificationId: id }), CustomFieldUnificationNotFoundError);
      expect(asked).toBe(0);
    });

    it('reads one unification of the field, a 404 for one of another field, and refuses anybody but the tenant admin', async () => {
      const started = expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
      expect(expectOk(await read.execute({ actor: admin, fieldId: ids.org, unificationId: started.id.toUpperCase() })).id).toBe(started.id);
      expectErr(await read.execute({ actor: admin, fieldId: ids.archivedOrg, unificationId: started.id }), CustomFieldUnificationNotFoundError);
      const productAdmin = agent(false, [{ productId: ids.product, role: 'PRODUCT_ADMIN' }]);
      expectErr(await read.execute({ actor: productAdmin, fieldId: ids.org, unificationId: started.id }), ProductAdministrationNotAllowedError);
      expectErr(await list.execute({ actor: productAdmin, fieldId: ids.org }), ProductAdministrationNotAllowedError);
    });
  });

  it('keeps the organization field read only while a unification into it runs (ADR-0120 §5)', async () => {
    expectOk(await request.execute({ actor: admin, fieldId: ids.org, productId: ids.product, localFieldId: ids.local }));
    const writeDeps = [organizations, catalogs, new InMemoryTopicTreeRepository(), new OrganizationCustomFieldPolicy(), new InMemoryUnitOfWork(), contexts, unifications] as const;
    expectErr(await new ChangeOrganizationCustomField(...writeDeps).execute({ actor: admin, fieldId: ids.org, field: { label: 'Otro', options: [{ value: 'basic', label: 'B' }, { value: 'pro', label: 'P' }] } }), CustomFieldUnifyingError);
    expectErr(await new ArchiveOrganizationCustomField(...writeDeps).execute({ actor: admin, fieldId: ids.org }), CustomFieldUnifyingError);
  });
});
