import { describe, expect, it } from 'vitest';
import { RETURN_TO_MAX_LENGTH, loginPageFor, safeReturnTo } from '../utils/return-to';

describe('safeReturnTo', () => {
  it.each([
    ['a page of the panel', '/inbox', '/inbox'],
    ['a page with its query and fragment (a Home link)', '/inbox/t-1?product=p-1#escalations', '/inbox/t-1?product=p-1#escalations'],
    ['an encoded value in the query', '/inbox?q=a%20b', '/inbox?q=a%20b'],
    ['the root', '/', '/'],
    ['a path that only starts like a refused one', '/apiary/login-help', '/apiary/login-help'],
  ])('keeps %s', (_label, raw, expected) => {
    expect(safeReturnTo(raw)).toBe(expected);
  });

  it('normalizes dot segments', () => {
    expect(safeReturnTo('/inbox/./t-1/../t-2')).toBe('/inbox/t-2');
  });

  it.each([
    ['nothing', undefined],
    ['an empty value', ''],
    ['a value that is not a string', ['/inbox']],
    ['a protocol-relative address', '//evil.com'],
    ['a protocol-relative address with a path', '//evil.com/inbox'],
    ['a backslash after the slash', '/\\evil.com'],
    ['a backslash anywhere', '/inbox\\..\\evil'],
    ['an absolute address', 'https://evil.com'],
    ['an absolute address of the panel itself', 'http://localhost:3001/inbox'],
    ['a script', 'javascript:alert(1)'],
    ['a data address', 'data:text/html,hi'],
    ['a relative path', 'inbox'],
    ['encoded slashes that decode to a protocol-relative address', '/%2F%2Fevil.com'],
    ['an encoded backslash', '/%5Cevil.com'],
    ['twice encoded slashes', '/%252F%252Fevil.com'],
    ['a malformed escape left after every decoding round', '/a%252525'],
    ['dot segments that end protocol-relative', '/.//evil.com'],
    ['a tab', '/in\tbox'],
    ['a new line', '/inbox\n//evil.com'],
    ['an encoded new line', '/inbox%0Aevil'],
    ['a space', '/in box'],
    ['the login page', '/login'],
    ['the login page with a query', '/login?returnTo=/inbox'],
    ['the login page reached through dot segments', '/inbox/../login'],
    ['the login page in other case', '/LOGIN'],
    ['the login page with a trailing slash', '/login/'],
    ['a route of the BFF', '/api/auth/logout'],
    ['the BFF root', '/api'],
    ['a route of the BFF in other case', '/API/me'],
    ['a route of the BFF behind an encoded letter', '/%61pi/me'],
    ['a route of the BFF behind dot segments', '/inbox/../api/me'],
    ['the sign-in callback of the code flow', '/auth/oidc/callback?code=x'],
    ['a malformed encoding', '/inbox%E0%A4%A'],
    ['an overlong value', `/inbox?q=${'a'.repeat(RETURN_TO_MAX_LENGTH)}`],
  ])('refuses %s', (_label, raw) => {
    expect(safeReturnTo(raw)).toBeUndefined();
  });

  it('accepts a value right at the length cap', () => {
    const raw = `/inbox?q=${'a'.repeat(RETURN_TO_MAX_LENGTH - '/inbox?q='.length)}`;
    expect(raw).toHaveLength(RETURN_TO_MAX_LENGTH);
    expect(safeReturnTo(raw)).toBe(raw);
  });
});

describe('loginPageFor', () => {
  it('names a safe destination in the query of the login page', () => {
    expect(loginPageFor('/inbox/t-1?product=p-1')).toBe('/login?returnTo=%2Finbox%2Ft-1%3Fproduct%3Dp-1');
  });

  it.each(['/', '//evil.com', '/api/me', undefined])('is the plain login page for %s', (destination) => {
    expect(loginPageFor(destination)).toBe('/login');
  });
});
