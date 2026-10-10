import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { EnvironmentSyncOutcome, SyncEnvironmentIdentityProvidersCommand, SyncEnvironmentIdentityProvidersError } from '../../application/sync-environment-identity-providers.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../domain/identity-provider.errors.js';
import { EnvironmentIdentityProvidersSeeder } from '../environment-identity-providers.seeder.js';

const tenants = new TenantContext();
const PROVIDERS = [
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
  });
  const seeder = (sync: FakeSync, providers = PROVIDERS) =>
    new EnvironmentIdentityProvidersSeeder(providers, sync, tenants, TEST_TENANT_ID, { seed: () => Promise.resolve(void trace.push('default tenant')) });

  it('seeds the default tenant first, then brings the providers of the environment in step inside it, with the defaults of a bridge applied', async () => {
    const sync = new FakeSync(Ok({ created: 2, updated: 0, disabled: 1 }));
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

  it('runs with an empty list too: the providers the environment no longer names are disabled', async () => {
    const sync = new FakeSync(Ok({ created: 0, updated: 0, disabled: 1 }));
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
});
