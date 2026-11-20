import { describe, expect, it } from 'vitest';
import { activeFields, archivedFields, fieldDraftOf, draftOptions, draftProblems, emptyDraft, fieldLimit, keyFromLabel, moveField, optionValueFromLabel } from '../custom-fields';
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
    expect(emptyDraft()).toEqual({ label: '', key: '', type: 'TEXT', help: '', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });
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
