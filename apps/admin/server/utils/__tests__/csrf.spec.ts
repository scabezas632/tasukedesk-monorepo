import { describe, expect, it } from 'vitest';
import { CSRF_HEADER } from '../../../shared/utils/csrf-header';
import { csrfRefusal } from '../csrf';

const base = { method: 'POST', pathname: '/api/auth/logout', origin: 'http://localhost:3001', expectedOrigin: 'http://localhost:3001', csrfHeader: '1' };

describe('csrfRefusal (mutating BFF routes)', () => {
  it('lets a same-origin request through when it carries the custom header', () => {
    expect(csrfRefusal(base)).toBeUndefined();
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])('does not look at %s requests', (method) => {
    expect(csrfRefusal({ ...base, method, origin: 'https://evil.example', csrfHeader: undefined })).toBeUndefined();
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('checks %s requests', (method) => {
    expect(csrfRefusal({ ...base, method, origin: undefined })).toBe('CROSS_ORIGIN_REJECTED');
  });

  it('refuses another origin', () => {
    expect(csrfRefusal({ ...base, origin: 'https://evil.example' })).toBe('CROSS_ORIGIN_REJECTED');
  });

  it('refuses a request without Origin: a browser always sends it on a POST', () => {
    expect(csrfRefusal({ ...base, origin: undefined })).toBe('CROSS_ORIGIN_REJECTED');
  });

  it('refuses the opaque origin of a sandboxed page', () => {
    expect(csrfRefusal({ ...base, origin: 'null' })).toBe('CROSS_ORIGIN_REJECTED');
  });

  it('refuses a same-origin request that lacks the custom header', () => {
    expect(csrfRefusal({ ...base, csrfHeader: undefined })).toBe('CSRF_HEADER_MISSING');
    expect(csrfRefusal({ ...base, csrfHeader: '' })).toBe('CSRF_HEADER_MISSING');
  });

  it('leaves outside /api alone', () => {
    expect(csrfRefusal({ ...base, pathname: '/_nuxt/x.js', origin: undefined })).toBeUndefined();
  });

  it('exempts only the callback of the identity provider, a cross-site form post protected by its own state', () => {
    expect(csrfRefusal({ ...base, pathname: '/api/auth/callback', origin: 'http://127.0.0.1:4010', csrfHeader: undefined })).toBeUndefined();
    expect(csrfRefusal({ ...base, pathname: '/api/auth/callback/extra', origin: 'http://127.0.0.1:4010', csrfHeader: undefined })).toBe('CROSS_ORIGIN_REJECTED');
  });

  it('names the header the client must send', () => {
    expect(CSRF_HEADER).toBe('x-tasuke-csrf');
  });
});
