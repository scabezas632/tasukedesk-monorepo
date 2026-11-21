import { describe, expect, it } from 'vitest';
import { FIELD_TYPES, activeFields, addRequestOf, archivedFields, changeRequestOf, contextFields, fieldDraftOf, draftOptions, draftProblems, emptyDraft, fieldLimit, fieldSentenceKeys, fillChoices, formFields, keyFromLabel, moveField, optionValueFromLabel, sourceChoices, withKind } from '../custom-fields';
import { aCatalog as catalog, aField } from './custom-field-fixtures';

describe('the custom field catalog on the «Formulario» page (ADR-0118 §2)', () => {
  it('keeps the active fields in form order and the archived ones apart', () => {
    const list = catalog([aField({ id: 'a' }), aField({ id: 'b', archived: true }), aField({ id: 'c' })]);
    expect(activeFields(list).map((field) => field.id)).toEqual(['a', 'c']);
    expect(archivedFields(list).map((field) => field.id)).toEqual(['b']);
  });

  it('counts the active fields against the ceiling, archived ones aside', () => {
    expect(fieldLimit(catalog([aField({ id: 'a' }), aField({ id: 'b', archived: true })], [], 2))).toEqual({ active: 1, max: 2, reached: false });
    expect(fieldLimit(catalog([aField({ id: 'a' }), aField({ id: 'b' })], [], 2))).toEqual({ active: 2, max: 2, reached: true });
  });

  it('moves a field one place and keeps the order at either end', () => {
    expect(moveField(['a', 'b', 'c'], 'c', 'up')).toEqual(['a', 'c', 'b']);
    expect(moveField(['a', 'b', 'c'], 'a', 'down')).toEqual(['b', 'a', 'c']);
    expect(moveField(['a', 'b', 'c'], 'a', 'up')).toEqual(['a', 'b', 'c']);
    expect(moveField(['a', 'b', 'c'], 'c', 'down')).toEqual(['a', 'b', 'c']);
    expect(moveField(['a', 'b'], 'x', 'up')).toEqual(['a', 'b']);
  });

  it('proposes a key and an option value from a name, in ASCII', () => {
    expect(keyFromLabel('Versión de la app')).toBe('versionDeLaApp');
    expect(keyFromLabel('  ¿Ñandú?  ')).toBe('nandu');
    expect(keyFromLabel('3 obras')).toBe('obras');
    expect(keyFromLabel('¿?')).toBe('');
    expect(keyFromLabel('a'.repeat(50))).toHaveLength(40);
    expect(optionValueFromLabel('App móvil')).toBe('app-movil');
    expect(optionValueFromLabel(' Web ')).toBe('web');
  });
});

describe('the draft of a field', () => {
  it('starts as an optional line of text that the customer sees and integrations do not get', () => {
    expect(emptyDraft()).toEqual({ label: '', key: '', type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, help: '', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });
  });

  it('reads an existing field', () => {
    const draft = fieldDraftOf(aField({ type: 'SELECT', help: 'Dónde', options: [{ value: 'web', label: 'Web' }], defaultRule: 'HIDDEN', visibleToCustomer: false }));
    expect(draft).toMatchObject({ type: 'SELECT', help: 'Dónde', options: [{ value: 'web', label: 'Web' }], defaultRule: 'HIDDEN', visibleToCustomer: false });
  });

  it('needs a name of up to 60 characters and, for a new field only, a key of the API form', () => {
    expect(draftProblems({ ...emptyDraft(), key: 'ok' }, true)).toEqual({ label: 'EMPTY' });
    expect(draftProblems({ ...emptyDraft(), label: 'ñ'.repeat(61), key: 'ok' }, true)).toEqual({ label: 'TOO_LONG' });
    expect(draftProblems({ ...emptyDraft(), label: 'Obra', key: '' }, true)).toEqual({ key: 'EMPTY' });
    expect(draftProblems({ ...emptyDraft(), label: 'Obra', key: '1obra' }, true)).toEqual({ key: 'KEY_FORMAT' });
    expect(draftProblems({ ...emptyDraft(), label: 'Obra', key: '1obra' }, false)).toEqual({});
    expect(draftProblems({ ...emptyDraft(), label: 'Obra', key: 'obra', help: 'x'.repeat(201) }, true)).toEqual({ help: 'TOO_LONG' });
  });

  it('needs at least one option for a list, each named and with a unique value of the API form', () => {
    const select = { ...emptyDraft(), label: 'Plataforma', key: 'platform', type: 'SELECT' as const };
    expect(draftProblems(select, true)).toEqual({ options: 'OPTIONS_EMPTY' });
    const options = [{ label: 'Web', value: 'web' }, { label: '', value: 'web' }, { label: 'App', value: 'app móvil' }];
    expect(draftProblems({ ...select, options }, true)).toEqual({ 'options.1.label': 'EMPTY', 'options.1.value': 'OPTION_VALUE_DUPLICATE', 'options.2.value': 'OPTION_VALUE_FORMAT' });
  });

  // ADR-0118 §5: a condition compares at least one value of its controller.
  it('reads the condition of a field and needs at least one value in it', () => {
    const draft = fieldDraftOf(aField({ condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } }));
    expect(draft.condition).toEqual({ fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' });
    expect(draftProblems({ ...draft, condition: { fieldId: 'f2', values: [], raiseTo: 'OPTIONAL' } }, false)).toEqual({ condition: 'CONDITION_VALUES_EMPTY' });
  });

  it('sends options only for a list, trimmed', () => {
    expect(draftOptions({ ...emptyDraft(), type: 'TEXT', options: [{ label: 'x', value: 'x' }] })).toEqual([]);
    expect(draftOptions({ ...emptyDraft(), type: 'SELECT', options: [{ label: ' Web ', value: ' web ' }] })).toEqual([{ label: 'Web', value: 'web' }]);
  });
});

// ADR-0118 §2, §7, §8: who fills a field, where a list's options come from and how a context value arrives, as the catalog accepts them (F3).
describe('the kind of a field', () => {
  it('offers context only for a text, a number or a list, and site options only for a list the customer fills', () => {
    expect(fillChoices('TEXT')).toEqual(['MANUAL', 'SUGGESTED', 'CONTEXT']);
    expect(fillChoices('SELECT')).toEqual(['MANUAL', 'SUGGESTED', 'CONTEXT']);
    expect(fillChoices('DATE')).toEqual(['MANUAL', 'SUGGESTED']);
    expect(fillChoices('CHECKBOX')).toEqual(['MANUAL', 'SUGGESTED']);
    expect(sourceChoices({ ...emptyDraft(), type: 'SELECT', fill: 'SUGGESTED' })).toEqual(['STATIC', 'HOST']);
    expect(sourceChoices({ ...emptyDraft(), type: 'SELECT', fill: 'CONTEXT' })).toEqual(['STATIC']);
    expect(sourceChoices({ ...emptyDraft(), type: 'TEXT' })).toEqual(['STATIC']);
  });

  it('keeps a draft to a combination the catalog accepts when its type, fill or source changes', () => {
    const context = withKind(emptyDraft(), { fill: 'CONTEXT' });
    expect(context).toMatchObject({ fill: 'CONTEXT', source: 'STATIC', trust: 'PAGE', visibleToCustomer: false, defaultRule: 'OPTIONAL', condition: null });
    expect(withKind(context, { type: 'DATE' })).toMatchObject({ type: 'DATE', fill: 'MANUAL', trust: null, visibleToCustomer: true });
    const host = withKind({ ...emptyDraft(), type: 'SELECT', options: [{ label: 'Web', value: 'web' }] }, { source: 'HOST' });
    expect(host).toMatchObject({ source: 'HOST', options: [] });
    expect(withKind(host, { fill: 'CONTEXT' })).toMatchObject({ fill: 'CONTEXT', source: 'STATIC', trust: 'PAGE' });
    expect(withKind(host, { type: 'TEXT' })).toMatchObject({ type: 'TEXT', source: 'STATIC' });
  });

  it('reads the kind of an existing field', () => {
    expect(fieldDraftOf(aField({ type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' }))).toMatchObject({ fill: 'SUGGESTED', source: 'HOST', trust: null });
    expect(fieldDraftOf(aField({ fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false }))).toMatchObject({ fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN' });
  });

  it('needs no fixed options for a list of site options', () => {
    expect(draftProblems({ ...emptyDraft(), label: 'Obra', key: 'projectId', type: 'SELECT', source: 'HOST' }, true)).toEqual({});
    expect(draftOptions({ ...emptyDraft(), type: 'SELECT', source: 'HOST', options: [{ label: 'x', value: 'x' }] })).toEqual([]);
  });

  it('sends a new field with its kind, and a context one without rule, condition or customer visibility', () => {
    const host = { ...emptyDraft(), label: ' Obra ', key: 'projectId', type: 'SELECT' as const, fill: 'SUGGESTED' as const, source: 'HOST' as const, defaultRule: 'REQUIRED' as const };
    expect(addRequestOf(host)).toEqual({ key: 'projectId', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST', label: 'Obra', help: null, options: [], defaultRule: 'REQUIRED', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });
    const plan = { ...emptyDraft(), label: 'Plan', key: 'plan', fill: 'CONTEXT' as const, trust: 'TOKEN' as const, help: 'Lo firma el producto', visibleToCustomer: true, defaultRule: 'REQUIRED' as const, condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' as const } };
    expect(addRequestOf(plan)).toEqual({ key: 'plan', type: 'TEXT', fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN', label: 'Plan', help: 'Lo firma el producto', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: false, sharedWithIntegrations: false, condition: null });
    expect(changeRequestOf(plan)).toEqual({ label: 'Plan', help: 'Lo firma el producto', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: false, sharedWithIntegrations: false, condition: null });
  });

  it('offers a MULTI_SELECT with fixed options or site options, filled or confirmed by the customer, never as context (Q8)', () => {
    expect(FIELD_TYPES).toContain('MULTI_SELECT');
    expect(fillChoices('MULTI_SELECT')).toEqual(['MANUAL', 'SUGGESTED']);
    expect(sourceChoices({ ...emptyDraft(), type: 'MULTI_SELECT', fill: 'SUGGESTED' })).toEqual(['STATIC', 'HOST']);
    const draft = { ...emptyDraft(), label: 'Módulos', key: 'modules', type: 'MULTI_SELECT' as const, options: [{ label: ' Planos ', value: 'planos' }] };
    expect(draftProblems({ ...draft, options: [] }, true)).toEqual({ options: 'OPTIONS_EMPTY' });
    expect(draftOptions(draft)).toEqual([{ label: 'Planos', value: 'planos' }]);
    expect(withKind(draft, { source: 'HOST' })).toMatchObject({ type: 'MULTI_SELECT', source: 'HOST', options: [] });
    expect(withKind(withKind(draft, { fill: 'CONTEXT' }), {})).toMatchObject({ fill: 'MANUAL' });
    expect(fieldDraftOf(aField({ type: 'MULTI_SELECT', source: 'HOST' }))).toMatchObject({ type: 'MULTI_SELECT', source: 'HOST' });
    expect(fieldSentenceKeys(aField({ type: 'MULTI_SELECT' }))).toEqual(['config.formFields.types.MULTI_SELECT.sentence']);
    expect(fieldSentenceKeys(aField({ type: 'MULTI_SELECT', source: 'HOST' }))).toEqual(['config.formFields.sources.HOST.multiSentence']);
  });

  it('keeps the context fields apart from those of the form', () => {
    const list = catalog([aField({ id: 'a' }), aField({ id: 'b', fill: 'CONTEXT', trust: 'PAGE' }), aField({ id: 'c', fill: 'SUGGESTED' }), aField({ id: 'd', fill: 'CONTEXT', trust: 'TOKEN', archived: true })]);
    expect(formFields(list).map((field) => field.id)).toEqual(['a', 'c']);
    expect(contextFields(list).map((field) => field.id)).toEqual(['b']);
  });

  it('says what the customer does with a field in the sentences of its type, its fill and its options', () => {
    expect(fieldSentenceKeys(aField({ type: 'NUMBER' }))).toEqual(['config.formFields.types.NUMBER.sentence']);
    expect(fieldSentenceKeys(aField({ type: 'SELECT', fill: 'SUGGESTED' }))).toEqual(['config.formFields.types.SELECT.sentence', 'config.formFields.fills.SUGGESTED.sentence']);
    expect(fieldSentenceKeys(aField({ type: 'SELECT', source: 'HOST' }))).toEqual(['config.formFields.sources.HOST.sentence']);
    expect(fieldSentenceKeys(aField({ fill: 'CONTEXT', trust: 'PAGE' }))).toEqual(['config.formFields.trusts.PAGE.sentence']);
  });
});
