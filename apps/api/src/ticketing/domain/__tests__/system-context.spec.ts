import { describe, expect, it } from 'vitest';
import { cleanSystemContext, isSourcePageFrom, withoutSourcePage } from '../system-context.js';

const FULL = { sourcePage: { url: 'https://app.example.com/obras/12/planos', title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };

describe('the system context of a ticket (ADR-0118 §8)', () => {
  it('keeps every member it was given, each one cleaned', () => {
    expect(cleanSystemContext(FULL)).toEqual({ ...FULL, sourcePage: { url: 'https://app.example.com/obras/12/planos', title: 'Planos' } });
  });

  it('leaves null the members that were not sent, and a page without a title has a null title', () => {
    expect(cleanSystemContext({ sourcePage: { url: 'https://app.example.com/' } })).toEqual({ sourcePage: { url: 'https://app.example.com/', title: null }, browser: null, os: null, viewport: null, language: null, widgetVersion: null });
  });

  it('is null when nothing was sent, or nothing is left once it is cleaned', () => {
    expect(cleanSystemContext(undefined)).toBeNull();
    expect(cleanSystemContext({})).toBeNull();
    expect(cleanSystemContext({ sourcePage: { url: 'ftp://files.example.com/a' }, browser: '   ', viewport: { width: 0, height: 0 } })).toBeNull();
  });

  // Golden rule 7: tokens, e-mails and sensitive ids travel in the query string and the fragment, and credentials in the userinfo.
  it.each([
    ['the query string', 'https://app.example.com/obras/12?token=secret&email=jane@acme.example.com', 'https://app.example.com/obras/12'],
    ['the fragment', 'https://app.example.com/#/obras/12', 'https://app.example.com/'],
    ['both', 'https://app.example.com/a/b?x=1#y', 'https://app.example.com/a/b'],
    ['the credentials', 'https://jane:secret@app.example.com/a', 'https://app.example.com/a'],
    ['the default port', 'https://app.example.com:443/a', 'https://app.example.com/a'],
    ['the spaces around it', '  https://APP.example.com/A  ', 'https://app.example.com/A'],
  ])('keeps only the origin and the path of the page, without %s', (_, url, kept) => {
    expect(cleanSystemContext({ sourcePage: { url } })?.sourcePage?.url).toBe(kept);
  });

  it.each([
    ['http on loopback by name', 'http://localhost:3000/a', 'http://localhost:3000/a'],
    ['http on the loopback address', 'http://127.0.0.1:8080/a', 'http://127.0.0.1:8080/a'],
    ['a port of its own', 'https://app.example.com:8443/a', 'https://app.example.com:8443/a'],
  ])('keeps a page on %s', (_, url, kept) => {
    expect(cleanSystemContext({ sourcePage: { url } })?.sourcePage?.url).toBe(kept);
  });

  it.each([
    ['plain http outside loopback', 'http://app.example.com/a'],
    ['another scheme', 'ftp://app.example.com/a'],
    ['a script', 'javascript:alert(1)'],
    ['a data address', 'data:text/html,hola'],
    ['a file', 'file:///etc/passwd'],
    ['text that is not an address', 'not an address'],
    ['a relative path', '/obras/12'],
    ['an empty address', ''],
    ['an address over 2000 characters', `https://app.example.com/${'a'.repeat(1977)}`],
  ])('drops a page on %s, and keeps the rest of the context', (_, url) => {
    const context = cleanSystemContext({ sourcePage: { url, title: 'Planos' }, browser: 'Chrome 131' });
    expect(context).toMatchObject({ sourcePage: null, browser: 'Chrome 131' });
  });

  it('trims the texts, keeps them in NFC on one line, and cuts them at their limits', () => {
    const context = cleanSystemContext({ sourcePage: { url: 'https://app.example.com/', title: ` Café\n  y\tplanos ${'x'.repeat(300)}` }, browser: ` ${'b'.repeat(80)} `, os: 'Windows\u0000 11', language: 'es-CL'.padEnd(50, 'x'), widgetVersion: 'v'.repeat(50) });
    expect(context?.sourcePage?.title?.startsWith('Café y planos x')).toBe(true);
    expect(Array.from(context?.sourcePage?.title ?? '')).toHaveLength(200);
    expect(context).toMatchObject({ browser: 'b'.repeat(60), os: 'Windows 11', language: 'es-CL'.padEnd(35, 'x'), widgetVersion: 'v'.repeat(40) });
  });

  it('drops a blank title and keeps the page', () => {
    expect(cleanSystemContext({ sourcePage: { url: 'https://app.example.com/', title: '  ' } })?.sourcePage).toEqual({ url: 'https://app.example.com/', title: null });
  });

  it.each([
    ['a width of zero', { width: 0, height: 720 }],
    ['a fraction of a pixel', { width: 1280.5, height: 720 }],
    ['over 100000 pixels', { width: 1280, height: 100_001 }],
    ['a value that is not a number', { width: Number.NaN, height: 720 }],
  ])('drops a viewport of %s', (_, viewport) => {
    expect(cleanSystemContext({ viewport, browser: 'Chrome 131' })).toMatchObject({ viewport: null, browser: 'Chrome 131' });
  });
});

describe('the source page against the origins a widget allows (ADR-0044)', () => {
  const page = { url: 'https://app.example.com/obras/12', title: null };

  it('comes from an allowed origin when its origin is in the list, as the list keeps it', () => {
    expect(isSourcePageFrom(page, ['https://other.example.com', 'https://app.example.com'])).toBe(true);
    expect(isSourcePageFrom({ url: 'http://localhost:3000/a', title: null }, ['http://localhost:3000'])).toBe(true);
  });

  // The same rule as the CORS of the customer routes: an origin in the list, exactly; an empty list allows none.
  it('does not come from an allowed origin when the list is empty, or has only another origin, port or scheme', () => {
    expect(isSourcePageFrom(page, [])).toBe(false);
    expect(isSourcePageFrom(page, ['https://example.com'])).toBe(false);
    expect(isSourcePageFrom(page, ['https://app.example.com:8443'])).toBe(false);
    expect(isSourcePageFrom({ url: 'http://localhost:3000/a', title: null }, ['https://localhost:3000'])).toBe(false);
  });

  it('drops only the page, and the whole context when nothing else is left', () => {
    const context = cleanSystemContext({ ...FULL });
    expect(withoutSourcePage(context!)).toEqual({ ...context, sourcePage: null });
    expect(withoutSourcePage(cleanSystemContext({ sourcePage: FULL.sourcePage })!)).toBeNull();
  });
});
