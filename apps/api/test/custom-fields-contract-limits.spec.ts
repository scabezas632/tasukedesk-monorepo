import {
  addCustomFieldRequestSchema,
  customFieldFillSchema,
  customFieldRuleSchema,
  customFieldSourceSchema,
  customFieldTrustSchema,
  customFieldTypeSchema,
  fileCategorySchema,
  MAX_ACTIVE_CUSTOM_FIELDS as WIRE_MAX_ACTIVE,
  MAX_CUSTOM_FIELD_FILES as WIRE_MAX_FILES,
  MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS as WIRE_MAX_ACTIVE_ORGANIZATION,
  MAX_BULK_ADOPTION_PRODUCTS as WIRE_MAX_BULK_ADOPTION,
  MAX_CUSTOM_FIELD_OPTIONS as WIRE_MAX_OPTIONS,
  customFieldScopeSchema,
} from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { CUSTOM_FIELD_FILLS, CUSTOM_FIELD_RULES, CUSTOM_FIELD_SOURCES, CUSTOM_FIELD_TRUSTS, CUSTOM_FIELD_TYPES, CustomFieldCatalog, MAX_ACTIVE_CUSTOM_FIELDS, MAX_CUSTOM_FIELD_OPTIONS } from '../src/products/domain/custom-field-catalog.js';
import { MAX_BULK_ADOPTION_PRODUCTS } from '../src/products/application/custom-field-adoption.js';
import { CUSTOM_FIELD_SCOPES } from '../src/products/domain/custom-field-catalog.js';
import { MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS } from '../src/products/domain/organization-custom-field-catalog.js';
import { FILE_CATEGORIES, MAX_CUSTOM_FIELD_FILES } from '../src/shared/kernel/file-category.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the limits and the fixed sets they check are written twice. This is the gate between them: a request
 * the schema lets in is never refused by the domain for its size or its spelling alone, nor does the schema refuse what the domain would take.
 */
describe('the limits of the custom field contracts are the limits of the domain (ADR-0118 §2)', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  const accepted = (body: Record<string, unknown>) => ({
    domain: CustomFieldCatalog.open(PRODUCT).unwrap().addField(body as never, ctx).isOk(),
    contract: addCustomFieldRequestSchema.safeParse(body).success,
  });

  it('shares the fixed sets and the numeric limits', () => {
    expect(customFieldTypeSchema.options).toEqual([...CUSTOM_FIELD_TYPES]);
    expect(customFieldFillSchema.options).toEqual([...CUSTOM_FIELD_FILLS]);
    expect(customFieldRuleSchema.options).toEqual([...CUSTOM_FIELD_RULES]);
    expect(customFieldSourceSchema.options).toEqual([...CUSTOM_FIELD_SOURCES]);
    expect(customFieldTrustSchema.options).toEqual([...CUSTOM_FIELD_TRUSTS]);
    expect([WIRE_MAX_ACTIVE, WIRE_MAX_OPTIONS]).toEqual([MAX_ACTIVE_CUSTOM_FIELDS, MAX_CUSTOM_FIELD_OPTIONS]);
    // ADR-0143 §2: the file categories and the most files a FILE field admits.
    expect(fileCategorySchema.options).toEqual([...FILE_CATEGORIES]);
    expect(WIRE_MAX_FILES).toBe(MAX_CUSTOM_FIELD_FILES);
    // ADR-0120 §2, §4: the scope of a product field, the cap of the organization and the products of one bulk adoption.
    expect(customFieldScopeSchema.options).toEqual([...CUSTOM_FIELD_SCOPES]);
    expect([WIRE_MAX_ACTIVE_ORGANIZATION, WIRE_MAX_BULK_ADOPTION]).toEqual([MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS, MAX_BULK_ADOPTION_PRODUCTS]);
  });

  it.each([
    ['1 file', { maxFiles: 1 }, true],
    ['10 files', { maxFiles: 10 }, true],
    ['0 files', { maxFiles: 0 }, false],
    ['11 files', { maxFiles: 11 }, false],
    ['a known category', { accepts: ['IMAGE', 'OTHER'] }, true],
    ['an unknown category', { accepts: ['EXE'] }, false],
  ])('a FILE field with %s: both accept or both refuse', (_, delta, expected) => {
    expect(accepted({ key: 'photo', label: 'Foto', type: 'FILE', ...delta })).toEqual({ domain: expected, contract: expected });
  });

  it.each([
    ['a 40-character key', { key: `a${'b'.repeat(39)}` }, true],
    ['a 41-character key', { key: `a${'b'.repeat(40)}` }, false],
    ['a key that starts with a digit', { key: '1a' }, false],
    ['a 60-character label, padded', { label: `  ${'x'.repeat(60)} ` }, true],
    ['a 61-character label', { label: 'x'.repeat(61) }, false],
    ['a blank label', { label: '   ' }, false],
    ['a 200-character help', { help: 'x'.repeat(200) }, true],
    ['a 201-character help', { help: 'x'.repeat(201) }, false],
  ])('%s: both accept or both refuse', (_, delta, expected) => {
    expect(accepted({ key: 'projectId', label: 'Obra', type: 'TEXT', ...delta })).toEqual({ domain: expected, contract: expected });
  });

  it.each([
    ['100 options', 100, true],
    ['101 options', 101, false],
  ])('a SELECT with %s: both accept or both refuse', (_, count, expected) => {
    const options = Array.from({ length: count }, (__, i) => ({ value: `v${i}`, label: `Opción ${i}` }));
    expect(accepted({ key: 'platform', label: 'Plataforma', type: 'SELECT', options })).toEqual({ domain: expected, contract: expected });
  });

  it.each([
    ['a SUGGESTED TEXT', { key: 'projectId', label: 'Obra', type: 'TEXT', fill: 'SUGGESTED' }],
    ['a HOST SELECT without static options', { key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST' }],
    ['a CONTEXT TEXT with a PAGE trust', { key: 'appVersion', label: 'Versión', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE' }],
    ['a CONTEXT static SELECT with a TOKEN trust', { key: 'plan', label: 'Plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', options: [{ value: 'pro', label: 'Pro' }] }],
  ])('%s: both accept (ADR-0118 §7, §8)', (_, body) => {
    expect(accepted(body)).toEqual({ domain: true, contract: true });
  });
});
