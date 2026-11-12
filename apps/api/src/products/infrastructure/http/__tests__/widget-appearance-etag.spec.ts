import { describe, expect, it } from 'vitest';
import { matchesIfNoneMatch, widgetAppearanceEtagOf } from '../widget-appearance-etag.js';

describe('the ETag of the public widget appearance (ADR-0107 §18)', () => {
  const body = { radius: 4, colors: { light: { accent: '#0f766e', ink: '#111827' } }, logo: { light: null, dark: null } };

  it('is a strong, quoted tag derived from the body: the same body gives the same tag, whatever the order of its keys', () => {
    const etag = widgetAppearanceEtagOf(body);
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect(widgetAppearanceEtagOf({ logo: { dark: null, light: null }, colors: { light: { ink: '#111827', accent: '#0f766e' } }, radius: 4 })).toBe(etag);
  });

  it('changes when any value changes', () => {
    expect(widgetAppearanceEtagOf({ ...body, radius: 5 })).not.toBe(widgetAppearanceEtagOf(body));
    expect(widgetAppearanceEtagOf({ ...body, logo: { light: 'https://desk.example.com/a.png', dark: null } })).not.toBe(widgetAppearanceEtagOf(body));
  });

  describe('If-None-Match (RFC 9110 §13.1.2: the weak comparison)', () => {
    const etag = widgetAppearanceEtagOf(body);

    it.each([
      ['the same tag', etag],
      ['the same tag marked weak', `W/${etag}`],
      ['a list that holds it', `"other", ${etag}`],
      ['a list with spaces around it', `  "a" ,${etag}  `],
      ['the wildcard', '*'],
    ])('matches %s', (_, header) => {
      expect(matchesIfNoneMatch(header, etag)).toBe(true);
    });

    it.each([
      ['no header', undefined],
      ['an empty header', ''],
      ['another tag', '"other"'],
      ['the tag without its quotes', etag.slice(1, -1)],
    ])('does not match %s', (_, header) => {
      expect(matchesIfNoneMatch(header, etag)).toBe(false);
    });
  });
});
