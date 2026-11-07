import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { MAX_ACCOUNT_MANAGEMENT_URL_LENGTH } from '../../../domain/agent-identity-provider.js';
import { AgentSession } from '../../../domain/agent-session.js';
import { DEFAULT_MAX_TOKEN_AGE_SECONDS, parseAgentAuthEnv, providerSettings } from '../agent-auth.config.js';
import type { BridgeProviderConfig } from '../agent-auth.config.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const PROVIDER: BridgeProviderConfig = { name: 'google', issuer: 'https://accounts.example.test', jwksUri: 'https://accounts.example.test/jwks', audience: 'tasuke-agent' };
const pemOf = (type: 'ed25519' | 'rsa'): string =>
  (type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ed25519')).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const PEM = pemOf('ed25519');
const KEY = { AGENT_TOKEN_SIGNING_KEY: PEM.replaceAll('\n', '\\n'), AGENT_TOKEN_KEY_ID: 'tasuke-agent-2026-01' };
const providers = (...list: unknown[]): NodeJS.ProcessEnv => ({ AGENT_IDENTITY_PROVIDERS: JSON.stringify(list) });

function failure(env: NodeJS.ProcessEnv): InvalidEnvironmentError {
  try {
    parseAgentAuthEnv(env);
  } catch (error) {
    if (error instanceof InvalidEnvironmentError) return error;
    throw error;
  }
  throw new Error('expected parseAgentAuthEnv to throw');
}

describe('parseAgentAuthEnv', () => {
  it('is disabled (no providers, no key) when nothing, or only blanks, is set', () => {
    expect(parseAgentAuthEnv({})).toEqual({ providers: [] });
    expect(parseAgentAuthEnv({ AGENT_IDENTITY_PROVIDERS: ' ', AGENT_TOKEN_SIGNING_KEY: '', AGENT_TOKEN_KEY_ID: '' })).toEqual({ providers: [] });
    expect(parseAgentAuthEnv({ AGENT_IDENTITY_PROVIDERS: '[]' })).toEqual({ providers: [] });
  });

  it('reads providers and the signing key, turning escaped newlines of a one-line PEM into real ones', () => {
    expect(parseAgentAuthEnv({ ...providers(PROVIDER), ...KEY })).toEqual({ providers: [PROVIDER], tokenKey: { privateKeyPem: PEM, keyId: 'tasuke-agent-2026-01' } });
  });

  it('accepts only the key, without providers (the guard works, the exchange is disabled)', () => {
    expect(parseAgentAuthEnv(KEY).providers).toEqual([]);
    expect(parseAgentAuthEnv(KEY).tokenKey?.keyId).toBe('tasuke-agent-2026-01');
  });

  it('requires the key when providers are configured, and both key variables together', () => {
    expect(failure(providers(PROVIDER)).variables).toEqual(['AGENT_TOKEN_SIGNING_KEY', 'AGENT_TOKEN_KEY_ID']);
    expect(failure({ AGENT_TOKEN_SIGNING_KEY: KEY.AGENT_TOKEN_SIGNING_KEY }).variables).toEqual(['AGENT_TOKEN_KEY_ID']);
    expect(failure({ AGENT_TOKEN_KEY_ID: 'kid-1' }).variables).toEqual(['AGENT_TOKEN_SIGNING_KEY']);
  });

  it.each([
    ['invalid JSON', { AGENT_IDENTITY_PROVIDERS: '{not json' }],
    ['not an array', { AGENT_IDENTITY_PROVIDERS: JSON.stringify(PROVIDER) }],
    ['a customer audience', providers({ ...PROVIDER, audience: 'tasuke-contact' })],
    ['an unknown extra field', providers({ ...PROVIDER, secret: 'x' })],
    ['a bad name', providers({ ...PROVIDER, name: 'Not A Slug' })],
    ['an insecure issuer', providers({ ...PROVIDER, issuer: 'http://idp.example.test' })],
    ['an insecure JWKS URI', providers({ ...PROVIDER, jwksUri: 'http://idp.example.test/jwks' })],
    ['a duplicated name', providers(PROVIDER, { ...PROVIDER, issuer: 'https://other.example.test' })],
    ['a duplicated issuer', providers(PROVIDER, { ...PROVIDER, name: 'other' })],
  ])('fails the boot naming only the variable for %s, never a value', (_, env) => {
    const error = failure({ ...env, ...KEY });
    expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    expect(error.message).not.toMatch(/example\.test|tasuke-contact|Not A Slug|not json/);
  });

  describe('per provider token rules (A8): requireJti and maxTokenAgeSeconds', () => {
    it('defaults to a single-use token (jti required) that lives at most 60 seconds', () => {
      expect(DEFAULT_MAX_TOKEN_AGE_SECONDS).toBe(60);
      expect(providerSettings(PROVIDER)).toEqual({ requireJti: true, maxTokenAgeSeconds: 60 });
      const [parsed] = parseAgentAuthEnv({ ...providers(PROVIDER), ...KEY }).providers;
      expect(providerSettings(parsed as BridgeProviderConfig)).toEqual({ requireJti: true, maxTokenAgeSeconds: 60 });
    });

    it('lets a provider that issues ID tokens without a jti, valid for an hour, say so', () => {
      const oidc = { ...PROVIDER, requireJti: false, maxTokenAgeSeconds: 3600 };
      const [parsed] = parseAgentAuthEnv({ ...providers(oidc), ...KEY }).providers;
      expect(providerSettings(parsed as BridgeProviderConfig)).toEqual({ requireJti: false, maxTokenAgeSeconds: 3600 });
    });

    it('settles each setting on its own', () => {
      expect(providerSettings({ ...PROVIDER, requireJti: false })).toEqual({ requireJti: false, maxTokenAgeSeconds: 60 });
      expect(providerSettings({ ...PROVIDER, maxTokenAgeSeconds: 300 })).toEqual({ requireJti: true, maxTokenAgeSeconds: 300 });
    });

    it.each([
      ['a jti flag that is not a boolean', { requireJti: 'no' }],
      ['a max age of zero', { maxTokenAgeSeconds: 0 }],
      ['a negative max age', { maxTokenAgeSeconds: -5 }],
      ['a fractional max age', { maxTokenAgeSeconds: 1.5 }],
      ['a max age over a day', { maxTokenAgeSeconds: 86_401 }],
      ['a max age that is text', { maxTokenAgeSeconds: '60' }],
    ])('fails the boot naming only the variable for %s', (_, extra) => {
      const error = failure({ ...providers({ ...PROVIDER, ...extra }), ...KEY });
      expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    });
  });

  // F77: what the login page shows for a bridge of the environment, and where its button sends the browser. Optional: every stack written before reads the same.
  describe('the display name and the sso url of a bridge entry (F77)', () => {
    it('reads them when given, the name trimmed, under the URL rule of the installation', () => {
      const named = { ...PROVIDER, issuer: 'http://127.0.0.1:4010', jwksUri: 'http://127.0.0.1:4010/jwks', displayName: '  Desarrollo ', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' };
      expect(parseAgentAuthEnv({ ...providers(named), ...KEY }).providers).toEqual([{ ...named, displayName: 'Desarrollo' }]);
      expect(parseAgentAuthEnv({ ...providers({ ...PROVIDER, ssoUrl: 'https://sso.example.test/go' }), ...KEY }).providers).toEqual([{ ...PROVIDER, ssoUrl: 'https://sso.example.test/go' }]);
    });

    it.each([
      ['a blank display name', { displayName: '   ' }],
      ['a display name over 100 characters', { displayName: 'x'.repeat(101) }],
      ['a display name that is not text', { displayName: 7 }],
      ['an sso url over plain http on another host', { ssoUrl: 'http://sso.example.test/go' }],
      ['an sso url that is not a URL', { ssoUrl: 'sso.example.test' }],
    ])('fails the boot naming only the variable for %s', (_, extra) => {
      const error = failure({ ...providers({ ...PROVIDER, ...extra }), ...KEY });
      expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
      expect(error.message).not.toMatch(/example\.test/);
    });
  });

  it('allows http for a local provider only', () => {
    const local = { ...PROVIDER, issuer: 'http://localhost:9000', jwksUri: 'http://localhost:9000/jwks' };
    expect(parseAgentAuthEnv({ ...providers(local), ...KEY }).providers).toEqual([local]);
  });

  it('rejects a signing key that is not a PKCS8 PEM or a key id that is not a token, never echoing them', () => {
    const badKey = failure({ ...providers(PROVIDER), AGENT_TOKEN_SIGNING_KEY: 'super-secret-not-a-pem', AGENT_TOKEN_KEY_ID: 'kid-1' });
    expect(badKey.variables).toEqual(['AGENT_TOKEN_SIGNING_KEY']);
    expect(badKey.message).not.toContain('super-secret');
    expect(failure({ ...KEY, AGENT_TOKEN_KEY_ID: 'has spaces' }).variables).toEqual(['AGENT_TOKEN_KEY_ID']);
  });

  it('fails the boot when the signing key has the PEM shape but is not an Ed25519 private key, naming the variable only', () => {
    const shapeOnly = '-----BEGIN PRIVATE KEY-----\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n-----END PRIVATE KEY-----';
    for (const bad of [shapeOnly, pemOf('rsa')]) {
      const error = failure({ ...providers(PROVIDER), AGENT_TOKEN_SIGNING_KEY: bad.replaceAll('\n', '\\n'), AGENT_TOKEN_KEY_ID: 'kid-1' });
      expect(error.variables).toEqual(['AGENT_TOKEN_SIGNING_KEY']);
      expect(error.message).not.toContain(bad.split('\n')[1]);
    }
  });
});

// F18 of the review of the session code: a provider name enters the system through this configuration and ends up in an AgentSession, which refuses names of its own.
// The two must agree, or a configured provider could never open a session (or the session would accept what no configuration produces).
describe('provider names: the configuration and the agent session agree', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const configured = (name: string): boolean => {
    try {
      parseAgentAuthEnv({ ...providers({ ...PROVIDER, name }), ...KEY });
      return true;
    } catch {
      return false;
    }
  };
  const sessionAccepts = (name: string): boolean =>
    AgentSession.open(
      { agentId: '00000000-0000-7000-8000-00000000a001', provider: name, subject: 's', tokenHash: 'a'.repeat(64) },
      { maxSeconds: 36_000, idleSeconds: 7_200 },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ).isOk();

  it.each(['ab', 'a-b', 'a1', `a${'b'.repeat(31)}`, 'google', 'product-users', 'A', 'a', '1ab', 'a_b', 'a b', 'x'.repeat(33), '-ab', 'ab-', 'Google'])('treats %j the same way', (name) => {
    expect(sessionAccepts(name)).toBe(configured(name));
  });

  // F38: OIDC and Google Workspace entries (config-as-code). Their secret comes from the variable the entry names, never from the JSON itself.
  describe('OIDC and Google Workspace entries (F38)', () => {
    const OIDC_ENTRY = { kind: 'OIDC', name: 'dev-oidc', issuer: 'http://localhost:4010/oidc', clientId: 'tasuke-dev', clientSecretVariable: 'DEV_OIDC_CLIENT_SECRET', redirectUris: ['http://localhost:3001/auth/oidc/callback'] };
    const GOOGLE_ENTRY = { kind: 'GOOGLE_WORKSPACE', name: 'workspace', displayName: 'Google', clientId: '1.apps.googleusercontent.com', clientSecretVariable: 'GOOGLE_CLIENT_SECRET', clientAuthMethod: 'client_secret_post', redirectUris: ['https://desk.acme.example.com/auth/oidc/callback'], allowedDomains: ['acme.example.com'], jit: { enabled: true, allowedDomains: ['acme.example.com'] } };
    const SECRETS = { DEV_OIDC_CLIENT_SECRET: ' dev-secret ', GOOGLE_CLIENT_SECRET: 'google-secret' };

    it('reads them next to the bridges, with their defaults and the secret of the variable each one names', () => {
      expect(parseAgentAuthEnv({ ...providers(PROVIDER, OIDC_ENTRY, GOOGLE_ENTRY), ...SECRETS, ...KEY }).providers).toEqual([
        PROVIDER,
        { kind: 'OIDC', name: 'dev-oidc', displayName: 'dev-oidc', issuer: 'http://localhost:4010/oidc', clientId: 'tasuke-dev', clientSecret: 'dev-secret', clientAuthMethod: 'client_secret_basic', redirectUris: ['http://localhost:3001/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] } },
        { kind: 'GOOGLE_WORKSPACE', name: 'workspace', displayName: 'Google', issuer: 'https://accounts.google.com', clientId: '1.apps.googleusercontent.com', clientSecret: 'google-secret', clientAuthMethod: 'client_secret_post', redirectUris: ['https://desk.acme.example.com/auth/oidc/callback'], allowedDomains: ['acme.example.com'], jit: { enabled: true, allowedDomains: ['acme.example.com'] } },
      ]);
    });

    // ADR-0102 §4.3: where the agent manages the account at the provider, optional on any entry, https only (the browser opens it).
    it('reads the account management link of an entry, and refuses one that is not https', () => {
      const account = 'https://account.acme.example.com/security';
      const [bridge, oidc] = parseAgentAuthEnv({ ...providers({ ...PROVIDER, accountManagementUrl: account }, { ...OIDC_ENTRY, accountManagementUrl: account }), ...SECRETS, ...KEY }).providers;
      expect(bridge).toMatchObject({ accountManagementUrl: account });
      expect(oidc).toMatchObject({ accountManagementUrl: account });
      expect(failure({ ...providers({ ...PROVIDER, accountManagementUrl: 'http://account.acme.example.com' }), ...KEY }).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    });

    // The domain reads a blank link of the environment as none; the boot agrees instead of refusing what the domain accepts.
    it.each([['an empty', ''], ['a blank', '   ']])('reads %s account management link as none, like the domain', (_, account) => {
      const [bridge, oidc, google] = parseAgentAuthEnv({
        ...providers({ ...PROVIDER, accountManagementUrl: account }, { ...OIDC_ENTRY, accountManagementUrl: account }, { ...GOOGLE_ENTRY, accountManagementUrl: account }),
        ...SECRETS,
        ...KEY,
      }).providers;
      expect(bridge?.accountManagementUrl).toBeUndefined();
      expect(oidc?.accountManagementUrl).toBeUndefined();
      expect(google && 'accountManagementUrl' in google, 'a blank Google link is absent, so the domain gives Google its own').toBe(false);
    });

    // The domain's rule for the installation's link, applied at boot: a link with credentials would hand them to every agent's browser.
    it.each([
      ['credentials in the link', 'https://admin:s3cret@account.acme.example.com/security'],
      ['a user name in the link', 'https://admin@account.acme.example.com/security'],
      ['a link longer than the cap', `https://account.acme.example.com/${'a'.repeat(MAX_ACCOUNT_MANAGEMENT_URL_LENGTH)}`],
    ])('refuses an account management link with %s, like the domain', (_, account) => {
      expect(failure({ ...providers({ ...PROVIDER, accountManagementUrl: account }), ...KEY }).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
      expect(failure({ ...providers({ ...OIDC_ENTRY, accountManagementUrl: account }), ...SECRETS, ...KEY }).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    });

    it('fails naming the secret variable (never its value) when it is unset or blank', () => {
      expect(failure({ ...providers(OIDC_ENTRY), ...KEY }).variables).toEqual(['DEV_OIDC_CLIENT_SECRET']);
      expect(failure({ ...providers(OIDC_ENTRY), DEV_OIDC_CLIENT_SECRET: '  ', ...KEY }).variables).toEqual(['DEV_OIDC_CLIENT_SECRET']);
    });

    it('fails naming the secret variable (never its value) when it still holds the placeholder of a copied template', () => {
      const error = failure({ ...providers(OIDC_ENTRY), DEV_OIDC_CLIENT_SECRET: ' <shared dev OIDC client secret> ', ...KEY });
      expect(error.variables).toEqual(['DEV_OIDC_CLIENT_SECRET']);
      expect(error.message).not.toContain('shared dev');
    });

    it('fails naming the signing key (never its value) when it still holds the placeholder of a copied template', () => {
      const error = failure({ ...providers(OIDC_ENTRY), ...SECRETS, ...KEY, AGENT_TOKEN_SIGNING_KEY: '<generated PEM>' });
      expect(error.variables).toEqual(['AGENT_TOKEN_SIGNING_KEY']);
      expect(error.message).not.toContain('generated');
    });

    it.each([
      ['a secret written in the JSON', { ...OIDC_ENTRY, clientSecret: 'inline' }],
      ['private_key_jwt', { ...OIDC_ENTRY, clientAuthMethod: 'private_key_jwt' }],
      ['an issuer on plain http that is not this machine', { ...OIDC_ENTRY, issuer: 'http://idp.example.test' }],
      ['no redirect URI', { ...OIDC_ENTRY, redirectUris: [] }],
      ['a Google entry without a domain', { ...GOOGLE_ENTRY, allowedDomains: [] }],
      ['a Google entry naming an issuer', { ...GOOGLE_ENTRY, issuer: 'https://accounts.google.com' }],
      ['a bad variable name', { ...OIDC_ENTRY, clientSecretVariable: 'lower case' }],
      ['an unknown kind', { ...OIDC_ENTRY, kind: 'SAML' }],
      ['Google\'s issuer on an OIDC entry (F52: GOOGLE or GOOGLE_WORKSPACE)', { ...OIDC_ENTRY, issuer: 'https://accounts.google.com' }],
      ['a bridge field on an OIDC entry', { ...OIDC_ENTRY, jwksUri: 'http://localhost:4010/jwks' }],
    ])('refuses %s, naming the variable only', (_, entry) => {
      const error = failure({ ...providers(entry), ...SECRETS, ...KEY });
      expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
      expect(error.message).not.toMatch(/secret|localhost/);
    });

    it('refuses two entries with one issuer, whatever their kinds', () => {
      expect(failure({ ...providers({ ...PROVIDER, issuer: 'http://localhost:4010/oidc', jwksUri: 'http://localhost:4010/jwks' }, OIDC_ENTRY), ...SECRETS, ...KEY }).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    });

    // ADR-0052 §2: an entry of a self-hosted installation without its own return address uses the panel's, on PUBLIC_URL.
    it('gives an entry without redirectUris the panel callback on PUBLIC_URL, and keeps the ones an entry declares', () => {
      const withoutUris = Object.fromEntries(Object.entries(GOOGLE_ENTRY).filter(([key]) => key !== 'redirectUris'));
      const read = parseAgentAuthEnv({ ...providers(withoutUris, OIDC_ENTRY), ...SECRETS, ...KEY, PUBLIC_URL: 'https://desk.example.com/' }).providers;
      expect(read.map((provider) => ('redirectUris' in provider ? provider.redirectUris : []))).toEqual([['https://desk.example.com/auth/oidc/callback'], ['http://localhost:3001/auth/oidc/callback']]);
    });

    it('refuses an entry without redirectUris when PUBLIC_URL is not set, saying which entry and why', () => {
      const withoutUris = Object.fromEntries(Object.entries(OIDC_ENTRY).filter(([key]) => key !== 'redirectUris'));
      const error = failure({ ...providers(PROVIDER, withoutUris), ...SECRETS, ...KEY });
      expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
      expect(error.message).toBe('Invalid environment configuration: AGENT_IDENTITY_PROVIDERS (entry 2: redirectUris is required when PUBLIC_URL is not set)');
    });

    it('requires the signing key like any provider', () => {
      expect(failure({ ...providers(OIDC_ENTRY), ...SECRETS }).variables).toEqual(['AGENT_TOKEN_SIGNING_KEY', 'AGENT_TOKEN_KEY_ID']);
    });
  });

  // F52: personal Google accounts as config-as-code.
  it('reads a GOOGLE entry on Google\'s issuer with no domain restriction, and refuses one that names an issuer or domains', () => {
    const entry = { kind: 'GOOGLE', name: 'google', clientId: '1.apps.googleusercontent.com', clientSecretVariable: 'GOOGLE_SECRET', redirectUris: ['http://localhost:3001/auth/oidc/callback'] };
    expect(parseAgentAuthEnv({ ...providers(entry), GOOGLE_SECRET: 's', ...KEY }).providers).toEqual([expect.objectContaining({ kind: 'GOOGLE', issuer: 'https://accounts.google.com', allowedDomains: [] })]);
    expect(failure({ ...providers({ ...entry, issuer: 'https://accounts.google.com' }), GOOGLE_SECRET: 's', ...KEY }).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    expect(failure({ ...providers({ ...entry, allowedDomains: ['acme.example.com'] }), GOOGLE_SECRET: 's', ...KEY }).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
  });

  // F70, ADR-0047: JIT is not available on GOOGLE. The configuration refuses it as it is read, saying why and which entry, never a value of it.
  it('refuses JIT on a GOOGLE entry as the configuration is read, naming the variable, the entry and the reason', () => {
    const entry = { kind: 'GOOGLE', name: 'google', clientId: '1.apps.googleusercontent.com', clientSecretVariable: 'GOOGLE_SECRET', redirectUris: ['http://localhost:3001/auth/oidc/callback'] };
    const error = failure({ ...providers(PROVIDER, { ...entry, name: 'personal', jit: { enabled: true, allowedDomains: ['acme.example.com'] } }), GOOGLE_SECRET: 's', ...KEY });
    expect(error.variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    expect(error.message).toBe('Invalid environment configuration: AGENT_IDENTITY_PROVIDERS (entry 2: JIT is not available on GOOGLE; use GOOGLE_WORKSPACE or link identities by hand)');
    expect(parseAgentAuthEnv({ ...providers({ ...entry, jit: { enabled: false, allowedDomains: [] } }), GOOGLE_SECRET: 's', ...KEY }).providers).toHaveLength(1);
  });
});
