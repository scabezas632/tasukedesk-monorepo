import { describe, expect, it } from 'vitest';
import type { OrganizationCustomField, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import { aCatalog, aField } from './custom-field-fixtures';
import { emptyDraft, fieldDraftOf } from '../custom-fields';
import { adoptableFields, adoptionOutcomeKey, promotionBlocker, namesOfProducts, sharedChangeRequestOf, organizationAddRequestOf, organizationChangeRequestOf, organizationFieldLimit } from '../organization-fields';

const anOrgField = (overrides: Partial<OrganizationCustomField> = {}): OrganizationCustomField => ({
  id: 'o1',
  key: 'plan',
  label: 'Plan',
  help: null,
  type: 'TEXT',
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [],
  archived: false,
  ...overrides,
});
const catalogOf = (fields: OrganizationCustomField[], maxActiveFields = 30): OrganizationCustomFieldCatalog => ({ maxActiveFields, fields });

describe('the custom fields of the organization (ADR-0120 §1, §3)', () => {
  it('sends a new field with its kind and its shared part only, never what each product decides', () => {
    const draft = { ...emptyDraft(), label: ' Plan ', key: 'plan', type: 'SELECT' as const, help: ' El plan ', options: [{ label: 'Pro ', value: 'pro' }], defaultRule: 'HIDDEN' as const };
    expect(organizationAddRequestOf(draft)).toEqual({ key: 'plan', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', label: 'Plan', help: 'El plan', options: [{ label: 'Pro', value: 'pro' }] });
    expect(organizationAddRequestOf({ ...emptyDraft(), label: 'Obra', key: 'obra', fill: 'CONTEXT', trust: 'TOKEN' })).toEqual({ key: 'obra', type: 'TEXT', fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN', label: 'Obra', help: null, options: [] });
  });

  it('changes only the name, the help and the fixed options', () => {
    expect(organizationChangeRequestOf({ ...emptyDraft(), label: 'Plan', help: '', visibleToCustomer: false })).toEqual({ label: 'Plan', help: null, options: [] });
  });

  it('sends the count and the categories of a FILE field of the organization, and never for another type (ADR-0143 §2)', () => {
    const draft = { ...emptyDraft(), label: 'Capturas', key: 'shots', type: 'FILE' as const, maxFiles: 3, accepts: ['IMAGE' as const] };
    expect(organizationAddRequestOf(draft)).toEqual({ key: 'shots', type: 'FILE', fill: 'MANUAL', source: 'STATIC', label: 'Capturas', help: null, options: [], maxFiles: 3, accepts: ['IMAGE'] });
    expect(organizationChangeRequestOf(draft)).toEqual({ label: 'Capturas', help: null, options: [], maxFiles: 3, accepts: ['IMAGE'] });
  });

  it('counts the active fields against the limit of the organization', () => {
    expect(organizationFieldLimit(catalogOf([anOrgField(), anOrgField({ id: 'o2', archived: true })], 2))).toEqual({ active: 1, max: 2, reached: false });
    expect(organizationFieldLimit(catalogOf([anOrgField(), anOrgField({ id: 'o2' })], 2)).reached).toBe(true);
  });

  it('names the products a refusal lists by id, keeping an unknown one apart', () => {
    const products = [{ id: 'p1', name: 'Obras', prefix: 'OBR', active: true }, { id: 'p2', name: 'Finanzas', prefix: 'FIN', active: true }];
    expect(namesOfProducts(['p2', 'p1', 'gone'], products)).toEqual({ names: ['Finanzas', 'Obras'], unknown: 1 });
  });

  it('says each outcome of an adoption in its own words, and an unknown one in a general sentence', () => {
    const has = (key: string): boolean => key !== 'organizationFields.adopt.outcomes.SOMETHING_NEW';
    expect(adoptionOutcomeKey('ADOPTED', has)).toBe('organizationFields.adopt.outcomes.ADOPTED');
    expect(adoptionOutcomeKey('CUSTOM_FIELD_KEY_TAKEN', has)).toBe('organizationFields.adopt.outcomes.CUSTOM_FIELD_KEY_TAKEN');
    expect(adoptionOutcomeKey('SOMETHING_NEW', has)).toBe('organizationFields.adopt.outcomes.other');
    expect(adoptionOutcomeKey('not a code', () => true)).toBe('organizationFields.adopt.outcomes.other');
  });

  // §2: a product starts using a field it has no entry for; a key one of its own fields has is refused by the API, so it is flagged.
  it('offers the active fields the product has no entry for, flagging a key the product already has', () => {
    const organization = catalogOf([anOrgField(), anOrgField({ id: 'o2', key: 'Obra' }), anOrgField({ id: 'o3', key: 'region' }), anOrgField({ id: 'o4', key: 'old', archived: true })]);
    const product = aCatalog([aField({ id: 'o1', key: 'plan', scope: 'ORGANIZATION' }), aField({ id: 'f1', key: 'obra', archived: true })]);
    expect(adoptableFields(organization, product).map(({ field, keyTaken }) => [field.id, keyTaken])).toEqual([['o2', true], ['o3', false]]);
  });

  // §3: the API refuses a change of an adopted field whose shared part differs from the organization's, so it goes exactly as read.
  it('sends the shared part of an adopted field as the organization has it, and the product part from the draft', () => {
    const field = aField({ id: 'o1', key: 'plan', label: 'Plan', help: null, type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }], scope: 'ORGANIZATION' });
    const draft = { ...fieldDraftOf(field), label: 'Changed', help: 'Changed', defaultRule: 'REQUIRED' as const };
    expect(sharedChangeRequestOf(field, draft)).toEqual({ label: 'Plan', help: null, options: [{ value: 'pro', label: 'Pro' }], defaultRule: 'REQUIRED', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });
  });

  it('sends the count and categories of an adopted FILE field as the organization has them, never the draft\'s (a PUT without them would reset them)', () => {
    const field = aField({ id: 'o1', key: 'shots', label: 'Capturas', type: 'FILE', maxFiles: 5, accepts: ['PDF'], scope: 'ORGANIZATION' });
    const draft = { ...fieldDraftOf(field), maxFiles: 1, accepts: [] };
    expect(sharedChangeRequestOf(field, draft)).toMatchObject({ label: 'Capturas', maxFiles: 5, accepts: ['PDF'], options: [] });
    expect(sharedChangeRequestOf(aField({ id: 'o2', scope: 'ORGANIZATION' }), fieldDraftOf(aField()))).not.toHaveProperty('maxFiles');
  });
});

describe('promoting a field of a product to the organization (ADR-0120 §5)', () => {
  const own = aField({ id: 'f1', key: 'projectId', label: 'Obra' });

  it('is blocked when the organization has the key, active or archived, ignoring case', () => {
    expect(promotionBlocker(own, catalogOf([anOrgField({ key: 'ProjectID' })]))).toBe('KEY_TAKEN');
    expect(promotionBlocker(own, catalogOf([anOrgField({ key: 'projectid', archived: true })]))).toBe('KEY_TAKEN');
  });

  it('is blocked when the organization has its maximum of active fields; archived ones do not count', () => {
    expect(promotionBlocker(own, catalogOf([anOrgField({ id: 'o1', key: 'a' }), anOrgField({ id: 'o2', key: 'b' })], 2))).toBe('LIMIT_REACHED');
    expect(promotionBlocker(own, catalogOf([anOrgField({ id: 'o1', key: 'a' }), anOrgField({ id: 'o2', key: 'b', archived: true })], 2))).toBeUndefined();
  });

  it('is not blocked otherwise, nor when the organization could not be read (the API still decides)', () => {
    expect(promotionBlocker(own, catalogOf([anOrgField()]))).toBeUndefined();
    expect(promotionBlocker(own, undefined)).toBeUndefined();
  });
});
