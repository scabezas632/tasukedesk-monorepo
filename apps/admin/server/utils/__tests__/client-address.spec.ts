import { describe, expect, it } from 'vitest';
import { resolveClientAddress } from '../client-address';

describe('resolveClientAddress', () => {
  it('is the socket address when no proxy is trusted, whatever X-Forwarded-For says', () => {
    expect(resolveClientAddress({ socketAddress: '203.0.113.9', forwardedFor: '198.51.100.1, 10.0.0.1', trustedHops: 0 })).toBe('203.0.113.9');
  });

  it('is the address the one trusted proxy appended', () => {
    expect(resolveClientAddress({ socketAddress: '10.0.0.1', forwardedFor: '198.51.100.7', trustedHops: 1 })).toBe('198.51.100.7');
  });

  it('ignores what the client wrote to the left of the trusted proxy', () => {
    expect(resolveClientAddress({ socketAddress: '10.0.0.1', forwardedFor: '1.2.3.4, 198.51.100.7', trustedHops: 1 })).toBe('198.51.100.7');
  });

  it('skips as many hops from the right as there are trusted proxies', () => {
    expect(resolveClientAddress({ socketAddress: '10.0.0.2', forwardedFor: '198.51.100.7, 10.0.0.1', trustedHops: 2 })).toBe('198.51.100.7');
  });

  it('falls back to the socket address when the header is missing or shorter than the trusted chain', () => {
    expect(resolveClientAddress({ socketAddress: '10.0.0.1', forwardedFor: undefined, trustedHops: 1 })).toBe('10.0.0.1');
    expect(resolveClientAddress({ socketAddress: '10.0.0.1', forwardedFor: '', trustedHops: 1 })).toBe('10.0.0.1');
    expect(resolveClientAddress({ socketAddress: '10.0.0.1', forwardedFor: '198.51.100.7', trustedHops: 3 })).toBe('10.0.0.1');
  });

  it.each([['garbage'], ['198.51.100.7:8080'], ['999.1.1.1'], ['<script>']])('falls back to the socket address for a value that is not an IP address: %s', (value) => {
    expect(resolveClientAddress({ socketAddress: '10.0.0.1', forwardedFor: value, trustedHops: 1 })).toBe('10.0.0.1');
  });

  it('accepts IPv6 addresses', () => {
    expect(resolveClientAddress({ socketAddress: '::1', forwardedFor: '2001:db8::7', trustedHops: 1 })).toBe('2001:db8::7');
  });

  it('is undefined when there is no socket address to fall back to', () => {
    expect(resolveClientAddress({ socketAddress: undefined, forwardedFor: undefined, trustedHops: 0 })).toBeUndefined();
  });
});
