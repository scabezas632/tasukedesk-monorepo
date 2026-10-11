import { describe, expect, it } from 'vitest';
import { parseAgentProviders } from '../agent-providers';

const entry = { name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' };

describe('parseAgentProviders', () => {
  it('reads the configured providers', () => {
    expect(parseAgentProviders(JSON.stringify([entry]))).toEqual([entry]);
  });

  it('accepts the list already parsed: Nitro turns a JSON value of NUXT_AGENT_PROVIDERS into data before the BFF sees it', () => {
    expect(parseAgentProviders([entry])).toEqual([entry]);
    expect(() => parseAgentProviders({ not: 'a list' })).toThrow(/^Invalid configuration: NUXT_AGENT_PROVIDERS$/);
  });

  it.each([[''], ['  '], ['[]']])('is empty for %j', (raw) => {
    expect(parseAgentProviders(raw)).toEqual([]);
  });

  it.each([
    ['JSON that is broken', '{'],
    ['something that is not a list', '{}'],
    ['a name that is not a slug', JSON.stringify([{ ...entry, name: 'Dev IdP' }])],
    ['a missing label', JSON.stringify([{ name: 'a-b', ssoUrl: entry.ssoUrl }])],
    ['an ssoUrl that is not a URL', JSON.stringify([{ ...entry, ssoUrl: 'nope' }])],
    ['an ssoUrl over plain http outside this machine', JSON.stringify([{ ...entry, ssoUrl: 'http://idp.example.com/sso' }])],
    ['an ssoUrl with a javascript scheme', JSON.stringify([{ ...entry, ssoUrl: 'javascript:alert(1)' }])],
    ['an ssoUrl with credentials', JSON.stringify([{ ...entry, ssoUrl: 'https://user:pw@idp.example.com/sso' }])],
    ['a repeated name', JSON.stringify([entry, entry])],
    ['an unknown member', JSON.stringify([{ ...entry, extra: 1 }])],
  ])('refuses %s, naming only the variable', (_label, raw) => {
    expect(() => parseAgentProviders(raw)).toThrow(/^Invalid configuration: NUXT_AGENT_PROVIDERS$/);
  });

  it.each([['OIDC'], ['GOOGLE_WORKSPACE'], ['GOOGLE']])('reads a %s entry, which signs in through the API and has no ssoUrl', (kind) => {
    const oidc = { name: 'dev-oidc', label: 'Dev OIDC', kind };
    expect(parseAgentProviders(JSON.stringify([entry, oidc]))).toEqual([entry, oidc]);
  });

  it('reads a bridge entry that names its kind', () => {
    expect(parseAgentProviders([{ ...entry, kind: 'BRIDGE' }])).toEqual([{ ...entry, kind: 'BRIDGE' }]);
  });

  it.each([
    ['a code-flow entry with an ssoUrl (only the API knows where its provider lives)', [{ name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC', ssoUrl: entry.ssoUrl }]],
    ['a bridge entry without an ssoUrl', [{ name: 'dev-idp', label: 'Development', kind: 'BRIDGE' }]],
    ['a kind the panel does not know', [{ name: 'saml', label: 'SAML', kind: 'SAML' }]],
    ['a name repeated across kinds', [entry, { name: entry.name, label: 'Dev OIDC', kind: 'OIDC' }]],
  ])('refuses %s', (_label, raw) => {
    expect(() => parseAgentProviders(raw)).toThrow(/^Invalid configuration: NUXT_AGENT_PROVIDERS$/);
  });

  it('accepts https anywhere and plain http on this machine', () => {
    expect(parseAgentProviders(JSON.stringify([{ ...entry, name: 'prod', ssoUrl: 'https://app.example.com/tasuke/sso' }, { ...entry, name: 'local', ssoUrl: 'http://localhost:4010/tasuke/sso' }]))).toHaveLength(2);
  });
});
