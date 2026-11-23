import { describe, expect, it } from 'vitest';
import type { OrganizationCustomField, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import { emptyDraft } from '../custom-fields';
import { adoptionOutcomeKey, namesOfProducts, organizationAddRequestOf, organizationChangeRequestOf, organizationFieldLimit } from '../organization-fields';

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
});
