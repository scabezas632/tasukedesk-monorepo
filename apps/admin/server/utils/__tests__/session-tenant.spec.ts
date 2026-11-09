import { describe, expect, it } from 'vitest';
import { panelCookieName, panelCookieSecure, sessionBelongsHere, sessionTenantOf } from '../session-tenant';
import type { PanelContext } from '../panel-context';

const base = new URL('https://desk.example.com');
const acme: PanelContext = { mode: 'HOSTED', base, host: 'ORGANIZATION', organization: { slug: 'acme', name: 'Acme Corp' }, origin: 'https://acme.desk.example.com' };

describe('sessionTenantOf (S9: the organization a panel session belongs to, from GET /v1/me)', () => {
  it('keeps the id and the slug of the agent’s organization, nothing else', () => {
    expect(sessionTenantOf({ kind: 'AGENT', tenant: { id: 't-1', slug: 'acme', name: 'Acme Corp' } })).toEqual({ id: 't-1', slug: 'acme' });
  });

  it.each([[{ kind: 'AGENT' }], [{ kind: 'AGENT', tenant: { id: 't-1' } }], [{ kind: 'AGENT', tenant: null }], [undefined]])('is none for %j', (me) => {
    expect(sessionTenantOf(me)).toBeUndefined();
  });
});

describe('sessionBelongsHere (S9: a session is bound to the organization of the subdomain it was opened on)', () => {
  it('is always true in single mode: the organization is stored, never compared', () => {
    expect(sessionBelongsHere({ mode: 'SINGLE' }, undefined)).toBe(true);
    expect(sessionBelongsHere({ mode: 'SINGLE' }, { id: 't-1', slug: 'anything' })).toBe(true);
  });

  it('is true on the subdomain of the session’s own organization', () => {
    expect(sessionBelongsHere(acme, { id: 't-1', slug: 'acme' })).toBe(true);
  });

  it.each([
    ['another organization', { id: 't-2', slug: 'globex' }],
    ['no organization at all', undefined],
  ])('is false for a session of %s', (_, tenant) => {
    expect(sessionBelongsHere(acme, tenant)).toBe(false);
  });

  it('is false where no organization is served', () => {
    expect(sessionBelongsHere({ mode: 'HOSTED', base, host: 'BASE' }, { id: 't-1', slug: 'acme' })).toBe(false);
  });
});

describe('panelCookieName (S9: __Host- cookies whenever they are Secure)', () => {
  it.each([
    ['an https base URL', { panelBaseUrl: 'https://desk.example.com', panelOrigin: '' }, '__Host-tasuke-login'],
    ['an https panel origin', { panelBaseUrl: '', panelOrigin: 'https://desk.example.com' }, '__Host-tasuke-login'],
    ['a local http base URL', { panelBaseUrl: 'http://localhost:3001', panelOrigin: '' }, 'tasuke-login'],
    ['a local http origin', { panelBaseUrl: '', panelOrigin: 'http://localhost:3001' }, 'tasuke-login'],
    ['nothing configured (the request decides: local development)', { panelBaseUrl: '', panelOrigin: '' }, 'tasuke-login'],
    ['an https PUBLIC_URL (ADR-0052)', { panelBaseUrl: '', panelOrigin: '', publicUrl: 'https://desk.example.com' }, '__Host-tasuke-login'],
    ['a local http PUBLIC_URL (port-forward)', { panelBaseUrl: '', panelOrigin: '', publicUrl: 'http://localhost:3001' }, 'tasuke-login'],
  ])('names the cookie for %s', (_, config, name) => {
    expect(panelCookieName('tasuke-login', config)).toBe(name);
  });
});

describe('panelCookieSecure (the panel’s cookies decide Secure as the session cookie does)', () => {
  it.each([
    ['an https panel, whatever the session setting', { panelBaseUrl: '', panelOrigin: 'https://desk.example.com', session: { cookie: { secure: false } } }, true],
    ['local http with a Secure session cookie (a production build)', { panelBaseUrl: '', panelOrigin: '', session: { cookie: { secure: true } } }, true],
    ['local http with a plain session cookie (development)', { panelBaseUrl: '', panelOrigin: 'http://localhost:3001', session: { cookie: { secure: false } } }, false],
    ['local http without a session cookie setting', { panelBaseUrl: '', panelOrigin: '' }, false],
  ])('is %s: %s', (_, config, secure) => {
    expect(panelCookieSecure(config)).toBe(secure);
  });
});
