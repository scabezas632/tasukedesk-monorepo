import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_CUSTOM_FIELD_TEXT, checkCustomFieldValue, formTopicsOf, resolveCustomFieldForm } from '../index.js';
import type { FormField, FormTopic, HostOptions } from '../index.js';

/**
 * The same vectors as the API's resolver (apps/api products/domain/__tests__/custom-field-form.spec.ts), read from the contracts source as data: ADR-0118 §5
 * asks the widget and the API to evaluate a form the same way, and these cases are what holds them together. The SDK holds the browser's copy, which the widget
 * and the admin panel's preview both import.
 */
interface Vectors {
  fields: FormField[];
  topics: FormTopic[];
  formCases: { name: string; topicId: string | null; values: Record<string, unknown>; hostOptions?: HostOptions; expected: { key: string; rule: string; ruleSource: string; ruleTopicId: string | null; raisedByCondition: boolean }[] }[];
  valueCases: { name: string; field: Pick<FormField, 'type'> & { options?: FormField['options']; source?: FormField['source']; key?: string; maxFiles?: number }; hostOptions?: HostOptions; value: unknown; expected: { ok: true; value: unknown; label?: string } | { ok: false; reason: string } }[];
}
const vectors = JSON.parse(readFileSync(new URL('../../../contracts/src/fixtures/custom-field-form-vectors.json', import.meta.url), 'utf8')) as Vectors;

describe('resolveCustomFieldForm in the SDK (ADR-0118 §4-§5)', () => {
  it('runs every shared form case', () => {
    expect(vectors.formCases.length).toBeGreaterThan(0);
  });

  it.each(vectors.formCases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const resolved = resolveCustomFieldForm({ fields: vectors.fields, topics: vectors.topics, topicId: c.topicId, values: c.values, ...(c.hostOptions === undefined ? {} : { hostOptions: c.hostOptions }) });
    expect(resolved.map((r) => ({ key: r.key, rule: r.rule, ruleSource: r.ruleSource, ruleTopicId: r.ruleTopicId, raisedByCondition: r.raisedByCondition }))).toEqual(c.expected);
  });

  it('answers the active MANUAL and SUGGESTED fields in catalog order, with their ids: never a CONTEXT field, nor a HOST one without options', () => {
    const resolved = resolveCustomFieldForm({ fields: vectors.fields, topics: vectors.topics, topicId: null, values: {} });
    expect(resolved.map((r) => r.fieldId)).toEqual(vectors.fields.filter((f) => f.archived !== true && f.fill !== 'CONTEXT' && f.source !== 'HOST').map((f) => f.id));
  });

  it('reads the topics of GET /v1/me/form, which name their id topicId', () => {
    const topics = formTopicsOf(vectors.topics.map(({ id, parentTopicId, fieldRules }) => ({ topicId: id, parentTopicId, fieldRules: fieldRules ?? [] })));
    const c = vectors.formCases.find((candidate) => candidate.topicId !== null);
    expect(c).toBeDefined();
    if (c === undefined) return;
    const resolved = resolveCustomFieldForm({ fields: vectors.fields, topics, topicId: c.topicId, values: c.values });
    expect(resolved.map((r) => r.rule)).toEqual(c.expected.map((e) => e.rule));
  });

  it('never shows a field whose rule it does not know', () => {
    const [first] = vectors.fields;
    if (first === undefined) throw new Error('the vectors have fields');
    expect(resolveCustomFieldForm({ fields: [{ ...first, defaultRule: 'SOMETIMES' }], topics: [], topicId: null, values: {} })[0]?.rule).toBe('HIDDEN');
  });
});

describe('checkCustomFieldValue in the SDK (ADR-0118 §2-§3)', () => {
  it.each(vectors.valueCases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const result = checkCustomFieldValue({ type: c.field.type, options: c.field.options ?? [], ...(c.field.source === undefined ? {} : { source: c.field.source }), key: c.field.key ?? 'field', ...(c.field.maxFiles === undefined ? {} : { maxFiles: c.field.maxFiles }) }, c.value, c.hostOptions);
    if (c.expected.ok) expect(result).toEqual(c.expected.label === undefined ? { ok: true, value: c.expected.value } : { ok: true, value: c.expected.value, label: c.expected.label });
    else expect(result).toEqual({ ok: false, reason: c.expected.reason });
  });

  it('takes up to 200 labelled options for a HOST MULTI_SELECT, what a token may offer, and refuses more (Q8)', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `prj_${i}`, label: `Obra ${i}` }));
    const field = { type: 'MULTI_SELECT', source: 'HOST', key: 'projects', options: [] };
    const taken = checkCustomFieldValue(field, items(200), 'LABELLED');
    expect(taken.ok && Array.isArray(taken.value) ? taken.value.length : 0).toBe(200);
    expect(checkCustomFieldValue(field, items(201), 'LABELLED')).toEqual({ ok: false, reason: 'TOO_LONG' });
  });

  it('exports the ceiling of a TEXT value', () => {
    expect(MAX_CUSTOM_FIELD_TEXT).toBe(500);
  });

  it('refuses numbers that are not finite and a type it does not know', () => {
    expect(checkCustomFieldValue({ type: 'NUMBER', options: [] }, Number.NaN)).toEqual({ ok: false, reason: 'TYPE' });
    expect(checkCustomFieldValue({ type: 'COLOR', options: [] }, '#fff')).toEqual({ ok: false, reason: 'TYPE' });
  });
});
