import type { CustomField } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import {
  conditionCustomFields,
  customFieldChoiceValue,
  customFieldIdOfChoice,
  customFieldOperators,
  emptyCustomFieldCondition,
  noteFieldPlaceholders,
  noticeFieldPlaceholders,
} from '../automation-rule-custom-fields';
import { ruleDraftValidationIssue, emptyRuleDraft } from '../automation-rule-draft';

const field = (id: string, key: string, type: CustomField['type'], extra: Partial<CustomField> = {}): CustomField => ({
  id,
  key,
  label: key.toUpperCase(),
  help: null,
  type,
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [],
  defaultRule: 'OPTIONAL',
  visibleToCustomer: true,
  sharedWithIntegrations: false,
  archived: false,
  condition: null,
  scope: 'PRODUCT',
  ...extra,
});

const PROJECT = field('f1', 'project', 'SELECT', { options: [{ value: 'obra-1', label: 'Obra 1' }] });
const HOST = field('f2', 'hostProject', 'SELECT', { source: 'HOST', fill: 'SUGGESTED' });
const URGENT = field('f3', 'urgent', 'CHECKBOX', { visibleToCustomer: false });
const SEATS = field('f4', 'seats', 'NUMBER');
const MODULES = field('f5', 'modules', 'MULTI_SELECT', { options: [{ value: 'planos', label: 'Planos' }] });
const NOTES = field('f6', 'notes', 'TEXT');
const PLAN = field('f7', 'plan', 'SELECT', { fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false, options: [{ value: 'pro', label: 'Pro' }] });
const APP_VERSION = field('f8', 'appVersion', 'TEXT', { fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
const OLD = field('f9', 'old', 'SELECT', { archived: true, options: [{ value: 'x', label: 'X' }] });
const CATALOG = [PROJECT, HOST, URGENT, SEATS, MODULES, NOTES, PLAN, APP_VERSION, OLD];

describe('the custom fields of an automation rule (ADR-0118 §13)', () => {
  it('offers in a condition the active fields that may decide and that a condition compares, and keeps an archived one the rule already names', () => {
    expect(conditionCustomFields(CATALOG, []).map((f) => f.key)).toEqual(['project', 'hostProject', 'urgent', 'seats', 'modules', 'plan']);
    expect(conditionCustomFields(CATALOG, ['f9']).map((f) => f.key)).toEqual(['project', 'hostProject', 'urgent', 'seats', 'modules', 'plan', 'old']);
  });

  it('offers the operators of each type', () => {
    expect(customFieldOperators('SELECT')).toEqual(['IS', 'IS_NOT']);
    expect(customFieldOperators('CHECKBOX')).toEqual(['IS', 'IS_NOT']);
    expect(customFieldOperators('NUMBER')).toEqual(['IS', 'GT', 'LT']);
    expect(customFieldOperators('MULTI_SELECT')).toEqual(['CONTAINS']);
  });

  it('starts a condition on a field with its first operator and a value of its kind', () => {
    expect(emptyCustomFieldCondition(PROJECT)).toEqual({ field: 'CUSTOM_FIELD', fieldId: 'f1', operator: 'IS', value: 'obra-1' });
    expect(emptyCustomFieldCondition(HOST)).toEqual({ field: 'CUSTOM_FIELD', fieldId: 'f2', operator: 'IS', value: '' });
    expect(emptyCustomFieldCondition(URGENT)).toEqual({ field: 'CUSTOM_FIELD', fieldId: 'f3', operator: 'IS', value: true });
    expect(emptyCustomFieldCondition(SEATS)).toEqual({ field: 'CUSTOM_FIELD', fieldId: 'f4', operator: 'GT', value: 0 });
    expect(emptyCustomFieldCondition(MODULES)).toEqual({ field: 'CUSTOM_FIELD', fieldId: 'f5', operator: 'CONTAINS', value: 'planos' });
  });

  it('tells a custom field choice of the field select from a fixed field', () => {
    expect(customFieldIdOfChoice(customFieldChoiceValue('f1'))).toBe('f1');
    expect(customFieldIdOfChoice('PRIORITY')).toBeUndefined();
  });

  it('lists in a note every active field but a context one the page reports, and in a customer notice only those the customer sees (golden rule 1)', () => {
    expect(noteFieldPlaceholders(CATALOG)).toEqual(['{{ticket.fields.project}}', '{{ticket.fields.hostProject}}', '{{ticket.fields.urgent}}', '{{ticket.fields.seats}}', '{{ticket.fields.modules}}', '{{ticket.fields.notes}}', '{{ticket.fields.plan}}']);
    expect(noticeFieldPlaceholders(CATALOG)).toEqual(['{{ticket.fields.project}}', '{{ticket.fields.hostProject}}', '{{ticket.fields.seats}}', '{{ticket.fields.modules}}', '{{ticket.fields.notes}}']);
  });

  it('never offers a FILE field in a condition nor as a placeholder of a note or a notice (ADR-0143 §11)', () => {
    const files = field('f10', 'shots', 'FILE', { visibleToCustomer: true });
    expect(conditionCustomFields([PROJECT, files], []).map((f) => f.key)).toEqual(['project']);
    expect(customFieldOperators('FILE')).toEqual([]);
    expect(noteFieldPlaceholders([PROJECT, files])).toEqual(['{{ticket.fields.project}}']);
    expect(noticeFieldPlaceholders([PROJECT, files])).toEqual(['{{ticket.fields.project}}']);
  });

  it('does not save a condition without a value, or with a number that is not one', () => {
    const draft = (value: string | number) => ({ ...emptyRuleDraft(), name: 'x', conditions: { all: [{ field: 'CUSTOM_FIELD' as const, fieldId: 'f2', operator: 'IS' as const, value }], any: [] } });
    expect(ruleDraftValidationIssue(draft(''))).toBe('condition');
    expect(ruleDraftValidationIssue(draft(Number.NaN))).toBe('condition');
    expect(ruleDraftValidationIssue(draft('obra'))).toBeUndefined();
  });
});
