import { Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryMonitoringStore } from '../../../../../test/in-memory/in-memory-monitoring.store.js';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import type { TenantDirectoryReader } from '../../../../shared/infrastructure/directory/global-directory.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { TenantResolver } from '../../../../shared/infrastructure/tenancy/tenant-resolver.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { AuthenticateMonitoringKey } from '../../../application/authenticate-monitoring-key.js';
import { MonitoringConnection } from '../../../domain/monitoring-connection.js';
import { CryptoMonitoringKeySecrets } from '../../crypto-monitoring-key-secrets.js';
import { MonitoringKeyGuard, monitoringActorOf } from '../monitoring-key.guard.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';

/** ADR-0173 §6: every credential that does not work gets the same 401, and the organization is the key's (ADR-0030 §3). */
describe('MonitoringKeyGuard', () => {
  const secrets = new CryptoMonitoringKeySecrets();
  const clock = new FakeClock();
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } });
  const generated = secrets.generate();
  let asked: string[];
  let stored: InMemoryMonitoringStore;
  let connection: MonitoringConnection;
  let warned: MockInstance;

  const guardOver = (known: 'ACTIVE' | 'SUSPENDED' | 'UNKNOWN'): MonitoringKeyGuard => {
    const directory: TenantDirectoryReader = {
      tenantOfProduct: () => Promise.resolve(None),
      tenantOfGroup: () => Promise.resolve(None),
      tenantOfApiKey: () => Promise.resolve(None),
      tenantOfPersonalAccessToken: () => Promise.resolve(None),
      tenantOfMonitoringKey: (hash) => (asked.push(hash), Promise.resolve(known === 'UNKNOWN' ? None : Some(OTHER_TENANT_ID))),
      statusOfTenant: () => Promise.resolve(known === 'UNKNOWN' ? None : Some(known)),
      tenantOfSessionToken: () => Promise.resolve(None),
      tenantOfSlug: () => Promise.resolve(None),
    };
    return new MonitoringKeyGuard(new AuthenticateMonitoringKey(stored, secrets, clock), new TenantResolver(testTenants, directory), secrets);
  };
  /** What the guard answers: the actor it left on the request with its tenant, or the problem it raised. */
  const run = (guard: MonitoringKeyGuard, headers: Record<string, string>) => {
    const request = { headers };
    return testTenants.open(() =>
      guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext).then(
        () => ({ actor: monitoringActorOf(request), tenant: testTenants.current() }),
        (error: unknown) => error as DomainProblemException,
      ),
    );
  };

  beforeEach(async () => {
    warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    asked = [];
    stored = new InMemoryMonitoringStore();
    connection = expectOk(MonitoringConnection.create({ tool: 'NEW_RELIC', name: 'Canary name', key: generated, createdBy: ADA }, ctx()));
    await inTenant(OTHER_TENANT_ID, () => stored.save(connection));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('puts the connection on the request as its actor, in the organization of its key', async () => {
    expect(await run(guardOver('ACTIVE'), { 'x-monitoring-key': generated.plaintext })).toEqual({
      actor: { type: 'INTEGRATION', tenantId: OTHER_TENANT_ID, integration: 'MONITORING', connectionId: connection.id },
      tenant: OTHER_TENANT_ID,
    });
    expect(asked).toEqual([generated.secretHash]);
  });

  it('finds no actor on a request it never let through', () => {
    expect(() => monitoringActorOf({ headers: {} })).toThrow('MonitoringKeyGuard');
  });

  it.each<[string, 'ACTIVE' | 'SUSPENDED' | 'UNKNOWN', Record<string, string>, string, number]>([
    ['no key', 'ACTIVE', {}, 'MISSING_CREDENTIALS', 0],
    ['a key in another header', 'ACTIVE', { authorization: `Bearer ${generated.plaintext}`, 'x-api-key': generated.plaintext }, 'MISSING_CREDENTIALS', 0],
    ['a value that is no key', 'ACTIVE', { 'x-monitoring-key': 'not-a-key' }, 'MALFORMED_TOKEN', 0],
    ['two keys in one header', 'ACTIVE', { 'x-monitoring-key': `${generated.plaintext}, ${generated.plaintext}` }, 'MALFORMED_TOKEN', 0],
    ['a good key from a browser', 'ACTIVE', { 'x-monitoring-key': generated.plaintext, origin: 'https://example.test' }, 'BROWSER_ORIGIN', 0],
    ['a key nobody has', 'UNKNOWN', { 'x-monitoring-key': generated.plaintext }, 'UNKNOWN_KEY', 1],
    ['a key of a suspended organization', 'SUSPENDED', { 'x-monitoring-key': generated.plaintext }, 'UNKNOWN_KEY', 1],
  ])('refuses %s without looking for the connection', async (_, known, headers, reason, lookups) => {
    const guard = guardOver(known);
    stored.findByKeyPrefix = () => Promise.reject(new Error('the store must not be asked'));
    const failure = (await run(guard, headers)) as DomainProblemException;
    expect(failure).toBeInstanceOf(DomainProblemException);
    expect([failure.domainError, failure.headers]).toEqual([new AuthenticationFailedError(reason as 'UNKNOWN_KEY'), { 'WWW-Authenticate': 'MonitoringKey' }]);
    expect(asked).toHaveLength(lookups);
  });

  it('refuses the key of a revoked connection the same way', async () => {
    connection = (await inTenant(OTHER_TENANT_ID, () => stored.findById(connection.id))).unwrap();
    connection.revoke(ctx());
    await inTenant(OTHER_TENANT_ID, () => stored.save(connection));
    const failure = (await run(guardOver('ACTIVE'), { 'x-monitoring-key': generated.plaintext })) as DomainProblemException;
    expect(failure.domainError).toEqual(new AuthenticationFailedError('KEY_REVOKED'));
  });

  it('logs why, and never the key, a part of it, its hash or the name of the connection', async () => {
    await run(guardOver('UNKNOWN'), { 'x-monitoring-key': generated.plaintext });
    await run(guardOver('ACTIVE'), { 'x-monitoring-key': `${generated.plaintext.slice(0, 21)}${'A'.repeat(43)}` });
    expect(warned.mock.calls).toEqual([['monitoring_key_auth_failed reason=UNKNOWN_KEY'], ['monitoring_key_auth_failed reason=BAD_SIGNATURE']]);
  });
});
