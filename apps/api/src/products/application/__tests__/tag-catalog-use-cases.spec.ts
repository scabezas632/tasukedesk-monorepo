import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTagCatalogRepository } from '../../../../test/in-memory/in-memory-tag-catalog.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { InvalidTagDataError, TagNameTakenError, TagNotFoundError } from '../../domain/tag.errors.js';
import { ListTags } from '../list-tags.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { AddTag, ArchiveTag, RecolorTag, RenameTag, RestoreTag } from '../tag-catalog-administration.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const memberOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT'): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADMIN_ID,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds: [],
});

describe('tag catalog use cases (ADR-0091 §1)', () => {
  let products: InMemoryProductRepository;
  let catalogs: InMemoryTagCatalogRepository;
  let add: AddTag;
  let rename: RenameTag;
  let recolor: RecolorTag;
  let archive: ArchiveTag;
  let restore: RestoreTag;
  let list: ListTags;
  let productId: string;
  let admin: ActorRef;
  const events = () => catalogs.outbox.map((e) => e.type);
  const stored = async (tagId: string) => (await catalogs.findByTag(tagId)).unwrap().tag(tagId);

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    catalogs = new InMemoryTagCatalogRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const [policy, uow] = [new ProductConfigurationPolicy(), new InMemoryUnitOfWork()];
    add = new AddTag(products, catalogs, policy, uow, contexts);
    rename = new RenameTag(catalogs, policy, uow, contexts);
    recolor = new RecolorTag(catalogs, policy, uow, contexts);
    archive = new ArchiveTag(catalogs, policy, uow, contexts);
    restore = new RestoreTag(catalogs, policy, uow, contexts);
    list = new ListTags(catalogs, new ProductMemberReadPolicy());
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    admin = memberOf(productId, 'PRODUCT_ADMIN');
  });

  describe('AddTag', () => {
    it('adds the tag, answering its id, with an event stamped with the acting admin and the correlation', async () => {
      const { tagId } = expectOk(await add.execute({ actor: admin, productId, name: 'Riesgo de churn', color: 'red', correlationId: 'corr-1' }));
      expect(await stored(tagId)).toEqual({ id: tagId, name: 'Riesgo de churn', color: 'red', archived: false });
      expect(catalogs.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['products.tag-added', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { productId, tagId }],
      ]);
    });

    it('takes an absent color as none, and finds the product by any spelling of its id', async () => {
      const { tagId } = expectOk(await add.execute({ actor: admin, productId: productId.toUpperCase(), name: 'Migración' }));
      expect((await stored(tagId))?.color).toBeNull();
    });

    it('answers a taken name with the holder, so an archived one can be restored', async () => {
      const { tagId } = expectOk(await add.execute({ actor: admin, productId, name: 'Churn' }));
      expectOk(await archive.execute({ actor: admin, tagId }));
      const taken = expectErr(await add.execute({ actor: admin, productId, name: 'CHURN' }), TagNameTakenError);
      expect([taken.tagId, taken.archived]).toEqual([tagId, true]);
    });

    it('is refused to anyone who is not PRODUCT_ADMIN of the product, before reading anything', async () => {
      for (const actor of [memberOf(productId, 'SUPERVISOR'), memberOf(productId, 'AGENT'), memberOf(OTHER_PRODUCT, 'PRODUCT_ADMIN')]) {
        expectErr(await add.execute({ actor, productId, name: 'Churn' }), ProductAdministrationNotAllowedError);
      }
      expect(events()).toEqual([]);
    });

    it('answers ProductNotFoundError for a product that does not exist or is not an id', async () => {
      expectErr(await add.execute({ actor: memberOf(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, name: 'Churn' }), ProductNotFoundError);
      expectErr(await add.execute({ actor: memberOf('ibu', 'PRODUCT_ADMIN'), productId: 'ibu', name: 'Churn' }), ProductNotFoundError);
    });

    it('retries a conflict on the catalog and decides again on the newer catalog', async () => {
      const save = catalogs.save.bind(catalogs);
      let failures = 1;
      catalogs.save = (catalog) => (failures-- > 0 ? Promise.resolve(Err(new ConcurrencyError('TagCatalog', productId))) : save(catalog));
      expectOk(await add.execute({ actor: admin, productId, name: 'Churn' }));
      expect(events()).toEqual(['products.tag-added']);
    });
  });

  describe('RenameTag, RecolorTag, ArchiveTag and RestoreTag', () => {
    let tagId: string;
    beforeEach(async () => {
      ({ tagId } = expectOk(await add.execute({ actor: admin, productId, name: 'Churn' })));
      catalogs.outbox.length = 0;
    });

    it('change the tag by its own id, in any letter case, recording one event each', async () => {
      expectOk(await rename.execute({ actor: admin, tagId: tagId.toUpperCase(), name: 'Riesgo de churn' }));
      expectOk(await recolor.execute({ actor: admin, tagId, color: 'orange' }));
      expectOk(await archive.execute({ actor: admin, tagId }));
      expectOk(await restore.execute({ actor: admin, tagId }));
      expect(await stored(tagId)).toEqual({ id: tagId, name: 'Riesgo de churn', color: 'orange', archived: false });
      expect(events()).toEqual(['products.tag-renamed', 'products.tag-recolored', 'products.tag-archived', 'products.tag-restored']);
    });

    it('answer TagNotFoundError for an unknown tag or a value that is not an id', async () => {
      for (const id of [GHOST, 'churn']) {
        expectErr(await rename.execute({ actor: admin, tagId: id, name: 'X' }), TagNotFoundError);
        expectErr(await recolor.execute({ actor: admin, tagId: id, color: null }), TagNotFoundError);
        expectErr(await archive.execute({ actor: admin, tagId: id }), TagNotFoundError);
        expectErr(await restore.execute({ actor: admin, tagId: id }), TagNotFoundError);
      }
    });

    it('are refused to anyone who is not PRODUCT_ADMIN of the tag\'s product', async () => {
      const agent = memberOf(productId, 'AGENT');
      expectErr(await rename.execute({ actor: agent, tagId, name: 'X' }), ProductAdministrationNotAllowedError);
      expectErr(await recolor.execute({ actor: agent, tagId, color: 'red' }), ProductAdministrationNotAllowedError);
      expectErr(await archive.execute({ actor: agent, tagId }), ProductAdministrationNotAllowedError);
      expectErr(await restore.execute({ actor: agent, tagId }), ProductAdministrationNotAllowedError);
      expect(events()).toEqual([]);
    });

    it('pass the aggregate refusals through', async () => {
      expectErr(await recolor.execute({ actor: admin, tagId, color: 'magenta' }), InvalidTagDataError);
    });

    it('rename and recolor an archived tag, which stays archived', async () => {
      expectOk(await archive.execute({ actor: admin, tagId }));
      expectOk(await rename.execute({ actor: admin, tagId, name: 'Otro' }));
      expectOk(await recolor.execute({ actor: admin, tagId, color: 'red' }));
      expect(await stored(tagId)).toEqual({ id: tagId, name: 'Otro', color: 'red', archived: true });
    });
  });

  describe('ListTags', () => {
    it('lets every member of the product read the whole catalog, archived tags included, in the order they were added', async () => {
      const churn = expectOk(await add.execute({ actor: admin, productId, name: 'Churn', color: 'red' })).tagId;
      const sales = expectOk(await add.execute({ actor: admin, productId, name: 'Ventas' })).tagId;
      expectOk(await archive.execute({ actor: admin, tagId: churn }));
      const { items } = expectOk(await list.execute({ actor: memberOf(productId, 'AGENT'), productId: productId.toUpperCase() }));
      expect(items).toEqual([
        { id: churn, productId, name: 'Churn', color: 'red', archived: true },
        { id: sales, productId, name: 'Ventas', color: null, archived: false },
      ]);
    });

    it('answers an empty catalog for a product without tags, and refuses a non-member', async () => {
      expect(expectOk(await list.execute({ actor: admin, productId })).items).toEqual([]);
      expectErr(await list.execute({ actor: memberOf(OTHER_PRODUCT, 'AGENT'), productId }), ProductAdministrationNotAllowedError);
    });
  });
});
