import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, inTenant, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { CustomFieldCatalog } from '../../../domain/custom-field-catalog.js';
import { OrganizationCustomFieldCatalog } from '../../../domain/organization-custom-field-catalog.js';
import type { OrganizationCustomFieldDefinitionSnapshot } from '../../../domain/organization-custom-field-catalog.js';

const definitionOf = (organization: OrganizationCustomFieldCatalog, id: string): OrganizationCustomFieldDefinitionSnapshot => {
  const definition = organization.field(id);
  if (definition === undefined) throw new Error('missing organization field');
  return definition;
};
import type { CustomFieldCatalogRepository } from '../../../domain/custom-field-catalog.repository.js';

export interface CustomFieldCatalogRepositoryWorld {
  readonly repository: CustomFieldCatalogRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function customFieldCatalogRepositoryContract(make: () => Promise<CustomFieldCatalogRepositoryWorld>): void {
  let world: CustomFieldCatalogRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const opened = (productId = PRODUCT): CustomFieldCatalog => expectOk(CustomFieldCatalog.open(productId));
  const stored = async (productId = PRODUCT): Promise<CustomFieldCatalog> => (await world.repository.findByProduct(productId)).unwrap();

  /** A catalog with every kind of member: a SELECT controlling a TEXT, a checkbox with help, an archived field. */
  const aFullCatalog = (): CustomFieldCatalog => {
    const catalog = opened();
    const platform = expectOk(catalog.addField({ key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] }, ctx));
    expectOk(catalog.addField({ key: 'appVersion', label: 'Versión', type: 'TEXT', defaultRule: 'HIDDEN', condition: { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' } }, ctx));
    expectOk(catalog.addField({ key: 'urgent', label: 'Urgente', type: 'CHECKBOX', help: 'Si bloquea la obra', visibleToCustomer: false, sharedWithIntegrations: true }, ctx));
    const old = expectOk(catalog.addField({ key: 'legacy', label: 'Antiguo', type: 'DATE' }, ctx));
    expectOk(catalog.archiveField(old, ctx));
    return catalog;
  };

  describe('CustomFieldCatalogRepository contract', () => {
    it('persists and reloads every field with its options, condition, flags and order, and the version', async () => {
      const catalog = aFullCatalog();
      expectOk(await world.repository.save(catalog));
      expect((await stored()).toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
    });

    // ADR-0143 §2: a FILE field keeps its maxFiles and accepts; a field of another type stores neither, and an adopted FILE field reads them from the organization.
    it('persists and reloads a FILE field with its maxFiles and accepts, and a field of another type without either', async () => {
      const catalog = opened();
      const photo = expectOk(catalog.addField({ key: 'photo', label: 'Foto', type: 'FILE', maxFiles: 4, accepts: ['PDF', 'IMAGE'] }, ctx));
      expectOk(catalog.addField({ key: 'note', label: 'Nota', type: 'TEXT' }, ctx));
      const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
      const plans = expectOk(organization.addField({ key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 2 }, ctx));
      expectOk(catalog.adoptOrganizationField(definitionOf(organization, plans), {}, ctx, organization.fields()));
      expectOk(await world.repository.save(catalog));
      const again = await stored();
      expect(again.toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
      expect(again.field(photo)).toMatchObject({ type: 'FILE', maxFiles: 4, accepts: ['IMAGE', 'PDF'] });
      const snapshot = again.toSnapshot().fields;
      expect(snapshot.find((f) => f.key === 'note')).not.toHaveProperty('maxFiles');
      expect(snapshot.find((f) => f.id === plans)).not.toHaveProperty('maxFiles');
      expect(again.field(plans, organization.fields())).toMatchObject({ maxFiles: 2, accepts: [] });
    });

    // ADR-0120 §2: an adopted field is stored with its scope, its fixed parts and the product part only; label, help and options stay in the organization.
    it('persists and reloads fields adopted from the organization, with their scope and a condition on one', async () => {
      const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
      const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] }, ctx));
      const vip = expectOk(organization.addField({ key: 'vip', label: 'VIP', type: 'CHECKBOX' }, ctx));
      const catalog = aFullCatalog();
      for (const id of [plan, vip]) expectOk(catalog.adoptOrganizationField(definitionOf(organization, id), { defaultRule: 'HIDDEN' }, ctx));
      expectOk(catalog.archiveField(vip, ctx));
      expectOk(catalog.addField({ key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId: plan, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx, organization.fields()));
      expectOk(await world.repository.save(catalog));
      const again = await stored();
      expect(again.toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
      expect(again.toSnapshot().fields.filter((f) => f.scope === 'ORGANIZATION').map((f) => [f.id, f.archived])).toEqual([
        [plan, false],
        [vip, true],
      ]);
      expect(again.field(plan, organization.fields())?.label).toBe('Plan');
    });

    it('answers None for a product without a catalog', async () => {
      expect((await world.repository.findByProduct('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('persists a later change on top of the stored version', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const catalog = await stored();
      const [first, second] = catalog.fields().filter((f) => !f.archived);
      expectOk(catalog.reorderFields(catalog.fields().filter((f) => !f.archived).map((f) => f.id).reverse(), ctx));
      expectOk(await world.repository.save(catalog));
      const again = await stored();
      expect(again.toSnapshot().version).toBe(2);
      expect(again.fields().map((f) => f.id).indexOf(first?.id ?? '')).toBeGreaterThan(again.fields().map((f) => f.id).indexOf(second?.id ?? ''));
    });

    it('keeps the catalogs of two products apart', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const other = opened(OTHER_PRODUCT);
      expectOk(other.addField({ key: 'platform', label: 'Plataforma', type: 'TEXT' }, ctx)); // the same key in another product is another field
      expectOk(await world.repository.save(other));
      expect((await stored(OTHER_PRODUCT)).fields()).toHaveLength(1);
      expect((await stored()).fields()).toHaveLength(4);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation for the same product', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const [a, b] = [await stored(), await stored()];
      expectOk(a.addField({ key: 'a', label: 'A', type: 'TEXT' }, ctx));
      expectOk(b.addField({ key: 'b', label: 'B', type: 'TEXT' }, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expectErr(await world.repository.save(aFullCatalog()), ConcurrencyError); // version 0 again: a second catalog for one product
    });

    // The reason the catalog is one aggregate: each admin's key is free in what they saw; both together would repeat it. The version decides.
    it('does not let two admins add the same key: the second write loses', async () => {
      expectOk(await world.repository.save(opened()));
      const [adminA, adminB] = [await stored(), await stored()];
      expectOk(adminA.addField({ key: 'projectId', label: 'Obra', type: 'TEXT' }, ctx));
      expectOk(adminB.addField({ key: 'PROJECTID', label: 'Obra', type: 'TEXT' }, ctx));
      expectOk(await world.repository.save(adminA));
      expectErr(await world.repository.save(adminB), ConcurrencyError);
      expect((await stored()).fields()).toHaveLength(1);
    });

    // ADR-0120 §7: what an organization archive or option change asks before writing, and the products its archive reaches.
    it('finds the catalogs that adopted an organization field, its entry active or archived, and never a field of the product with that id', async () => {
      const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
      const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx));
      const vip = expectOk(organization.addField({ key: 'vip', label: 'VIP', type: 'CHECKBOX' }, ctx));
      const using = opened();
      expectOk(using.adoptOrganizationField(definitionOf(organization, plan), {}, ctx));
      const stopped = opened(OTHER_PRODUCT);
      expectOk(stopped.adoptOrganizationField(definitionOf(organization, plan), {}, ctx));
      expectOk(stopped.adoptOrganizationField(definitionOf(organization, vip), {}, ctx));
      expectOk(stopped.archiveField(plan, ctx));
      for (const catalog of [using, stopped]) expectOk(await world.repository.save(catalog));
      expect((await world.repository.findAdopting(plan.toUpperCase())).map((c) => c.productId).sort()).toEqual([PRODUCT, OTHER_PRODUCT].sort());
      expect((await world.repository.findAdopting(vip)).map((c) => c.productId)).toEqual([OTHER_PRODUCT]);
      expect(await world.repository.findAdopting('00000000-0000-7000-8000-0000000000ff')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findAdopting(plan))).toEqual([]);
    });

    it('does not find a catalog whose field of the product has the id asked', async () => {
      const catalog = opened();
      const own = expectOk(catalog.addField({ key: 'own', label: 'Propio', type: 'TEXT' }, ctx));
      expectOk(await world.repository.save(catalog));
      expect(await world.repository.findAdopting(own)).toEqual([]);
    });

    // ADR-0120 §12: the organization page names, per field, the products using it, from one read.
    it('finds every catalog of the tenant with some adopted entry, and none with only fields of the product', async () => {
      const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
      const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx));
      const using = opened();
      expectOk(using.adoptOrganizationField(definitionOf(organization, plan), {}, ctx));
      const ownOnly = opened(OTHER_PRODUCT);
      expectOk(ownOnly.addField({ key: 'own', label: 'Propio', type: 'TEXT' }, ctx));
      for (const catalog of [using, ownOnly]) expectOk(await world.repository.save(catalog));
      expect((await world.repository.findWithAdoptedFields()).map((c) => c.productId)).toEqual([PRODUCT]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findWithAdoptedFields())).toEqual([]);
    });

    // ADR-0120 §5 «Unificar»: the field being unified, then the merged one beside the adopted entry that took its key.
    it('persists a field unifying into an organization field, and the merged field once it is unified', async () => {
      const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
      const orgPlan = definitionOf(organization, expectOk(organization.addField({ key: 'Plan', label: 'Plan', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App' }] }, ctx)));
      const catalog = aFullCatalog();
      const platform = catalog.fields().find((f) => f.key === 'platform')?.id as string;
      const target = { ...orgPlan, key: 'Platform' };
      expectOk(catalog.startUnification(platform, target, ctx));
      expectOk(await world.repository.save(catalog));
      const unifying = await stored();
      expect(unifying.field(platform)?.unifyingInto).toBe(orgPlan.id);
      expect(unifying.toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
      expectOk(unifying.completeUnification(platform, target, ctx, [target]));
      expectOk(await world.repository.save(unifying));
      const merged = await stored();
      expect(merged.toSnapshot()).toEqual({ ...unifying.toSnapshot(), version: 2 });
      expect(merged.field(platform)).toMatchObject({ archived: true, mergedInto: orgPlan.id });
      expect(merged.field(platform)).not.toHaveProperty('unifyingInto');
    });

    // ADR-0120 §5: the products whose own field could be unified with an organization field of that key.
    it('finds the catalogs with an own field of a key, in any letter case, never an adopted or a merged one', async () => {
      const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
      const shared = definitionOf(organization, expectOk(organization.addField({ key: 'shared', label: 'Compartido', type: 'TEXT' }, ctx)));
      const own = opened();
      expectOk(own.addField({ key: 'PlatForm', label: 'Plataforma', type: 'TEXT' }, ctx));
      const adopted = opened(OTHER_PRODUCT);
      expectOk(adopted.adoptOrganizationField({ ...shared, key: 'platform' }, {}, ctx));
      for (const catalog of [own, adopted]) expectOk(await world.repository.save(catalog));
      expect((await world.repository.findWithOwnFieldKey('platform')).map((c) => c.productId)).toEqual([PRODUCT]);
      expect(await world.repository.findWithOwnFieldKey('plat.*')).toEqual([]);
      expect(await world.repository.findWithOwnFieldKey('other')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findWithOwnFieldKey('platform'))).toEqual([]);
    });

    it('never reads or updates the catalog of a product of another tenant (ADR-0030)', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const catalog = await stored();
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findByProduct(PRODUCT))).isNone()).toBe(true);
      expectErr(
        await inTenant(OTHER_TENANT_ID, () => {
          expectOk(catalog.addField({ key: 'stolen', label: 'X', type: 'TEXT' }, ctx));
          return world.repository.save(catalog);
        }),
        ConcurrencyError,
      );
      expect((await stored()).toSnapshot().version).toBe(1);
    });
  });
}

export { describe };
