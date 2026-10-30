import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaCompanyDirectory } from '../../../../test/fakes/fake-sla-company-directory.js';
import { InMemoryCompanyTagAssignments } from '../../../../test/in-memory/in-memory-company-tag-assignments.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTagCatalogRepository } from '../../../../test/in-memory/in-memory-tag-catalog.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError, SlaCompanyNotFoundError } from '../../domain/product.errors.js';
import { CompanyTagLimitReachedError, CompanyTagNotAvailableError } from '../../domain/tag.errors.js';
import { GetCompanyTags, ListCompanyTagAssignments, SetCompanyTags } from '../company-tags.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { AddTag, ArchiveTag } from '../tag-catalog-administration.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const ACME = '00000000-0000-7000-8000-0000000000c1';
const GLOBEX = '00000000-0000-7000-8000-0000000000c2';
const GHOST = '00000000-0000-7000-8000-0000000000ee';

const agent = (memberships: readonly { productId: string; role: ProductRole }[], tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin, memberships, teamIds: [] });
const member = (productId: string, role: ProductRole): ActorRef => agent([{ productId, role }]);

describe('the tags of a company, per company and product (ADR-0091 §3)', () => {
  let products: InMemoryProductRepository;
  let catalogs: InMemoryTagCatalogRepository;
  let assignments: InMemoryCompanyTagAssignments;
  let companies: FakeSlaCompanyDirectory;
  let productId: string;
  let otherProductId: string;
  let admin: ActorRef;
  let churn: string;
  let migration: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const uow = new InMemoryUnitOfWork();
  const config = new ProductConfigurationPolicy();
  const reads = new ProductMemberReadPolicy();

  const set = () => new SetCompanyTags(products, catalogs, assignments, companies, config, uow, contexts);
  const list = () => new ListCompanyTagAssignments(assignments, companies, reads);
  const ofCompany = () => new GetCompanyTags(products, assignments, companies);
  const addTag = async (product: string, name: string): Promise<string> => expectOk(await new AddTag(products, catalogs, config, uow, contexts).execute({ actor: member(product, 'PRODUCT_ADMIN'), productId: product, name })).tagId;
  const companyEvents = () => catalogs.outbox.filter((e) => e.type === 'products.company-tags-changed');

  const seedProduct = async (prefix: string, name: string): Promise<string> => {
    const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    return product.id;
  };

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    catalogs = new InMemoryTagCatalogRepository();
    assignments = new InMemoryCompanyTagAssignments();
    companies = new FakeSlaCompanyDirectory();
    companies.companies.set(ACME, 'Acme').set(GLOBEX, 'Globex');
    productId = await seedProduct('IBU', 'iBuilder');
    otherProductId = await seedProduct('FIN', 'Finance');
    admin = member(productId, 'PRODUCT_ADMIN');
    churn = await addTag(productId, 'Riesgo de churn');
    migration = await addTag(productId, 'En migración');
  });

  describe('SetCompanyTags', () => {
    it('sets the whole set of the company in the product, recording the set with ids only, stamped with the admin and the correlation', async () => {
      expect(expectOk(await set().execute({ actor: admin, productId: productId.toUpperCase(), companyId: ACME.toUpperCase(), tagIds: [churn.toUpperCase(), migration], correlationId: 'corr-1' }))).toEqual({ tagIds: [churn, migration] });
      expect(await assignments.tagsOf(productId, ACME)).toEqual([churn, migration]);
      expect(companyEvents().map((e) => [e.aggregateType, e.aggregateId, e.actor, e.correlationId, e.payload])).toEqual([
        ['TagCatalog', productId, { type: 'AGENT', id: ADA }, 'corr-1', { companyId: ACME, productId, tagIds: [churn, migration] }],
      ]);
    });

    it('replaces the set and clears it with an empty one', async () => {
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [churn, migration] }));
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [migration] }));
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [] }));
      expect(await assignments.tagsOf(productId, ACME)).toEqual([]);
      expect(companyEvents().map((e) => e.payload)).toEqual([
        { companyId: ACME, productId, tagIds: [churn, migration] },
        { companyId: ACME, productId, tagIds: [migration] },
        { companyId: ACME, productId, tagIds: [] },
      ]);
    });

    it('is idempotent: the set the company already has, in any order, or clearing none, records and writes nothing', async () => {
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [churn, migration] }));
      const before = catalogs.outbox.length;
      expect(expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [migration, churn] }))).toEqual({ tagIds: [churn, migration] });
      expectOk(await set().execute({ actor: admin, productId, companyId: GLOBEX, tagIds: [] }));
      expect(catalogs.outbox.length).toBe(before);
    });

    it('adds only active tags of the product, but lets the company keep one archived since', async () => {
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [churn] }));
      expectOk(await new ArchiveTag(catalogs, config, uow, contexts).execute({ actor: admin, tagId: churn }));
      expectErr(await set().execute({ actor: admin, productId, companyId: GLOBEX, tagIds: [churn] }), CompanyTagNotAvailableError);
      expect(expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [churn, migration] }))).toEqual({ tagIds: [churn, migration] });
      const foreign = await addTag(otherProductId, 'Riesgo de churn');
      expectErr(await set().execute({ actor: admin, productId, companyId: GLOBEX, tagIds: [foreign] }), CompanyTagNotAvailableError);
      expectErr(await set().execute({ actor: admin, productId, companyId: GLOBEX, tagIds: [GHOST] }), CompanyTagNotAvailableError);
      expect(await assignments.tagsOf(productId, GLOBEX)).toEqual([]);
    });

    it('refuses a set of more than 50 tags whole', async () => {
      const many = [migration];
      for (let i = 0; i < 50; i += 1) many.push(await addTag(productId, `Tag ${i}`));
      expect(expectErr(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: many }), CompanyTagLimitReachedError).limit).toBe(50);
      expect(await assignments.tagsOf(productId, ACME)).toEqual([]);
    });

    it('lets only the PRODUCT_ADMIN of the product change them', async () => {
      for (const actor of [member(productId, 'SUPERVISOR'), member(productId, 'AGENT'), member(otherProductId, 'PRODUCT_ADMIN'), agent([], true)]) {
        expectErr(await set().execute({ actor, productId, companyId: ACME, tagIds: [churn] }), ProductAdministrationNotAllowedError);
      }
      expect(companyEvents()).toEqual([]);
    });

    it('refuses a company that does not exist in the organization and a product that does not exist', async () => {
      expectErr(await set().execute({ actor: admin, productId, companyId: GHOST, tagIds: [churn] }), SlaCompanyNotFoundError);
      expectErr(await set().execute({ actor: admin, productId, companyId: 'acme', tagIds: [churn] }), SlaCompanyNotFoundError);
      expectErr(await set().execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, companyId: ACME, tagIds: [] }), ProductNotFoundError);
      expect(companyEvents()).toEqual([]);
    });

    it('decides again on a newer catalog when a concurrent change wins the race (the archiving of a tag cannot slip in)', async () => {
      const save = catalogs.save.bind(catalogs);
      let lost = false;
      catalogs.save = async (catalog) => {
        if (lost) return save(catalog);
        lost = true;
        // Another admin archives the tag between this load and this save.
        expectOk(await new ArchiveTag(catalogs, config, uow, contexts).execute({ actor: admin, tagId: migration }));
        return Err(new ConcurrencyError('TagCatalog', productId));
      };
      expectErr(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [migration] }), CompanyTagNotAvailableError);
      expect(await assignments.tagsOf(productId, ACME)).toEqual([]);
    });
  });

  describe('ListCompanyTagAssignments (the companies with tags in a product)', () => {
    it('pages the companies with tags, newest company first, for every member of the product', async () => {
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [churn] }));
      expectOk(await set().execute({ actor: admin, productId, companyId: GLOBEX, tagIds: [migration, churn] }));
      const first = expectOk(await list().execute({ actor: member(productId, 'AGENT'), productId, limit: 1 }));
      expect(first.items).toEqual([{ companyId: GLOBEX, companyName: 'Globex', tagIds: [migration, churn] }]);
      expect(expectOk(await list().execute({ actor: member(productId, 'AGENT'), productId, limit: 1, cursor: first.nextCursor ?? '' }))).toEqual({
        items: [{ companyId: ACME, companyName: 'Acme', tagIds: [churn] }],
        nextCursor: null,
      });
    });

    it('is read by the members of the product only, and refuses a page that cannot exist', async () => {
      expectErr(await list().execute({ actor: member(otherProductId, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
      expectErr(await list().execute({ actor: agent([], true), productId }), ProductAdministrationNotAllowedError);
      expectErr(await list().execute({ actor: member(productId, 'AGENT'), productId, limit: 0 }), InvalidListQueryError);
    });
  });

  describe('GetCompanyTags (the page of a company)', () => {
    it('answers the tags of the company in each product the caller holds a role in, empty where it has none, by product name', async () => {
      expectOk(await set().execute({ actor: admin, productId, companyId: ACME, tagIds: [churn] }));
      const actor = agent([{ productId, role: 'AGENT' }, { productId: otherProductId, role: 'AGENT' }]);
      expect(expectOk(await ofCompany().execute({ actor, companyId: ACME.toUpperCase() }))).toEqual({
        items: [
          { productId: otherProductId, productName: 'Finance', tagIds: [] },
          { productId, productName: 'iBuilder', tagIds: [churn] },
        ],
      });
      expect(expectOk(await ofCompany().execute({ actor: member(otherProductId, 'AGENT'), companyId: ACME }))).toEqual({ items: [{ productId: otherProductId, productName: 'Finance', tagIds: [] }] });
      expect(expectOk(await ofCompany().execute({ actor: agent([], true), companyId: ACME }))).toEqual({ items: [] });
    });

    it('refuses a company that does not exist in the organization', async () => {
      expectErr(await ofCompany().execute({ actor: admin, companyId: GHOST }), SlaCompanyNotFoundError);
    });
  });
});
