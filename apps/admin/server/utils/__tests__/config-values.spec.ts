import { describe, expect, it } from 'vitest';
import { cachedProviders, parsePanelOrigin, parsePublicApiUrl, parseTrustedProxyHops } from '../config-values';

const PROVIDERS = JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]);

describe('parseTrustedProxyHops (NUXT_TRUSTED_PROXY_HOPS)', () => {
  it.each([[undefined], [null], [''], ['  '], [0], ['0']])('trusts nobody when it is %j', (raw) => {
    expect(parseTrustedProxyHops(raw)).toBe(0);
  });

  it.each([[1, 1], ['2', 2], [8, 8], [' 3 ', 3]])('reads %j as %i', (raw, hops) => {
    expect(parseTrustedProxyHops(raw)).toBe(hops);
  });

  it.each([[-1], ['-1'], [1.5], ['1.5'], ['abc'], [9], ['100'], [Number.NaN], [Number.POSITIVE_INFINITY], ['1e1'], [true], [{}]])('refuses %j, naming only the variable', (raw) => {
    expect(() => parseTrustedProxyHops(raw)).toThrow(/^Invalid configuration: NUXT_TRUSTED_PROXY_HOPS must be a whole number from 0 to 8$/);
  });
});

describe('parsePanelOrigin (NUXT_PANEL_ORIGIN)', () => {
  it.each([[undefined], [null], [''], ['  ']])('is undefined when it is %j: the origin is then the request\'s', (raw) => {
    expect(parsePanelOrigin(raw)).toBeUndefined();
  });

  it.each([
    ['https://desk.example.com', 'https://desk.example.com'],
    ['https://desk.example.com/', 'https://desk.example.com'],
    ['https://desk.example.com/some/path?q=1', 'https://desk.example.com'],
    ['http://localhost:3001', 'http://localhost:3001'],
  ])('reads %s as the origin %s', (raw, origin) => {
    expect(parsePanelOrigin(raw)).toBe(origin);
  });

  it.each([['desk.example.com'], ['ftp://desk.example.com'], ['javascript:alert(1)'], ['https://user:pw@desk.example.com'], ['not a url'], [42]])('refuses %j with a message that says what is expected and never repeats it', (raw) => {
    let message = '';
    try {
      parsePanelOrigin(raw);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe('Invalid configuration: NUXT_PANEL_ORIGIN must be an absolute http(s) URL without credentials, for example https://desk.example.com');
  });
});

describe('parsePublicApiUrl (NUXT_TASUKE_API_PUBLIC_URL)', () => {
  it.each([[undefined], [null], [''], ['  ']])('is undefined when it is %j: the panel then names no public address of the API', (raw) => {
    expect(parsePublicApiUrl(raw)).toBeUndefined();
  });

  it.each([
    ['https://api.example.com', 'https://api.example.com'],
    ['https://api.example.com/', 'https://api.example.com'],
    ['https://example.com/tasuke/', 'https://example.com/tasuke'],
    ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
  ])('reads %s as %s', (raw, url) => {
    expect(parsePublicApiUrl(raw)).toBe(url);
  });

  it.each([['api.example.com'], ['ftp://api.example.com'], ['https://user:pw@api.example.com'], ['https://api.example.com/?q=1'], ['https://api.example.com/#x'], [42]])('refuses %j, naming only the variable', (raw) => {
    expect(() => parsePublicApiUrl(raw)).toThrow(/^Invalid configuration: NUXT_TASUKE_API_PUBLIC_URL must be an absolute http\(s\) URL without credentials, query or fragment$/);
  });
});

// F31: the readers are independent. The provider list is only for the login routes; a malformed one must not take down the calls of an authenticated agent.
describe('the readers do not depend on each other', () => {
  const config = { trustedProxyHops: '1', panelOrigin: 'https://desk.example.com', agentProviders: '{ this is not json' };

  it('reads the hops and the origin although the provider list is malformed', () => {
    expect(parseTrustedProxyHops(config.trustedProxyHops)).toBe(1);
    expect(parsePanelOrigin(config.panelOrigin)).toBe('https://desk.example.com');
  });

  it('fails only when the provider list itself is asked for, naming its variable', () => {
    expect(() => cachedProviders(config.agentProviders)).toThrow(/^Invalid configuration: NUXT_AGENT_PROVIDERS$/);
  });
});

describe('cachedProviders', () => {
  it('parses a list once per value: the same raw value gives the very same result', () => {
    const first = cachedProviders(PROVIDERS);
    expect(cachedProviders(PROVIDERS)).toBe(first);
    expect(first).toHaveLength(1);
  });

  it('follows a change of the value, and does not cache a failure', () => {
    expect(() => cachedProviders('nope')).toThrow();
    expect(() => cachedProviders('nope')).toThrow();
    expect(cachedProviders('[]')).toEqual([]);
  });
});
