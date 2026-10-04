import { describe, expect, it } from 'vitest';
import { ConcurrencyError, DomainError } from '../domain-error.js';

describe('DomainError', () => {
  it('names the error after the concrete class and keeps the stable code', () => {
    const error = new ConcurrencyError('Ticket', 't-1');
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ConcurrencyError');
    expect(error.code).toBe('CONCURRENT_MODIFICATION');
    expect(error.message).toBe('Ticket t-1 was modified concurrently');
  });
});
