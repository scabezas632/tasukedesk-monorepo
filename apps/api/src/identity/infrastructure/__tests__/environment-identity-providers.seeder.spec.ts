import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersCommand, SyncEnvironmentIdentityProvidersError } from '../../application/sync-environment-identity-providers.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError, InvalidIdentityProviderDataError } from '../../domain/identity-provider.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { AgentIdentityProviderConfig } from '../config/agent-auth.config.js';
import { EnvironmentIdentityProvidersSeeder } from '../environment-identity-providers.seeder.js';

const tenants = new TenantContext();
const PROVIDERS: AgentIdentityProviderConfig[] = [
  { name: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', audience: 'tasuke-agent' as const },
  { name: 'google', issuer: 'https://accounts.google.com', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs', audience: 'tasuke-agent' as const, requireJti: false, maxTokenAgeSeconds: 3600 },
];

class FakeSync {
  readonly calls: Array<SyncEnvironmentIdentityProvidersCommand & { inTenant: string }> = [];
  constructor(private readonly result: Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>) {}
  execute(command: SyncEnvironmentIdentityProvidersCommand): Promise<Result<EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersError>> {
    this.calls.push({ ...command, inTenant: tenants.current() });
    return Promise.resolve(this.result);
  }
}

describe('EnvironmentIdentityProvidersSeeder (ADR-0046 §10)', () => {
  let lines: string[];
  let trace: string[];
  beforeEach(() => {
    lines = [];
    trace = [];
    const record = (message: unknown): void => void lines.push(String(message));
    vi.spyOn(Logger.prototype, 'log').mockImplementation(record);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(record);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(record);
  });
  const seeder = (sync: FakeSync, providers: readonly AgentIdentityProviderConfig[] = PROVIDERS) =>
    new EnvironmentIdentityProvidersSeeder(providers, sync, tenants, TEST_TENANT_ID, { seed: () => Promise.resolve(void trace.push('default tenant')) });

  it('does nothing without a default tenant (hosted mode, S9): no seeding, no sync', async () => {
    const sync = new FakeSync(Ok({ created: 0, updated: 0, disabled: 0, undiscovered: [] }));
    await new EnvironmentIdentityProvidersSeeder([], sync, tenants, undefined, { seed: () => Promise.resolve(void trace.push('default tenant')) }).onApplicationBootstrap();
    expect(trace).toEqual([]);
    expect(sync.calls).toEqual([]);
  });

  it('seeds the default tenant first, then brings the providers of the environment in step inside it, with the defaults of a bridge applied', async () => {
    const sync = new FakeSync(Ok({ created: 2, updated: 0, disabled: 1, undiscovered: [] }));
    await seeder(sync).onApplicationBootstrap();
    expect(trace).toEqual(['default tenant']);
    expect(sync.calls).toEqual([
      {
        tenantId: TEST_TENANT_ID,
        inTenant: TEST_TENANT_ID,
        entries: [
          { slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 },
          { slug: 'google', issuer: 'https://accounts.google.com', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs', requireJti: false, maxTokenAgeSeconds: 3600 },
        ],
      },
    ]);
    expect(lines).toEqual(['environment_identity_providers_synced created=2 updated=0 disabled=1']);
  });

  it('hands a bridge entry\'s display name and sso url over when the entry names them (F77)', async () => {
    const sync = new FakeSync(Ok({ created: 1, updated: 0, disabled: 0, undiscovered: [] }));
    const named = { name: 'dev-idp', displayName: 'Desarrollo', issuer: 'http://127.0.0.1:4010', jwksUri: 'http://127.0.0.1:4010/jwks', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso', audience: 'tasuke-agent' as const };
    await seeder(sync, [named]).onApplicationBootstrap();
    expect(sync.calls.map((call) => call.entries)).toEqual([[
      { slug: 'dev-idp', displayName: 'Desarrollo', issuer: 'http://127.0.0.1:4010', jwksUri: 'http://127.0.0.1:4010/jwks', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso', requireJti: true, maxTokenAgeSeconds: 60 },
    ]]);
  });

  it('runs with an empty list too:the providers the environment no longer names are disabled', async () => {
    const sync = new FakeSync(Ok({ created: 0, updated: 0, disabled: 1, undiscovered: [] }));
    await seeder(sync, []).onApplicationBootstrap();
    expect(sync.calls.map((call) => call.entries)).toEqual([[]]);
  });

  it.each([new IdentityProviderSlugTakenError('dev-idp'), new IdentityProviderIssuerTakenError()])('fails the boot naming the variable only when an entry clashes with a provider of the organization (%s)', async (error) => {
    const failure = await seeder(new FakeSync(Err(error))).onApplicationBootstrap().then(() => undefined, (thrown: unknown) => thrown);
    expect(failure).toBeInstanceOf(InvalidEnvironmentError);
    expect((failure as InvalidEnvironmentError).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
    expect(String((failure as Error).message)).not.toMatch(/dev-idp|localhost/);
    expect(lines).toEqual([`environment_identity_providers_failed code=${error.code}`]);
  });

  it('fails the boot with any other refusal', async () => {
    const error = new ConcurrencyError('AgentIdentityProvider', 'x');
    await expect(seeder(new FakeSync(Err(error))).onApplicationBootstrap()).rejects.toBe(error);
  });

  // F38: OIDC and Google Workspace entries.
  const OIDC: AgentIdentityProviderConfig = {
    kind: 'OIDC', name: 'dev-oidc', displayName: 'Dev OIDC', issuer: 'http://localhost:4010/oidc', clientId: 'tasuke-dev', clientSecret: 'CANARY-ENV-SECRET', clientAuthMethod: 'client_secret_basic',
    redirectUris: ['http://localhost:3001/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] },
  };

  it('hands an OIDC entry over with its secret, to be sealed by the use case, and logs an issuer it could not discover by slug and reason only', async () => {
    const sync = new FakeSync(Ok({ created: 1, updated: 0, disabled: 0, undiscovered: [{ slug: 'dev-oidc', reason: 'UNREACHABLE', kept: false, disabled: false }] }));
    await seeder(sync, [OIDC]).onApplicationBootstrap();
    expect(sync.calls[0]?.entries).toEqual([{ kind: 'OIDC', slug: 'dev-oidc', displayName: 'Dev OIDC', issuer: 'http://localhost:4010/oidc', clientId: 'tasuke-dev', clientSecret: 'CANARY-ENV-SECRET', clientAuthMethod: 'client_secret_basic', redirectUris: ['http://localhost:3001/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] } }]);
    expect(lines).toEqual(['environment_identity_provider_discovery_failed slug=dev-oidc reason=UNREACHABLE kept=false disabled=false', 'environment_identity_providers_synced created=1 updated=0 disabled=0']);
    expect(lines.join(' ')).not.toContain('CANARY');
  });

  // F55: a provider whose entry moved to an issuer that could not be discovered is disabled; the log says so, by slug and reason only.
  it('logs a provider disabled because its entry moved to an issuer it could not discover', async () => {
    await seeder(new FakeSync(Ok({ created: 0, updated: 0, disabled: 1, undiscovered: [{ slug: 'dev-oidc', reason: 'UNREACHABLE', kept: false, disabled: true }] })), [OIDC]).onApplicationBootstrap();
    expect(lines).toEqual(['environment_identity_provider_discovery_failed slug=dev-oidc reason=UNREACHABLE kept=false disabled=true', 'environment_identity_providers_synced created=0 updated=0 disabled=1']);
  });

  it('fails the boot naming the variables only when an OIDC entry is present without a master key', async () => {
    const failure = await seeder(new FakeSync(Err(new SecretSealingNotConfiguredError())), [OIDC]).onApplicationBootstrap().then(() => undefined, (thrown: unknown) => thrown);
    expect((failure as InvalidEnvironmentError).variables).toEqual(['AGENT_IDENTITY_PROVIDERS', 'SECRET_SEALING_KEYS', 'SECRET_SEALING_ACTIVE_KEY_ID']);
  });

  it('fails the boot naming the variable only for an entry the domain refuses', async () => {
    const failure = await seeder(new FakeSync(Err(new InvalidIdentityProviderDataError('redirectUris'))), [OIDC]).onApplicationBootstrap().then(() => undefined, (thrown: unknown) => thrown);
    expect((failure as InvalidEnvironmentError).variables).toEqual(['AGENT_IDENTITY_PROVIDERS']);
  });
});
