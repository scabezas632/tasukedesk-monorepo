import { describe, expect, it } from 'vitest';
import {
  addCustomFieldRequestSchema,
  addOrganizationCustomFieldRequestSchema,
  adoptOrganizationCustomFieldInProductsRequestSchema,
  promoteCustomFieldToOrganizationRequestSchema,
  changeOrganizationCustomFieldRequestSchema,
  customFieldSchema,
  customFieldSourceSchema,
  customFieldTrustSchema,
  customFieldTypeSchema,
  customFieldValuesRequestSchema,
  ticketCustomFieldValueSchema,
  ticketingEventSchemas,
} from '../index.js';

const FIELD = '00000000-0000-7000-8000-00000000f001';
const CONTROLLER = '00000000-0000-7000-8000-00000000f002';

// ADR-0118 phase 3: the base shapes grow additively; what a phase-2 client sends or reads keeps parsing.
describe('custom field definitions (ADR-0118 §2, §7, §8)', () => {
  const field = {
    id: FIELD,
    key: 'platform',
    label: 'Plataforma',
    help: null,
    type: 'SELECT',
    fill: 'MANUAL',
    source: 'STATIC',
    trust: null,
    options: [{ value: 'app', label: 'App móvil' }],
    defaultRule: 'OPTIONAL',
    visibleToCustomer: true,
    sharedWithIntegrations: false,
    archived: false,
    condition: { fieldId: CONTROLLER, values: ['true'], raiseTo: 'REQUIRED' },
  };

  it('names MULTI_SELECT among the types, the two sources and the two trusts', () => {
    expect(customFieldTypeSchema.options).toContain('MULTI_SELECT');
    expect(customFieldSourceSchema.options).toEqual(['STATIC', 'HOST']);
    expect(customFieldTrustSchema.options).toEqual(['PAGE', 'TOKEN']);
  });

  it('reads a field with its source and its trust', () => {
    expect(customFieldSchema.parse(field)).toEqual({ ...field, scope: 'PRODUCT' }); // ADR-0120 §2: a field without a scope is the product's
    expect(customFieldSchema.safeParse({ ...field, fill: 'CONTEXT', type: 'TEXT', options: [], trust: 'TOKEN' }).success).toBe(true);
  });

  it('keeps a phase-2 add request valid and lets a source and a trust be named', () => {
    expect(addCustomFieldRequestSchema.safeParse({ key: 'platform', label: 'Plataforma', type: 'TEXT' }).success).toBe(true);
    expect(addCustomFieldRequestSchema.safeParse({ key: 'project', label: 'Obra', type: 'SELECT', source: 'HOST' }).success).toBe(true);
    expect(addCustomFieldRequestSchema.safeParse({ key: 'plan', label: 'Plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN' }).success).toBe(true);
    expect(addCustomFieldRequestSchema.safeParse({ key: 'plan', label: 'Plan', type: 'TEXT', source: 'ELSEWHERE' }).success).toBe(false);
  });
});

describe('ticket custom field values (ADR-0118 §3, Q8, Q10)', () => {
  it('reads a value with the type and fill of its field, and a CONTEXT one with its trust', () => {
    const value = { fieldId: FIELD, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' };
    expect(ticketCustomFieldValueSchema.parse(value)).toEqual(value);
    expect(ticketCustomFieldValueSchema.safeParse({ fieldId: FIELD, key: 'plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: 'pro' }).success).toBe(true);
  });

  it('reads a value stored before phase 3, which has no type', () => {
    expect(ticketCustomFieldValueSchema.safeParse({ fieldId: FIELD, key: 'project', fill: 'MANUAL', value: 'Las Condes' }).success).toBe(true);
  });

  it('reads a MULTI_SELECT value: the chosen option values with their labels', () => {
    expect(ticketCustomFieldValueSchema.safeParse({ fieldId: FIELD, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['a', 'b'], label: ['A', 'B'] }).success).toBe(true);
  });

  it.each([
    ['no fill', { fieldId: FIELD, key: 'project', value: 'x' }],
    ['a trust outside the set', { fieldId: FIELD, key: 'plan', fill: 'CONTEXT', trust: 'SIGNED', value: 'x' }],
    ['a list of numbers', { fieldId: FIELD, key: 'modules', fill: 'MANUAL', value: [1, 2] }],
  ])('refuses %s', (_, value) => {
    expect(ticketCustomFieldValueSchema.safeParse(value).success).toBe(false);
  });
});

describe('ticket-custom-fields-changed carries every shape a value may have', () => {
  const schema = ticketingEventSchemas['ticketing.ticket-custom-fields-changed'];
  const event = (to: unknown) => ({ ticketId: FIELD, productId: CONTROLLER, changes: [{ fieldId: FIELD, key: 'modules', from: null, to }] });

  it('takes a MULTI_SELECT value with its labels and a HOST label up to 120 characters', () => {
    expect(schema.safeParse(event({ value: ['a', 'b'], label: ['A', 'B'] })).success).toBe(true);
    expect(schema.safeParse(event({ value: 'p-1', label: 'x'.repeat(120) })).success).toBe(true);
  });

  it.each([
    ['a label past 120 characters', { value: 'p-1', label: 'x'.repeat(121) }],
    ['an empty list', { value: [] }],
  ])('refuses %s', (_, to) => {
    expect(schema.safeParse(event(to)).success).toBe(false);
  });
});

describe('customFieldValuesRequestSchema takes a MULTI_SELECT value (ADR-0118 §2, Q8)', () => {
  it.each([
    ['a list of option values', { modules: ['planos', 'costos'] }],
    ['a list of { value, label } for a HOST MULTI_SELECT from a backend or an agent', { projects: [{ value: 'prj_1', label: 'Obra Las Condes' }] }],
    ['null to clear it', { modules: null }],
    ['200 items, what a token may offer', { projects: Array.from({ length: 200 }, (_, i) => `prj_${i}`) }],
  ])('takes %s', (_, values) => {
    expect(customFieldValuesRequestSchema.safeParse(values).success).toBe(true);
  });

  it.each([
    ['a list of numbers', { modules: [1, 2] }],
    ['a list mixing values and labelled values', { modules: ['a', { value: 'b', label: 'B' }] }],
    ['more than 200 items', { projects: Array.from({ length: 201 }, (_, i) => `prj_${i}`) }],
    ['a list of labelled values with another member', { projects: [{ value: 'prj_1', label: 'Obra', extra: true }] }],
  ])('refuses %s', (_, values) => {
    expect(customFieldValuesRequestSchema.safeParse(values).success).toBe(false);
  });
});

// ADR-0120 §2, §11: the product catalog gains a scope (a response without one reads as PRODUCT); the organization's requests are strict.
describe('organization custom fields (ADR-0120 §1, §2, §11)', () => {
  const base = { id: FIELD, key: 'plan', label: 'Plan', help: null, type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, archived: false, condition: null };

  it('reads a field without a scope as PRODUCT, and keeps ORGANIZATION', () => {
    expect(customFieldSchema.parse(base).scope).toBe('PRODUCT');
    expect(customFieldSchema.parse({ ...base, scope: 'ORGANIZATION' }).scope).toBe('ORGANIZATION');
  });

  it('refuses members a product decides in the organization requests, and an empty or too long bulk adoption', () => {
    expect(addOrganizationCustomFieldRequestSchema.safeParse({ key: 'plan', type: 'TEXT', label: 'Plan' }).success).toBe(true);
    expect(addOrganizationCustomFieldRequestSchema.safeParse({ key: 'plan', type: 'TEXT', label: 'Plan', defaultRule: 'REQUIRED' }).success).toBe(false);
    expect(changeOrganizationCustomFieldRequestSchema.safeParse({ label: 'Plan', help: null, options: [] }).success).toBe(true);
    expect(changeOrganizationCustomFieldRequestSchema.safeParse({ label: 'Plan', help: null, options: [], key: 'other' }).success).toBe(false);
    expect(adoptOrganizationCustomFieldInProductsRequestSchema.safeParse({ productIds: [] }).success).toBe(false);
    expect(adoptOrganizationCustomFieldInProductsRequestSchema.safeParse({ productIds: Array.from({ length: 51 }, () => FIELD) }).success).toBe(false);
  });

  it('takes a promotion as a product and a field, nothing else', () => {
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: FIELD, fieldId: FIELD }).success).toBe(true);
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: FIELD }).success).toBe(false);
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: FIELD, fieldId: FIELD, label: 'Plan' }).success).toBe(false);
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: '', fieldId: FIELD }).success).toBe(false);
  });
});
