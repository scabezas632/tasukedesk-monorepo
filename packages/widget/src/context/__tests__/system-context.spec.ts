import { describe, expect, it } from 'vitest';
import { browserAndOs, systemContextOf } from '../system-context.js';
import type { SystemContextSources } from '../system-context.js';

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36';

const sources = (overrides: Partial<SystemContextSources> = {}): SystemContextSources => ({
  location: { href: 'https://app.example.com/obras/42/planos?token=secret&email=ana%40example.com#tab=2' },
  title: '  Planos · Obra 42  ',
  navigator: { userAgent: CHROME_WINDOWS, language: 'es-CL' },
  viewport: { width: 1440, height: 900 },
  widgetVersion: '0.12.0',
  ...overrides,
});

// ADR-0118 §8: where the ticket was opened and the customer's technical data, never the query string, the fragment or the full user agent.
describe('systemContextOf', () => {
  it('sends the origin and path of the page, its title, the summarized browser, the window, the language and the widget version', () => {
    expect(systemContextOf(sources())).toEqual({
      sourcePage: { url: 'https://app.example.com/obras/42/planos', title: 'Planos · Obra 42' },
      browser: 'Chrome 131',
      os: 'Windows',
      viewport: { width: 1440, height: 900 },
      language: 'es-CL',
      widgetVersion: '0.12.0',
    });
  });

  it('never sends the query string or the fragment of the page', () => {
    const url = systemContextOf(sources())?.sourcePage?.url ?? '';
    expect(url).not.toContain('?');
    expect(url).not.toContain('#');
    expect(url).not.toContain('secret');
    expect(url).not.toContain('ana');
  });

  it('never sends the full user agent', () => {
    const context = systemContextOf(sources());
    expect(JSON.stringify(context)).not.toContain('Mozilla');
    expect(JSON.stringify(context)).not.toContain('AppleWebKit');
  });

  it('omits the title of a page without one', () => {
    expect(systemContextOf(sources({ title: '   ' }))?.sourcePage).toEqual({ url: 'https://app.example.com/obras/42/planos' });
  });

  it('omits the page when it is not a web page (a file, a blank document)', () => {
    expect(systemContextOf(sources({ location: { href: 'about:blank' } }))?.sourcePage).toBeUndefined();
    expect(systemContextOf(sources({ location: { href: 'file:///home/ana/page.html' } }))?.sourcePage).toBeUndefined();
  });

  describe('with the source-page attribute', () => {
    it('takes an absolute URL in place of the page, cleaned the same way', () => {
      const context = systemContextOf(sources(), 'https://app.example.com/#/obras/42?tab=planos');
      expect(context?.sourcePage).toEqual({ url: 'https://app.example.com/', title: 'Planos · Obra 42' });
    });

    it('resolves a path against the origin of the page and drops its query and fragment', () => {
      expect(systemContextOf(sources(), '/obras/:id/planos?id=42#top')?.sourcePage?.url).toBe('https://app.example.com/obras/:id/planos');
    });

    it('falls back to the real page for a value that is not a web address', () => {
      for (const value of ['http://[broken', 'javascript:alert(1)', '   ']) {
        expect(systemContextOf(sources(), value)?.sourcePage?.url, value).toBe('https://app.example.com/obras/42/planos');
      }
    });
  });

  it('cuts every text to the length the API accepts, so the ticket is never refused for it', () => {
    const context = systemContextOf(
      sources({
        location: { href: `https://app.example.com/${'a'.repeat(2100)}` },
        title: 't'.repeat(250),
        navigator: { userAgent: CHROME_WINDOWS, language: 'x'.repeat(50), userAgentData: { brands: [{ brand: 'Google Chrome', version: '1'.repeat(80) }], platform: 'p'.repeat(80) } },
        widgetVersion: 'v'.repeat(50),
      }),
    );
    expect(context?.sourcePage?.url).toHaveLength(2000);
    expect(context?.sourcePage?.title).toHaveLength(200);
    expect(context?.browser).toHaveLength(60);
    expect(context?.os).toHaveLength(60);
    expect(context?.language).toHaveLength(35);
    expect(context?.widgetVersion).toHaveLength(40);
  });

  it('never cuts a character in half', () => {
    const title = `${'t'.repeat(199)}😀`;
    expect(systemContextOf(sources({ title }))?.sourcePage?.title).toBe('t'.repeat(199));
  });

  it('rounds the window and leaves it out when it is not a size the API accepts', () => {
    expect(systemContextOf(sources({ viewport: { width: 1439.6, height: 899.4 } }))?.viewport).toEqual({ width: 1440, height: 899 });
    expect(systemContextOf(sources({ viewport: { width: 0, height: 900 } }))?.viewport).toBeUndefined();
    expect(systemContextOf(sources({ viewport: { width: 1440, height: Number.NaN } }))?.viewport).toBeUndefined();
    expect(systemContextOf(sources({ viewport: { width: 200_000, height: 900 } }))?.viewport).toBeUndefined();
  });

  it('leaves out what it does not know, and sends nothing when it knows nothing', () => {
    const bare = sources({ location: { href: 'about:blank' }, title: '', navigator: { userAgent: '' }, viewport: { width: 0, height: 0 }, widgetVersion: '' });
    expect(systemContextOf(bare)).toBeUndefined();
    expect(systemContextOf({ ...bare, navigator: { userAgent: 'curl/8.0' }, widgetVersion: 'dev' })).toEqual({ widgetVersion: 'dev' });
  });
});

describe('browserAndOs', () => {
  it.each([
    ['Edge on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70', 'Edge 131', 'Windows'],
    ['Chrome on Windows', CHROME_WINDOWS, 'Chrome 131', 'Windows'],
    ['Firefox on Linux', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox 133', 'Linux'],
    ['Safari on macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 'Safari 18', 'macOS'],
    ['Safari on iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'Safari 18', 'iOS'],
    ['Chrome on iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1', 'Chrome 131', 'iOS'],
    ['Firefox on iOS', 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15', 'Firefox 133', 'iOS'],
    ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.81 Mobile Safari/537.36', 'Chrome 131', 'Android'],
    ['Opera on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0', 'Opera 115', 'Windows'],
    ['Chrome on ChromeOS', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Chrome 131', 'ChromeOS'],
  ])('summarizes %s from the user agent', (_name, userAgent, browser, os) => {
    expect(browserAndOs({ userAgent })).toEqual({ browser, os });
  });

  it('prefers the client hints of the browser when it offers them', () => {
    const userAgentData = {
      brands: [
        { brand: 'Not_A Brand', version: '8' },
        { brand: 'Chromium', version: '131' },
        { brand: 'Microsoft Edge', version: '131' },
      ],
      platform: 'Windows',
    };
    expect(browserAndOs({ userAgent: CHROME_WINDOWS, userAgentData })).toEqual({ browser: 'Edge 131', os: 'Windows' });
    expect(browserAndOs({ userAgent: CHROME_WINDOWS, userAgentData: { brands: [{ brand: 'Google Chrome', version: '131' }], platform: 'Chrome OS' } })).toEqual({
      browser: 'Chrome 131',
      os: 'ChromeOS',
    });
  });

  it('falls back to the user agent for what the client hints leave empty', () => {
    expect(browserAndOs({ userAgent: CHROME_WINDOWS, userAgentData: { brands: [{ brand: 'Not_A Brand', version: '8' }], platform: '' } })).toEqual({ browser: 'Chrome 131', os: 'Windows' });
  });

  it('knows nothing of an agent it does not recognize', () => {
    expect(browserAndOs({ userAgent: 'curl/8.0' })).toEqual({});
  });
});
