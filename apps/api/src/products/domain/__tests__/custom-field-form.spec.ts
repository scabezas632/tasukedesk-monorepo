import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkCustomFieldValue, resolveCustomFieldForm } from '../custom-field-form.js';
import type { FormField, FormTopic, HostOptions } from '../custom-field-form.js';

/**
 * The vectors live in the contracts package so the browser's resolver (`packages/sdk/src/custom-field-form.ts`, which the widget and the admin preview use) is tested
 * against the very same cases (ADR-0118 §5: "the widget and the API evaluate the same").
 * Read as JSON, not imported: they are data, not code of the contracts package.
 */
interface Vectors {
  fields: FormField[];
  topics: FormTopic[];
  formCases: { name: string; topicId: string | null; values: Record<string, unknown>; hostOptions?: HostOptions; expected: { key: string; rule: string; ruleSource: string; ruleTopicId: string | null; raisedByCondition: boolean }[] }[];
  valueCases: { name: string; field: Pick<FormField, 'type'> & { options?: FormField['options']; source?: FormField['source']; key?: string; maxFiles?: number }; hostOptions?: HostOptions; value: unknown; expected: { ok: true; value: unknown; label?: string } | { ok: false; reason: string } }[];
}
const vectors = JSON.parse(readFileSync(new URL('../../../../../../packages/contracts/src/fixtures/custom-field-form-vectors.json', import.meta.url), 'utf8')) as Vectors;

describe('resolveCustomFieldForm (ADR-0118 §4-§5: the rule of each field for a topic and the values given)', () => {
  it.each(vectors.formCases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const resolved = resolveCustomFieldForm({ fields: vectors.fields, topics: vectors.topics, topicId: c.topicId, values: c.values, ...(c.hostOptions === undefined ? {} : { hostOptions: c.hostOptions }) });
    expect(resolved.map((r) => ({ key: r.key, rule: r.rule, ruleSource: r.ruleSource, ruleTopicId: r.ruleTopicId, raisedByCondition: r.raisedByCondition }))).toEqual(c.expected);
  });

  it('answers the active MANUAL and SUGGESTED fields in catalog order, with their ids: never a CONTEXT field, nor a HOST one without options', () => {
    const resolved = resolveCustomFieldForm({ fields: vectors.fields, topics: vectors.topics, topicId: null, values: {} });
    const active = vectors.fields.filter((f) => !f.archived && f.fill !== 'CONTEXT' && f.source !== 'HOST');
    expect(resolved.map((r) => r.fieldId)).toEqual(active.map((f) => f.id));
  });

  it('ignores a topic rule for a field that is not in the catalog', () => {
    const topics: FormTopic[] = [{ id: '00000000-0000-7000-8000-00000000e100', parentTopicId: null, fieldRules: [{ fieldId: '00000000-0000-7000-8000-00000000f999', rule: 'REQUIRED' }] }];
    expect(resolveCustomFieldForm({ fields: vectors.fields, topics, topicId: topics[0]?.id ?? null, values: {} })[0]?.ruleSource).toBe('DEFAULT');
  });

  it('reads a topic without rules (an old document) as inheriting everything', () => {
    const topics: FormTopic[] = [{ id: '00000000-0000-7000-8000-00000000e100', parentTopicId: null }];
    expect(resolveCustomFieldForm({ fields: vectors.fields, topics, topicId: topics[0]?.id ?? null, values: {} })[0]?.rule).toBe('OPTIONAL');
  });
});

describe('checkCustomFieldValue (ADR-0118 §2-§3: a value of the type of its field)', () => {
  it.each(vectors.valueCases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    const result = checkCustomFieldValue({ type: c.field.type, options: c.field.options ?? [], ...(c.field.source === undefined ? {} : { source: c.field.source }), key: c.field.key ?? 'field', ...(c.field.maxFiles === undefined ? {} : { maxFiles: c.field.maxFiles }) }, c.value, c.hostOptions);
    if (c.expected.ok) {
      expect(result.isOk()).toBe(true);
      expect(result.unwrap()).toEqual(c.expected.label === undefined ? { value: c.expected.value } : { value: c.expected.value, label: c.expected.label });
    } else {
      expect(result.isErr()).toBe(true);
      expect(result.unwrapErr()).toBe(c.expected.reason);
    }
  });

  it('takes up to 200 labelled options for a HOST MULTI_SELECT, what a token may offer, and refuses more (Q8)', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `prj_${i}`, label: `Obra ${i}` }));
    const field = { type: 'MULTI_SELECT' as const, source: 'HOST', key: 'projects', options: [] };
    expect(checkCustomFieldValue(field, items(200), 'LABELLED').unwrap().value).toHaveLength(200);
    expect(checkCustomFieldValue(field, items(201), 'LABELLED').unwrapErr()).toBe('TOO_LONG');
  });

  it('refuses numbers that are not finite', () => {
    expect(checkCustomFieldValue({ type: 'NUMBER', options: [] }, Number.NaN).unwrapErr()).toBe('TYPE');
    expect(checkCustomFieldValue({ type: 'NUMBER', options: [] }, Number.POSITIVE_INFINITY).unwrapErr()).toBe('TYPE');
  });
});
