import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CUSTOM_FIELD_TYPES, CustomFieldCatalog, sameCustomFieldSharedPart } from '../custom-field-catalog.js';
import type { AddCustomFieldInput, CustomFieldDefinitionSnapshot, EditableCustomFieldInput, ProductCustomFieldEntry } from '../custom-field-catalog.js';
import { CustomFieldConditionInvalidError, CustomFieldSharedWithOrganizationError, InvalidCustomFieldDataError } from '../custom-field.errors.js';
import { OrganizationCustomFieldCatalog } from '../organization-custom-field-catalog.js';
import type { AddOrganizationCustomFieldInput } from '../organization-custom-field-catalog.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aCatalog = (): CustomFieldCatalog => expectOk(CustomFieldCatalog.open(PRODUCT));
const anOrganization = (): OrganizationCustomFieldCatalog => expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
const eventsOf = (catalog: CustomFieldCatalog | OrganizationCustomFieldCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);
const forget = (catalog: CustomFieldCatalog | OrganizationCustomFieldCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());
const file = (more: Partial<AddCustomFieldInput> = {}): AddCustomFieldInput => ({ key: 'damagePhoto', label: 'Foto del daño', type: 'FILE', ...more });
const fieldOf = (catalog: CustomFieldCatalog, id: string): CustomFieldDefinitionSnapshot => {
  const field = catalog.field(id);
  if (field === undefined) throw new Error('missing field');
  return field;
};
const editableOf = (field: CustomFieldDefinitionSnapshot, more: Partial<EditableCustomFieldInput> = {}): EditableCustomFieldInput => ({
  label: field.label,
  help: field.help,
  options: field.options,
  defaultRule: field.defaultRule,
  visibleToCustomer: field.visibleToCustomer,
  sharedWithIntegrations: field.sharedWithIntegrations,
  condition: field.condition,
  ...(field.maxFiles === undefined ? {} : { maxFiles: field.maxFiles }),
  ...(field.accepts === undefined ? {} : { accepts: field.accepts }),
  ...more,
});

describe('FILE custom field (ADR-0143 §1-§2)', () => {
  it('is one of the custom field types', () => {
    expect(CUSTOM_FIELD_TYPES).toContain('FILE');
  });

  describe('addField', () => {
    it('adds a MANUAL STATIC field that admits one file and any type by default, recording its id, type, fill, source and trust only', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField(file(), ctx()));
      expect(fieldOf(catalog, id)).toEqual({
        id,
        key: 'damagePhoto',
        label: 'Foto del daño',
        help: null,
        type: 'FILE',
        fill: 'MANUAL',
        source: 'STATIC',
        trust: null,
        options: [],
        defaultRule: 'OPTIONAL',
        visibleToCustomer: true,
        sharedWithIntegrations: false,
        archived: false,
        condition: null,
        maxFiles: 1,
        accepts: [],
      });
      expect(eventsOf(catalog)).toEqual([['products.custom-field-added', { productId: PRODUCT, fieldId: id, fieldType: 'FILE', fill: 'MANUAL', source: 'STATIC', trust: null }]]);
    });

    it('keeps the maximum and the categories it is given, the categories in the order of the ADR without repeats', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField(file({ maxFiles: 10, accepts: ['PDF', 'IMAGE'] }), ctx()));
      expect(fieldOf(catalog, id)).toMatchObject({ maxFiles: 10, accepts: ['IMAGE', 'PDF'] });
    });

    it.each([
      ['zero files', { maxFiles: 0 }, 'maxFiles'],
      ['eleven files', { maxFiles: 11 }, 'maxFiles'],
      ['a fraction of a file', { maxFiles: 1.5 }, 'maxFiles'],
      ['an unknown category', { accepts: ['IMAGE', 'EXE'] }, 'accepts'],
      ['a repeated category', { accepts: ['PDF', 'PDF'] }, 'accepts'],
    ] satisfies [string, Partial<AddCustomFieldInput>, string][])('refuses %s and stores nothing', (_, more, member) => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addField(file(more), ctx()), InvalidCustomFieldDataError).field).toBe(member);
      expect(catalog.toSnapshot().fields).toEqual([]);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it.each([
      ['SUGGESTED', { fill: 'SUGGESTED' }, 'fill'],
      ['CONTEXT', { fill: 'CONTEXT', trust: 'TOKEN' }, 'type'],
      ['a HOST source', { source: 'HOST' }, 'source'],
    ] satisfies [string, Partial<AddCustomFieldInput>, string][])('is never %s', (_, more, member) => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addField(file(more), ctx()), InvalidCustomFieldDataError).field).toBe(member);
      expect(catalog.toSnapshot().fields).toEqual([]);
    });

    it.each(['TEXT', 'NUMBER', 'CHECKBOX'] as const)('refuses maxFiles and accepts on a %s field', (type) => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addField({ key: 'k', label: 'K', type, maxFiles: 2 }, ctx()), InvalidCustomFieldDataError).field).toBe('maxFiles');
      expect(expectErr(catalog.addField({ key: 'k', label: 'K', type, accepts: ['PDF'] }, ctx()), InvalidCustomFieldDataError).field).toBe('accepts');
      expect(catalog.toSnapshot().fields).toEqual([]);
    });

    it('still adds a field of another type without a file configuration', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField({ key: 'note', label: 'Nota', type: 'TEXT' }, ctx()));
      const field = fieldOf(catalog, id);
      expect(field).not.toHaveProperty('maxFiles');
      expect(field).not.toHaveProperty('accepts');
    });
  });

  describe('changeField', () => {
    it('changes the maximum and the categories of an active field, recording the change by id', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField(file(), ctx()));
      forget(catalog);
      expectOk(catalog.changeField(id, editableOf(fieldOf(catalog, id), { maxFiles: 3, accepts: ['IMAGE', 'PDF'] }), ctx()));
      expect(fieldOf(catalog, id)).toMatchObject({ maxFiles: 3, accepts: ['IMAGE', 'PDF'] });
      expect(eventsOf(catalog)).toEqual([['products.custom-field-changed', { productId: PRODUCT, fieldId: id }]]);
    });

    it('records nothing when the PUT sends what the field already has, the categories in any order', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField(file({ maxFiles: 2, accepts: ['IMAGE', 'PDF'] }), ctx()));
      forget(catalog);
      expectOk(catalog.changeField(id, editableOf(fieldOf(catalog, id), { accepts: ['PDF', 'IMAGE'] }), ctx()));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('takes the defaults of a new field for what a PUT leaves out: it carries the whole state', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField(file({ maxFiles: 4, accepts: ['PDF'] }), ctx()));
      const { maxFiles, accepts, ...rest } = editableOf(fieldOf(catalog, id));
      expect([maxFiles, accepts]).toEqual([4, ['PDF']]);
      expectOk(catalog.changeField(id, rest, ctx()));
      expect(fieldOf(catalog, id)).toMatchObject({ maxFiles: 1, accepts: [] });
    });

    it('refuses an invalid maximum, and a configuration on a field of another type, changing nothing', () => {
      const catalog = aCatalog();
      const id = expectOk(catalog.addField(file(), ctx()));
      const text = expectOk(catalog.addField({ key: 'note', label: 'Nota', type: 'TEXT' }, ctx()));
      const before = catalog.toSnapshot();
      expect(expectErr(catalog.changeField(id, editableOf(fieldOf(catalog, id), { maxFiles: 11 }), ctx()), InvalidCustomFieldDataError).field).toBe('maxFiles');
      expect(expectErr(catalog.changeField(text, editableOf(fieldOf(catalog, text), { maxFiles: 2 }), ctx()), InvalidCustomFieldDataError).field).toBe('maxFiles');
      expect(catalog.toSnapshot()).toEqual(before);
    });
  });

  describe('conditions (ADR-0118 §5)', () => {
    it('never controls another field', () => {
      const catalog = aCatalog();
      const photo = expectOk(catalog.addField(file(), ctx()));
      const result = catalog.addField({ key: 'note', label: 'Nota', type: 'TEXT', condition: { fieldId: photo, values: ['x'], raiseTo: 'REQUIRED' } }, ctx());
      expect(expectErr(result, CustomFieldConditionInvalidError).reason).toBe('CONTROLLER_TYPE');
    });

    it('can be controlled: a condition raises it to REQUIRED', () => {
      const catalog = aCatalog();
      const kind = expectOk(catalog.addField({ key: 'kind', label: 'Tipo', type: 'SELECT', options: [{ value: 'damage', label: 'Daño' }] }, ctx()));
      const photo = expectOk(catalog.addField(file({ condition: { fieldId: kind, values: ['damage'], raiseTo: 'REQUIRED' } }), ctx()));
      expect(fieldOf(catalog, photo).condition).toEqual({ fieldId: kind, values: ['damage'], raiseTo: 'REQUIRED' });
    });
  });

  describe('loading a stored catalog', () => {
    it('reads a catalog stored before FILE existed, whose fields have no configuration', () => {
      const catalog = aCatalog();
      expectOk(catalog.addField({ key: 'note', label: 'Nota', type: 'TEXT' }, ctx()));
      const reloaded = CustomFieldCatalog.fromSnapshot(catalog.toSnapshot());
      expect(reloaded.toSnapshot()).toEqual(catalog.toSnapshot());
    });

    it('refuses a stored FILE field that is not MANUAL or has a file count outside 1..10', () => {
      const snapshot = (() => {
        const catalog = aCatalog();
        expectOk(catalog.addField(file(), ctx()));
        return catalog.toSnapshot();
      })();
      const field = snapshot.fields[0] as ProductCustomFieldEntry;
      expect(() => CustomFieldCatalog.fromSnapshot({ ...snapshot, fields: [{ ...field, fill: 'SUGGESTED' }] })).toThrow(/invariants/);
      expect(() => CustomFieldCatalog.fromSnapshot({ ...snapshot, fields: [{ ...field, maxFiles: 11 }] })).toThrow(/invariants/);
    });
  });
});

describe('FILE custom field shared with the organization (ADR-0143 §1, ADR-0120 §3)', () => {
  const orgFile = (more: Partial<AddOrganizationCustomFieldInput> = {}): AddOrganizationCustomFieldInput => ({ key: 'plans', label: 'Planos', type: 'FILE', ...more });

  it('stores the configuration in the organization catalog, defaulting to one file and any type', () => {
    const organization = anOrganization();
    const id = expectOk(organization.addField(orgFile(), ctx()));
    expect(organization.field(id)).toMatchObject({ type: 'FILE', maxFiles: 1, accepts: [] });
    const other = expectOk(organization.addField(orgFile({ key: 'more', maxFiles: 5, accepts: ['PDF'] }), ctx()));
    expect(organization.field(other)).toMatchObject({ maxFiles: 5, accepts: ['PDF'] });
    expect(expectErr(organization.addField({ key: 'k', label: 'K', type: 'TEXT', maxFiles: 2 }, ctx()), InvalidCustomFieldDataError).field).toBe('maxFiles');
  });

  it('changes the configuration for the whole organization, recording id and key only, and is idempotent', () => {
    const organization = anOrganization();
    const id = expectOk(organization.addField(orgFile(), ctx()));
    forget(organization);
    const field = organization.field(id);
    if (field === undefined) throw new Error('missing');
    expectOk(organization.changeField(id, { label: field.label, help: field.help, options: [], maxFiles: 6, accepts: ['VIDEO'] }, ctx()));
    expect(organization.field(id)).toMatchObject({ maxFiles: 6, accepts: ['VIDEO'] });
    expect(eventsOf(organization)).toEqual([['products.organization-custom-field-changed', { fieldId: id, key: 'plans' }]]);
    forget(organization);
    expectOk(organization.changeField(id, { label: field.label, help: field.help, options: [], maxFiles: 6, accepts: ['VIDEO'] }, ctx()));
    expect(organization.peekEvents()).toEqual([]);
  });

  it('compares the configuration as part of the shared part', () => {
    const part = { label: 'A', help: null, options: [] };
    expect(sameCustomFieldSharedPart({ ...part, maxFiles: 1, accepts: [] }, { ...part, maxFiles: 1, accepts: [] })).toBe(true);
    expect(sameCustomFieldSharedPart({ ...part, maxFiles: 1, accepts: [] }, { ...part, maxFiles: 2, accepts: [] })).toBe(false);
    expect(sameCustomFieldSharedPart({ ...part, maxFiles: 1, accepts: ['PDF'] }, { ...part, maxFiles: 1, accepts: [] })).toBe(false);
    expect(sameCustomFieldSharedPart(part, part)).toBe(true);
  });

  it('is read by the adopting product from the organization, never copied into its entry, and follows a later change', () => {
    const organization = anOrganization();
    const id = expectOk(organization.addField(orgFile({ maxFiles: 3, accepts: ['IMAGE'] }), ctx()));
    const definition = organization.field(id);
    if (definition === undefined) throw new Error('missing');
    const catalog = aCatalog();
    expectOk(catalog.adoptOrganizationField(definition, {}, ctx(), organization.fields()));
    expect(catalog.toSnapshot().fields[0]).not.toHaveProperty('maxFiles');
    expect(catalog.toSnapshot().fields[0]).not.toHaveProperty('accepts');
    expect(catalog.field(id, organization.fields())).toMatchObject({ scope: 'ORGANIZATION', maxFiles: 3, accepts: ['IMAGE'] });
    expectOk(organization.changeField(id, { label: 'Planos', help: null, options: [], maxFiles: 7, accepts: [] }, ctx()));
    expect(catalog.field(id, organization.fields())).toMatchObject({ maxFiles: 7, accepts: [] });
  });

  it('refuses a change of an adopted field that sends another configuration than the organization, and accepts the same one', () => {
    const organization = anOrganization();
    const id = expectOk(organization.addField(orgFile({ maxFiles: 3 }), ctx()));
    const definition = organization.field(id);
    if (definition === undefined) throw new Error('missing');
    const catalog = aCatalog();
    expectOk(catalog.adoptOrganizationField(definition, {}, ctx(), organization.fields()));
    const read = catalog.field(id, organization.fields());
    if (read === undefined) throw new Error('missing');
    expectErr(catalog.changeField(id, editableOf(read, { maxFiles: 2 }), ctx(), organization.fields()), CustomFieldSharedWithOrganizationError);
    expectOk(catalog.changeField(id, editableOf(read, { defaultRule: 'REQUIRED' }), ctx(), organization.fields()));
    expect(catalog.field(id, organization.fields())).toMatchObject({ defaultRule: 'REQUIRED', maxFiles: 3 });
  });

  it('moves its configuration to the organization when a product promotes the field', () => {
    const catalog = aCatalog();
    const id = expectOk(catalog.addField(file({ maxFiles: 2, accepts: ['PDF'] }), ctx()));
    const definition = expectOk(catalog.promoteToOrganization(id, ctx()));
    expect(definition).toMatchObject({ maxFiles: 2, accepts: ['PDF'] });
    expect(catalog.toSnapshot().fields[0]).not.toHaveProperty('maxFiles');
    const organization = anOrganization();
    expectOk(organization.promoteField(definition, PRODUCT, ctx()));
    expect(organization.field(id)).toMatchObject({ maxFiles: 2, accepts: ['PDF'] });
  });

  it('refuses a stored organization FILE field that is not MANUAL or has a bad count', () => {
    const organization = anOrganization();
    const id = expectOk(organization.addField(orgFile(), ctx()));
    const snapshot = organization.toSnapshot();
    const field = snapshot.fields.find((f) => f.id === id);
    if (field === undefined) throw new Error('missing');
    expect(() => OrganizationCustomFieldCatalog.fromSnapshot({ ...snapshot, fields: [{ ...field, fill: 'SUGGESTED' }] })).toThrow(/invariants/);
    expect(() => OrganizationCustomFieldCatalog.fromSnapshot({ ...snapshot, fields: [{ ...field, maxFiles: 0 }] })).toThrow(/invariants/);
  });
});
