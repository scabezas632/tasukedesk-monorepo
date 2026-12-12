import { describe, expect, it } from 'vitest';
import { CUSTOM_FIELD_FILTER_OPERATORS, customFieldFilterClauseOf, customFieldFiltersOf } from '../ticket-custom-field-filter.js';
import type { CustomFieldFilterClause } from '../ticket-custom-field-filter.js';
import type { CustomFieldCatalogField } from '../ticket-custom-fields.js';

const PLATFORM = '00000000-0000-7000-8000-00000000f001';
const URGENT = '00000000-0000-7000-8000-00000000f002';
const MODULES = '00000000-0000-7000-8000-00000000f003';
const SEATS = '00000000-0000-7000-8000-00000000f004';
const DUE = '00000000-0000-7000-8000-00000000f005';
const NOTES = '00000000-0000-7000-8000-00000000f006';
const UNKNOWN = '00000000-0000-7000-8000-00000000f0ff';

const field = (fieldId: string, key: string, type: CustomFieldCatalogField['type'], override: Partial<CustomFieldCatalogField> = {}): CustomFieldCatalogField => ({ fieldId, key, type, fill: 'MANUAL', archived: false, ...override });
const CATALOG: readonly CustomFieldCatalogField[] = [
  field(PLATFORM, 'platform', 'SELECT', { options: [{ value: 'ios', label: 'iOS' }, { value: 'web', label: 'Web' }] }),
  field(URGENT, 'urgent', 'CHECKBOX'),
  field(MODULES, 'modules', 'MULTI_SELECT', { options: [{ value: 'billing', label: 'Billing' }, { value: 'stock', label: 'Stock' }] }),
  field(SEATS, 'seats', 'NUMBER', { fill: 'CONTEXT', trust: 'TOKEN' }),
  field(DUE, 'due', 'DATE', { archived: true }),
  field(NOTES, 'notes', 'TEXT'),
];
const clause = (fieldId: string, op: string, value: string): CustomFieldFilterClause => ({ fieldId, op, value });

describe('customFieldFilterClauseOf (the wire text of one clause)', () => {
  it('reads `<fieldId>:<op>:<value>`, the value keeping any colon it has', () => {
    expect(customFieldFilterClauseOf(`${PLATFORM}:is:ios`)).toEqual(clause(PLATFORM, 'is', 'ios'));
    expect(customFieldFilterClauseOf(`${PLATFORM.toUpperCase()}:is:a:b`)).toEqual(clause(PLATFORM, 'is', 'a:b'));
  });

  it.each(['', 'nope', `${PLATFORM}:is`, `${PLATFORM}:is:`, `not-an-id:is:ios`, `${PLATFORM}::ios`])('refuses %j', (text) => {
    expect(customFieldFilterClauseOf(text)).toBeUndefined();
  });
});

describe('customFieldFiltersOf (ADR-0118 §10, Q9)', () => {
  it('matches a SELECT and a CHECKBOX with «is», the checkbox as a boolean', () => {
    expect(customFieldFiltersOf([clause(PLATFORM, 'is', 'ios'), clause(URGENT, 'is', 'false')], CATALOG)).toEqual([
      { fieldId: PLATFORM, match: 'EQUALS', value: 'ios' },
      { fieldId: URGENT, match: 'EQUALS', value: false },
    ]);
  });

  it('matches a MULTI_SELECT that includes ANY of the chosen options, each once', () => {
    expect(customFieldFiltersOf([clause(MODULES, 'includes', 'billing'), clause(MODULES, 'includes', 'stock'), clause(MODULES, 'includes', 'billing')], CATALOG)).toEqual([
      { fieldId: MODULES, match: 'ANY_OF', values: ['billing', 'stock'] },
    ]);
  });

  it('reads a NUMBER range and a DATE range (from, to or both), on archived and CONTEXT fields too', () => {
    expect(customFieldFiltersOf([clause(SEATS, 'gte', '10'), clause(SEATS, 'lte', '20.5'), clause(DUE, 'lte', '2026-12-31')], CATALOG)).toEqual([
      { fieldId: SEATS, match: 'RANGE', gte: 10, lte: 20.5 },
      { fieldId: DUE, match: 'RANGE', lte: '2026-12-31' },
    ]);
  });

  it.each([
    ['a field the product does not have', clause(UNKNOWN, 'is', 'x')],
    ['a TEXT field (never filtered)', clause(NOTES, 'is', 'x')],
    ['«includes» on a SELECT', clause(PLATFORM, 'includes', 'ios')],
    ['«is» on a MULTI_SELECT', clause(MODULES, 'is', 'billing')],
    ['a range on a SELECT', clause(PLATFORM, 'gte', 'a')],
    ['«is» on a NUMBER', clause(SEATS, 'is', '3')],
    ['an unknown operator', clause(PLATFORM, 'contains', 'ios')],
    ['a CHECKBOX that is not true or false', clause(URGENT, 'is', 'yes')],
    ['a NUMBER that is not one', clause(SEATS, 'gte', 'ten')],
    ['an empty NUMBER', clause(SEATS, 'gte', ' ')],
    ['a DATE that is not a calendar day', clause(DUE, 'gte', '2026-02-30')],
    ['an option value over 100 characters', clause(PLATFORM, 'is', 'x'.repeat(101))],
  ])('refuses %s', (_, asked) => {
    expect(customFieldFiltersOf([asked], CATALOG)).toBeUndefined();
  });

  it('refuses two different values of «is» on one field, and a second bound of the same side', () => {
    expect(customFieldFiltersOf([clause(PLATFORM, 'is', 'ios'), clause(PLATFORM, 'is', 'web')], CATALOG)).toBeUndefined();
    expect(customFieldFiltersOf([clause(SEATS, 'gte', '1'), clause(SEATS, 'gte', '2')], CATALOG)).toBeUndefined();
    expect(customFieldFiltersOf([clause(SEATS, 'gte', '1'), clause(SEATS, 'is', '2')], CATALOG)).toBeUndefined();
  });

  it('keeps the same «is» given twice as one clause', () => {
    expect(customFieldFiltersOf([clause(PLATFORM, 'is', 'ios'), clause(PLATFORM, 'is', 'ios')], CATALOG)).toEqual([{ fieldId: PLATFORM, match: 'EQUALS', value: 'ios' }]);
  });
});

describe('CUSTOM_FIELD_FILTER_OPERATORS (ADR-0118 §10, Q9; what ADR-0104 §5 lists per field)', () => {
  const FIELD = '00000000-0000-7000-8000-00000000ff01';
  const sample: Record<string, string> = { SELECT: 'pro', MULTI_SELECT: 'pro', CHECKBOX: 'true', NUMBER: '3', DATE: '2026-11-25', TEXT: 'x', FILE: 'x' };

  it.each(Object.entries(CUSTOM_FIELD_FILTER_OPERATORS))('names exactly the operators the filter takes for a %s field', (type, operators) => {
    const field: CustomFieldCatalogField = { fieldId: FIELD, key: 'f', type: type as CustomFieldCatalogField['type'], fill: 'MANUAL', archived: false };
    for (const op of ['is', 'includes', 'gte', 'lte']) {
      const taken = customFieldFiltersOf([{ fieldId: FIELD, op, value: sample[type] as string }], [field]) !== undefined;
      expect(taken).toBe((operators as readonly string[]).includes(op));
    }
  });

  it('refuses every clause on a FILE field: its value is attachment ids, never filtered (ADR-0143 §11)', () => {
    const field: CustomFieldCatalogField = { fieldId: FIELD, key: 'photo', type: 'FILE', fill: 'MANUAL', archived: false };
    expect(CUSTOM_FIELD_FILTER_OPERATORS.FILE).toEqual([]);
    for (const op of ['is', 'includes', 'gte', 'lte']) expect(customFieldFiltersOf([{ fieldId: FIELD, op, value: '00000000-0000-7000-8000-00000000aa01' }], [field])).toBeUndefined();
  });
});
