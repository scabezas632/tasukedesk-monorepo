import { describe, expect, it } from 'vitest';
import { cookieIn, cookieUntil, noCookie, SESSION_COOKIE, VISIT_COOKIE } from '../academy-portal.cookies.js';

/** ADR-0176 §5: «una cookie que ningún script lee y que vale solo para ese dominio». */
describe('the cookies of a portal', () => {
  it('are only of their host, over https, and no script reads them', () => {
    expect(cookieUntil(SESSION_COOKIE, 'abc', new Date('2026-12-28T20:00:00.000Z'))).toBe('__Host-tasuke-session=abc; Path=/; Secure; HttpOnly; SameSite=Lax; Expires=Mon, 28 Dec 2026 20:00:00 GMT');
    expect(noCookie(VISIT_COOKIE)).toBe('__Host-tasuke-visit=; Path=/; Secure; HttpOnly; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  });

  it.each([
    ['alone', '__Host-tasuke-session=abc', 'abc'],
    ['among others', 'a=1; __Host-tasuke-session=abc ;b=2', 'abc'],
    ['with a sign inside', '__Host-tasuke-session=a=b', 'a=b'],
    ['empty', '__Host-tasuke-session=', undefined],
    ['twice', '__Host-tasuke-session=abc; __Host-tasuke-session=xyz', undefined],
    ['under another name', 'tasuke-session=abc; x__Host-tasuke-session=abc; __Host-tasuke-session', undefined],
    ['nowhere', undefined, undefined],
  ])('are read %s', (_, header, value) => {
    expect(cookieIn(header, SESSION_COOKIE)).toBe(value);
  });
});
