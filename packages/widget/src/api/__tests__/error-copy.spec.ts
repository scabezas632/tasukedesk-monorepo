import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { errorKeyOf } from '../error-copy.js';

describe('errorKeyOf', () => {
  it.each([
    ['CUSTOMER_AUTHENTICATION_FAILED', 401, 'errors.CUSTOMER_AUTHENTICATION_FAILED'],
    ['CUSTOMER_IDENTITY_UNAVAILABLE', 503, 'errors.CUSTOMER_IDENTITY_UNAVAILABLE'],
    ['TICKET_NOT_FOUND', 404, 'errors.TICKET_NOT_FOUND'],
    ['CONVERSATION_CLOSED', 409, 'errors.CONVERSATION_CLOSED'],
    ['PRODUCT_NOT_ACCEPTING_TICKETS', 409, 'errors.PRODUCT_NOT_ACCEPTING_TICKETS'],
    ['VALIDATION_FAILED', 422, 'errors.VALIDATION_FAILED'],
    ['INVALID_TICKET_DATA', 422, 'errors.VALIDATION_FAILED'],
    ['INVALID_MESSAGE_DATA', 422, 'errors.VALIDATION_FAILED'],
    ['RATE_LIMITED', 429, 'errors.RATE_LIMITED'],
    ['ALIAS_NOT_AVAILABLE', 422, 'errors.TOPIC_NOT_AVAILABLE'],
    ['TOPIC_NOT_AVAILABLE', 422, 'errors.TOPIC_NOT_AVAILABLE'],
    ['SOMETHING_NEW', 400, 'errors.UNKNOWN'],
    ['UNKNOWN', 500, 'errors.UNKNOWN'],
  ])('chooses the copy of %s by its code, never by its text', (code, status, key) => {
    expect(errorKeyOf(new TasukeApiError({ status, code, title: 'ignored', detail: 'ignored' }))).toBe(key);
  });

  // ADR-0095 section 7: a moved request has copy of its own, fixed, never naming the new request or its product.
  it('tells a request moved to another product apart from any other closed conversation by its reason', () => {
    const closed = (reason?: string): TasukeApiError => new TasukeApiError({ status: 409, code: 'CONVERSATION_CLOSED', title: 'ignored', detail: 'ignored', reason });
    expect(errorKeyOf(closed('MOVED'))).toBe('errors.CONVERSATION_MOVED');
    expect(errorKeyOf(closed())).toBe('errors.CONVERSATION_CLOSED');
    expect(errorKeyOf(closed('SOMETHING_NEW'))).toBe('errors.CONVERSATION_CLOSED');
  });

  it('reads the reason MOVED only on a closed conversation', () => {
    expect(errorKeyOf(new TasukeApiError({ status: 404, code: 'TICKET_NOT_FOUND', reason: 'MOVED' }))).toBe('errors.TICKET_NOT_FOUND');
  });

  it('tells the customer to check the connection when no answer arrived', () => {
    expect(errorKeyOf(new TasukeNetworkError(new TypeError('fetch failed')))).toBe('errors.NETWORK');
  });

  it('treats anything else as unknown', () => {
    expect(errorKeyOf(new Error('boom'))).toBe('errors.UNKNOWN');
    expect(errorKeyOf('boom')).toBe('errors.UNKNOWN');
  });
});
