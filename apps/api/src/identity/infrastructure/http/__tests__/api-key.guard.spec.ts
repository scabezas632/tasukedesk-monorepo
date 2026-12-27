import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryApiKeyRepository } from '../../../../../test/in-memory/in-memory-api-key.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, inTenant, testTenants } from '../../../../../test/support/tenant.js';
import type { TenantDirectoryReader } from '../../../../shared/infrastructure/directory/global-directory.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import type { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import { TenantResolver } from '../../../../shared/infrastructure/tenancy/tenant-resolver.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { AuthenticateApiKey } from '../../../application/authenticate-api-key.js';
import { ApiKey } from '../../../domain/api-key.js';
import { AuthenticationFailedError } from '../../../domain/identity.errors.js';
import { CryptoApiKeySecrets } from '../../crypto-api-key-secrets.js';
import { ApiKeyGuard } from '../api-key.guard.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/**
 * ADR-0030 §3: a service request belongs to the tenant of its key, which the global directory knows by the hash of the key's secret. The guard asks it
 * BEFORE the key is looked up in its tenant, and an unknown key is the same 401 as any other.
 */
describe('ApiKeyGuard and the tenant of a key (ADR-0030 §3)', () => {
  const secrets = new CryptoApiKeySecrets();
  const generated = secrets.generate();
  let directoryAsked: string[];
  let stored: InMemoryApiKeyRepository;
  let tenants: TenantContext;

  /** `known`: the directory holds the key, in an ACTIVE tenant (`true`) or a SUSPENDED one. */
  const guardOver = (known: boolean | 'SUSPENDED'): ApiKeyGuard => {
    const directory: TenantDirectoryReader = {
      tenantOfProduct: () => Promise.resolve(None),
      tenantOfGroup: () => Promise.resolve(None),
      tenantOfApiKey: (hash) => (directoryAsked.push(hash), Promise.resolve(known === false ? None : Some(OTHER_TENANT_ID))),
      tenantOfPersonalAccessToken: () => Promise.resolve(None),
      tenantOfMonitoringKey: () => Promise.resolve(None),
      statusOfTenant: () => Promise.resolve(Some(known === 'SUSPENDED' ? ('SUSPENDED' as const) : ('ACTIVE' as const))),
      tenantOfSessionToken: () => Promise.resolve(None),
    tenantOfSlug: () => Promise.resolve(None),
    };
    return new ApiKeyGuard(new AuthenticateApiKey(stored, secrets, new FakeClock(), () => undefined), new Reflector(), new TenantResolver(tenants, directory), secrets);
  };
  const run = async (guard: ApiKeyGuard, headers: Record<string, string>) => {
    const request: { headers: Record<string, string>; tasukeService?: unknown } = { headers };
    const outcome = await tenants.open(() =>
      guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }), getHandler: () => function handler() {}, getClass: () => class Controller {} } as unknown as ExecutionContext).then(
        () => ({ actor: request.tasukeService, tenant: tenants.current() }),
        (error: unknown) => error,
      ),
    );
    return outcome;
  };

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    directoryAsked = [];
    tenants = testTenants; // the context the in-memory store reads too
    stored = new InMemoryApiKeyRepository();
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } });
    const key = expectOk(ApiKey.issue({ productId: PRODUCT, label: 'Backend', scopes: ['tickets:create'], prefix: generated.prefix, secretHash: generated.secretHash, createdBy: PRODUCT }, ctx));
    await inTenant(OTHER_TENANT_ID, () => stored.save(key));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves the tenant of the key through the directory, by the hash of its secret, stamps it and puts it on the SERVICE actor', async () => {
    const outcome = await run(guardOver(true), { 'x-api-key': generated.plaintext });
    expect(outcome).toMatchObject({ actor: { type: 'SERVICE', tenantId: OTHER_TENANT_ID, productId: PRODUCT }, tenant: OTHER_TENANT_ID });
    expect(directoryAsked).toEqual([generated.secretHash]);
  });

  it('answers the generic 401 for a key the directory does not know, without looking it up in any tenant', async () => {
    stored.findByPrefix = () => Promise.reject(new Error('the store must not be asked'));
    const failure = await run(guardOver(false), { 'x-api-key': generated.plaintext });
    expect(failure).toBeInstanceOf(DomainProblemException);
    expect((failure as DomainProblemException).domainError).toEqual(new AuthenticationFailedError('UNKNOWN_KEY'));
  });

  it('answers the same generic 401 for a key of a suspended tenant, without looking it up in it (F17, Q4)', async () => {
    stored.findByPrefix = () => Promise.reject(new Error('the store must not be asked'));
    const failure = await run(guardOver('SUSPENDED'), { 'x-api-key': generated.plaintext });
    expect(failure).toBeInstanceOf(DomainProblemException);
    expect((failure as DomainProblemException).domainError).toEqual(new AuthenticationFailedError('UNKNOWN_KEY'));
  });

  it('asks the directory nothing for a value that is not shaped like a key', async () => {
    const failure = await run(guardOver(true), { 'x-api-key': 'not-a-key' });
    expect((failure as DomainProblemException).domainError).toEqual(new AuthenticationFailedError('MALFORMED_TOKEN'));
    expect(directoryAsked).toEqual([]);
  });
});
