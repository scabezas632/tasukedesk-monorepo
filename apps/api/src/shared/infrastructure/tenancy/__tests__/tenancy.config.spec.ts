import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { panelOriginOf, parseTenancyEnv, redirectOriginRuleOf, TenancyMode } from '../tenancy.config.js';
import type { TenancyConfig } from '../tenancy.config.js';

describe('TENANCY_MODE (ADR-0030)', () => {
  it.each([
    ['unset', {}],
    ['empty', { TENANCY_MODE: '' }],
    ['single', { TENANCY_MODE: 'single' }],
    ['single with spaces', { TENANCY_MODE: ' single ' }],
  ])('is single mode when %s: today’s self-hosted installation keeps working with its env', (_, env) => {
    expect(parseTenancyEnv(env)).toEqual({ mode: TenancyMode.SINGLE, reservedSlugs: [], defaultTenantName: 'Default organization' });
  });

  it.each([
    ['hosted', { TENANCY_MODE: 'hosted', PANEL_BASE_URL: 'https://desk.example.com' }],
    ['hosted with spaces', { TENANCY_MODE: ' hosted ', PANEL_BASE_URL: 'https://desk.example.com' }],
  ])('is hosted mode when %s: the organizations are named by the panel\u2019s subdomain (S9)', (_, env) => {
    expect(parseTenancyEnv(env).mode).toBe(TenancyMode.HOSTED);
  });

  it.each(['multi', 'SINGLE', 'HOSTED'])('refuses %s, naming the variable and never the value', (value) => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANCY_MODE: value });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual(['TENANCY_MODE']);
    expect((error as Error).message).not.toContain(value);
  });
});

describe('TENANT_RESERVED_SLUGS (decision 2026-10-09: the installation extends the reserved subdomains without a code change)', () => {
  it.each([
    ['unset', {}, []],
    ['empty', { TENANT_RESERVED_SLUGS: '' }, []],
    ['one label', { TENANT_RESERVED_SLUGS: 'acme' }, ['acme']],
    ['a list with spaces and a repeated label', { TENANT_RESERVED_SLUGS: ' acme , globex-2,acme ' }, ['acme', 'globex-2']],
  ])('reads %s', (_, env, expected) => {
    expect(parseTenancyEnv(env).reservedSlugs).toEqual(expected);
  });

  it.each([
    ['an upper-case label', 'acme,Globex', 'entry 2'],
    ['a dotted name', 'acme.corp', 'entry 1'],
    ['an empty entry', 'acme,,globex', 'entry 2'],
    ['a leading hyphen', '-acme', 'entry 1'],
    ['a label of 64 characters', 'x'.repeat(64), 'entry 1'],
  ])('fails the boot on %s, naming the variable and the position, never the value', (_, value, where) => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANT_RESERVED_SLUGS: value });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual(['TENANT_RESERVED_SLUGS']);
    expect((error as Error).message).toContain(where);
    expect((error as Error).message).not.toMatch(/acme|Globex|xxxx/);
  });
});

describe('TENANT_DEFAULT_NAME (decision 2026-10-10: the name of the default tenant of single mode)', () => {
  it.each([
    ['unset', {}, 'Default organization'],
    ['empty', { TENANT_DEFAULT_NAME: '' }, 'Default organization'],
    ['a name, trimmed', { TENANT_DEFAULT_NAME: '  Acme Desk  ' }, 'Acme Desk'],
    ['100 characters', { TENANT_DEFAULT_NAME: 'x'.repeat(100) }, 'x'.repeat(100)],
  ])('reads %s', (_, env, expected) => {
    expect(parseTenancyEnv(env).defaultTenantName).toBe(expected);
  });

  it.each([['blank', '   '], ['more than 100 characters', 'y'.repeat(101)]])('fails the boot on a name that is %s, naming the variable, never the value', (_, value) => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANT_DEFAULT_NAME: value });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual(['TENANT_DEFAULT_NAME']);
    expect((error as Error).message).not.toMatch(/yyyy/);
  });
});

/**
 * S9: hosted mode has no default tenant, so what single mode seeds into it from the environment has nowhere to go. The boot fails, naming the variable only (an
 * entry can hold a URL of an internal host, the bootstrap admin's subject and e-mail are personal data).
 */
describe('hosted mode refuses the environment of the default tenant (S9)', () => {
  const refusal = (env: NodeJS.ProcessEnv): InvalidEnvironmentError => {
    let error: unknown;
    try {
      parseTenancyEnv({ TENANCY_MODE: 'hosted', PANEL_BASE_URL: 'https://desk.example.com', ...env });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    return error as InvalidEnvironmentError;
  };

  it('fails the boot when AGENT_IDENTITY_PROVIDERS is set, naming the variable and never the value', () => {
    const error = refusal({ AGENT_IDENTITY_PROVIDERS: '[{"name":"google","issuer":"https://idp.internal.example"}]' });
    expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    expect(error.message).not.toMatch(/google|internal/);
  });

  it.each(['BOOTSTRAP_ADMIN_PROVIDER', 'BOOTSTRAP_ADMIN_SUBJECT', 'BOOTSTRAP_ADMIN_NAME', 'BOOTSTRAP_ADMIN_EMAIL'])('fails the boot when %s is set, naming the variable and never the value', (variable) => {
    const error = refusal({ [variable]: 'ada@example.com' });
    expect(error.variables).toEqual([variable]);
    expect(error.message).not.toContain('ada');
  });

  it('names every variable of the default tenant that is set', () => {
    expect(refusal({ AGENT_IDENTITY_PROVIDERS: '[]', BOOTSTRAP_ADMIN_PROVIDER: 'google', BOOTSTRAP_ADMIN_SUBJECT: 's' }).variables).toEqual([
      'AGENT_IDENTITY_PROVIDERS',
      'BOOTSTRAP_ADMIN_PROVIDER',
      'BOOTSTRAP_ADMIN_SUBJECT',
    ]);
  });

  it.each([
    ['unset', {}],
    ['empty or blank', { AGENT_IDENTITY_PROVIDERS: '', BOOTSTRAP_ADMIN_PROVIDER: '  ', BOOTSTRAP_ADMIN_SUBJECT: '' }],
  ])('boots when they are %s', (_, env) => {
    expect(parseTenancyEnv({ TENANCY_MODE: 'hosted', PANEL_BASE_URL: 'https://desk.example.com', ...env }).mode).toBe(TenancyMode.HOSTED);
  });

  it('fails the boot when PUBLIC_URL is set (ADR-0052: the one public address of a self-hosted installation)', () => {
    expect(refusal({ PUBLIC_URL: 'https://desk.example.com' }).variables).toEqual(['PUBLIC_URL']);
  });

  it.each(['CUSTOMER_PUBLIC_URL', 'STATUS_PUBLIC_URLS', 'ACADEMY_PUBLIC_URLS'])('fails the boot when %s is set (ADR-0170 §8, ADR-0173 §8: there it waits for the domains of each organization)', (variable) => {
    expect(refusal({ [variable]: 'https://academia.example.com' }).variables).toEqual([variable]);
  });

  it('leaves single mode free to use them', () => {
    expect(parseTenancyEnv({ AGENT_IDENTITY_PROVIDERS: '[]', BOOTSTRAP_ADMIN_PROVIDER: 'google' }).mode).toBe(TenancyMode.SINGLE);
  });
});

/**
 * F82: where the hosted panel lives (`<slug>.<base host>`), so the API can tell an organization's own OIDC redirect URIs from any other. Required in hosted mode, checked
 * at boot like every URL setting (https, or plain http on this machine; an origin only), the error naming the variable only; single mode does not read it.
 */
describe('PANEL_BASE_URL (F82)', () => {
  const hosted = (value: string | undefined): NodeJS.ProcessEnv => ({ TENANCY_MODE: 'hosted', ...(value !== undefined && { PANEL_BASE_URL: value }) });
  const refusal = (env: NodeJS.ProcessEnv): InvalidEnvironmentError => {
    let error: unknown;
    try {
      parseTenancyEnv(env);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    return error as InvalidEnvironmentError;
  };

  it.each([
    ['an https origin', 'https://desk.example.com', 'https://desk.example.com'],
    ['an https origin with a trailing slash and spaces', ' https://Desk.Example.com/ ', 'https://desk.example.com'],
    ['an https origin with a port', 'https://desk.example.com:8443', 'https://desk.example.com:8443'],
    ['plain http on this machine', 'http://localhost:3001', 'http://localhost:3001'],
  ])('reads %s in hosted mode', (_, value, expected) => {
    expect(parseTenancyEnv(hosted(value)).panelBaseUrl).toBe(expected);
  });

  it.each([
    ['unset', undefined],
    ['blank', '  '],
    ['plain http on a public name', 'http://desk.example.com'],
    ['not a URL', 'desk.example.com'],
    ['a path', 'https://desk.example.com/panel'],
    ['a query', 'https://desk.example.com/?x=secret-canary'],
    ['credentials', 'https://user:secret-canary@desk.example.com'],
  ])('fails the boot in hosted mode when it is %s, naming the variable and never the value', (_, value) => {
    const error = refusal(hosted(value));
    expect(error.variables).toEqual(['PANEL_BASE_URL']);
    expect(error.message).not.toMatch(/secret-canary|desk\.example/);
  });

  it('is not read in single mode', () => {
    expect(parseTenancyEnv({ PANEL_BASE_URL: 'not a url' })).toEqual({ mode: TenancyMode.SINGLE, reservedSlugs: [], defaultTenantName: 'Default organization' });
  });
});

describe('the redirect origin of a hosted OIDC sign-in (F82, F84)', () => {
  const hosted = { mode: TenancyMode.HOSTED, reservedSlugs: [], defaultTenantName: 'Default organization', panelBaseUrl: 'https://desk.example.com' } as const;

  it('rebuilds the origin of the organization\'s panel in lower case, whatever the case of the slug', () => {
    expect(panelOriginOf('https://desk.example.com', 'acme')).toBe('https://acme.desk.example.com');
    expect(panelOriginOf('https://desk.example.com:8443', 'Acme')).toBe('https://acme.desk.example.com:8443');
  });

  it('requires the origin of the organization\'s panel in hosted mode', () => {
    expect(redirectOriginRuleOf(hosted, 'acme')).toEqual({ kind: 'ORIGIN', origin: 'https://acme.desk.example.com' });
  });

  it('puts no origin rule in single mode', () => {
    expect(redirectOriginRuleOf({ mode: TenancyMode.SINGLE, reservedSlugs: [], defaultTenantName: 'Default organization' }, undefined)).toEqual({ kind: 'ANY' });
  });

  it.each([
    ['no organization was named', hosted, undefined],
    ['the panel base is missing', { mode: TenancyMode.HOSTED, reservedSlugs: [], defaultTenantName: 'Default organization' }, 'acme'],
    ['the panel base is not a URL', { ...hosted, panelBaseUrl: 'not a url' }, 'acme'],
  ] as Array<[string, TenancyConfig, string | undefined]>)('fails closed in hosted mode when %s: no origin can be built, so nothing is allowed', (_, config, slug) => {
    expect(redirectOriginRuleOf(config, slug)).toEqual({ kind: 'UNAVAILABLE' });
  });
});
