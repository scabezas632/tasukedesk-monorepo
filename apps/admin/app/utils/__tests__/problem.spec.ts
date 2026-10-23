import { describe, expect, it } from 'vitest';
import { problemCode, problemField, problemMessageKey, problemReason } from '../problem';

const catalog = new Set(['errors.TICKET_NOT_FOUND', 'errors.UNKNOWN', 'errors.VALIDATION_FAILED']);
const has = (key: string): boolean => catalog.has(key);

describe('the code of a failed call', () => {
  it('is the code of the Problem Details the BFF forwarded', () => {
    expect(problemCode({ data: { code: 'TICKET_NOT_FOUND', title: 'Ticket not found' }, statusCode: 404 })).toBe('TICKET_NOT_FOUND');
  });

  it('is found in the body Nitro makes of the error of a BFF route, where the problem is the `data` of the error', () => {
    const fetchError = { statusCode: 409, data: { statusCode: 409, statusMessage: 'Conflict', data: { code: 'TRANSITION_NOT_ALLOWED' } } };
    expect(problemCode(fetchError)).toBe('TRANSITION_NOT_ALLOWED');
  });

  it('is UNKNOWN when the answer has no code', () => {
    expect(problemCode({ statusCode: 500 })).toBe('UNKNOWN');
    expect(problemCode(new Error('boom'))).toBe('UNKNOWN');
    expect(problemCode(undefined)).toBe('UNKNOWN');
    expect(problemCode({ data: { code: 42 } })).toBe('UNKNOWN');
  });
});

describe('the field of a failed call', () => {
  it('is the `field` member of the Problem Details the BFF forwarded: the input or the section a refusal names', () => {
    expect(problemField({ data: { data: { code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'PRODUCT_NOT_READY' } } })).toBe('brands');
    expect(problemField({ data: { code: 'ZENDESK_CONNECTION_REFUSED', field: 'apiToken' } })).toBe('apiToken');
  });

  it('is nothing when the problem has none, or something that is not a field name', () => {
    expect(problemField({ data: { data: { code: 'TRANSITION_NOT_ALLOWED' } } })).toBeUndefined();
    expect(problemField({ data: { field: 42 } })).toBeUndefined();
    expect(problemField({ data: { field: 'not a field' } })).toBeUndefined();
  });
});

describe('the reason of a failed call', () => {
  it('is the `reason` member of the Problem Details the BFF forwarded, next to its code', () => {
    const fetchError = { statusCode: 409, data: { statusCode: 409, data: { code: 'TRANSITION_VALIDATION_FAILED', field: 'statusId', reason: 'NO_OPEN_ESCALATIONS' } } };
    expect(problemReason(fetchError)).toBe('NO_OPEN_ESCALATIONS');
    expect(problemReason({ data: { code: 'INVALID_SLA_SETTINGS', reason: 'INVALID_HOLIDAY' } })).toBe('INVALID_HOLIDAY');
  });

  it('is nothing when the problem has none, or something that is not a reason code', () => {
    expect(problemReason({ data: { data: { code: 'TRANSITION_NOT_ALLOWED' } } })).toBeUndefined();
    expect(problemReason(new Error('boom'))).toBeUndefined();
    expect(problemReason(undefined)).toBeUndefined();
    expect(problemReason({ data: { reason: 42 } })).toBeUndefined();
    expect(problemReason({ data: { reason: 'not a code' } })).toBeUndefined();
  });
});

describe('the message of a failed call', () => {
  it('is the key errors.<code> when the catalog has it', () => {
    expect(problemMessageKey('TICKET_NOT_FOUND', has)).toBe('errors.TICKET_NOT_FOUND');
  });

  it('falls back to errors.UNKNOWN for a code with no copy, and never builds a key from anything but a code', () => {
    expect(problemMessageKey('SOMETHING_NEW', has)).toBe('errors.UNKNOWN');
    expect(problemMessageKey('retryAfter', has)).toBe('errors.UNKNOWN');
    expect(problemMessageKey('../etc', has)).toBe('errors.UNKNOWN');
  });
});

describe('problemField', () => {
  it('reads the field a refusal names, where the code is read, and only a plain identifier', () => {
    expect(problemField({ data: { data: { code: 'INVALID_CANNED_RESPONSE', field: 'topicIds' } } })).toBe('topicIds');
    expect(problemField({ data: { code: 'X', field: 'title' } })).toBe('title');
    expect(problemField({ data: { data: { code: 'X' } } })).toBeUndefined();
    expect(problemField({ data: { data: { field: '/title' } } })).toBeUndefined();
    expect(problemField(new Error('offline'))).toBeUndefined();
  });
});
