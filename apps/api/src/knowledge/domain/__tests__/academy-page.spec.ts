import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { articleUrl, MAX_ACADEMY_URL, parseAcademyUrl } from '../academy-page.js';
import { InvalidKnowledgeSettingsError } from '../article.errors.js';

const ARTICLE = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01';

/** ADR-0170 §8: the page of the product where its academy is, and the link that opens an article there. */
describe('the page of the academy', () => {
  it.each([
    ['https://app.example.com/academia', 'https://app.example.com/academia'],
    ['  HTTPS://App.Example.com  ', 'https://app.example.com/'],
    ['https://app.example.com/ayuda y soporte?vista=a%20b#/academia', 'https://app.example.com/ayuda%20y%20soporte?vista=a%20b#/academia'],
    [`https://app.example.com/academia?tasuke-article=${ARTICLE}`, 'https://app.example.com/academia'],
    [`https://app.example.com/academia?tab=2&tasuke-article=${ARTICLE}#arriba`, 'https://app.example.com/academia?tab=2#arriba'],
    [`https://app.example.com/academia?tasuke-page=courses&tab=2&tasuke-course=${ARTICLE}&tasuke-article=${ARTICLE}`, 'https://app.example.com/academia?tab=2'],
    ['   ', null],
    [null, null],
  ])('is kept as a browser writes it, without what was open when it was copied (ADR-0188): %s', (written, kept) => {
    expect(expectOk(parseAcademyUrl(written))).toBe(kept);
  });

  it.each([
    ['academia', 'INVALID'],
    ['app.example.com/academia', 'INVALID'],
    ['http://app.example.com/academia', 'INVALID'],
    ['javascript:alert(1)', 'INVALID'],
    ['https://', 'INVALID'],
    ['https://ana:clave@app.example.com/academia', 'INVALID'],
    ['https://ana@app.example.com/academia', 'INVALID'],
    [`https://app.example.com/${'a'.repeat(MAX_ACADEMY_URL)}`, 'TOO_LONG'],
  ])('is an address a reply may link: not %s', (written, reason) => {
    expect(expectErr(parseAcademyUrl(written), InvalidKnowledgeSettingsError)).toMatchObject({ field: 'academyUrl', reason });
  });

  it.each([
    ['https://app.example.com/academia', `https://app.example.com/academia?tasuke-article=${ARTICLE}`],
    ['https://app.example.com/', `https://app.example.com/?tasuke-article=${ARTICLE}`],
    ['https://app.example.com/ayuda?vista=a%20b', `https://app.example.com/ayuda?vista=a%20b&tasuke-article=${ARTICLE}`],
    ['https://app.example.com/#/academia', `https://app.example.com/?tasuke-article=${ARTICLE}#/academia`], // the academy reads it before the `#`, wherever the page keeps its own route
  ])('opens an article there: %s', (page, link) => {
    expect(articleUrl(page, ARTICLE)).toBe(link);
  });
});
