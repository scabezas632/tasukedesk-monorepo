import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition } from '../custom-field-catalog.js';
import { CustomFieldArchivedError, CustomFieldNotFoundError, CustomFieldSharedWithOrganizationError, InvalidCustomFieldDataError } from '../custom-field.errors.js';
import { MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS, OrganizationCustomFieldCatalog } from '../organization-custom-field-catalog.js';
import { OrganizationCustomFieldKeyTakenError, OrganizationCustomFieldLimitReachedError } from '../organization-custom-field.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const forget = (catalog: CustomFieldCatalog | OrganizationCustomFieldCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());
const PLAN = { key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] } as const;

/** A product with a static SELECT `plan` (REQUIRED, shared with integrations) and a TEXT `contract` that `plan` controls. */
function aProduct(): { catalog: CustomFieldCatalog; plan: string; contract: string } {
  const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
  const plan = expectOk(catalog.addField({ ...PLAN, defaultRule: 'REQUIRED', sharedWithIntegrations: true }, ctx()));
  const contract = expectOk(catalog.addField({ key: 'contract', label: 'Contrato', type: 'TEXT', condition: { fieldId: plan, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx()));
  forget(catalog);
  return { catalog, plan, contract };
}
const anOrganization = (): OrganizationCustomFieldCatalog => expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));

describe('promoting a product field to the organization (ADR-0120 §5)', () => {
  describe('CustomFieldCatalog.promoteToOrganization', () => {
    it('turns the entry into an ORGANIZATION one with the same id, keeping the product part and dropping label, help and options', () => {
      const { catalog, plan } = aProduct();
      const definition = expectOk(catalog.promoteToOrganization(plan, ctx()));
      expect(definition).toEqual({ id: plan, key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: PLAN.options, archived: false });
      expect(catalog.toSnapshot().fields[0]).toEqual({
        id: plan,
        scope: 'ORGANIZATION',
        key: 'plan',
        type: 'SELECT',
        fill: 'MANUAL',
        source: 'STATIC',
        trust: null,
        defaultRule: 'REQUIRED',
        visibleToCustomer: true,
        sharedWithIntegrations: true,
        archived: false,
        condition: null,
      });
    });

    it('keeps the order and the fields it controls: the controlled one still points to the same id', () => {
      const { catalog, plan, contract } = aProduct();
      const definition = expectOk(catalog.promoteToOrganization(plan, ctx()));
      expect(catalog.fields([definition]).map((f) => [f.id, f.scope ?? 'PRODUCT', f.label])).toEqual([
        [plan, 'ORGANIZATION', 'Plan'],
        [contract, 'PRODUCT', 'Contrato'],
      ]);
      expect(catalog.field(contract, [definition])?.condition).toEqual({ fieldId: plan, values: ['enterprise'], raiseTo: 'REQUIRED' });
    });

    it('keeps its own condition on a field of the product', () => {
      const { catalog, plan, contract } = aProduct();
      const definition = expectOk(catalog.promoteToOrganization(contract, ctx()));
      expect(definition).toMatchObject({ id: contract, key: 'contract', options: [] });
      expect(catalog.field(contract, [definition])).toMatchObject({ scope: 'ORGANIZATION', condition: { fieldId: plan } });
    });

    it('records no event of its own: the organization records the promotion', () => {
      const { catalog, plan } = aProduct();
      expectOk(catalog.promoteToOrganization(plan, ctx()));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('refuses a field it does not have, an archived one and one already adopted from the organization, changing nothing', () => {
      const { catalog, plan, contract } = aProduct();
      expectErr(catalog.promoteToOrganization('00000000-0000-7000-8000-0000000000ff', ctx()), CustomFieldNotFoundError);
      expectOk(catalog.archiveField(contract, ctx()));
      expectErr(catalog.promoteToOrganization(contract, ctx()), CustomFieldArchivedError);
      const definition = expectOk(catalog.promoteToOrganization(plan, ctx()));
      const before = catalog.toSnapshot();
      expectErr(catalog.promoteToOrganization(plan, ctx(), [definition]), CustomFieldSharedWithOrganizationError);
      expect(catalog.toSnapshot()).toEqual(before);
    });
  });

  describe('OrganizationCustomFieldCatalog.promoteField', () => {
    const definitionOf = (): AdoptableCustomFieldDefinition => {
      const { catalog, plan } = aProduct();
      return expectOk(catalog.promoteToOrganization(plan, ctx()));
    };

    it('adds the field with the same id, its definition data and its options, recording the promotion with the field id, key and product only', () => {
      const organization = anOrganization();
      const definition = definitionOf();
      expectOk(organization.promoteField(definition, PRODUCT, ctx()));
      expect(organization.fields()).toEqual([definition]);
      expect(organization.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.organization-custom-field-promoted', { fieldId: definition.id, key: 'plan', productId: PRODUCT }]]);
    });

    it('refuses a key the organization already has, active or archived, without regard to letter case', () => {
      const organization = anOrganization();
      const other = expectOk(organization.addField({ ...PLAN, key: 'PLAN' }, ctx()));
      expectErr(organization.promoteField(definitionOf(), PRODUCT, ctx()), OrganizationCustomFieldKeyTakenError);
      expectOk(organization.archiveField(other, ctx()));
      forget(organization);
      expectErr(organization.promoteField(definitionOf(), PRODUCT, ctx()), OrganizationCustomFieldKeyTakenError);
      expect(organization.peekEvents()).toEqual([]);
    });

    it('refuses an id the organization already has', () => {
      const organization = anOrganization();
      const definition = definitionOf();
      expectOk(organization.promoteField(definition, PRODUCT, ctx()));
      expectErr(organization.promoteField({ ...definition, key: 'other' }, PRODUCT, ctx()), OrganizationCustomFieldKeyTakenError);
    });

    it(`refuses past ${MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS} active fields`, () => {
      const organization = anOrganization();
      for (let i = 0; i < MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS; i += 1) expectOk(organization.addField({ key: `f${i}`, label: `F${i}`, type: 'TEXT' }, ctx()));
      expect(expectErr(organization.promoteField(definitionOf(), PRODUCT, ctx()), OrganizationCustomFieldLimitReachedError).limit).toBe(MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS);
    });

    it('refuses a product id that is not an id', () => {
      const organization = anOrganization();
      expect(expectErr(organization.promoteField(definitionOf(), 'nope', ctx()), InvalidCustomFieldDataError).field).toBe('productId');
    });
  });
});
