import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog, MAX_ACTIVE_CUSTOM_FIELDS, MAX_HOST_OPTION_LABEL, MAX_HOST_OPTION_VALUE, MAX_HOST_OPTIONS_PER_FIELD } from '../custom-field-catalog.js';
import type { AddCustomFieldInput, CustomFieldCatalogSnapshot, CustomFieldDefinitionSnapshot, EditableCustomFieldInput } from '../custom-field-catalog.js';
import {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldNotFoundError,
  InvalidCustomFieldDataError,
} from '../custom-field.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aCatalog = (): CustomFieldCatalog => expectOk(CustomFieldCatalog.open(PRODUCT));
const eventsOf = (catalog: CustomFieldCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);
const forget = (catalog: CustomFieldCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());

const text = (key: string, more: Partial<AddCustomFieldInput> = {}): AddCustomFieldInput => ({ key, label: `Label ${key}`, type: 'TEXT', ...more });
const select = (key: string, values: string[], more: Partial<AddCustomFieldInput> = {}): AddCustomFieldInput => ({
  key,
  label: `Label ${key}`,
  type: 'SELECT',
  options: values.map((value) => ({ value, label: `Option ${value}` })),
  ...more,
});
const add = (catalog: CustomFieldCatalog, input: AddCustomFieldInput): string => expectOk(catalog.addField(input, ctx()));
const fieldOf = (catalog: CustomFieldCatalog, id: string): CustomFieldDefinitionSnapshot => {
  const field = catalog.toSnapshot().fields.find((f) => f.id === id);
  if (field === undefined) throw new Error('missing field');
  return field;
};
/** The editable part of a field as it is now: what a PUT sends when it changes one thing. */
const editable = (field: CustomFieldDefinitionSnapshot, change: Partial<EditableCustomFieldInput> = {}): EditableCustomFieldInput => ({
  label: field.label,
  help: field.help,
  options: field.options,
  defaultRule: field.defaultRule,
  visibleToCustomer: field.visibleToCustomer,
  sharedWithIntegrations: field.sharedWithIntegrations,
  condition: field.condition,
  ...change,
});
const change = (catalog: CustomFieldCatalog, id: string, delta: Partial<EditableCustomFieldInput>) => catalog.changeField(id, editable(fieldOf(catalog, id), delta), ctx());

describe('CustomFieldCatalog (ADR-0118 §2: the custom fields of a product as one versioned aggregate)', () => {
  it('allows 20 active fields, a platform constant', () => {
    expect(MAX_ACTIVE_CUSTOM_FIELDS).toBe(20);
  });

  describe('open', () => {
    it('is an empty catalog of the product, at version 0, recording nothing', () => {
      const catalog = aCatalog();
      expect(catalog.toSnapshot()).toEqual({ id: PRODUCT, version: 0, fields: [] });
      expect(catalog.productId).toBe(PRODUCT);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('refuses a product id that is not a UUID', () => {
      expect(expectErr(CustomFieldCatalog.open('ibu'), InvalidCustomFieldDataError).field).toBe('productId');
    });
  });

  describe('addField', () => {
    it('adds a MANUAL field with the defaults of the ADR and records its id, type and fill only', () => {
      const catalog = aCatalog();
      const id = add(catalog, { key: 'appVersion', label: '  Versión de la app ', type: 'TEXT', help: ' Ajustes › Acerca de ' });
      expect(fieldOf(catalog, id)).toEqual({
        id,
        key: 'appVersion',
        label: 'Versión de la app',
        help: 'Ajustes › Acerca de',
        type: 'TEXT',
        fill: 'MANUAL',
        source: 'STATIC',
        trust: null,
        options: [],
        defaultRule: 'OPTIONAL',
        visibleToCustomer: true,
        sharedWithIntegrations: false,
        archived: false,
        condition: null,
      });
      expect(eventsOf(catalog)).toEqual([['products.custom-field-added', { productId: PRODUCT, fieldId: id, fieldType: 'TEXT', fill: 'MANUAL' }]]);
    });

    it('keeps an empty help as no help', () => {
      const catalog = aCatalog();
      expect(fieldOf(catalog, add(catalog, text('a', { help: '   ' }))).help).toBeNull();
    });

    it.each([
      ['a key that starts with a digit', { key: '1abc' }, 'key'],
      ['a key with a dash', { key: 'project-id' }, 'key'],
      ['a key longer than 40 characters', { key: `a${'b'.repeat(40)}` }, 'key'],
      ['an empty label', { label: '   ' }, 'label'],
      ['a label longer than 60 characters', { label: 'x'.repeat(61) }, 'label'],
      ['a help longer than 200 characters', { help: 'x'.repeat(201) }, 'help'],
      ['an unknown type', { type: 'ANYTHING' }, 'type'],
      ['a MULTI_SELECT, modelled but not accepted until phase 3', { type: 'MULTI_SELECT' }, 'type'],
      ['an unknown default rule', { defaultRule: 'SOMETIMES' }, 'defaultRule'],
      ['options on a field that is not a SELECT', { options: [{ value: 'a', label: 'A' }] }, 'options'],
    ])('refuses %s', (_, delta, field) => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addField({ ...text('projectId'), ...delta }, ctx()), InvalidCustomFieldDataError).field).toBe(field);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('accepts a 40-character key', () => {
      add(aCatalog(), text(`a${'b'.repeat(39)}`));
    });

    it.each([['SUGGESTED'], ['CONTEXT'], ['ANYTHING']])('refuses the fill mode %s in this phase (only MANUAL)', (fill) => {
      expect(expectErr(aCatalog().addField({ ...text('a'), fill }, ctx()), InvalidCustomFieldDataError).field).toBe('fill');
    });

    it('takes an explicit STATIC source, the default', () => {
      const catalog = aCatalog();
      expect(fieldOf(catalog, add(catalog, select('platform', ['web'], { source: 'STATIC' }))).source).toBe('STATIC');
    });

    it.each([['HOST'], ['ANYTHING']])('refuses the source %s in this phase (only STATIC)', (source) => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addField(select('platform', ['web'], { source }), ctx()), InvalidCustomFieldDataError).field).toBe('source');
      expect(catalog.peekEvents()).toEqual([]);
    });

    it.each([['PAGE'], ['TOKEN'], ['ANYTHING']])('refuses the trust %s in this phase (no CONTEXT field yet)', (trust) => {
      const catalog = aCatalog();
      expect(expectErr(catalog.addField(text('appVersion', { trust }), ctx()), InvalidCustomFieldDataError).field).toBe('trust');
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('fixes the limits of the options a product sends in the token for a HOST field (§7)', () => {
      expect([MAX_HOST_OPTION_VALUE, MAX_HOST_OPTION_LABEL, MAX_HOST_OPTIONS_PER_FIELD]).toEqual([100, 120, 200]);
    });

    it.each([
      ['a SELECT without options', [], 'options'],
      ['an option value with a space', [{ value: 'a b', label: 'A' }], 'options'],
      ['an option value longer than 60', [{ value: 'v'.repeat(61), label: 'A' }], 'options'],
      ['two options with the same value', [{ value: 'a', label: 'A' }, { value: 'a', label: 'B' }], 'options'],
      ['an option with an empty label', [{ value: 'a', label: ' ' }], 'options'],
      ['an option label longer than 60', [{ value: 'a', label: 'l'.repeat(61) }], 'options'],
      ['more than 100 options', Array.from({ length: 101 }, (_, i) => ({ value: `v${i}`, label: `L${i}` })), 'options'],
    ])('refuses %s', (_, options, field) => {
      expect(expectErr(aCatalog().addField({ key: 'platform', label: 'Plataforma', type: 'SELECT', options }, ctx()), InvalidCustomFieldDataError).field).toBe(field);
    });

    it('keeps the options of a SELECT in order, labels trimmed', () => {
      const catalog = aCatalog();
      const id = add(catalog, { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: ' Web ' }, { value: 'mobile_app', label: 'App móvil' }] });
      expect(fieldOf(catalog, id).options).toEqual([{ value: 'web', label: 'Web' }, { value: 'mobile_app', label: 'App móvil' }]);
    });

    it('refuses a key another field has, archived ones included, without regard to letter case', () => {
      const catalog = aCatalog();
      const id = add(catalog, text('projectId'));
      expectErr(catalog.addField(text('PROJECTID'), ctx()), CustomFieldKeyTakenError);
      expectOk(catalog.archiveField(id, ctx()));
      expectErr(catalog.addField(text('projectId'), ctx()), CustomFieldKeyTakenError);
    });

    it('refuses a 21st active field, while archived ones do not count', () => {
      const catalog = aCatalog();
      const ids = Array.from({ length: MAX_ACTIVE_CUSTOM_FIELDS }, (_, i) => add(catalog, text(`f${i}`)));
      expectErr(catalog.addField(text('extra'), ctx()), CustomFieldLimitReachedError);
      expectOk(catalog.archiveField(ids[0] ?? '', ctx()));
      add(catalog, text('extra'));
    });
  });

  describe('changeField', () => {
    it('changes the editable part and records only the field id; key, type and fill stay', () => {
      const catalog = aCatalog();
      const id = add(catalog, select('platform', ['web', 'app']));
      forget(catalog);
      expectOk(
        change(catalog, id, {
          label: 'Plataforma',
          help: 'Dónde ocurre',
          options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }, { value: 'api', label: 'API' }],
          defaultRule: 'REQUIRED',
          visibleToCustomer: false,
          sharedWithIntegrations: true,
        }),
      );
      expect(fieldOf(catalog, id)).toMatchObject({ key: 'platform', type: 'SELECT', fill: 'MANUAL', label: 'Plataforma', help: 'Dónde ocurre', defaultRule: 'REQUIRED', visibleToCustomer: false, sharedWithIntegrations: true });
      expect(fieldOf(catalog, id).options).toHaveLength(3);
      expect(eventsOf(catalog)).toEqual([['products.custom-field-changed', { productId: PRODUCT, fieldId: id }]]);
    });

    it('is idempotent: what the field already has records nothing', () => {
      const catalog = aCatalog();
      const id = add(catalog, text('a'));
      forget(catalog);
      expectOk(change(catalog, id, {}));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('refuses an unknown field and an archived one', () => {
      const catalog = aCatalog();
      const id = add(catalog, text('a'));
      expectErr(catalog.changeField(GHOST, editable(fieldOf(catalog, id)), ctx()), CustomFieldNotFoundError);
      expectOk(catalog.archiveField(id, ctx()));
      expectErr(change(catalog, id, { label: 'Otro' }), CustomFieldArchivedError);
    });

    it('refuses invalid data with the field it names', () => {
      const catalog = aCatalog();
      const id = add(catalog, text('a'));
      expect(expectErr(change(catalog, id, { label: '' }), InvalidCustomFieldDataError).field).toBe('label');
      expect(expectErr(change(catalog, id, { options: [{ value: 'x', label: 'X' }] }), InvalidCustomFieldDataError).field).toBe('options');
    });
  });

  describe('conditions (§5)', () => {
    /** "Plataforma" (web, app) controls "Versión de la app"; "Urgente" is a checkbox. */
    function aForm() {
      const catalog = aCatalog();
      const platform = add(catalog, select('platform', ['web', 'app']));
      const urgent = add(catalog, { key: 'urgent', label: 'Urgente', type: 'CHECKBOX' });
      const version = add(catalog, text('appVersion', { defaultRule: 'HIDDEN', condition: { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' } }));
      forget(catalog);
      return { catalog, platform, urgent, version };
    }

    it('keeps a condition controlled by a SELECT', () => {
      const { catalog, platform, version } = aForm();
      expect(fieldOf(catalog, version).condition).toEqual({ fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' });
    });

    it('accepts a CHECKBOX controller with the values "true" and "false"', () => {
      const { catalog, urgent } = aForm();
      add(catalog, text('reason', { condition: { fieldId: urgent, values: ['true'], raiseTo: 'OPTIONAL' } }));
    });

    it.each([
      ['an unknown controller', () => ({ fieldId: GHOST, values: ['app'], raiseTo: 'REQUIRED' }), 'CONTROLLER_NOT_AVAILABLE'],
      ['a TEXT controller', (f: ReturnType<typeof aForm>) => ({ fieldId: f.version, values: ['x'], raiseTo: 'REQUIRED' }), 'CONTROLLER_TYPE'],
      ['a value the SELECT does not offer', (f: ReturnType<typeof aForm>) => ({ fieldId: f.platform, values: ['desktop'], raiseTo: 'REQUIRED' }), 'VALUE_UNKNOWN'],
      ['a checkbox value other than true/false', (f: ReturnType<typeof aForm>) => ({ fieldId: f.urgent, values: ['yes'], raiseTo: 'REQUIRED' }), 'VALUE_UNKNOWN'],
    ])('refuses a condition with %s', (_, condition, reason) => {
      const form = aForm();
      expect(expectErr(form.catalog.addField(text('other', { condition: condition(form) }), ctx()), CustomFieldConditionInvalidError).reason).toBe(reason);
    });

    it.each([
      ['no values', { values: [] }, 'condition.values'],
      ['a repeated value', { values: ['app', 'app'] }, 'condition.values'],
      ['a raise to HIDDEN', { raiseTo: 'HIDDEN' }, 'condition.raiseTo'],
    ])('refuses a condition with %s as invalid data', (_, delta, field) => {
      const { catalog, platform } = aForm();
      const condition = { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED', ...delta };
      expect(expectErr(catalog.addField(text('other', { condition }), ctx()), InvalidCustomFieldDataError).field).toBe(field);
    });

    it('refuses a field that controls itself', () => {
      const { catalog, platform } = aForm();
      expect(expectErr(change(catalog, platform, { condition: { fieldId: platform, values: ['web'], raiseTo: 'REQUIRED' } }), CustomFieldConditionInvalidError).reason).toBe('SELF');
    });

    it('allows a chain of two levels and refuses a third (A → B → C, C controls nobody)', () => {
      const catalog = aCatalog();
      const a = add(catalog, select('a', ['x']));
      const b = add(catalog, select('b', ['y'], { condition: { fieldId: a, values: ['x'], raiseTo: 'OPTIONAL' } }));
      const c = add(catalog, select('c', ['z'], { condition: { fieldId: b, values: ['y'], raiseTo: 'OPTIONAL' } }));
      expect(expectErr(catalog.addField(text('d', { condition: { fieldId: c, values: ['z'], raiseTo: 'OPTIONAL' } }), ctx()), CustomFieldConditionInvalidError).reason).toBe('DEPTH');
      // Giving A a controller makes C three levels deep: C is the dependent named.
      const root = add(catalog, select('root', ['r']));
      const error = expectErr(change(catalog, a, { condition: { fieldId: root, values: ['r'], raiseTo: 'OPTIONAL' } }), CustomFieldControlsOthersError);
      expect(error.dependentFieldId).toBe(c);
    });

    it('refuses a cycle', () => {
      const catalog = aCatalog();
      const a = add(catalog, select('a', ['x']));
      const b = add(catalog, select('b', ['y'], { condition: { fieldId: a, values: ['x'], raiseTo: 'OPTIONAL' } }));
      expect(expectErr(change(catalog, a, { condition: { fieldId: b, values: ['y'], raiseTo: 'OPTIONAL' } }), CustomFieldConditionInvalidError).reason).toBe('CYCLE');
    });

    it('refuses removing an option a condition uses, naming the dependent field', () => {
      const { catalog, platform, version } = aForm();
      const error = expectErr(change(catalog, platform, { options: [{ value: 'web', label: 'Web' }] }), CustomFieldControlsOthersError);
      expect(error.dependentFieldId).toBe(version);
      expect(error.problemMembers).toEqual({ dependentFieldId: version });
      expectOk(change(catalog, platform, { options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'Aplicación' }, { value: 'api', label: 'API' }] }));
    });

    it('refuses archiving a controller of an active field, and allows it once the dependent is archived', () => {
      const { catalog, platform, version } = aForm();
      expect(expectErr(catalog.archiveField(platform, ctx()), CustomFieldControlsOthersError).dependentFieldId).toBe(version);
      expectOk(catalog.archiveField(version, ctx()));
      expectOk(catalog.archiveField(platform, ctx()));
    });

    it('refuses restoring a field whose controller is archived', () => {
      const { catalog, platform, version } = aForm();
      expectOk(catalog.archiveField(version, ctx()));
      expectOk(catalog.archiveField(platform, ctx()));
      expect(expectErr(catalog.restoreField(version, ctx()), CustomFieldConditionInvalidError).reason).toBe('CONTROLLER_NOT_AVAILABLE');
      expectOk(catalog.restoreField(platform, ctx()));
      expectOk(catalog.restoreField(version, ctx()));
    });

    it('removes a condition with null', () => {
      const { catalog, version } = aForm();
      expectOk(change(catalog, version, { condition: null }));
      expect(fieldOf(catalog, version).condition).toBeNull();
    });
  });

  describe('archiveField and restoreField', () => {
    it('archives and restores, idempotently, recording the field id', () => {
      const catalog = aCatalog();
      const id = add(catalog, text('a'));
      forget(catalog);
      expectOk(catalog.archiveField(id, ctx()));
      expectOk(catalog.archiveField(id, ctx()));
      expect(fieldOf(catalog, id).archived).toBe(true);
      expectOk(catalog.restoreField(id, ctx()));
      expectOk(catalog.restoreField(id, ctx()));
      expect(fieldOf(catalog, id).archived).toBe(false);
      expect(eventsOf(catalog)).toEqual([
        ['products.custom-field-archived', { productId: PRODUCT, fieldId: id }],
        ['products.custom-field-restored', { productId: PRODUCT, fieldId: id }],
      ]);
    });

    it('refuses an unknown field', () => {
      expectErr(aCatalog().archiveField(GHOST, ctx()), CustomFieldNotFoundError);
      expectErr(aCatalog().restoreField(GHOST, ctx()), CustomFieldNotFoundError);
    });

    it('refuses a restore that would exceed the limit of active fields', () => {
      const catalog = aCatalog();
      const archived = add(catalog, text('old'));
      expectOk(catalog.archiveField(archived, ctx()));
      for (let i = 0; i < MAX_ACTIVE_CUSTOM_FIELDS; i += 1) add(catalog, text(`f${i}`));
      expectErr(catalog.restoreField(archived, ctx()), CustomFieldLimitReachedError);
    });
  });

  describe('reorderFields', () => {
    it('orders the active fields as given, archived ones after them, recording the product only', () => {
      const catalog = aCatalog();
      const a = add(catalog, text('a'));
      const b = add(catalog, text('b'));
      const c = add(catalog, text('c'));
      expectOk(catalog.archiveField(a, ctx()));
      forget(catalog);
      expectOk(catalog.reorderFields([c, b], ctx()));
      expect(catalog.toSnapshot().fields.map((f) => f.id)).toEqual([c, b, a]);
      expect(eventsOf(catalog)).toEqual([['products.custom-fields-reordered', { productId: PRODUCT }]]);
    });

    it('is idempotent', () => {
      const catalog = aCatalog();
      const a = add(catalog, text('a'));
      const b = add(catalog, text('b'));
      forget(catalog);
      expectOk(catalog.reorderFields([a, b], ctx()));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it.each([
      ['a missing active field', (a: string) => [a]],
      ['a repeated field', (a: string, b: string) => [a, b, b]],
      ['an unknown field', (a: string, b: string) => [a, b, GHOST]],
    ])('refuses an order with %s', (_, order) => {
      const catalog = aCatalog();
      const a = add(catalog, text('a'));
      const b = add(catalog, text('b'));
      expect(expectErr(catalog.reorderFields(order(a, b), ctx()), InvalidCustomFieldDataError).field).toBe('fieldIds');
    });
  });

  describe('fromSnapshot', () => {
    const valid = (): CustomFieldCatalogSnapshot => {
      const catalog = aCatalog();
      const platform = add(catalog, select('platform', ['web', 'app']));
      add(catalog, text('appVersion', { condition: { fieldId: platform, values: ['app'], raiseTo: 'REQUIRED' } }));
      return catalog.toSnapshot();
    };

    it('round-trips a snapshot', () => {
      const snapshot = valid();
      expect(CustomFieldCatalog.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
    });

    it.each([
      ['a duplicated key', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: [...s.fields, { ...(s.fields[0] as CustomFieldDefinitionSnapshot), id: GHOST }] })],
      ['a condition on an unknown controller', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => (f.condition === null ? f : { ...f, condition: { ...f.condition, fieldId: GHOST } })) })],
      ['a source outside the fixed set', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => ({ ...f, source: 'ELSEWHERE' as never })) })],
      ['a HOST source on a field that has no options', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => (f.type === 'TEXT' ? { ...f, source: 'HOST' as const } : f)) })],
      ['a trust on a field that is not CONTEXT', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => ({ ...f, trust: 'TOKEN' as const })) })],
    ])('throws on %s: a corrupt document is not a business outcome', (_, corrupt) => {
      expect(() => CustomFieldCatalog.fromSnapshot(corrupt(valid()))).toThrow(/invariants/);
    });
  });

  describe('field', () => {
    it('reads a copy of a field by id', () => {
      const catalog = aCatalog();
      const id = add(catalog, text('a'));
      expect(catalog.field(id)?.key).toBe('a');
      expect(catalog.field(GHOST)).toBeUndefined();
    });
  });
});
