import { ticketCustomFieldValueSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import type { TicketCustomFieldView } from '../../../application/get-ticket.js';
import { customerCustomFieldValuesToWire, customFieldValuesToWire } from '../custom-field-values-wire.js';

const FIELD = '00000000-0000-7000-8000-0000000000f1';
const FILE = '00000000-0000-7000-8000-0000000000a1';
const files = [
  { id: FILE, filename: 'boleta.pdf', size: 2048, contentType: 'application/pdf', expired: false },
  { id: '00000000-0000-7000-8000-0000000000a2', filename: null, size: 10, contentType: 'image/png', expired: true },
];
const value: TicketCustomFieldView = { fieldId: FIELD, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: [FILE, '00000000-0000-7000-8000-0000000000a2'], files };

describe('the FILE values on the wire (ADR-0143 §12)', () => {
  it('carries the files of a FILE value for the agents, copied, and the ids as the value', () => {
    const [wire] = customFieldValuesToWire([value]);
    expect(wire).toEqual(value);
    expect(wire?.files).not.toBe(files);
    expect(wire?.files?.[0]).not.toBe(files[0]);
    expect(ticketCustomFieldValueSchema.parse(wire)).toEqual(value);
  });

  it('carries the files of a FILE value for the customer, and leaves a CONTEXT value out as always', () => {
    const context: TicketCustomFieldView = { fieldId: FIELD, key: 'page', fill: 'CONTEXT', trust: 'PAGE', value: 'https://app.example.com' };
    expect(customerCustomFieldValuesToWire([value, context])).toEqual([value]);
  });

  it('writes no files for a value that has none (every other type, and a view without the attachments)', () => {
    const text: TicketCustomFieldView = { fieldId: FIELD, key: 'project', fill: 'MANUAL', value: 'Las Condes' };
    expect(Object.keys(customFieldValuesToWire([text])[0] ?? {})).not.toContain('files');
    expect(Object.keys(customerCustomFieldValuesToWire([text])[0] ?? {})).not.toContain('files');
  });
});

it('never says which request filled a value, to an agent nor to the customer (ADR-0163 §8)', () => {
  const answered = { fieldId: 'f-1', key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Norte', fieldRequestId: 'request-1' } as const;
  expect(JSON.stringify([customFieldValuesToWire([answered]), customerCustomFieldValuesToWire([answered])])).not.toContain('request-1');
});
