import { ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../ticket.js';
import type { OpenTicketInput, TicketSnapshot } from '../ticket.js';
import { answeredCustomerFields, applyCustomFieldChanges, CustomFieldEditor, customFieldChangesBetween, customerCustomFieldTextsOf, customFieldTextsOf, emptyCustomerFields, missingCustomerFields, noteCustomFieldTextsOf, customFieldValuesAfter, customerVisibleCustomFields, inheritedCustomFieldValues, inheritedFileFields } from '../ticket-custom-fields.js';
import type { CustomFieldCatalogField, CustomFieldForm, CustomFieldFormEntry, TicketCustomFieldValue } from '../ticket-custom-fields.js';
import { TicketNumber } from '../ticket-number.js';
import { CustomFieldInvalidError, CustomFieldNotAvailableError, TicketNotModifiableError } from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const PROJECT = '00000000-0000-7000-8000-00000000f001';
const PLATFORM = '00000000-0000-7000-8000-00000000f002';
const VERSION = '00000000-0000-7000-8000-00000000f003';
const NOTES = '00000000-0000-7000-8000-00000000f004';
const OLD = '00000000-0000-7000-8000-00000000f005';
const SECRET_TEXT = 'Canary text the customer typed';

const TYPE_OF: Readonly<Record<string, CustomFieldFormEntry['type']>> = { project: 'TEXT', platform: 'SELECT', version: 'NUMBER', notes: 'TEXT', old: 'CHECKBOX' };
const entry = (fieldId: string, key: string, override: Partial<CustomFieldFormEntry> = {}): CustomFieldFormEntry => ({
  fieldId,
  key,
  type: TYPE_OF[key] ?? 'TEXT',
  fill: 'MANUAL',
  rule: 'OPTIONAL',
  visibleToCustomer: true,
  ...override,
});

/** The products context checked the values it was given; the form here says what it would answer. */
const form = (...fields: CustomFieldFormEntry[]): CustomFieldForm => ({ fields });

describe('ticket custom field values (ADR-0118 §3, §6, §10)', () => {
  describe('applyCustomFieldChanges when a ticket is opened', () => {
    it('keeps every valid value of a visible field in catalog order, with the SELECT label as a snapshot', () => {
      const opened = expectOk(
        applyCustomFieldChanges({
          form: form(
            entry(PLATFORM, 'platform', { checked: { ok: true, value: 'app', label: 'App móvil' } }),
            entry(PROJECT, 'project', { checked: { ok: true, value: 'Las Condes' } }),
          ),
          current: [],
          changes: { project: 'Las Condes', platform: 'app' },
          editor: CustomFieldEditor.OPEN,
        }),
      );
      expect(opened).toEqual([
        { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
        { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' },
      ]);
    });

    it('stamps each value it writes with the type and fill its field has now, and a CONTEXT value with its trust (Q10)', () => {
      const opened = expectOk(
        applyCustomFieldChanges({
          form: form(
            entry(PLATFORM, 'platform', { checked: { ok: true, value: 'app', label: 'App móvil' } }),
            entry(VERSION, 'version', { fill: 'CONTEXT', trust: 'TOKEN', checked: { ok: true, value: 4 } }),
          ),
          current: [],
          changes: { platform: 'app', version: 4 },
          editor: CustomFieldEditor.OPEN,
        }),
      );
      expect(opened).toEqual([
        { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
        { fieldId: VERSION, key: 'version', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', value: 4 },
      ]);
    });

    it.each([
      ['an unknown key', form(), 'project'],
      ['an archived field (no rule)', form(entry(PROJECT, 'project', { rule: null, checked: { ok: true, value: 'x' } })), 'project'],
      ['a field hidden for the topic', form(entry(PROJECT, 'project', { rule: 'HIDDEN', checked: { ok: true, value: 'x' } })), 'project'],
    ])('refuses %s as NOT_AVAILABLE, naming the key and never the value', (_, given, key) => {
      const refused = expectErr(applyCustomFieldChanges({ form: given, current: [], changes: { [key]: SECRET_TEXT }, editor: CustomFieldEditor.OPEN }), CustomFieldNotAvailableError);
      expect(refused.code).toBe('CUSTOM_FIELD_NOT_AVAILABLE');
      expect(refused.customFieldErrors).toEqual([{ key, reason: 'NOT_AVAILABLE' }]);
      expect(refused.problemMembers).toEqual({ customFieldErrors: [{ key, reason: 'NOT_AVAILABLE' }] });
      expect(JSON.stringify(refused.problemMembers)).not.toContain(SECRET_TEXT);
      expect(refused.message).not.toContain(SECRET_TEXT);
    });

    it('refuses a bad value with its problem and a missing REQUIRED field with REQUIRED, all keys at once', () => {
      const refused = expectErr(
        applyCustomFieldChanges({
          form: form(entry(PROJECT, 'project', { rule: 'REQUIRED' }), entry(VERSION, 'version', { checked: { ok: false, problem: 'TOO_LONG' } })),
          current: [],
          changes: { version: SECRET_TEXT },
          editor: CustomFieldEditor.OPEN,
        }),
        CustomFieldInvalidError,
      );
      expect(refused.code).toBe('CUSTOM_FIELD_INVALID');
      expect(refused.customFieldErrors).toEqual([
        { key: 'version', reason: 'TOO_LONG' },
        { key: 'project', reason: 'REQUIRED' },
      ]);
    });

    it('answers NOT_AVAILABLE when any key is not available, listing the other problems too', () => {
      const refused = expectErr(
        applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', { rule: 'REQUIRED' })), current: [], changes: { ghost: 1 }, editor: CustomFieldEditor.OPEN }),
        CustomFieldNotAvailableError,
      );
      expect(refused.customFieldErrors).toEqual([
        { key: 'ghost', reason: 'NOT_AVAILABLE' },
        { key: 'project', reason: 'REQUIRED' },
      ]);
    });

    it('reads a null as no value: it is never stored and a REQUIRED field given null is missing', () => {
      expect(expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project')), current: [], changes: { project: null }, editor: CustomFieldEditor.OPEN }))).toEqual([]);
      const refused = expectErr(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', { rule: 'REQUIRED' })), current: [], changes: { project: null }, editor: CustomFieldEditor.OPEN }), CustomFieldInvalidError);
      expect(refused.customFieldErrors).toEqual([{ key: 'project', reason: 'REQUIRED' }]);
    });
  });

  describe('applyCustomFieldChanges on an open ticket', () => {
    const current: TicketCustomFieldValue[] = [
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' },
      { fieldId: OLD, key: 'old', type: 'CHECKBOX', fill: 'MANUAL', value: true },
    ];

    it('replaces, adds and clears values, keeping the ones it does not name (an archived field included)', () => {
      const changed = expectOk(
        applyCustomFieldChanges({
          form: form(entry(PROJECT, 'project', { checked: { ok: true, value: 'Ñuñoa' } }), entry(NOTES, 'notes', { checked: { ok: true, value: 'Second floor' } }), entry(OLD, 'old', { rule: null })),
          current,
          changes: { notes: 'Second floor', project: 'Ñuñoa' },
          editor: CustomFieldEditor.AGENT,
        }),
      );
      expect(changed).toEqual([
        { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Ñuñoa' },
        { fieldId: OLD, key: 'old', type: 'CHECKBOX', fill: 'MANUAL', value: true },
        { fieldId: NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Second floor' },
      ]);
      expect(expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project')), current, changes: { project: null }, editor: CustomFieldEditor.AGENT }))).toEqual([{ fieldId: OLD, key: 'old', type: 'CHECKBOX', fill: 'MANUAL', value: true }]);
    });

    // ADR-0120 §5 «Unificar»: while the task runs, a ticket it already rewrote holds the organization field's id (same key, any letter case) and the form still
    // offers the product's field, which names that id as unified with it. The edit takes that value as the field's: it replaces or clears it, and never leaves two
    // values of one key.
    it('takes the value of the same key and type under the id of a field unified with it as the field value, replacing or clearing it', () => {
      const rewritten: TicketCustomFieldValue[] = [{ fieldId: PLATFORM, key: 'Project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' }];
      const unified = { unifiedFieldIds: [PLATFORM] };
      const replaced = expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', { ...unified, checked: { ok: true, value: 'Ñuñoa' } })), current: rewritten, changes: { project: 'Ñuñoa' }, editor: CustomFieldEditor.AGENT }));
      expect(replaced).toEqual([{ fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Ñuñoa' }]);
      expect(expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', unified)), current: rewritten, changes: { project: null }, editor: CustomFieldEditor.AGENT }))).toEqual([]);
    });

    it.each([
      ['an orphan value of an unrelated field of the same key (no unification names its id)', {}, 'TEXT' as const],
      ['a value of the unified id with another type', { unifiedFieldIds: [PLATFORM] }, 'NUMBER' as const],
    ])('never takes %s: the edit adds the field value and leaves it as it was', (_name, unified, type) => {
      const orphan: TicketCustomFieldValue = { fieldId: PLATFORM, key: 'project', type, fill: 'MANUAL', value: type === 'NUMBER' ? 7 : 'Las Condes' };
      const changed = expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', { ...unified, checked: { ok: true, value: 'Ñuñoa' } })), current: [orphan], changes: { project: 'Ñuñoa' }, editor: CustomFieldEditor.AGENT }));
      expect(changed).toEqual([orphan, { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Ñuñoa' }]);
      expect(expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', unified)), current: [orphan], changes: { project: null }, editor: CustomFieldEditor.AGENT }))).toEqual([orphan]);
    });

    it('does not require the REQUIRED fields it does not name, but never lets one be cleared', () => {
      const required = form(entry(PROJECT, 'project', { rule: 'REQUIRED' }), entry(VERSION, 'version', { rule: 'REQUIRED' }), entry(NOTES, 'notes', { checked: { ok: true, value: 'x' } }));
      expect(expectOk(applyCustomFieldChanges({ form: required, current, changes: { notes: 'x' }, editor: CustomFieldEditor.AGENT }))).toHaveLength(3);
      const refused = expectErr(applyCustomFieldChanges({ form: required, current, changes: { project: null }, editor: CustomFieldEditor.CUSTOMER }), CustomFieldInvalidError);
      expect(refused.customFieldErrors).toEqual([{ key: 'project', reason: 'REQUIRED' }]);
    });

    it('refuses any change of a hidden or archived field, clearing included: its stored value is kept', () => {
      for (const rule of ['HIDDEN', null] as const) {
        const refused = expectErr(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project', { rule })), current, changes: { project: null }, editor: CustomFieldEditor.AGENT }), CustomFieldNotAvailableError);
        expect(refused.customFieldErrors).toEqual([{ key: 'project', reason: 'NOT_AVAILABLE' }]);
      }
    });

    it('lets the customer change only the fields visible to the customer', () => {
      const internal = form(entry(PROJECT, 'project', { visibleToCustomer: false, checked: { ok: true, value: 'Ñuñoa' } }));
      expect(expectErr(applyCustomFieldChanges({ form: internal, current, changes: { project: 'Ñuñoa' }, editor: CustomFieldEditor.CUSTOMER }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'project', reason: 'NOT_AVAILABLE' }]);
      expect(expectOk(applyCustomFieldChanges({ form: internal, current, changes: { project: 'Ñuñoa' }, editor: CustomFieldEditor.AGENT }))[0]).toEqual({ fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Ñuñoa' });
    });

    it('keeps the label snapshot of a SELECT whose value did not change', () => {
      const select: TicketCustomFieldValue[] = [{ fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App' }];
      const same = expectOk(applyCustomFieldChanges({ form: form(entry(PLATFORM, 'platform', { checked: { ok: true, value: 'app', label: 'App móvil' } })), current: select, changes: { platform: 'app' }, editor: CustomFieldEditor.AGENT }));
      expect(same).toEqual(select);
    });
    it('corrects the label of a HOST value whose value did not change: the label is the token\'s or the agent\'s, not the catalog\'s (§7)', () => {
      const host: TicketCustomFieldValue[] = [{ fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'prj_1', label: 'Obra vieja' }];
      const at = (label: string) => form(entry(PLATFORM, 'platform', { type: 'SELECT', source: 'HOST', checked: { ok: true, value: 'prj_1', label } }));
      expect(expectOk(applyCustomFieldChanges({ form: at('Obra Las Condes'), current: host, changes: { platform: { value: 'prj_1', label: 'Obra Las Condes' } }, editor: CustomFieldEditor.AGENT }))).toEqual([{ ...host[0], label: 'Obra Las Condes' }]);
      expect(expectOk(applyCustomFieldChanges({ form: at('Obra vieja'), current: host, changes: { platform: { value: 'prj_1', label: 'Obra vieja' } }, editor: CustomFieldEditor.AGENT }))).toEqual(host);
    });
    it('keeps a value written before phase 3, which has no type, as it was when the request does not name it', () => {
      const legacy: TicketCustomFieldValue[] = [{ fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: 'Las Condes' }];
      const changed = expectOk(applyCustomFieldChanges({ form: form(entry(PROJECT, 'project'), entry(NOTES, 'notes', { checked: { ok: true, value: 'x' } })), current: legacy, changes: { notes: 'x' }, editor: CustomFieldEditor.AGENT }));
      expect(changed[0]).toEqual(legacy[0]);
    });

    it('keeps the label snapshot of a list value whose options did not change', () => {
      const chosen: TicketCustomFieldValue[] = [{ fieldId: PLATFORM, key: 'platform', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['app', 'web'], label: ['App', 'Web'] }];
      const same = expectOk(
        applyCustomFieldChanges({
          form: form(entry(PLATFORM, 'platform', { type: 'MULTI_SELECT', checked: { ok: true, value: ['app', 'web'], label: ['App móvil', 'Sitio web'] } })),
          current: chosen,
          changes: { platform: ['app', 'web'] },
          editor: CustomFieldEditor.AGENT,
        }),
      );
      expect(same).toEqual(chosen);
    });
  });

  it('customFieldValuesAfter is the stored values by key with the changes over them, a null taking a value out', () => {
    const current: TicketCustomFieldValue[] = [
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' },
      { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App' },
    ];
    expect(customFieldValuesAfter(current, { platform: null, version: '4.2' })).toEqual({ project: 'Las Condes', version: '4.2' });
  });

  it('customFieldChangesBetween names each field whose value entered, changed or left, by id and key', () => {
    const before: TicketCustomFieldValue[] = [
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' },
      { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App' },
    ];
    const after: TicketCustomFieldValue[] = [
      { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'web', label: 'Web' },
      { fieldId: VERSION, key: 'version', type: 'NUMBER', fill: 'MANUAL', value: 4 },
    ];
    expect(customFieldChangesBetween(before, after)).toEqual([
      { fieldId: PROJECT, key: 'project', from: { value: 'Las Condes' }, to: null },
      { fieldId: PLATFORM, key: 'platform', from: { value: 'app', label: 'App' }, to: { value: 'web', label: 'Web' } },
      { fieldId: VERSION, key: 'version', from: null, to: { value: 4 } },
    ]);
    expect(customFieldChangesBetween(before, before)).toEqual([]);
  });

  it('customFieldChangesBetween compares a list value by its options, in order', () => {
    const list = (value: string[]): TicketCustomFieldValue[] => [{ fieldId: PLATFORM, key: 'platform', type: 'MULTI_SELECT', fill: 'MANUAL', value, label: value.map((v) => v.toUpperCase()) }];
    expect(customFieldChangesBetween(list(['app', 'web']), list(['app', 'web']))).toEqual([]);
    expect(customFieldChangesBetween(list(['app']), list(['app', 'web']))).toEqual([
      { fieldId: PLATFORM, key: 'platform', from: { value: ['app'], label: ['APP'] }, to: { value: ['app', 'web'], label: ['APP', 'WEB'] } },
    ]);
  });

  it('customerVisibleCustomFields keeps only the values of active fields visible to the customer and not hidden for the topic', () => {
    const values: TicketCustomFieldValue[] = [
      { fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' },
      { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app' },
      { fieldId: VERSION, key: 'version', type: 'NUMBER', fill: 'MANUAL', value: 4 },
      { fieldId: OLD, key: 'old', type: 'CHECKBOX', fill: 'MANUAL', value: true },
      { fieldId: NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'gone from the catalog' },
    ];
    const visible = customerVisibleCustomFields(values, form(entry(PROJECT, 'project'), entry(PLATFORM, 'platform', { visibleToCustomer: false }), entry(VERSION, 'version', { rule: 'HIDDEN' }), entry(OLD, 'old', { rule: null })));
    expect(visible).toEqual([{ fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' }]);
  });
});

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT, companyScope: false }, correlationId: 'corr-1' });
const input = (override: Partial<OpenTicketInput> = {}): OpenTicketInput => ({
  number: expectOk(TicketNumber.of('IBU', 7)),
  productId: PRODUCT,
  ownerTeamId: TEAM,
  statusId: STATUS,
  workflowVersion: 1,
  source: 'WEB',
  contactId: CONTACT,
  contact: { displayName: 'Jane', email: 'jane@example.test', companyId: null },
  firstMessageId: MESSAGE,
  firstMessageBody: 'It fails',
  ...override,
});
const VALUES: TicketCustomFieldValue[] = [{ fieldId: PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: SECRET_TEXT }];

describe('Ticket custom fields (ADR-0118 §3)', () => {
  it('opens with the values the use case kept, never naming them in its opening event', () => {
    const ticket = expectOk(Ticket.open(input({ customFields: VALUES }), ctx()));
    expect(ticket.customFields).toEqual(VALUES);
    expect(ticket.toSnapshot().customFields).toEqual(VALUES);
    expect(JSON.stringify(ticket.peekEvents().map((e) => e.payload))).not.toContain(SECRET_TEXT);
    expect(expectOk(Ticket.open(input(), ctx())).customFields).toEqual([]);
  });

  it('reads a snapshot stored before ADR-0118 as one without values', () => {
    const before: Partial<TicketSnapshot> = expectOk(Ticket.open(input(), ctx())).toSnapshot();
    delete before.customFields;
    expect(Ticket.fromSnapshot(before as TicketSnapshot).customFields).toEqual([]);
  });

  it('records ticket-custom-fields-changed with each change by id, key and the two values, and nothing for the values it already has', () => {
    const ticket = Ticket.fromSnapshot({ ...expectOk(Ticket.open(input({ customFields: VALUES }), ctx())).toSnapshot(), version: 1 });
    const next: TicketCustomFieldValue[] = [{ fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' }];
    expect(expectOk(ticket.changeCustomFields(VALUES, StatusCategory.OPEN, ctx()))).toEqual([]);
    expect(ticket.peekEvents()).toEqual([]);
    expect(expectOk(ticket.changeCustomFields(next, StatusCategory.SOLVED, ctx()))).toHaveLength(2);
    expect(ticket.customFields).toEqual(next);
    const [event] = ticket.peekEvents();
    expect(event?.type).toBe('ticketing.ticket-custom-fields-changed');
    expect(event?.payload).toEqual({
      ticketId: ticket.id,
      productId: PRODUCT,
      changes: [
        { fieldId: PROJECT, key: 'project', from: { value: SECRET_TEXT }, to: null },
        { fieldId: PLATFORM, key: 'platform', from: null, to: { value: 'app', label: 'App móvil' } },
      ],
    });
    expect(ticketingEventSchemas['ticketing.ticket-custom-fields-changed'].safeParse(event?.payload).success).toBe(true);
  });

  it('says in the event when the customer answered through the link of a request (ADR-0145 §7)', () => {
    const ticket = Ticket.fromSnapshot({ ...expectOk(Ticket.open(input(), ctx())).toSnapshot(), version: 1 });
    expectOk(ticket.changeCustomFields(VALUES, StatusCategory.OPEN, ctx(), 'FIELD_REQUEST'));
    const [event] = ticket.peekEvents();
    expect(event?.payload).toMatchObject({ origin: 'FIELD_REQUEST' });
    expect(ticketingEventSchemas['ticketing.ticket-custom-fields-changed'].safeParse(event?.payload).success).toBe(true);
  });

  it('takes no change on a CLOSED or discarded ticket', () => {
    const ticket = Ticket.fromSnapshot({ ...expectOk(Ticket.open(input(), ctx())).toSnapshot(), version: 1 });
    expect(expectErr(ticket.mayChangeCustomFields(StatusCategory.CLOSED), TicketNotModifiableError).reason).toBe('CLOSED');
    expectErr(ticket.changeCustomFields(VALUES, StatusCategory.CLOSED, ctx()), TicketNotModifiableError);
    expectOk(ticket.mayChangeCustomFields(StatusCategory.SOLVED)); // §6: a SOLVED ticket still takes them from an agent
    const discarded = Ticket.fromSnapshot({ ...ticket.toSnapshot(), state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
    expect(expectErr(discarded.mayChangeCustomFields(undefined), TicketNotModifiableError).reason).toBe('DISCARDED');
  });

  it('a topic change keeps the stored values, the ones it hides included (§6)', () => {
    const ticket = Ticket.fromSnapshot({ ...expectOk(Ticket.open(input({ customFields: VALUES }), ctx())).toSnapshot(), version: 1 });
    expectOk(ticket.changeTopic('00000000-0000-7000-8000-0000000000f9', StatusCategory.OPEN, ctx()));
    expect(ticket.customFields).toEqual(VALUES);
  });
});

describe('inheritedCustomFieldValues: what the new ticket of a move or a split to another product keeps (ADR-0118 §11, Q10)', () => {
  const TO_PROJECT = '00000000-0000-7000-8000-00000000e001';
  const TO_PLATFORM = '00000000-0000-7000-8000-00000000e002';
  const TO_SITE = '00000000-0000-7000-8000-00000000e003';
  const TO_PLAN = '00000000-0000-7000-8000-00000000e004';
  const SITE = '00000000-0000-7000-8000-00000000f006';
  const PLAN = '00000000-0000-7000-8000-00000000f007';
  const field = (fieldId: string, key: string, type: CustomFieldCatalogField['type'], override: Partial<CustomFieldCatalogField> = {}): CustomFieldCatalogField => ({ fieldId, key, type, fill: 'MANUAL', archived: false, ...override });
  const value = (fieldId: string, key: string, data: TicketCustomFieldValue['value'], override: Partial<TicketCustomFieldValue> = {}): TicketCustomFieldValue => ({ fieldId, key, type: 'TEXT', fill: 'MANUAL', value: data, ...override });

  it('keeps a value whose key is an active field of the destination with the same type and fill, under the destination field\'s id, as it is', () => {
    const values = [value(PROJECT, 'project', SECRET_TEXT), value(PLATFORM, 'platform', 'app', { type: 'SELECT', fill: 'SUGGESTED', label: 'App móvil' })];
    const from = [field(PLATFORM, 'platform', 'SELECT', { fill: 'SUGGESTED', options: [{ value: 'app', label: 'App móvil' }] })];
    const to = [field(TO_PLATFORM, 'platform', 'SELECT', { fill: 'SUGGESTED', options: [{ value: 'app', label: 'App móvil' }] }), field(TO_PROJECT, 'project', 'TEXT', { fill: 'MANUAL' })];
    expect(inheritedCustomFieldValues({ values, from, to })).toEqual([
      { fieldId: TO_PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: SECRET_TEXT },
      { fieldId: TO_PLATFORM, key: 'platform', type: 'SELECT', fill: 'SUGGESTED', value: 'app', label: 'App móvil' },
    ]);
  });

  it.each([
    ['a key the destination does not have', [field(TO_PROJECT, 'otherKey', 'TEXT')]],
    ['another type', [field(TO_PROJECT, 'project', 'NUMBER')]],
    ['another fill', [field(TO_PROJECT, 'project', 'TEXT', { fill: 'SUGGESTED' })]],
    ['an archived field', [field(TO_PROJECT, 'project', 'TEXT', { archived: true })]],
    ['a key in another letter case', [field(TO_PROJECT, 'Project', 'TEXT')]],
  ])('leaves on the original a value whose destination field has %s', (_, to) => {
    expect(inheritedCustomFieldValues({ values: [value(PROJECT, 'project', SECRET_TEXT)], from: [], to })).toEqual([]);
  });

  it('leaves the files of a FILE value on the original: their ids are the original ticket\'s, never the new one\'s (ADR-0143 §9 copies them in a later delivery)', () => {
    const files = value(PLAN, 'plans', ['00000000-0000-7000-8000-0000000000a1'], { type: 'FILE' });
    expect(inheritedCustomFieldValues({ values: [files], from: [field(PLAN, 'plans', 'FILE')], to: [field(TO_PLAN, 'plans', 'FILE', { maxFiles: 3 })] })).toEqual([]);
    expect(inheritedCustomFieldValues({ values: [{ fieldId: PLAN, key: 'plans', fill: 'MANUAL', value: ['00000000-0000-7000-8000-0000000000a1'] }], from: [field(PLAN, 'plans', 'FILE')], to: [field(TO_PLAN, 'plans', 'FILE')] })).toEqual([]); // typed by the origin's catalog
  });

  // ADR-0143 §9: the files of a FILE value are given to the destination's field as COPIES by a later step; this says which fields they go to and by which limits.
  describe('inheritedFileFields: the FILE values whose field exists in the destination', () => {
    const [A, B, C] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000a3'];
    it('names the destination field (id, key, maxFiles, accepts) with the ids of the original, in order, for a field with the same key, type and fill', () => {
      const files = value(PLAN, 'plans', [A, B], { type: 'FILE' });
      expect(inheritedFileFields({ values: [files], from: [field(PLAN, 'plans', 'FILE')], to: [field(TO_PLAN, 'plans', 'FILE', { maxFiles: 3, accepts: ['PDF'] })] })).toEqual([
        { fieldId: TO_PLAN, key: 'plans', fill: 'MANUAL', maxFiles: 3, accepts: ['PDF'], attachmentIds: [A, B], originFieldId: PLAN },
      ]);
    });

    it('defaults to one file and any type, reads the type of an unstamped value from the origin catalog, and keeps the original\'s order of fields', () => {
      const unstamped = { fieldId: PLAN, key: 'plans', fill: 'MANUAL' as const, value: [A] };
      expect(inheritedFileFields({ values: [unstamped], from: [field(PLAN, 'plans', 'FILE')], to: [field(TO_PLAN, 'plans', 'FILE')] })).toEqual([{ fieldId: TO_PLAN, key: 'plans', fill: 'MANUAL', maxFiles: 1, accepts: [], attachmentIds: [A], originFieldId: PLAN }]);
    });

    it.each<[string, CustomFieldCatalogField[]]>([
      ['no field with that key', [field(TO_SITE, 'other', 'FILE')]],
      ['an archived field', [field(TO_PLAN, 'plans', 'FILE', { archived: true })]],
      ['a field of another type', [field(TO_PLAN, 'plans', 'TEXT')]],
      ['a field of another fill', [field(TO_PLAN, 'plans', 'FILE', { fill: 'SUGGESTED' })]],
    ])('leaves the files behind for %s in the destination', (_, to) => {
      expect(inheritedFileFields({ values: [value(PLAN, 'plans', [A, B, C], { type: 'FILE' })], from: [], to })).toEqual([]);
    });

    it('is only for FILE values, and inheritedCustomFieldValues still never carries the ids', () => {
      expect(inheritedFileFields({ values: [value(PROJECT, 'project', 'Obra')], from: [], to: [field(TO_PROJECT, 'project', 'TEXT')] })).toEqual([]);
    });
  });

  it('keeps a CONTEXT value only for a destination field of the same trust', () => {
    const values = [value(SITE, 'site', 'https://app.example.com/obras/12', { fill: 'CONTEXT', trust: 'PAGE' }), value(PLAN, 'plan', 3, { type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN' })];
    const to = [field(TO_SITE, 'site', 'TEXT', { fill: 'CONTEXT', trust: 'TOKEN' }), field(TO_PLAN, 'plan', 'NUMBER', { fill: 'CONTEXT', trust: 'TOKEN' })];
    expect(inheritedCustomFieldValues({ values, from: [], to })).toEqual([{ fieldId: TO_PLAN, key: 'plan', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', value: 3 }]);
  });

  it('keeps a HOST value with the label the token or the caller gave', () => {
    const values = [value(SITE, 'workSite', 'prj_456', { type: 'SELECT', label: 'Obra Las Condes' })];
    expect(inheritedCustomFieldValues({ values, from: [field(SITE, 'workSite', 'SELECT', { source: 'HOST' })], to: [field(TO_SITE, 'workSite', 'SELECT', { source: 'HOST' })] })).toEqual([
      { fieldId: TO_SITE, key: 'workSite', type: 'SELECT', fill: 'MANUAL', value: 'prj_456', label: 'Obra Las Condes' },
    ]);
  });

  it('reads the type of a value written before phase 3 from the origin\'s catalog, and stamps the destination\'s', () => {
    const legacy = { fieldId: PROJECT, key: 'project', fill: 'MANUAL', value: '2026-11-20' } as const; // a TEXT that looks like a DATE
    expect(inheritedCustomFieldValues({ values: [legacy], from: [field(PROJECT, 'project', 'TEXT', { archived: true })], to: [field(TO_PROJECT, 'project', 'DATE')] })).toEqual([]);
    expect(inheritedCustomFieldValues({ values: [legacy], from: [field(PROJECT, 'project', 'TEXT')], to: [field(TO_PROJECT, 'project', 'TEXT')] })).toEqual([
      { fieldId: TO_PROJECT, key: 'project', type: 'TEXT', fill: 'MANUAL', value: '2026-11-20' },
    ]);
    expect(inheritedCustomFieldValues({ values: [legacy], from: [], to: [field(TO_PROJECT, 'project', 'TEXT')] })).toEqual([]); // a type nobody knows carries nothing
  });

  describe('an option value lands only where the destination offers it', () => {
    const OPTIONS = [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }];
    const select = value(PLATFORM, 'platform', 'app', { type: 'SELECT', label: 'App (old label)' });
    const staticFrom = [field(PLATFORM, 'platform', 'SELECT', { options: OPTIONS })];

    it('refuses a HOST value for a STATIC destination, and a STATIC value for a HOST one', () => {
      const host = value(SITE, 'workSite', 'app', { type: 'SELECT', label: 'Obra Las Condes' });
      expect(inheritedCustomFieldValues({ values: [host], from: [field(SITE, 'workSite', 'SELECT', { source: 'HOST' })], to: [field(TO_SITE, 'workSite', 'SELECT', { options: OPTIONS })] })).toEqual([]);
      expect(inheritedCustomFieldValues({ values: [select], from: staticFrom, to: [field(TO_PLATFORM, 'platform', 'SELECT', { source: 'HOST' })] })).toEqual([]);
    });

    it('refuses a value whose field the origin\'s catalog no longer knows, as its source is unknown', () => {
      expect(inheritedCustomFieldValues({ values: [select], from: [], to: [field(TO_PLATFORM, 'platform', 'SELECT', { options: OPTIONS })] })).toEqual([]);
    });

    it('refuses a STATIC value that is not an option of the destination, and a MULTI_SELECT with any item that is not', () => {
      expect(inheritedCustomFieldValues({ values: [select], from: staticFrom, to: [field(TO_PLATFORM, 'platform', 'SELECT', { options: [{ value: 'web', label: 'Web' }] })] })).toEqual([]);
      const modules = value(PLAN, 'modules', ['web', 'tablet'], { type: 'MULTI_SELECT', label: ['Web', 'Tablet'] });
      const to = [field(TO_PLAN, 'modules', 'MULTI_SELECT', { options: OPTIONS })];
      expect(inheritedCustomFieldValues({ values: [modules], from: [field(PLAN, 'modules', 'MULTI_SELECT', { options: OPTIONS })], to })).toEqual([]);
    });

    it('takes the destination option\'s label for a STATIC value it offers, every item of a MULTI_SELECT included', () => {
      const to = [field(TO_PLATFORM, 'platform', 'SELECT', { options: [{ value: 'app', label: 'Aplicación' }] }), field(TO_PLAN, 'modules', 'MULTI_SELECT', { options: [{ value: 'app', label: 'Aplicación' }, { value: 'web', label: 'Sitio' }] })];
      const modules = value(PLAN, 'modules', ['web', 'app'], { type: 'MULTI_SELECT', label: ['Web', 'App'] });
      expect(inheritedCustomFieldValues({ values: [select, modules], from: [...staticFrom, field(PLAN, 'modules', 'MULTI_SELECT', { options: OPTIONS })], to })).toEqual([
        { fieldId: TO_PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'Aplicación' },
        { fieldId: TO_PLAN, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['web', 'app'], label: ['Sitio', 'Aplicación'] },
      ]);
    });
  });

  it('copies a MULTI_SELECT\'s lists, never sharing them with the original', () => {
    const chosen = ['a', 'b'];
    const [kept] = inheritedCustomFieldValues({ values: [value(PLAN, 'modules', chosen, { type: 'MULTI_SELECT', label: ['A', 'B'] })], from: [field(PLAN, 'modules', 'MULTI_SELECT', { source: 'HOST' })], to: [field(TO_PLAN, 'modules', 'MULTI_SELECT', { source: 'HOST' })] });
    expect(kept).toEqual({ fieldId: TO_PLAN, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['a', 'b'], label: ['A', 'B'] });
    expect(kept?.value).not.toBe(chosen);
  });
});

describe('customFieldTextsOf (ADR-0118 §13: what a rule\'s template shows of a value)', () => {
  const values = [
    { fieldId: 'f1', key: 'project', fill: 'MANUAL' as const, value: 'obra-1', label: 'Obra Las Condes' },
    { fieldId: 'f2', key: 'host', fill: 'SUGGESTED' as const, value: 'h-9' },
    { fieldId: 'f3', key: 'urgent', type: 'CHECKBOX' as const, fill: 'MANUAL' as const, value: false },
    { fieldId: 'f4', key: 'seats', type: 'NUMBER' as const, fill: 'MANUAL' as const, value: 12.5 },
    { fieldId: 'f5', key: 'modules', type: 'MULTI_SELECT' as const, fill: 'MANUAL' as const, value: ['planos', 'costos'], label: ['Planos', 'Costos'] },
    { fieldId: 'f6', key: 'version', type: 'TEXT' as const, fill: 'CONTEXT' as const, trust: 'PAGE' as const, value: '4.2' },
  ];

  it('shows a SELECT by its label (its value without one), a MULTI_SELECT\'s labels, a CHECKBOX in the language, a number as written, of the keys it is asked for', () => {
    expect(customFieldTextsOf(values, (value) => value.key !== 'version', 'es')).toEqual({ project: 'Obra Las Condes', host: 'h-9', urgent: 'No', seats: '12.5', modules: 'Planos, Costos' });
    expect(customFieldTextsOf(values, (value) => value.key === 'urgent', 'en')).toEqual({ urgent: 'No' });
    expect(customFieldTextsOf([{ ...values[2], value: true } as never], () => true, 'en')).toEqual({ urgent: 'Yes' });
  });
});

describe('a FILE value never reaches a template (ADR-0143 §11: the attachment ids are not text to show)', () => {
  const values = [
    { fieldId: 'f1', key: 'project', type: 'TEXT' as const, fill: 'MANUAL' as const, value: 'Obra' },
    { fieldId: 'f2', key: 'photo', type: 'FILE' as const, fill: 'MANUAL' as const, value: ['00000000-0000-7000-8000-00000000aa01', '00000000-0000-7000-8000-00000000aa02'] },
  ];
  const catalog = [
    { fieldId: 'f1', key: 'project', type: 'TEXT' as const, fill: 'MANUAL' as const, archived: false, visibleToCustomer: true },
    { fieldId: 'f2', key: 'photo', type: 'FILE' as const, fill: 'MANUAL' as const, archived: false, visibleToCustomer: true },
  ];

  it('skips the field in the texts of a template, a note and a notice to the customer', () => {
    expect(customFieldTextsOf(values, () => true, 'es')).toEqual({ project: 'Obra' });
    expect(noteCustomFieldTextsOf(catalog, values, 'es')).toEqual({ project: 'Obra' });
    expect(customerCustomFieldTextsOf(catalog, values, 'es')).toEqual({ project: 'Obra' });
  });

  it('skips a value whose type was not stamped when the catalog says the field is a FILE', () => {
    const unstamped = values.map((value) => ({ fieldId: value.fieldId, key: value.key, fill: value.fill, value: value.value }));
    expect(noteCustomFieldTextsOf(catalog, unstamped, 'es')).toEqual({ project: 'Obra' });
    expect(customerCustomFieldTextsOf(catalog, unstamped, 'es')).toEqual({ project: 'Obra' });
  });
});

describe('missingCustomerFields (ADR-0145: the required fields the customer is asked for by e-mail)', () => {
  const required = (fieldId: string, key: string, override: Partial<CustomFieldFormEntry> = {}): CustomFieldFormEntry => entry(fieldId, key, { rule: 'REQUIRED', ...override });
  const keysOf = (fields: CustomFieldForm, values: readonly TicketCustomFieldValue[] = []): string[] => missingCustomerFields(fields, values).map((field) => field.key);

  it('answers the required fields without a value, in form order, and never an optional, hidden or archived one', () => {
    const fields = form(required(NOTES, 'notes'), entry(PLATFORM, 'platform'), entry(VERSION, 'version', { rule: 'HIDDEN' }), entry(OLD, 'old', { rule: null }), required(PROJECT, 'project'));
    expect(keysOf(fields)).toEqual(['notes', 'project']);
  });

  it.each<[string, Partial<CustomFieldFormEntry>]>([
    ['the product suggests', { fill: 'SUGGESTED' }],
    ['the product sends as context', { fill: 'CONTEXT', trust: 'TOKEN' }],
    ['takes its options from the product', { type: 'SELECT', source: 'HOST' }],
  ])('never asks for a field %s: who writes by e-mail does not know its value', (_, override) => {
    expect(keysOf(form(required(PROJECT, 'projectId', override), required(NOTES, 'notes')))).toEqual(['notes']);
  });

  it('asks for a field the customer does not see after sending: the form asks for it when a ticket is opened', () => {
    expect(keysOf(form(required(NOTES, 'notes', { visibleToCustomer: false })))).toEqual(['notes']);
  });

  it.each<[string, TicketCustomFieldValue['value'], string[]]>([
    ['a text', 'Las Condes', []],
    ['an unchecked checkbox', false, []],
    ['a zero', 0, []],
    ['a file', ['00000000-0000-7000-8000-00000000fa01'], []],
    ['a list whose files were all taken out', [], ['notes']],
  ])('with %s as its value', (_, value, missing) => {
    expect(keysOf(form(required(NOTES, 'notes')), [{ fieldId: NOTES, key: 'notes', fill: 'MANUAL', value }])).toEqual(missing);
  });

  it('counts a value kept under the id of a field unified with it (ADR-0120 §5)', () => {
    const fields = form(required(NOTES, 'notes', { unifiedFieldIds: [OLD] }));
    expect(keysOf(fields, [{ fieldId: OLD, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' }])).toEqual([]);
  });
});

describe('emptyCustomerFields (ADR-0145 §6: what the page of a request shows)', () => {
  const keysOf = (fields: CustomFieldForm, values: readonly TicketCustomFieldValue[] = []) => {
    const empty = emptyCustomerFields(fields, values);
    return { required: empty.required.map((field) => field.key), optional: empty.optional.map((field) => field.key) };
  };

  it('splits the empty fields in required and optional, each group in form order, without the hidden and the archived ones', () => {
    const fields = form(entry(PLATFORM, 'platform'), entry(NOTES, 'notes', { rule: 'REQUIRED' }), entry(VERSION, 'version', { rule: 'HIDDEN' }), entry(OLD, 'old', { rule: null }), entry(PROJECT, 'project', { rule: 'REQUIRED' }));
    expect(keysOf(fields)).toEqual({ required: ['notes', 'project'], optional: ['platform'] });
  });

  it('leaves out a field with a value, whoever gave it, and shows one the customer does not see after sending', () => {
    const fields = form(entry(NOTES, 'notes', { rule: 'REQUIRED' }), entry(PLATFORM, 'platform', { visibleToCustomer: false }));
    expect(keysOf(fields, [{ fieldId: NOTES, key: 'notes', fill: 'MANUAL', value: 'Las Condes' }])).toEqual({ required: [], optional: ['platform'] });
  });

  it.each<[string, Partial<CustomFieldFormEntry>]>([
    ['the product suggests', { fill: 'SUGGESTED' }],
    ['the product sends as context', { fill: 'CONTEXT', trust: 'TOKEN' }],
    ['takes its options from the product', { type: 'SELECT', source: 'HOST' }],
  ])('never shows a field %s, required or optional', (_, override) => {
    expect(keysOf(form(entry(PROJECT, 'projectId', { ...override, rule: 'REQUIRED' }), entry(NOTES, 'companyId', override)))).toEqual({ required: [], optional: [] });
  });
});

describe('applyCustomFieldChanges for the customer who answers a request (ADR-0145 §7)', () => {
  const given = (value: string): Partial<CustomFieldFormEntry> => ({ checked: { ok: true, value } });
  const apply = (fields: CustomFieldForm, changes: Record<string, unknown>) => applyCustomFieldChanges({ form: fields, current: [], changes, editor: CustomFieldEditor.REQUEST });

  it('takes a field the customer does not see after sending, which the form asks for when a ticket is opened', () => {
    const hidden = form(entry(NOTES, 'notes', { visibleToCustomer: false, ...given('Norte') }));
    expect(expectOk(apply(hidden, { notes: 'Norte' })).map((v) => [v.key, v.value])).toEqual([['notes', 'Norte']]);
    expect(expectErr(applyCustomFieldChanges({ form: hidden, current: [], changes: { notes: 'Norte' }, editor: CustomFieldEditor.CUSTOMER }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'notes', reason: 'NOT_AVAILABLE' }]);
  });

  it.each<[string, Partial<CustomFieldFormEntry>]>([
    ['the product suggests', { fill: 'SUGGESTED' }],
    ['the product sends as context', { fill: 'CONTEXT', trust: 'TOKEN' }],
    ['takes its options from the product', { type: 'SELECT', source: 'HOST' }],
    ['is hidden for the topic', { rule: 'HIDDEN' }],
  ])('refuses a field %s', (_, override) => {
    expect(expectErr(apply(form(entry(PROJECT, 'projectId', { ...given('p-1'), ...override })), { projectId: 'p-1' }), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key: 'projectId', reason: 'NOT_AVAILABLE' }]);
  });
});

describe('the answers given through the link of a request (ADR-0163 §8)', () => {
  const REQUEST = '00000000-0000-7000-8000-0000000000e1';
  const ANOTHER = '00000000-0000-7000-8000-0000000000e2';
  const [A, B, C] = ['a', 'b', 'c'].map((n) => `00000000-0000-7000-8000-0000000000${n}${n}`) as [string, string, string];
  const note = (value: string, fieldRequestId?: string): TicketCustomFieldValue => ({ fieldId: NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value, ...(fieldRequestId === undefined ? {} : { fieldRequestId }) });
  const files = (value: readonly string[], fieldRequestId?: string): TicketCustomFieldValue => ({ fieldId: PROJECT, key: 'photos', type: 'FILE', fill: 'MANUAL', value, ...(fieldRequestId === undefined ? {} : { fieldRequestId }) });
  const checked = (value: TicketCustomFieldValue['value']): Partial<CustomFieldFormEntry> => ({ checked: { ok: true, value } });
  const change = (current: TicketCustomFieldValue[], key: 'notes' | 'photos', value: string | string[], editor: CustomFieldEditor = CustomFieldEditor.REQUEST, fieldRequestId: string | undefined = REQUEST) =>
    applyCustomFieldChanges({ form: form(key === 'notes' ? entry(NOTES, 'notes', checked(value)) : entry(PROJECT, 'photos', { type: 'FILE', ...checked(value) })), current, changes: { [key]: value }, editor, ...(editor === CustomFieldEditor.REQUEST ? { fieldRequestId } : {}) });

  it('remembers the request that filled an empty field, one whose files were all taken out included', () => {
    expect(expectOk(change([], 'notes', 'Norte'))).toEqual([note('Norte', REQUEST)]);
    expect(expectOk(change([files([])], 'photos', [A]))).toEqual([files([A], REQUEST)]);
  });

  it('replaces what the same request answered, and still remembers it', () => {
    expect(expectOk(change([note('Norte', REQUEST)], 'notes', 'Sur'))).toEqual([note('Sur', REQUEST)]);
    expect(expectOk(change([files([A, B], REQUEST)], 'photos', [C]))).toEqual([files([C], REQUEST)]);
  });

  it('adds files to the ones there: the answer of the request stays its own, and the files of anybody else do not become it', () => {
    expect(expectOk(change([files([A], REQUEST)], 'photos', [A, B]))).toEqual([files([A, B], REQUEST)]);
    expect(expectOk(change([files([A])], 'photos', [A, B]))).toEqual([files([A, B])]);
    expect(expectOk(change([files([A], ANOTHER)], 'photos', [A, B]))).toEqual([files([A, B])]);
  });

  it.each<[string, TicketCustomFieldValue, 'notes' | 'photos', string | string[]]>([
    ['a value an agent gave', note('Norte'), 'notes', 'Sur'],
    ['a value another request answered', note('Norte', ANOTHER), 'notes', 'Sur'],
    ['the files of an agent', files([A]), 'photos', [B]],
    ['one of the files of an agent', files([A, B]), 'photos', [A, C]],
  ])('never takes out %s (golden rule 1)', (_, current, key, value) => {
    expect(expectErr(change([current], key, value), CustomFieldNotAvailableError).customFieldErrors).toEqual([{ key, reason: 'NOT_AVAILABLE' }]);
  });

  it('takes no value for an answer of the request when it is not told which one it is', () => {
    expect(expectErr(applyCustomFieldChanges({ form: form(entry(NOTES, 'notes', checked('Sur'))), current: [note('Norte')], changes: { notes: 'Sur' }, editor: CustomFieldEditor.REQUEST }), CustomFieldNotAvailableError).customFieldErrors).toHaveLength(1);
  });

  it.each([CustomFieldEditor.AGENT, CustomFieldEditor.CUSTOMER])('forgets the request once %s changes the value, and not when nothing changes', (editor) => {
    expect(expectOk(change([note('Norte', REQUEST)], 'notes', 'Sur', editor))).toEqual([note('Sur')]);
    expect(expectOk(change([files([A], REQUEST)], 'photos', [A, B], editor))).toEqual([files([A, B])]);
    expect(expectOk(change([note('Norte', REQUEST)], 'notes', 'Norte', editor))).toEqual([note('Norte', REQUEST)]);
  });

  it('keeps the request in the snapshot of the ticket and out of its event', () => {
    const ticket = Ticket.fromSnapshot({ ...expectOk(Ticket.open(input(), ctx())).toSnapshot(), version: 1 });
    expectOk(ticket.changeCustomFields([note('Norte', REQUEST)], StatusCategory.OPEN, ctx(), 'FIELD_REQUEST'));
    expect(ticket.toSnapshot().customFields).toEqual([note('Norte', REQUEST)]);
    expect(ticket.peekEvents()).toHaveLength(1);
    expect(JSON.stringify(ticket.peekEvents())).not.toContain(REQUEST);
  });

  it('stays on the original of a move or a split: the link is of that ticket', () => {
    const field: CustomFieldCatalogField = { fieldId: VERSION, key: 'notes', type: 'TEXT', fill: 'MANUAL', archived: false };
    expect(inheritedCustomFieldValues({ values: [note('Norte', REQUEST)], from: [], to: [field] })).toEqual([{ fieldId: VERSION, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Norte' }]);
  });

  describe('answeredCustomerFields: what the page of the request still offers of a field with a value', () => {
    const definition = { label: 'Fotos', help: null, type: 'FILE' as const, options: [], maxFiles: 3 };
    const photos = (override: Partial<CustomFieldFormEntry> = {}) => entry(PROJECT, 'photos', { type: 'FILE', definition, ...override });
    const offered = (fields: CustomFieldForm, values: readonly TicketCustomFieldValue[]) => answeredCustomerFields(fields, values, REQUEST).map(({ entry: { key }, replaceable, room }) => ({ key, replaceable, room }));

    it('to replace what this request answered, and to add files where there is room, whoever put the others', () => {
      const fields = form(photos(), entry(NOTES, 'notes'));
      expect(offered(fields, [note('Norte', REQUEST), files([A], REQUEST)])).toEqual([{ key: 'photos', replaceable: true, room: 2 }, { key: 'notes', replaceable: true, room: 0 }]);
      expect(offered(fields, [note('Norte'), files([A, B])])).toEqual([{ key: 'photos', replaceable: false, room: 1 }]);
      expect(offered(fields, [note('Norte', ANOTHER), files([A, B, C], REQUEST)])).toEqual([{ key: 'photos', replaceable: true, room: 0 }]);
    });

    it('nothing of an empty field, a full one of somebody else, nor one the customer is not asked for', () => {
      expect(offered(form(photos(), entry(NOTES, 'notes')), [files([])])).toEqual([]);
      expect(offered(form(photos()), [files([A, B, C])])).toEqual([]);
      for (const override of [{ rule: 'HIDDEN' }, { rule: null }, { fill: 'CONTEXT', trust: 'TOKEN' }] as const) expect(offered(form(photos(override)), [files([A], REQUEST)])).toEqual([]);
    });
  });
});
