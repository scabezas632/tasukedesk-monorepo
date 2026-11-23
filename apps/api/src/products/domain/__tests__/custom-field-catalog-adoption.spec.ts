import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog, MAX_ACTIVE_CUSTOM_FIELDS, scopeOf } from '../custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot, EditableCustomFieldInput } from '../custom-field-catalog.js';
import { resolveCustomFieldForm } from '../custom-field-form.js';
import {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldSharedWithOrganizationError,
  InvalidCustomFieldDataError,
} from '../custom-field.errors.js';
import { OrganizationCustomFieldCatalog, productsBlockedByOrganizationChange } from '../organization-custom-field-catalog.js';
import type { OrganizationCustomFieldDefinitionSnapshot } from '../organization-custom-field-catalog.js';
import { OrganizationCustomFieldArchivedError } from '../organization-custom-field.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const eventsOf = (catalog: CustomFieldCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);
const forget = (catalog: CustomFieldCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());

/** An organization with a static SELECT `plan`, a CHECKBOX `vip` and a CONTEXT `companyId`. */
function anOrganization(): { organization: OrganizationCustomFieldCatalog; plan: OrganizationCustomFieldDefinitionSnapshot; vip: OrganizationCustomFieldDefinitionSnapshot; company: OrganizationCustomFieldDefinitionSnapshot } {
  const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
  const definition = (id: string): OrganizationCustomFieldDefinitionSnapshot => {
    const field = organization.field(id);
    if (field === undefined) throw new Error('missing field');
    return field;
  };
  const plan = expectOk(organization.addField({ key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] }, ctx()));
  const vip = expectOk(organization.addField({ key: 'vip', label: 'Cliente VIP', type: 'CHECKBOX' }, ctx()));
  const company = expectOk(organization.addField({ key: 'companyId', label: 'Empresa', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN' }, ctx()));
  return { organization, plan: definition(plan), vip: definition(vip), company: definition(company) };
}
const aCatalog = (productId = PRODUCT): CustomFieldCatalog => expectOk(CustomFieldCatalog.open(productId));
/** What a PUT of an adopted field sends: the shared part as it reads it, the product part as it wants it. */
const editableOf = (field: CustomFieldDefinitionSnapshot, change: Partial<EditableCustomFieldInput> = {}): EditableCustomFieldInput => ({
  label: field.label,
  help: field.help,
  options: field.options,
  defaultRule: field.defaultRule,
  visibleToCustomer: field.visibleToCustomer,
  sharedWithIntegrations: field.sharedWithIntegrations,
  condition: field.condition,
  ...change,
});

describe('CustomFieldCatalog adopting organization fields (ADR-0120 §2-§4, §7)', () => {
  describe('adoptOrganizationField', () => {
    it('adds an ORGANIZATION entry with the same field id and only the immutable parts; label, help and options are not copied', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, { defaultRule: 'HIDDEN' }, ctx()));
      expect(catalog.toSnapshot().fields).toEqual([
        { id: plan.id, scope: 'ORGANIZATION', key: 'plan', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, archived: false, condition: null },
      ]);
      expect(eventsOf(catalog)).toEqual([['products.custom-field-adopted', { productId: PRODUCT, fieldId: plan.id, key: 'plan' }]]);
    });

    it('reads the shared part from the organization definitions it is given', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expect(catalog.fields(organization.fields())).toEqual([
        { id: plan.id, scope: 'ORGANIZATION', key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: plan.options, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, archived: false, condition: null },
      ]);
      expect(catalog.field(plan.id, organization.fields())?.label).toBe('Plan');
    });

    it('reads an adopted field without its organization definition as archived, named by its key: never in a form', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expect(catalog.fields()).toEqual([expect.objectContaining({ id: plan.id, label: 'plan', help: null, options: [], archived: true })]);
    });

    it('reads a field the organization archived as archived in the product', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expectOk(organization.archiveField(plan.id, ctx()));
      expect(catalog.field(plan.id, organization.fields())?.archived).toBe(true);
    });

    it('keeps a CONTEXT field at OPTIONAL and invisible to the customer, refusing another default rule', () => {
      const { company } = anOrganization();
      const catalog = aCatalog();
      expect(expectErr(catalog.adoptOrganizationField(company, { defaultRule: 'HIDDEN' }, ctx()), InvalidCustomFieldDataError).field).toBe('defaultRule');
      expectOk(catalog.adoptOrganizationField(company, {}, ctx()));
      expect(catalog.toSnapshot().fields[0]).toMatchObject({ fill: 'CONTEXT', trust: 'TOKEN', defaultRule: 'OPTIONAL', visibleToCustomer: false });
    });

    it('is idempotent on an active adoption', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      forget(catalog);
      expectOk(catalog.adoptOrganizationField(plan, { defaultRule: 'REQUIRED' }, ctx()));
      expect(catalog.peekEvents()).toEqual([]);
      expect(catalog.toSnapshot().fields[0]?.defaultRule).toBe('OPTIONAL');
    });

    it('refuses a field the organization archived', () => {
      const { organization, plan } = anOrganization();
      expectOk(organization.archiveField(plan.id, ctx()));
      expectErr(aCatalog().adoptOrganizationField(organization.field(plan.id) as OrganizationCustomFieldDefinitionSnapshot, {}, ctx()), OrganizationCustomFieldArchivedError);
    });

    it('refuses a key a field of the product already has, archived ones included, without regard to letter case', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      const own = expectOk(catalog.addField({ key: 'PLAN', label: 'Plan propio', type: 'TEXT' }, ctx()));
      expectErr(catalog.adoptOrganizationField(plan, {}, ctx()), CustomFieldKeyTakenError);
      expectOk(catalog.archiveField(own, ctx()));
      expectErr(catalog.adoptOrganizationField(plan, {}, ctx()), CustomFieldKeyTakenError);
    });

    it('makes the key of an adopted field taken for the fields of the product', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expectErr(catalog.addField({ key: 'Plan', label: 'Plan', type: 'TEXT' }, ctx()), CustomFieldKeyTakenError);
    });

    it('counts an adopted active field in the 20 of the product (§4)', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      for (let i = 0; i < MAX_ACTIVE_CUSTOM_FIELDS; i += 1) expectOk(catalog.addField({ key: `f${i}`, label: `F${i}`, type: 'TEXT' }, ctx()));
      expectErr(catalog.adoptOrganizationField(plan, {}, ctx()), CustomFieldLimitReachedError);
      const fresh = aCatalog(OTHER_PRODUCT);
      expectOk(fresh.adoptOrganizationField(plan, {}, ctx()));
      for (let i = 1; i < MAX_ACTIVE_CUSTOM_FIELDS; i += 1) expectOk(fresh.addField({ key: `f${i}`, label: `F${i}`, type: 'TEXT' }, ctx()));
      expectErr(fresh.addField({ key: 'extra', label: 'X', type: 'TEXT' }, ctx()), CustomFieldLimitReachedError);
    });
  });

  describe('stop using and adopting again (§7)', () => {
    it('stops using by archiving only its entry, and adopting again restores the same entry with its product part', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, { defaultRule: 'REQUIRED' }, ctx()));
      expectOk(catalog.archiveField(plan.id, ctx()));
      expect(catalog.toSnapshot().fields[0]?.archived).toBe(true);
      forget(catalog);
      expectOk(catalog.adoptOrganizationField(plan, { defaultRule: 'HIDDEN' }, ctx()));
      expect(catalog.toSnapshot().fields).toHaveLength(1);
      expect(catalog.field(plan.id, organization.fields())).toMatchObject({ id: plan.id, archived: false, defaultRule: 'REQUIRED' });
      expect(eventsOf(catalog)).toEqual([['products.custom-field-restored', { productId: PRODUCT, fieldId: plan.id }]]);
    });

    it('adopts again only within the limit', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expectOk(catalog.archiveField(plan.id, ctx()));
      for (let i = 0; i < MAX_ACTIVE_CUSTOM_FIELDS; i += 1) expectOk(catalog.addField({ key: `f${i}`, label: `F${i}`, type: 'TEXT' }, ctx()));
      expectErr(catalog.adoptOrganizationField(plan, {}, ctx()), CustomFieldLimitReachedError);
    });

    it('refuses restoring an adopted field directly: it comes back by adopting it again', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expectOk(catalog.archiveField(plan.id, ctx()));
      expectErr(catalog.restoreField(plan.id, ctx()), CustomFieldSharedWithOrganizationError);
    });
  });

  // Writes read an adopted field the organization archived as archived, like reads do: a write given the organization definitions first settles the entry as
  // archived (its own event), so the limit, the order and the archived guard agree with what a form shows, and a later restore in the organization does not
  // bring it back to the product (§7).
  describe('writes after the organization archived an adopted field', () => {
    const archivedIn = (organization: OrganizationCustomFieldCatalog, id: string) => {
      expectOk(organization.archiveField(id, ctx()));
      return organization.fields();
    };

    it('does not count it in the limit of the product', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      for (let i = 1; i < MAX_ACTIVE_CUSTOM_FIELDS; i += 1) expectOk(catalog.addField({ key: `f${i}`, label: `F${i}`, type: 'TEXT' }, ctx()));
      const definitions = archivedIn(organization, plan.id);
      expectOk(catalog.addField({ key: 'extra', label: 'X', type: 'TEXT' }, ctx(), definitions));
      expect(catalog.toSnapshot().fields.find((f) => f.id === plan.id)?.archived).toBe(true);
      expect(() => CustomFieldCatalog.fromSnapshot(catalog.toSnapshot())).not.toThrow();
    });

    it('does not require it in a new order, and leaves it with the archived fields', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const a = expectOk(catalog.addField({ key: 'a', label: 'A', type: 'TEXT' }, ctx()));
      const b = expectOk(catalog.addField({ key: 'b', label: 'B', type: 'TEXT' }, ctx()));
      const definitions = archivedIn(organization, plan.id);
      expectOk(catalog.reorderFields([b, a], ctx(), definitions));
      expect(catalog.toSnapshot().fields.map((f) => f.id)).toEqual([b, a, plan.id]);
      expectErr(catalog.reorderFields([plan.id, a, b], ctx(), definitions), InvalidCustomFieldDataError);
    });

    it('refuses changing its product part as archived', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const field = catalog.field(plan.id, organization.fields());
      if (field === undefined) throw new Error('missing field');
      const definitions = archivedIn(organization, plan.id);
      expectErr(catalog.changeField(plan.id, editableOf(field, { defaultRule: 'REQUIRED' }), ctx(), definitions), CustomFieldArchivedError);
    });

    it('stops using it by settling its entry as archived, so restoring it in the organization does not bring it back', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      forget(catalog);
      expectOk(catalog.archiveField(plan.id, ctx(), archivedIn(organization, plan.id)));
      expect(eventsOf(catalog)).toEqual([['products.custom-field-archived', { productId: PRODUCT, fieldId: plan.id }]]);
      forget(catalog);
      expectOk(catalog.archiveField(plan.id, ctx(), organization.fields()));
      expect(eventsOf(catalog)).toEqual([]);
      expectOk(organization.restoreField(plan.id, ctx()));
      expect(catalog.field(plan.id, organization.fields())?.archived).toBe(true);
    });

    // ADR-0118 §5, ADR-0120 §7: a field that controls an active field is never archived, by the product nor by the organization. Only a race lets the
    // organization archive such a field; the entry then stays active in the stored catalog (reads still show it archived) until no active field depends on it.
    const withContract = () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const contract = expectOk(catalog.addField({ key: 'contract', label: 'C', type: 'TEXT', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()));
      forget(catalog);
      return { organization, plan, catalog, contract };
    };

    it('refuses stopping to use it while it controls an active field, as before the organization archived it', () => {
      const { organization, plan, catalog, contract } = withContract();
      expect(expectErr(catalog.archiveField(plan.id, ctx(), archivedIn(organization, plan.id)), CustomFieldControlsOthersError).dependentFieldId).toBe(contract);
      expect(catalog.toSnapshot().fields.find((f) => f.id === plan.id)?.archived).toBe(false);
    });

    it('never settles it while it controls an active field, so the stored catalog keeps its invariants, and settles it once nothing depends on it', () => {
      const { organization, plan, catalog, contract } = withContract();
      const definitions = archivedIn(organization, plan.id);
      expectOk(catalog.reorderFields([contract, plan.id], ctx(), definitions));
      expect(catalog.toSnapshot().fields.find((f) => f.id === plan.id)?.archived).toBe(false);
      expect(eventsOf(catalog)).toEqual([['products.custom-fields-reordered', { productId: PRODUCT }]]);
      expect(() => CustomFieldCatalog.fromSnapshot(catalog.toSnapshot())).not.toThrow();
      forget(catalog);
      const field = catalog.field(contract, definitions) as CustomFieldDefinitionSnapshot;
      expectOk(catalog.changeField(contract, editableOf(field, { condition: null }), ctx(), definitions));
      expectOk(catalog.reorderFields([contract], ctx(), definitions));
      expect(catalog.toSnapshot().fields.find((f) => f.id === plan.id)?.archived).toBe(true);
      expect(() => CustomFieldCatalog.fromSnapshot(catalog.toSnapshot())).not.toThrow();
    });
  });

  describe('changeField on an adopted field (§3)', () => {
    it('changes the product part when the shared part is the organization one, recording the field id only', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      forget(catalog);
      const field = catalog.field(plan.id, organization.fields()) as CustomFieldDefinitionSnapshot;
      expectOk(catalog.changeField(plan.id, editableOf(field, { defaultRule: 'REQUIRED', visibleToCustomer: false, sharedWithIntegrations: true }), ctx(), organization.fields()));
      expect(catalog.toSnapshot().fields[0]).toMatchObject({ defaultRule: 'REQUIRED', visibleToCustomer: false, sharedWithIntegrations: true });
      expect(catalog.toSnapshot().fields[0]).not.toHaveProperty('label');
      expect(eventsOf(catalog)).toEqual([['products.custom-field-changed', { productId: PRODUCT, fieldId: plan.id }]]);
    });

    it.each([
      ['label', { label: 'Mi plan' }],
      ['help', { help: 'Otra ayuda' }],
      ['options', { options: [{ value: 'basic', label: 'Básico' }] }],
    ] as const)('refuses a change of the shared %s with its own error', (_, change) => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const field = catalog.field(plan.id, organization.fields()) as CustomFieldDefinitionSnapshot;
      expectErr(catalog.changeField(plan.id, editableOf(field, change), ctx(), organization.fields()), CustomFieldSharedWithOrganizationError);
    });

    it('refuses any change when it is not given the organization definition to compare with', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const field = catalog.field(plan.id, organization.fields()) as CustomFieldDefinitionSnapshot;
      expectErr(catalog.changeField(plan.id, editableOf(field, { defaultRule: 'REQUIRED' }), ctx()), CustomFieldSharedWithOrganizationError);
    });
  });

  describe('conditions with adopted fields (§3: controller or controlled)', () => {
    it('lets an adopted static SELECT control a field of the product, checking the values against the organization options', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expectErr(
        catalog.addField({ key: 'contract', label: 'Contrato', type: 'TEXT', defaultRule: 'HIDDEN', condition: { fieldId: plan.id, values: ['gold'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()),
        CustomFieldConditionInvalidError,
      );
      const contract = expectOk(
        catalog.addField({ key: 'contract', label: 'Contrato', type: 'TEXT', defaultRule: 'HIDDEN', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()),
      );
      const form = resolveCustomFieldForm({ fields: catalog.fields(organization.fields()), topics: [], topicId: null, values: { plan: 'enterprise' } });
      expect(form.find((f) => f.fieldId === contract)?.rule).toBe('REQUIRED');
    });

    it('refuses an adopted SELECT as a controller when it is not given the organization definitions', () => {
      const { plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const error = expectErr(catalog.addField({ key: 'contract', label: 'C', type: 'TEXT', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx()), CustomFieldConditionInvalidError);
      expect(error.reason).toBe('CONTROLLER_NOT_AVAILABLE');
    });

    it('lets a field of the product control an adopted field', () => {
      const { organization, vip } = anOrganization();
      const catalog = aCatalog();
      const own = expectOk(catalog.addField({ key: 'urgent', label: 'Urgente', type: 'CHECKBOX' }, ctx()));
      expectOk(catalog.adoptOrganizationField(vip, { defaultRule: 'HIDDEN' }, ctx()));
      const field = catalog.field(vip.id, organization.fields()) as CustomFieldDefinitionSnapshot;
      expectOk(catalog.changeField(vip.id, editableOf(field, { condition: { fieldId: own, values: ['true'], raiseTo: 'OPTIONAL' } }), ctx(), organization.fields()));
      expect(catalog.toSnapshot().fields[1]?.condition).toEqual({ fieldId: own, values: ['true'], raiseTo: 'OPTIONAL' });
    });

    it('refuses stopping to use an adopted field that controls an active field', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const contract = expectOk(catalog.addField({ key: 'contract', label: 'C', type: 'TEXT', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()));
      expect(expectErr(catalog.archiveField(plan.id, ctx()), CustomFieldControlsOthersError).dependentFieldId).toBe(contract);
    });

    it('loads a stored catalog whose condition reads an adopted controller without the organization definitions', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      expectOk(catalog.addField({ key: 'contract', label: 'C', type: 'TEXT', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()));
      const snapshot = catalog.toSnapshot();
      expect(CustomFieldCatalog.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
      expectOk(CustomFieldCatalog.fromSnapshot(snapshot).addField({ key: 'other', label: 'O', type: 'TEXT' }, ctx())); // an unrelated change does not need them
    });
  });

  describe('productsBlockedByOrganizationChange (§7: what the organization archive and option changes ask the products)', () => {
    it('names the products where the field controls an active field, for an archive and for a removed option they use', () => {
      const { organization, plan, vip } = anOrganization();
      const controlled = aCatalog();
      expectOk(controlled.adoptOrganizationField(plan, {}, ctx()));
      expectOk(controlled.addField({ key: 'contract', label: 'C', type: 'TEXT', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()));
      const adoptedOnly = aCatalog(OTHER_PRODUCT);
      expectOk(adoptedOnly.adoptOrganizationField(plan, {}, ctx()));
      expectOk(adoptedOnly.adoptOrganizationField(vip, {}, ctx()));
      const catalogs = [controlled, adoptedOnly];

      expect(productsBlockedByOrganizationChange({ ...plan, archived: true }, catalogs, organization.fields())).toEqual([PRODUCT]);
      expect(productsBlockedByOrganizationChange({ ...plan, options: [{ value: 'basic', label: 'Básico' }] }, catalogs, organization.fields())).toEqual([PRODUCT]);
      expect(productsBlockedByOrganizationChange({ ...plan, options: [...plan.options, { value: 'pro', label: 'Pro' }] }, catalogs, organization.fields())).toEqual([]);
      expect(productsBlockedByOrganizationChange({ ...vip, archived: true }, catalogs, organization.fields())).toEqual([]);
    });

    it('ignores a product that stopped using the field', () => {
      const { organization, plan } = anOrganization();
      const catalog = aCatalog();
      expectOk(catalog.adoptOrganizationField(plan, {}, ctx()));
      const contract = expectOk(catalog.addField({ key: 'contract', label: 'C', type: 'TEXT', condition: { fieldId: plan.id, values: ['enterprise'], raiseTo: 'REQUIRED' } }, ctx(), organization.fields()));
      expectOk(catalog.archiveField(contract, ctx()));
      expectOk(catalog.archiveField(plan.id, ctx()));
      expect(productsBlockedByOrganizationChange({ ...plan, archived: true }, [catalog], organization.fields())).toEqual([]);
    });
  });

  describe('scope of the fields of the product', () => {
    it('leaves a field of the product as it was: no scope stored, PRODUCT when read', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField({ key: 'own', label: 'Propio', type: 'TEXT' }, ctx()));
      expect(catalog.toSnapshot().fields[0]).not.toHaveProperty('scope');
      expect(catalog.field(id)).not.toHaveProperty('scope');
      expect(scopeOf(catalog.field(id) ?? {})).toBe('PRODUCT');
      expect(scopeOf({ scope: 'ORGANIZATION' })).toBe('ORGANIZATION');
    });
  });
});
