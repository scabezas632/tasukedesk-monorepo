import { describe, expect, it } from 'vitest';
import { problemCode, problemMessageKey } from '../problem';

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
