import { describe, expect, it } from 'vitest';
import type { CustomField, TicketListItem } from '@tasuke/sdk';
import { DEFAULT_FILTERS } from '../../../utils/ticket-query';
import { clauseChipText, columnFields, columnText, filterableFields, keptForCatalog, withFieldClauses } from '../../../utils/inbox-custom-fields';

const field = (id: string, key: string, type: CustomField['type'], override: Partial<CustomField> = {}): CustomField =>
  ({ id, key, label: `Label ${key}`, type, options: [], archived: false, fill: 'MANUAL', source: 'STATIC', trust: null, help: null, condition: null, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, scope: 'PRODUCT', ...override });
const PLATFORM = field('f1', 'platform', 'SELECT', { options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const URGENT = field('f2', 'urgent', 'CHECKBOX');
const SEATS = field('f3', 'seats', 'NUMBER');
const NOTES = field('f4', 'notes', 'TEXT');
const OLD = field('f5', 'old', 'SELECT', { archived: true });
const words = { yes: 'Sí', no: 'No', from: (value: string) => `desde ${value}`, to: (value: string) => `hasta ${value}` };

describe('the custom fields of the inbox (ADR-0118 §10, Q9)', () => {
  it('offers the active SELECT, CHECKBOX, MULTI_SELECT, NUMBER and DATE fields as filters, and every active field as a column', () => {
    expect(filterableFields([PLATFORM, URGENT, SEATS, NOTES, OLD]).map((f) => f.key)).toEqual(['platform', 'urgent', 'seats']);
    expect(columnFields([PLATFORM, URGENT, SEATS, NOTES, OLD]).map((f) => f.key)).toEqual(['platform', 'urgent', 'seats', 'notes']);
  });

  it('never offers a FILE field as a filter (ADR-0143 §11), nor keeps a clause on one', () => {
    const files = field('f6', 'shots', 'FILE');
    expect(filterableFields([PLATFORM, files]).map((f) => f.key)).toEqual(['platform']);
    expect(keptForCatalog({ ...DEFAULT_FILTERS, customFields: [{ fieldId: 'f6', op: 'is', value: 'x' }, { fieldId: 'f1', op: 'is', value: 'web' }] }, [PLATFORM, files]).customFields?.map((c) => c.fieldId)).toEqual(['f1']);
  });

  it('replaces the clauses of one field, keeping the others in order', () => {
    const clauses = [{ fieldId: 'f1', op: 'is' as const, value: 'web' }, { fieldId: 'f3', op: 'gte' as const, value: '1' }];
    expect(withFieldClauses(clauses, 'f1', [{ fieldId: 'f1', op: 'is', value: 'app' }])).toEqual([{ fieldId: 'f3', op: 'gte', value: '1' }, { fieldId: 'f1', op: 'is', value: 'app' }]);
    expect(withFieldClauses(clauses, 'f3', [])).toEqual([{ fieldId: 'f1', op: 'is', value: 'web' }]);
  });

  it('names a clause by its field and its value as the agent reads it', () => {
    expect(clauseChipText({ fieldId: 'f1', op: 'is', value: 'app' }, PLATFORM, words)).toBe('Label platform: App móvil');
    expect(clauseChipText({ fieldId: 'f2', op: 'is', value: 'false' }, URGENT, words)).toBe('Label urgent: No');
    expect(clauseChipText({ fieldId: 'f3', op: 'gte', value: '10' }, SEATS, words)).toBe('Label seats: desde 10');
    expect(clauseChipText({ fieldId: 'f3', op: 'lte', value: '20' }, SEATS, words)).toBe('Label seats: hasta 20');
    expect(clauseChipText({ fieldId: 'zz', op: 'is', value: 'x' }, undefined, words)).toBe('x');
  });

  it('writes the value of a column cell from the row, an option by its label, nothing when the ticket has none', () => {
    const item = { customFields: [{ fieldId: 'f1', key: 'platform', fill: 'MANUAL', value: 'app', label: 'App móvil' }, { fieldId: 'f2', key: 'urgent', fill: 'MANUAL', value: true }, { fieldId: 'f3', key: 'seats', fill: 'MANUAL', value: 12 }] } as unknown as TicketListItem;
    expect(columnText(item, PLATFORM, words)).toBe('App móvil');
    expect(columnText(item, URGENT, words)).toBe('Sí');
    expect(columnText(item, SEATS, words)).toBe('12');
    expect(columnText(item, NOTES, words)).toBe('');
    expect(columnText({} as TicketListItem, NOTES, words)).toBe('');
  });

  // ADR-0143 §11: a FILE field may be a column (never a filter); its cell is how many files it holds, never their ids.
  it('writes the cell of a FILE column as a count of files, empty when the ticket has none', () => {
    const PLANS = field('f6', 'plans', 'FILE', { maxFiles: 3 });
    const count = { yes: 'Sí', no: 'No', files: (n: number) => (n === 1 ? '1 archivo' : `${n} archivos`) };
    const item = (value: string[]) => ({ customFields: [{ fieldId: 'f6', key: 'plans', fill: 'MANUAL', value }] }) as unknown as TicketListItem;
    expect(columnText(item(['a1']), PLANS, count)).toBe('1 archivo');
    expect(columnText(item(['a1', 'a2']), PLANS, count)).toBe('2 archivos');
    expect(columnText(item([]), PLANS, count)).toBe('');
    expect(columnText({} as TicketListItem, PLANS, count)).toBe('');
    expect(filterableFields([PLANS])).toEqual([]);
    expect(columnFields([PLANS])).toEqual([PLANS]);
  });

  it('keeps only the clauses and columns of fields the catalog has, so another product never inherits them', () => {
    const filters = { sort: 'triage' as const, customFields: [{ fieldId: 'f1', op: 'is' as const, value: 'web' }, { fieldId: 'zz', op: 'is' as const, value: 'x' }, { fieldId: 'f4', op: 'is' as const, value: 'x' }], columns: ['f3', 'zz'] };
    expect(keptForCatalog(filters, [PLATFORM, SEATS, NOTES])).toEqual({ sort: 'triage', customFields: [{ fieldId: 'f1', op: 'is', value: 'web' }], columns: ['f3'] });
    expect(keptForCatalog({ sort: 'triage', customFields: [{ fieldId: 'zz', op: 'is', value: 'x' }], columns: ['zz'] }, [PLATFORM])).toEqual({ sort: 'triage' });
  });
});
