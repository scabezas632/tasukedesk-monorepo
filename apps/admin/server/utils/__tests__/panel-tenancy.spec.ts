import { describe, expect, it } from 'vitest';
import { assertOnePanelAddress, organizationOrigin, parsePanelBaseUrl, parsePanelHost } from '../panel-tenancy';

describe('parsePanelBaseUrl (NUXT_PANEL_BASE_URL, S9)', () => {
  it.each([[undefined], [null], [''], ['   ']])('is unset (single mode) when it is %j', (raw) => {
    expect(parsePanelBaseUrl(raw)).toBeUndefined();
  });

  it.each([
    ['https://desk.example.com', 'https://desk.example.com'],
    ['https://Desk.Example.com/', 'https://desk.example.com'],
    ['https://desk.example.com:8443', 'https://desk.example.com:8443'],
    ['http://localhost:3001', 'http://localhost:3001'],
    ['http://127.0.0.1:3001', 'http://127.0.0.1:3001'],
    [' https://desk.example.com ', 'https://desk.example.com'],
  ])('reads %j as the base origin %s', (raw, origin) => {
    expect(parsePanelBaseUrl(raw)?.origin).toBe(origin);
  });

  it.each([
    ['plain http away from this machine', 'http://desk.example.com'],
    ['a path', 'https://desk.example.com/panel'],
    ['a query', 'https://desk.example.com/?a=1'],
    ['credentials', 'https://user:secret@desk.example.com'],
    ['another scheme', 'ftp://desk.example.com'],
    ['no URL at all', 'desk.example.com'],
    ['an IP address that is not this machine', 'https://10.0.0.5'],
    ['not a string', 42],
  ])('refuses %s, naming only the variable', (_, raw) => {
    let message = '';
    try {
      parsePanelBaseUrl(raw);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^Invalid configuration: NUXT_PANEL_BASE_URL must be/);
    expect(message).not.toMatch(/secret|10\.0\.0\.5|\/panel/);
  });
});

describe('assertOnePanelAddress (S9)', () => {
  it('refuses NUXT_PANEL_BASE_URL together with NUXT_PANEL_ORIGIN: one names every organization, the other a single panel', () => {
    expect(() => assertOnePanelAddress({ panelBaseUrl: 'https://desk.example.com', panelOrigin: 'https://desk.example.com' })).toThrow(
      /^Invalid configuration: NUXT_PANEL_BASE_URL and NUXT_PANEL_ORIGIN cannot both be set$/,
    );
  });

  it.each([
    [{ panelBaseUrl: 'https://desk.example.com', panelOrigin: '' }],
    [{ panelBaseUrl: '', panelOrigin: 'https://desk.example.com' }],
    [{ panelBaseUrl: '', panelOrigin: '' }],
    [{ panelBaseUrl: undefined, panelOrigin: undefined }],
  ])('accepts %j', (config) => {
    expect(() => assertOnePanelAddress(config)).not.toThrow();
  });

  it('refuses PUBLIC_URL together with NUXT_PANEL_BASE_URL: the one address of a self-hosted installation is not a hosted base domain (ADR-0052)', () => {
    expect(() => assertOnePanelAddress({ panelBaseUrl: 'https://desk.example.com', panelOrigin: '', publicUrl: 'https://desk.example.com' })).toThrow(
      /^Invalid configuration: PUBLIC_URL and NUXT_PANEL_BASE_URL cannot both be set$/,
    );
  });

  it('accepts PUBLIC_URL alone or next to NUXT_PANEL_ORIGIN (the origin wins), and validates it', () => {
    expect(() => assertOnePanelAddress({ panelBaseUrl: '', panelOrigin: '', publicUrl: 'https://desk.example.com' })).not.toThrow();
    expect(() => assertOnePanelAddress({ panelBaseUrl: '', panelOrigin: 'https://panel.example.com', publicUrl: 'https://desk.example.com' })).not.toThrow();
    expect(() => assertOnePanelAddress({ panelBaseUrl: '', panelOrigin: '', publicUrl: 'http://desk.example.com' })).toThrow(/PUBLIC_URL/);
  });

  it('validates each value it is given', () => {
    expect(() => assertOnePanelAddress({ panelBaseUrl: 'http://desk.example.com', panelOrigin: '' })).toThrow(/NUXT_PANEL_BASE_URL/);
  });
});

describe('parsePanelHost (S9: the organization comes from the Host header only)', () => {
  const base = new URL('https://desk.example.com');
  const local = new URL('http://localhost:3001');

  it.each([
    ['desk.example.com', base],
    ['DESK.example.com', base],
    ['desk.example.com:443', base],
    ['localhost:3001', local],
  ])('%s is the base domain', (host, at) => {
    expect(parsePanelHost(host, at)).toEqual({ kind: 'BASE' });
  });

  it.each([
    ['acme.desk.example.com', base, 'acme'],
    ['Acme.Desk.Example.com', base, 'acme'],
    ['a-1.desk.example.com:443', base, 'a-1'],
    ['acme.localhost:3001', local, 'acme'],
  ])('%s is the organization %s', (host, at, slug) => {
    expect(parsePanelHost(host, at)).toEqual({ kind: 'ORGANIZATION', slug });
  });

  it.each([
    ['no Host at all', undefined],
    ['an empty Host', ''],
    ['another domain', 'acme.example.org'],
    ['a domain that only ends like the base', 'acmedesk.example.com'],
    ['two labels under the base', 'a.b.desk.example.com'],
    ['another port', 'acme.desk.example.com:8443'],
    ['a label that is not a DNS label', '-acme.desk.example.com'],
    ['a label of 64 characters', `${'x'.repeat(64)}.desk.example.com`],
    ['an IDNA label', 'xn--acm-xxx.desk.example.com'],
    ['an underscore', 'ac_me.desk.example.com'],
    ['a trailing dot', 'acme.desk.example.com.'],
    ['an address', '10.0.0.1'],
    ['credentials', 'user@acme.desk.example.com'],
  ])('%s is foreign', (_, host) => {
    expect(parsePanelHost(host, base)).toEqual({ kind: 'FOREIGN' });
  });

  it('rebuilds the origin of an organization from the configuration and the slug, never from the request', () => {
    expect(organizationOrigin(base, 'acme')).toBe('https://acme.desk.example.com');
    expect(organizationOrigin(new URL('https://desk.example.com:8443'), 'acme')).toBe('https://acme.desk.example.com:8443');
    expect(organizationOrigin(local, 'acme')).toBe('http://acme.localhost:3001');
    expect(organizationOrigin(base, 'Acme')).toBe('https://acme.desk.example.com'); // a host is case-insensitive: the rebuilt origin is always the lower-case one
  });
});
