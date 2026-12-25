import { describe, expect, it } from 'vitest';
import type { ProviderDiscovery } from '../../identity/application/ports/provider-discovery.js';
import { IdentityProviderDiscoveryFailedError } from '../../identity/domain/identity-provider.errors.js';
import type { DiscoveryFailureReason } from '../../identity/domain/identity-provider.errors.js';
import type { AgentIdentityProviderConfig } from '../../identity/infrastructure/config/agent-auth.config.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import { AttachmentStoreProbeError } from '../../ticketing/infrastructure/attachments/attachment-store.probe.js';
import { checkAttachmentStore } from '../checks/attachment-store.check.js';
import { checkPublicUrl } from '../checks/public-url.check.js';
import { checkSignInProviders } from '../checks/sign-in-providers.check.js';
import type { PublicUrlProbe } from '../doctor-ports.js';

const NOW = new Date('2026-10-12T10:00:00.000Z');

describe('the attachment store check', () => {
  it('passes when the store writes, reads and deletes its probe', async () => {
    const findings = await checkAttachmentStore({ probe: () => Promise.resolve() }, { store: 'gridfs', clock: new FakeClock(NOW), timeoutMs: 1000 });

    expect(findings).toEqual([{ check: 'attachments', status: 'ok', code: 'ATTACHMENT_STORE_READY', facts: { store: 'gridfs' } }]);
  });

  it('names the permission the role lacks', async () => {
    const denied = new AttachmentStoreProbeError('S3_PUT_OBJECT_DENIED', 'The attachment store cannot write to s3://bucket/attachments/*: grant s3:PutObject', { permission: 's3:PutObject' });

    const findings = await checkAttachmentStore({ probe: () => Promise.reject(denied) }, { store: 's3 (bucket, us-east-1)', clock: new FakeClock(NOW), timeoutMs: 1000 });

    expect(findings).toEqual([
      {
        check: 'attachments',
        status: 'fail',
        code: 'ATTACHMENT_STORE_FAILED',
        facts: { store: 's3 (bucket, us-east-1)', probeCode: 'S3_PUT_OBJECT_DENIED', detail: denied.message, permission: 's3:PutObject' },
      },
    ]);
  });

  it('names the previous store too during a change of store (ADR-0072 §4)', async () => {
    const findings = await checkAttachmentStore({ probe: () => Promise.resolve() }, { store: 's3 (bucket, us-east-1)', previousStore: 'gridfs', clock: new FakeClock(NOW), timeoutMs: 1000 });

    expect(findings).toEqual([{ check: 'attachments', status: 'ok', code: 'ATTACHMENT_STORE_READY', facts: { store: 's3 (bucket, us-east-1)', previousStore: 'gridfs' } }]);
  });

  it('fails a store that never answers within the probe timeout', async () => {
    const findings = await checkAttachmentStore({ probe: () => new Promise<void>(() => undefined) }, { store: 'gridfs', clock: new FakeClock(NOW), timeoutMs: 10 });

    expect(findings[0]).toMatchObject({ status: 'fail', code: 'ATTACHMENT_STORE_FAILED', facts: { probeCode: 'ATTACHMENT_STORE_TIMEOUT' } });
  });
});

const google: AgentIdentityProviderConfig = {
  kind: 'GOOGLE_WORKSPACE',
  name: 'google',
  displayName: 'Google Workspace',
  issuer: 'https://accounts.google.com',
  clientId: 'example.apps.googleusercontent.com',
  clientSecret: 'google-client-secret-value',
  clientAuthMethod: 'client_secret_basic',
  redirectUris: ['https://desk.example.com/auth/oidc/callback'],
  allowedDomains: ['example.com'],
  jit: { enabled: false, allowedDomains: [] },
};
const bridge: AgentIdentityProviderConfig = { name: 'products', issuer: 'https://products.example.com', jwksUri: 'https://products.example.com/jwks', audience: 'tasuke-agent' };

function discovery(failure?: DiscoveryFailureReason): ProviderDiscovery & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    discover(issuer, method, rule) {
      asked.push(`${issuer} ${method} ${rule ?? ''}`);
      return Promise.resolve(failure === undefined ? Ok({ authorizationEndpoint: 'https://a', tokenEndpoint: 'https://t', jwksUri: 'https://j' }) : Err(new IdentityProviderDiscoveryFailedError(failure)));
    },
  };
}

describe('the sign-in providers check', () => {
  it('reads the discovery document of each OIDC provider as the installation does, and prints its redirect URIs', async () => {
    const reader = discovery();

    const findings = await checkSignInProviders([google, bridge], reader);

    expect(reader.asked).toEqual(['https://accounts.google.com client_secret_basic INSTALLATION']);
    expect(findings).toEqual([
      {
        check: 'sign-in',
        status: 'ok',
        code: 'PROVIDER_DISCOVERED',
        facts: { provider: 'google', kind: 'GOOGLE_WORKSPACE', issuer: 'https://accounts.google.com', redirectUris: ['https://desk.example.com/auth/oidc/callback'] },
      },
      { check: 'sign-in', status: 'ok', code: 'PROVIDER_BRIDGE', facts: { provider: 'products', issuer: 'https://products.example.com' } },
    ]);
    expect(JSON.stringify(findings)).not.toContain('google-client-secret-value');
  });

  it('fails a provider whose document cannot be used, saying why', async () => {
    const findings = await checkSignInProviders([google], discovery('UNREACHABLE'));

    expect(findings).toEqual([
      {
        check: 'sign-in',
        status: 'fail',
        code: 'PROVIDER_DISCOVERY_FAILED',
        facts: { provider: 'google', issuer: 'https://accounts.google.com', reason: 'UNREACHABLE', redirectUris: ['https://desk.example.com/auth/oidc/callback'] },
      },
    ]);
  });

  it('warns that nobody can sign in without a provider', async () => {
    expect(await checkSignInProviders([], discovery())).toEqual([{ check: 'sign-in', status: 'warn', code: 'NO_SIGN_IN_PROVIDER' }]);
  });
});

class FakePublicUrlProbe implements PublicUrlProbe {
  resolveError: Error | undefined;
  handshakeError: Error | undefined;
  validTo = new Date('2027-01-01T00:00:00.000Z');
  readonly calls: string[] = [];
  resolve(host: string): Promise<string[]> {
    this.calls.push(`resolve ${host}`);
    return this.resolveError === undefined ? Promise.resolve(['203.0.113.10']) : Promise.reject(this.resolveError);
  }
  handshake(host: string, port: number): Promise<{ readonly validTo: Date }> {
    this.calls.push(`handshake ${host}:${String(port)}`);
    return this.handshakeError === undefined ? Promise.resolve({ validTo: this.validTo }) : Promise.reject(this.handshakeError);
  }
}

const coded = (code: string): Error => Object.assign(new Error(`failed: ${code}`), { code });

describe('the public address check', () => {
  it('resolves the host and checks that its certificate is valid for it', async () => {
    const probe = new FakePublicUrlProbe();

    const findings = await checkPublicUrl('https://desk.example.com', probe, new FakeClock(NOW));

    expect(probe.calls).toEqual(['resolve desk.example.com', 'handshake desk.example.com:443']);
    expect(findings).toEqual([{ check: 'public-url', status: 'ok', code: 'PUBLIC_URL_READY', facts: { publicUrl: 'https://desk.example.com', host: 'desk.example.com', expiresAt: '2027-01-01' } }]);
  });

  it('uses the port of the address', async () => {
    const probe = new FakePublicUrlProbe();

    await checkPublicUrl('https://desk.example.com:8443', probe, new FakeClock(NOW));

    expect(probe.calls).toContain('handshake desk.example.com:8443');
  });

  it.each<[string, string | null | undefined, string]>([
    ['a port-forward address', 'http://localhost:3001', 'PUBLIC_URL_LOCAL'],
    ['no PUBLIC_URL (two names)', null, 'PUBLIC_URL_UNSET'],
    ['an invalid PUBLIC_URL', undefined, 'SKIPPED_INVALID_CONFIGURATION'],
  ])('skips %s', async (_, publicUrl, code) => {
    const probe = new FakePublicUrlProbe();

    expect(await checkPublicUrl(publicUrl, probe, new FakeClock(NOW))).toEqual([{ check: 'public-url', status: 'skip', code, ...(publicUrl ? { facts: { publicUrl } } : {}) }]);
    expect(probe.calls).toEqual([]);
  });

  it('fails a name with no DNS record', async () => {
    const probe = new FakePublicUrlProbe();
    probe.resolveError = coded('ENOTFOUND');

    expect(await checkPublicUrl('https://desk.example.com', probe, new FakeClock(NOW))).toEqual([
      { check: 'public-url', status: 'fail', code: 'PUBLIC_URL_DNS_UNRESOLVED', facts: { host: 'desk.example.com', error: 'Error ENOTFOUND' } },
    ]);
  });

  it.each([
    ['a certificate for another name', 'ERR_TLS_CERT_ALTNAME_INVALID'],
    ['an expired certificate', 'CERT_HAS_EXPIRED'],
    ['a self-signed certificate', 'DEPTH_ZERO_SELF_SIGNED_CERT'],
  ])('fails %s', async (_, code) => {
    const probe = new FakePublicUrlProbe();
    probe.handshakeError = coded(code);

    expect(await checkPublicUrl('https://desk.example.com', probe, new FakeClock(NOW))).toEqual([
      { check: 'public-url', status: 'fail', code: 'PUBLIC_URL_CERT_INVALID', facts: { host: 'desk.example.com', error: code } },
    ]);
  });

  it('only warns when the address cannot be reached from inside (a network that does not loop back)', async () => {
    const probe = new FakePublicUrlProbe();
    probe.handshakeError = coded('ECONNREFUSED');

    expect(await checkPublicUrl('https://desk.example.com', probe, new FakeClock(NOW))).toEqual([
      { check: 'public-url', status: 'warn', code: 'PUBLIC_URL_UNREACHABLE', facts: { host: 'desk.example.com', port: 443, error: 'ECONNREFUSED' } },
    ]);
  });

  it('checks the address for the customers the same way, under its own name (ADR-0170 §8)', async () => {
    const [probe, clock] = [new FakePublicUrlProbe(), new FakeClock(NOW)];
    const found = async (address: string | null | undefined) => await checkPublicUrl(address, probe, clock, 'customer-public-url');
    const facts = { publicUrl: 'https://academia.example.com', host: 'academia.example.com', expiresAt: '2027-01-01' };

    expect(await found('https://academia.example.com')).toEqual([{ check: 'customer-public-url', status: 'ok', code: 'PUBLIC_URL_READY', facts }]);
    probe.handshakeError = coded('ERR_TLS_CERT_ALTNAME_INVALID');
    expect(await found('https://academia.example.com')).toMatchObject([{ check: 'customer-public-url', status: 'fail', code: 'PUBLIC_URL_CERT_INVALID' }]);
    expect(await found(null)).toEqual([{ check: 'customer-public-url', status: 'skip', code: 'CUSTOMER_PUBLIC_URL_UNSET' }]);
    expect(await found(undefined)).toEqual([{ check: 'customer-public-url', status: 'skip', code: 'SKIPPED_INVALID_CONFIGURATION' }]);
  });

  it('warns about a certificate that expires within 14 days', async () => {
    const probe = new FakePublicUrlProbe();
    probe.validTo = new Date('2026-10-20T00:00:00.000Z');

    expect(await checkPublicUrl('https://desk.example.com', probe, new FakeClock(NOW))).toEqual([
      { check: 'public-url', status: 'warn', code: 'PUBLIC_URL_CERT_EXPIRING', facts: { host: 'desk.example.com', expiresAt: '2026-10-20' } },
    ]);
  });
});
