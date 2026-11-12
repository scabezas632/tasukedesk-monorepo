import { describe, expect, it } from 'vitest';
import type { WidgetLogoRef } from '../../../../shared/kernel/widget-appearance.js';
import { LOCAL_API_URL, WidgetLogoUrls } from '../widget-logo-urls.js';

const ref = `${'a'.repeat(32)}-${'b'.repeat(16)}` as WidgetLogoRef;
const productId = '019a0000-0000-7000-8000-0000000000a1';

describe('WidgetLogoUrls (ADR-0107 §21)', () => {
  it('names a logo by an absolute URL on the public URL of the API', () => {
    expect(new WidgetLogoUrls('https://api.example.com').urlOf(productId, ref)).toBe(`https://api.example.com/v1/widget/logos/${productId}/${ref}`);
  });

  it.each(['https://api.example.com/', 'https://api.example.com///'])('strips the trailing slashes of %s', (publicUrl) => {
    expect(new WidgetLogoUrls(publicUrl).urlOf(productId, ref)).toBe(`https://api.example.com/v1/widget/logos/${productId}/${ref}`);
  });

  it('keeps a path prefix of the public URL', () => {
    expect(new WidgetLogoUrls('https://example.com/desk-api/').urlOf(productId, ref)).toBe(`https://example.com/desk-api/v1/widget/logos/${productId}/${ref}`);
  });

  it('falls back to the local API when no public URL is configured', () => {
    expect(LOCAL_API_URL).toBe('http://localhost:3000');
    expect(new WidgetLogoUrls(undefined).urlOf(productId, ref)).toBe(`http://localhost:3000/v1/widget/logos/${productId}/${ref}`);
  });

  it('passes a missing logo through as null', () => {
    expect(new WidgetLogoUrls('https://api.example.com').urlOf(productId, null)).toBeNull();
  });

  it('encodes each path segment', () => {
    expect(new WidgetLogoUrls('https://api.example.com').urlOf('a/b', ref)).toBe(`https://api.example.com/v1/widget/logos/a%2Fb/${ref}`);
  });
});
