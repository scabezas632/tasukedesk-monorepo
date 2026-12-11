import { describe, expect, it } from 'vitest';
import {
  addCustomFieldRequestSchema,
  addOrganizationCustomFieldRequestSchema,
  adoptOrganizationCustomFieldInProductsRequestSchema,
  promoteCustomFieldToOrganizationRequestSchema,
  changeCustomFieldRequestSchema,
  changeOrganizationCustomFieldRequestSchema,
  agentTicketViewSchema,
  attachmentSchema,
  customerEditableCustomFieldSchema,
  customerTicketViewSchema,
  customerFormFieldSchema,
  customFieldSchema,
  fileCategorySchema,
  organizationCustomFieldSchema,
  MCP_CUSTOM_FIELD_TYPES,
  productsCustomFieldEventSchemas,
  customFieldSourceSchema,
  customFieldTrustSchema,
  customFieldTypeSchema,
  customFieldValuesRequestSchema,
  ticketCustomFieldValueSchema,
  ticketingEventSchemas,
} from '../index.js';

const FIELD = '00000000-0000-7000-8000-00000000f001';
const CONTROLLER = '00000000-0000-7000-8000-00000000f002';

// ADR-0118 phase 3: the base shapes grow additively; what a phase-2 client sends or reads keeps parsing.
describe('custom field definitions (ADR-0118 §2, §7, §8)', () => {
  const field = {
    id: FIELD,
    key: 'platform',
    label: 'Plataforma',
    help: null,
    type: 'SELECT',
    fill: 'MANUAL',
    source: 'STATIC',
    trust: null,
    options: [{ value: 'app', label: 'App móvil' }],
    defaultRule: 'OPTIONAL',
    visibleToCustomer: true,
    sharedWithIntegrations: false,
    archived: false,
    condition: { fieldId: CONTROLLER, values: ['true'], raiseTo: 'REQUIRED' },
  };

  it('names MULTI_SELECT among the types, the two sources and the two trusts', () => {
    expect(customFieldTypeSchema.options).toContain('MULTI_SELECT');
    expect(customFieldSourceSchema.options).toEqual(['STATIC', 'HOST']);
    expect(customFieldTrustSchema.options).toEqual(['PAGE', 'TOKEN']);
  });

  it('reads a field with its source and its trust', () => {
    expect(customFieldSchema.parse(field)).toEqual({ ...field, scope: 'PRODUCT' }); // ADR-0120 §2: a field without a scope is the product's
    expect(customFieldSchema.safeParse({ ...field, fill: 'CONTEXT', type: 'TEXT', options: [], trust: 'TOKEN' }).success).toBe(true);
  });

  it('keeps a phase-2 add request valid and lets a source and a trust be named', () => {
    expect(addCustomFieldRequestSchema.safeParse({ key: 'platform', label: 'Plataforma', type: 'TEXT' }).success).toBe(true);
    expect(addCustomFieldRequestSchema.safeParse({ key: 'project', label: 'Obra', type: 'SELECT', source: 'HOST' }).success).toBe(true);
    expect(addCustomFieldRequestSchema.safeParse({ key: 'plan', label: 'Plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN' }).success).toBe(true);
    expect(addCustomFieldRequestSchema.safeParse({ key: 'plan', label: 'Plan', type: 'TEXT', source: 'ELSEWHERE' }).success).toBe(false);
  });
});

describe('ticket custom field values (ADR-0118 §3, Q8, Q10)', () => {
  it('reads a value with the type and fill of its field, and a CONTEXT one with its trust', () => {
    const value = { fieldId: FIELD, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' };
    expect(ticketCustomFieldValueSchema.parse(value)).toEqual(value);
    expect(ticketCustomFieldValueSchema.safeParse({ fieldId: FIELD, key: 'plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: 'pro' }).success).toBe(true);
  });

  it('reads a value stored before phase 3, which has no type', () => {
    expect(ticketCustomFieldValueSchema.safeParse({ fieldId: FIELD, key: 'project', fill: 'MANUAL', value: 'Las Condes' }).success).toBe(true);
  });

  it('reads a MULTI_SELECT value: the chosen option values with their labels', () => {
    expect(ticketCustomFieldValueSchema.safeParse({ fieldId: FIELD, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['a', 'b'], label: ['A', 'B'] }).success).toBe(true);
  });

  it.each([
    ['no fill', { fieldId: FIELD, key: 'project', value: 'x' }],
    ['a trust outside the set', { fieldId: FIELD, key: 'plan', fill: 'CONTEXT', trust: 'SIGNED', value: 'x' }],
    ['a list of numbers', { fieldId: FIELD, key: 'modules', fill: 'MANUAL', value: [1, 2] }],
  ])('refuses %s', (_, value) => {
    expect(ticketCustomFieldValueSchema.safeParse(value).success).toBe(false);
  });
});

describe('ticket-custom-fields-changed carries every shape a value may have', () => {
  const schema = ticketingEventSchemas['ticketing.ticket-custom-fields-changed'];
  const event = (to: unknown) => ({ ticketId: FIELD, productId: CONTROLLER, changes: [{ fieldId: FIELD, key: 'modules', from: null, to }] });

  it('takes a MULTI_SELECT value with its labels and a HOST label up to 120 characters', () => {
    expect(schema.safeParse(event({ value: ['a', 'b'], label: ['A', 'B'] })).success).toBe(true);
    expect(schema.safeParse(event({ value: 'p-1', label: 'x'.repeat(120) })).success).toBe(true);
  });

  it.each([
    ['a label past 120 characters', { value: 'p-1', label: 'x'.repeat(121) }],
    ['an empty list', { value: [] }],
  ])('refuses %s', (_, to) => {
    expect(schema.safeParse(event(to)).success).toBe(false);
  });
});

describe('customFieldValuesRequestSchema takes a MULTI_SELECT value (ADR-0118 §2, Q8)', () => {
  it.each([
    ['a list of option values', { modules: ['planos', 'costos'] }],
    ['a list of { value, label } for a HOST MULTI_SELECT from a backend or an agent', { projects: [{ value: 'prj_1', label: 'Obra Las Condes' }] }],
    ['null to clear it', { modules: null }],
    ['200 items, what a token may offer', { projects: Array.from({ length: 200 }, (_, i) => `prj_${i}`) }],
  ])('takes %s', (_, values) => {
    expect(customFieldValuesRequestSchema.safeParse(values).success).toBe(true);
  });

  it.each([
    ['a list of numbers', { modules: [1, 2] }],
    ['a list mixing values and labelled values', { modules: ['a', { value: 'b', label: 'B' }] }],
    ['more than 200 items', { projects: Array.from({ length: 201 }, (_, i) => `prj_${i}`) }],
    ['a list of labelled values with another member', { projects: [{ value: 'prj_1', label: 'Obra', extra: true }] }],
  ])('refuses %s', (_, values) => {
    expect(customFieldValuesRequestSchema.safeParse(values).success).toBe(false);
  });
});

// ADR-0120 §2, §11: the product catalog gains a scope (a response without one reads as PRODUCT); the organization's requests are strict.
describe('organization custom fields (ADR-0120 §1, §2, §11)', () => {
  const base = { id: FIELD, key: 'plan', label: 'Plan', help: null, type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, archived: false, condition: null };

  it('reads a field without a scope as PRODUCT, and keeps ORGANIZATION', () => {
    expect(customFieldSchema.parse(base).scope).toBe('PRODUCT');
    expect(customFieldSchema.parse({ ...base, scope: 'ORGANIZATION' }).scope).toBe('ORGANIZATION');
  });

  it('refuses members a product decides in the organization requests, and an empty or too long bulk adoption', () => {
    expect(addOrganizationCustomFieldRequestSchema.safeParse({ key: 'plan', type: 'TEXT', label: 'Plan' }).success).toBe(true);
    expect(addOrganizationCustomFieldRequestSchema.safeParse({ key: 'plan', type: 'TEXT', label: 'Plan', defaultRule: 'REQUIRED' }).success).toBe(false);
    expect(changeOrganizationCustomFieldRequestSchema.safeParse({ label: 'Plan', help: null, options: [] }).success).toBe(true);
    expect(changeOrganizationCustomFieldRequestSchema.safeParse({ label: 'Plan', help: null, options: [], key: 'other' }).success).toBe(false);
    expect(adoptOrganizationCustomFieldInProductsRequestSchema.safeParse({ productIds: [] }).success).toBe(false);
    expect(adoptOrganizationCustomFieldInProductsRequestSchema.safeParse({ productIds: Array.from({ length: 51 }, () => FIELD) }).success).toBe(false);
  });

  it('takes a promotion as a product and a field, nothing else', () => {
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: FIELD, fieldId: FIELD }).success).toBe(true);
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: FIELD }).success).toBe(false);
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: FIELD, fieldId: FIELD, label: 'Plan' }).success).toBe(false);
    expect(promoteCustomFieldToOrganizationRequestSchema.safeParse({ productId: '', fieldId: FIELD }).success).toBe(false);
  });
});

// ADR-0143 §1-§2, §12: the FILE type and its configuration.
describe('FILE custom field (ADR-0143)', () => {
  const base = {
    id: FIELD,
    key: 'damage_photo',
    label: 'Foto del daño',
    help: null,
    type: 'FILE',
    fill: 'MANUAL',
    source: 'STATIC',
    trust: null,
    options: [],
    defaultRule: 'OPTIONAL',
    visibleToCustomer: true,
    sharedWithIntegrations: false,
    archived: false,
    condition: null,
  };

  it('names the file categories and the FILE type', () => {
    expect(fileCategorySchema.options).toEqual(['IMAGE', 'PDF', 'DOCUMENT', 'SPREADSHEET', 'PRESENTATION', 'VIDEO', 'OTHER']);
    expect(customFieldTypeSchema.options).toContain('FILE');
    expect(MCP_CUSTOM_FIELD_TYPES).toContain('FILE');
    expect(productsCustomFieldEventSchemas['products.custom-field-added'].safeParse({ productId: FIELD, fieldId: FIELD, fieldType: 'FILE', fill: 'MANUAL', source: 'STATIC', trust: null }).success).toBe(true);
  });

  it('reads a FILE field with maxFiles and accepts, and one without them keeps parsing', () => {
    const withConfig = { ...base, maxFiles: 3, accepts: ['IMAGE', 'PDF'] };
    expect(customFieldSchema.parse(withConfig)).toEqual({ ...withConfig, scope: 'PRODUCT' });
    expect(customFieldSchema.parse(base)).toEqual({ ...base, scope: 'PRODUCT' });
    expect(customFieldSchema.safeParse({ ...withConfig, accepts: ['SOUND'] }).success).toBe(false);
  });

  it('takes maxFiles from 1 to 10 and known categories when a field is added or changed', () => {
    const add = { key: 'plans', label: 'Planos', type: 'FILE' };
    expect(addCustomFieldRequestSchema.parse({ ...add, maxFiles: 10, accepts: ['PDF'] })).toEqual({ ...add, maxFiles: 10, accepts: ['PDF'] });
    expect(addCustomFieldRequestSchema.safeParse(add).success).toBe(true);
    for (const maxFiles of [0, 11, 1.5]) expect(addCustomFieldRequestSchema.safeParse({ ...add, maxFiles }).success).toBe(false);
    expect(addCustomFieldRequestSchema.safeParse({ ...add, accepts: ['EXE'] }).success).toBe(false);
    const change = { label: 'Planos', help: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null };
    expect(changeCustomFieldRequestSchema.parse({ ...change, maxFiles: 2, accepts: [] })).toEqual({ ...change, maxFiles: 2, accepts: [] });
    expect(changeCustomFieldRequestSchema.safeParse(change).success).toBe(true);
    expect(changeCustomFieldRequestSchema.safeParse({ ...change, maxFiles: 11 }).success).toBe(false);
  });

  it('carries the configuration in the organization catalog, the customer form and the editable fields', () => {
    const org = { id: FIELD, key: 'plans', label: 'Planos', help: null, type: 'FILE', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], archived: false, maxFiles: 4, accepts: ['IMAGE'] };
    expect(organizationCustomFieldSchema.parse(org)).toEqual(org);
    expect(addOrganizationCustomFieldRequestSchema.parse({ key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 4, accepts: ['IMAGE'] })).toEqual({ key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 4, accepts: ['IMAGE'] });
    expect(changeOrganizationCustomFieldRequestSchema.parse({ label: 'Planos', help: null, options: [], maxFiles: 2, accepts: ['PDF'] })).toEqual({ label: 'Planos', help: null, options: [], maxFiles: 2, accepts: ['PDF'] });
    const form = { id: FIELD, key: 'plans', label: 'Planos', help: null, type: 'FILE', fill: 'MANUAL', source: 'STATIC', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, condition: null, maxFiles: 4, accepts: ['IMAGE'] };
    expect(customerFormFieldSchema.parse(form)).toEqual(form);
    const editable = { fieldId: FIELD, key: 'plans', label: 'Planos', help: null, type: 'FILE', options: [], required: false, maxFiles: 4, accepts: ['IMAGE'] };
    expect(customerEditableCustomFieldSchema.parse(editable)).toEqual(editable);
  });

  // ADR-0143 §3, §4, §12: the views carry each FILE value with its files, and a file of a message says which field it is in.
  describe('in the views of a ticket', () => {
    const FILE_ID = '00000000-0000-7000-8000-0000000000a1';
    const file = { id: FILE_ID, filename: 'boleta.pdf', size: 2048, contentType: 'application/pdf', expired: false };
    const value = { fieldId: FIELD, key: 'plans', type: 'FILE', fill: 'MANUAL', value: [FILE_ID], files: [file] };

    it('reads a FILE value as the list of ids with its files, and a value without files (clients and values of before) keeps parsing', () => {
      expect(ticketCustomFieldValueSchema.parse(value)).toEqual(value);
      const bare = { fieldId: value.fieldId, key: value.key, type: value.type, fill: value.fill, value: value.value };
      expect(ticketCustomFieldValueSchema.parse(bare)).toEqual(bare);
    });

    it('reads the «copiando» flag of a file whose copy waits for its bytes (ADR-0143 §9), only as true', () => {
      const copying = { ...value, files: [{ ...file, copying: true }] };
      expect(ticketCustomFieldValueSchema.parse(copying)).toEqual(copying);
      expect(ticketCustomFieldValueSchema.safeParse({ ...value, files: [{ ...file, copying: false }] }).success).toBe(false);
    });

    it('reads an expired file with no name, and refuses a name that is not text, a size that is not a count, or a missing expiry flag', () => {
      expect(ticketCustomFieldValueSchema.safeParse({ ...value, files: [{ ...file, filename: null, expired: true }] }).success).toBe(true);
      for (const bad of [{ ...file, filename: 7 }, { ...file, size: -1 }, { ...file, expired: undefined }, { ...file, id: 'boleta' }]) {
        expect(ticketCustomFieldValueSchema.safeParse({ ...value, files: [bad] }).success).toBe(false);
      }
    });

    it('strips where the bytes are from a file of a value', () => {
      expect(ticketCustomFieldValueSchema.parse({ ...value, files: [{ ...file, url: 'https://s3.example/x', sha256: 'abc' }] }).files).toEqual([file]);
    });

    it('labels a file of a message with its field, and keeps parsing one without', () => {
      const message = { id: FILE_ID, filename: 'boleta.pdf', contentType: 'application/pdf', size: 1, scanStatus: 'CLEAN', expiredAt: null };
      expect(attachmentSchema.parse({ ...message, customFieldId: FIELD })).toEqual({ ...message, customFieldId: FIELD });
      expect(attachmentSchema.parse(message)).toEqual(message);
      expect(attachmentSchema.safeParse({ ...message, customFieldId: 'plans' }).success).toBe(false);
    });

    it('lists the files of the ticket that are in no message in the agent\'s view only, optional so that clients of before keep reading it', () => {
      const element = agentTicketViewSchema.shape.fieldAttachments;
      const attachment = { id: FILE_ID, filename: null, contentType: 'application/pdf', size: 1, scanStatus: 'CLEAN', expiredAt: '2026-12-11T12:00:00.000Z', customFieldId: FIELD };
      expect(element.parse([attachment])).toEqual([attachment]);
      expect(element.parse(undefined)).toBeUndefined();
      expect('fieldAttachments' in customerTicketViewSchema.shape).toBe(false);
    });
  });
});
