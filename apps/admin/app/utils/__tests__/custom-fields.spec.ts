import { describe, expect, it } from 'vitest';
import { FIELD_FILE_QUOTA, FIELD_TYPES, FILE_CATEGORIES, activeFields, addRequestOf, archivedFields, changeRequestOf, contextFields, fieldDraftOf, draftOptions, draftProblems, emptyDraft, fieldFileQuota, fieldLimit, fieldSentenceKeys, fieldSentenceOf, fillChoices, formFields, keyFromLabel, moveField, optionValueFromLabel, sourceChoices, withKind } from '../custom-fields';
import es from '../../../i18n/locales/es.json';
import { aCatalog as catalog, aField } from './custom-field-fixtures';

/** The Spanish copy with its `{params}` filled, as the page says it. */
const t = (key: string, params: Record<string, unknown> = {}): string => {
  const text = key.split('.').reduce<unknown>((node, step) => (node as Record<string, unknown> | undefined)?.[step], es);
  if (typeof text !== 'string') throw new Error(`missing copy ${key}`);
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
};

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
    expect(emptyDraft()).toEqual({ label: '', key: '', type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, help: '', options: [], maxFiles: 1, accepts: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });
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

describe('a FILE field (ADR-0143 §1-§2, §12)', () => {

  it('is a type of the panel, manual only, and never a list: no suggestion, no context, no site options', () => {
    expect(FIELD_TYPES).toContain('FILE');
    expect(fillChoices('FILE')).toEqual(['MANUAL']);
    expect(sourceChoices({ type: 'FILE', fill: 'MANUAL' })).toEqual(['STATIC']);
    expect(withKind({ ...emptyDraft(), fill: 'SUGGESTED' }, { type: 'FILE' })).toMatchObject({ type: 'FILE', fill: 'MANUAL', source: 'STATIC' });
    expect(draftOptions({ ...emptyDraft(), type: 'FILE' })).toEqual([]);
    expect(FILE_CATEGORIES).toEqual(['IMAGE', 'PDF', 'DOCUMENT', 'SPREADSHEET', 'PRESENTATION', 'VIDEO', 'OTHER']);
  });

  it('keeps the count and the categories of an existing field, and starts at one file of any type', () => {
    expect(fieldDraftOf(aField({ type: 'FILE', maxFiles: 3, accepts: ['PDF', 'IMAGE'] }))).toMatchObject({ type: 'FILE', maxFiles: 3, accepts: ['IMAGE', 'PDF'] });
    expect(fieldDraftOf(aField({ type: 'FILE' }))).toMatchObject({ maxFiles: 1, accepts: [] });
  });

  it('always sends maxFiles and accepts for a FILE field, and never for another type', () => {
    const draft = { ...emptyDraft(), label: 'Capturas', key: 'shots', type: 'FILE' as const, maxFiles: 4, accepts: ['PDF' as const] };
    expect(changeRequestOf(draft)).toMatchObject({ maxFiles: 4, accepts: ['PDF'], options: [] });
    expect(addRequestOf(draft)).toMatchObject({ type: 'FILE', fill: 'MANUAL', source: 'STATIC', maxFiles: 4, accepts: ['PDF'] });
    expect(changeRequestOf({ ...draft, maxFiles: 1, accepts: [] })).toMatchObject({ maxFiles: 1, accepts: [] });
    expect(changeRequestOf({ ...emptyDraft(), label: 'Obra', type: 'TEXT', maxFiles: 4 })).not.toHaveProperty('maxFiles');
    expect(addRequestOf({ ...emptyDraft(), label: 'Obra', key: 'obra' })).not.toHaveProperty('accepts');
  });

  it('needs a count from 1 to 10 for a FILE field', () => {
    const draft = { ...emptyDraft(), label: 'Capturas', key: 'shots', type: 'FILE' as const };
    expect(draftProblems({ ...draft, maxFiles: 0 }, true)).toEqual({ maxFiles: 'INVALID_COUNT' });
    expect(draftProblems({ ...draft, maxFiles: 11 }, true)).toEqual({ maxFiles: 'INVALID_COUNT' });
    expect(draftProblems({ ...draft, maxFiles: 1.5 }, true)).toEqual({ maxFiles: 'INVALID_COUNT' });
    expect(draftProblems({ ...draft, maxFiles: 10 }, true)).toEqual({});
    expect(draftProblems({ ...emptyDraft(), label: 'Obra', key: 'obra', maxFiles: 99 }, true)).toEqual({});
  });

  it('says what the customer attaches, by count and categories', () => {
    const sentence = (maxFiles: number, accepts: string[]) => fieldSentenceOf(aField({ type: 'FILE', maxFiles, accepts: accepts as never }), t);
    expect(sentence(1, [])).toEqual(['El cliente adjunta un archivo de cualquier tipo permitido.']);
    expect(sentence(3, [])).toEqual(['El cliente adjunta hasta 3 archivos de cualquier tipo permitido.']);
    expect(sentence(3, ['PDF', 'IMAGE'])).toEqual(['El cliente adjunta hasta 3 imágenes o PDF.']);
    expect(sentence(2, ['IMAGE', 'PDF', 'SPREADSHEET'])).toEqual(['El cliente adjunta hasta 2 imágenes, PDF o hojas de cálculo.']);
    expect(sentence(1, ['PDF'])).toEqual(['El cliente adjunta un archivo: PDF.']);
    expect(sentence(1, ['IMAGE', 'VIDEO'])).toEqual(['El cliente adjunta un archivo: imagen o video.']);
  });

  it('keeps the sentences of the other types as they were', () => {
    expect(fieldSentenceOf(aField({ type: 'NUMBER' }), t)).toEqual([es.config.formFields.types.NUMBER.sentence]);
    expect(fieldSentenceOf(aField({ type: 'SELECT', fill: 'SUGGESTED' }), t)).toEqual([es.config.formFields.types.SELECT.sentence, es.config.formFields.fills.SUGGESTED.sentence]);
  });

  it('adds up the files of the visible FILE fields against the quota a ticket has for them', () => {
    expect(FIELD_FILE_QUOTA).toBe(10);
    const files = (id: string, maxFiles: number, extra = {}) => aField({ id, key: id, type: 'FILE', maxFiles, ...extra });
    expect(fieldFileQuota([files('a', 6), files('b', 4), aField({ id: 'c' })])).toEqual({ total: 10, quota: 10, exceeded: false });
    expect(fieldFileQuota([files('a', 6), files('b', 5)])).toEqual({ total: 11, quota: 10, exceeded: true });
    expect(fieldFileQuota([files('a', 10), files('b', 5, { archived: true })]).exceeded).toBe(false);
    expect(fieldFileQuota([files('a', 3), aField({ id: 'x', type: 'FILE' })]).total).toBe(4);
  });
});
