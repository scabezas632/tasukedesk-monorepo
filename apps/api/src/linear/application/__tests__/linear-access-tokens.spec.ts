import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { FakeLinearAuthorizer, InMemoryLinearConnectionRepository } from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LINEAR_CONNECTION_REVOKED, LinearConnection } from '../../domain/linear-connection.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError } from '../../domain/linear.errors.js';
import { RefreshingLinearAccessTokens } from '../linear-access-tokens.js';
import { linearAccessTokenContext, linearRefreshTokenContext } from '../linear-token-contexts.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] };
const sealedAccess = (token: string): SealedSecret => `sealed(${linearAccessTokenContext(TEST_TENANT_ID)})${token}` as SealedSecret;
const sealedRefresh = (token: string): SealedSecret => `sealed(${linearRefreshTokenContext(TEST_TENANT_ID)})${token}` as SealedSecret;

/** ADR-0124 §1: later tasks ask for a valid access token of the organization; it is refreshed lazily and the rotating refresh token is never lost. */
describe('RefreshingLinearAccessTokens', () => {
  let clock: FakeClock;
  let connections: InMemoryLinearConnectionRepository;
  let authorizer: FakeLinearAuthorizer;
  let tokens: RefreshingLinearAccessTokens;
  let logger: FakeAppLogger;
  const contexts = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  /** Stores a connection whose access token expires `expiresInMinutes` from now. */
  const store = async (expiresInMinutes: number): Promise<LinearConnection> => {
    const connection = expectOk(
      LinearConnection.connect(
        { workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealedAccess('access-1'), refreshToken: sealedRefresh('refresh-1'), accessExpiresAt: new Date(clock.now().getTime() + expiresInMinutes * 60_000) } },
        contexts().create({ actor: admin }),
      ),
    );
    expectOk(await connections.save(connection));
    connections.outbox.length = 0;
    return connection;
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
    connections = new InMemoryLinearConnectionRepository();
    authorizer = new FakeLinearAuthorizer();
    logger = new FakeAppLogger();
    tokens = new RefreshingLinearAccessTokens({ connections, authorizer, sealer: new FakeSecretSealer(), clock, contexts: contexts(), unitOfWork: new InMemoryUnitOfWork(), logger });
  });

  it('answers the stored access token while it is valid beyond five minutes, without asking Linear', async () => {
    await store(6);

    expect(expectOk(await tokens.accessToken(TEST_TENANT_ID))).toEqual({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId: 'org-1' });
    expect(authorizer.refreshes).toEqual([]);
  });

  it('refreshes an access token that expires within five minutes and keeps the rotated pair sealed', async () => {
    await store(5);

    expect(expectOk(await tokens.accessToken(TEST_TENANT_ID)).accessToken).toBe('access-2');

    expect(authorizer.refreshes).toEqual(['refresh-1']);
    expect(connections.stored()?.tokens).toEqual({ accessToken: sealedAccess('access-2'), refreshToken: sealedRefresh('refresh-2'), accessExpiresAt: new Date(clock.now().getTime() + 86_399_000) });
    expect(connections.outbox).toEqual([]);
    // The fresh token is used from now on, until it is about to expire again.
    clock.advance({ minutes: 60 });
    expect(expectOk(await tokens.accessToken(TEST_TENANT_ID)).accessToken).toBe('access-2');
    expect(authorizer.refreshes).toHaveLength(1);
  });

  it('marks the connection revoked when Linear refuses the refresh token (invalid_grant), and says so', async () => {
    const stored = await store(1);
    authorizer.refreshAnswers = [{ kind: 'REVOKED' }];

    expectErr(await tokens.accessToken(TEST_TENANT_ID), LinearConnectionRevokedError);

    expect(connections.stored()?.status).toBe('REVOKED');
    expect(connections.outbox.map((event) => [event.type, event.payload, event.actor])).toEqual([[LINEAR_CONNECTION_REVOKED, { connectionId: stored.id, workspaceId: 'org-1' }, { type: 'SYSTEM', id: 'linear-token-refresh' }]]);
    // A revoked connection answers at once, without asking Linear again.
    expectErr(await tokens.accessToken(TEST_TENANT_ID), LinearConnectionRevokedError);
    expect(authorizer.refreshes).toHaveLength(1);
  });

  it('answers a Linear that cannot be reached or rate-limits as unavailable with when to retry, keeping the stored pair', async () => {
    await store(1);
    const retryAt = new Date('2026-11-26T12:00:30.000Z');
    authorizer.refreshAnswers = [{ kind: 'UNAVAILABLE', retryAt }];

    expect(expectErr(await tokens.accessToken(TEST_TENANT_ID), LinearUnavailableError).retryAt).toEqual(retryAt);
    expect(connections.stored()?.tokens.refreshToken).toBe(sealedRefresh('refresh-1'));
  });

  it('answers an organization without a connection', async () => {
    expectErr(await tokens.accessToken(TEST_TENANT_ID), LinearNotConnectedError);
  });

  it('keeps the newest pair when another refresh committed first: it re-reads and uses the stored one', async () => {
    await store(1);
    // Another process refreshed between this one's read and its save, and stored ITS rotated pair.
    connections.beforeNextWrite = () => {
      const current = connections.stored();
      if (current === undefined) throw new Error('no connection');
      connections.overwrite({ ...current, version: current.version + 1, tokens: { accessToken: sealedAccess('access-winner'), refreshToken: sealedRefresh('refresh-winner'), accessExpiresAt: new Date(clock.now().getTime() + 86_399_000) } });
    };

    expect(expectOk(await tokens.accessToken(TEST_TENANT_ID)).accessToken).toBe('access-winner');

    expect(connections.stored()?.tokens.refreshToken).toBe(sealedRefresh('refresh-winner'));
    expect(authorizer.refreshes).toEqual(['refresh-1']);
  });

  it('does not mark the connection revoked when another refresh committed meanwhile: the refusal was of a token already rotated', async () => {
    await store(1);
    authorizer.refreshAnswers = [{ kind: 'REVOKED' }];
    connections.beforeNextWrite = () => {
      const current = connections.stored();
      if (current === undefined) throw new Error('no connection');
      connections.overwrite({ ...current, version: current.version + 1, tokens: { accessToken: sealedAccess('access-winner'), refreshToken: sealedRefresh('refresh-winner'), accessExpiresAt: new Date(clock.now().getTime() + 86_399_000) } });
    };

    expect(expectOk(await tokens.accessToken(TEST_TENANT_ID)).accessToken).toBe('access-winner');
    expect(connections.stored()?.status).toBe('CONNECTED');
    expect(connections.outbox).toEqual([]);
  });

  it.each([['an overflow', Number.MAX_VALUE], ['NaN', Number.NaN]])(
    'keeps the rotated refresh token of a refreshed pair whose lifetime makes no date (%s), due for refresh at once',
    async (_, expiresInSeconds) => {
      await store(1);
      authorizer.refreshAnswers = [{ kind: 'OK', accessToken: 'access-2', refreshToken: 'refresh-2', expiresInSeconds }];

      // Linear already rotated the refresh token: dropping the new one would leave a stale one stored.
      expect(expectOk(await tokens.accessToken(TEST_TENANT_ID)).accessToken).toBe('access-2');
      expect(connections.stored()?.tokens).toEqual({ accessToken: sealedAccess('access-2'), refreshToken: sealedRefresh('refresh-2'), accessExpiresAt: clock.now() });
      authorizer.refreshAnswers = [{ kind: 'OK', accessToken: 'access-3', refreshToken: 'refresh-3', expiresInSeconds: 86_399 }];
      expect(expectOk(await tokens.accessToken(TEST_TENANT_ID)).accessToken).toBe('access-3');
      expect(authorizer.refreshes).toEqual(['refresh-1', 'refresh-2']);
    },
  );

  it('answers a client Linear refuses (a wrong or rotated client secret) as a configuration error, never as a transient outage', async () => {
    await store(1);
    authorizer.refreshAnswers = [{ kind: 'CLIENT_REJECTED' }];

    expectErr(await tokens.accessToken(TEST_TENANT_ID), LinearClientRejectedError);

    expect(authorizer.refreshes).toHaveLength(1);
    expect(connections.stored()?.status).toBe('CONNECTED');
    expect(connections.outbox).toEqual([]);
    expect(logger.errors).toEqual([{ event: 'linear_client_rejected', fields: {} }]);
  });

  it('gives up as unavailable, without a retry time, after three reads that each lost the race to another refresh', async () => {
    await store(1);
    // Every save finds that another process stored a newer version, still about to expire: each round refreshes and loses again.
    const anotherRefreshWins = (): void => {
      const current = connections.stored();
      if (current === undefined) throw new Error('no connection');
      connections.overwrite({ ...current, version: current.version + 1, tokens: { ...current.tokens, accessExpiresAt: new Date(clock.now().getTime() + 60_000) } });
      connections.beforeNextWrite = anotherRefreshWins;
    };
    connections.beforeNextWrite = anotherRefreshWins;

    expect(expectErr(await tokens.accessToken(TEST_TENANT_ID), LinearUnavailableError).retryAt).toBeUndefined();

    expect(authorizer.refreshes).toHaveLength(3);
    expect(logger.warnings).toEqual([{ event: 'linear_token_refresh_contended', fields: { attempts: 3 } }]);
  });
});
