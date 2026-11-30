import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { FakeLinearAuthorizer, FakeLinearSecrets, InMemoryLinearConnectionAttemptStore, InMemoryLinearConnectionRepository, InMemoryLinearWorkspaceTenants } from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LINEAR_CONNECTED, LINEAR_DISCONNECTED, LinearConnection } from '../../domain/linear-connection.js';
import { LinearConnectionFailedError, LinearNotConfiguredError, LinearUnavailableError, LinearUnexpectedResponseError, LinearWorkspaceTakenError } from '../../domain/linear.errors.js';
import { CompleteLinearConnection, DisconnectLinear, GetLinearConnection, LINEAR_CONNECTION_ATTEMPT_TTL_SECONDS, StartLinearConnection } from '../linear-connection.js';
import type { LinearConnectionDeps } from '../linear-connection.js';
import { linearAccessTokenContext, linearRefreshTokenContext, linearVerifierContext } from '../linear-token-contexts.js';

const ADMIN_ID = '00000000-0000-7000-8000-0000000000e1';
const OTHER_ADMIN_ID = '00000000-0000-7000-8000-0000000000e3';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const otherAdmin: ActorRef = { ...admin, agentId: OTHER_ADMIN_ID };
const productAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e2', tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000aa', role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** ADR-0124 §1: the organization's administrator connects ONE Linear workspace through OAuth (actor=app, PKCE), reads it and disconnects it. */
describe('the Linear connection of an organization', () => {
  let clock: FakeClock;
  let connections: InMemoryLinearConnectionRepository;
  let attempts: InMemoryLinearConnectionAttemptStore;
  let authorizer: FakeLinearAuthorizer;
  let sealer: FakeSecretSealer;
  let logger: FakeAppLogger;
  let workspaces: InMemoryLinearWorkspaceTenants;
  let deps: LinearConnectionDeps;

  const start = (actor: ActorRef = admin) => new StartLinearConnection(deps).execute({ actor });
  const complete = (state: string, actor: ActorRef = admin, code = 'the-code') => new CompleteLinearConnection(deps).execute({ actor, state, code });
  /** Starts an attempt and answers the state Linear would bring back (read from the authorization URL). */
  const started = async (actor: ActorRef = admin): Promise<string> => new URL(expectOk(await start(actor)).authorizationUrl).searchParams.get('state') ?? '';
  const connected = async () => expectOk(await complete(await started()));

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
    connections = new InMemoryLinearConnectionRepository();
    attempts = new InMemoryLinearConnectionAttemptStore();
    authorizer = new FakeLinearAuthorizer();
    sealer = new FakeSecretSealer();
    logger = new FakeAppLogger();
    workspaces = new InMemoryLinearWorkspaceTenants();
    deps = { connections, attempts, authorizer, sealer, secrets: new FakeLinearSecrets(), clock, contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()), unitOfWork: new InMemoryUnitOfWork(), logger, workspaces };
  });

  describe('StartLinearConnection', () => {
    it('sends the administrator to Linear with a fresh state and an S256 challenge, keeping a ten-minute attempt with the verifier sealed', async () => {
      const answer = expectOk(await start());

      const url = new URL(answer.authorizationUrl);
      expect(url.searchParams.get('state')).toBe('random-1');
      expect(url.searchParams.get('code_challenge')).toBe('challenge(random-2)');
      expect(answer.expiresAt).toEqual(new Date(clock.now().getTime() + LINEAR_CONNECTION_ATTEMPT_TTL_SECONDS * 1000));
      const [attempt] = attempts.all();
      const stateHash = new FakeLinearSecrets().digestOf('random-1');
      expect(attempt).toEqual({ stateHash, agentId: ADMIN_ID, codeVerifier: `sealed(${linearVerifierContext(stateHash)})random-2`, createdAt: clock.now(), expiresAt: answer.expiresAt });
      expect(LINEAR_CONNECTION_ATTEMPT_TTL_SECONDS).toBe(600);
    });

    it('refuses anybody but the organization administrator, and keeps nothing', async () => {
      expectErr(await start(productAdmin), InsufficientRoleError);
      expect(attempts.all()).toEqual([]);
    });

    it('refuses while the installation has no Linear OAuth app', async () => {
      authorizer.configured = false;
      expectErr(await start(), LinearNotConfiguredError);
      expect(attempts.all()).toEqual([]);
    });

    it('refuses without a master key to seal the tokens with', async () => {
      deps = { ...deps, sealer: new FakeSecretSealer(false) };
      expectErr(await start(), SecretSealingNotConfiguredError);
      expect(attempts.all()).toEqual([]);
    });
  });

  describe('CompleteLinearConnection', () => {
    it('exchanges the code with the verifier, reads the workspace, seals both tokens for the organization and answers no token', async () => {
      const state = await started();

      const view = expectOk(await complete(state));

      expect(authorizer.exchanges).toEqual([{ code: 'the-code', codeVerifier: 'random-2' }]);
      expect(authorizer.workspaceReads).toEqual(['access-1']);
      expect(view).toEqual({ workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' }, status: 'CONNECTED', connectedAt: clock.now(), connectedBy: ADMIN_ID });
      expect(JSON.stringify(view)).not.toMatch(/access-1|refresh-1/);
      expect(connections.stored()).toMatchObject({
        appActorId: 'app-user-1',
        status: 'CONNECTED',
        tokens: { accessToken: `sealed(${linearAccessTokenContext(TEST_TENANT_ID)})access-1`, refreshToken: `sealed(${linearRefreshTokenContext(TEST_TENANT_ID)})refresh-1`, accessExpiresAt: new Date(clock.now().getTime() + 86_399_000) },
      });
      expect(connections.outbox.map((event) => [event.type, event.payload])).toEqual([[LINEAR_CONNECTED, { connectionId: connections.stored()?.id, workspaceId: 'org-1' }]]);
    });

    it('uses an attempt once', async () => {
      const state = await started();
      expectOk(await complete(state));

      expect(expectErr(await complete(state), LinearConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
    });

    it('refuses the state of an attempt another agent started, which stays for them', async () => {
      const state = await started();

      expect(expectErr(await complete(state, otherAdmin), LinearConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
      expectOk(await complete(state));
    });

    it('refuses an attempt after its ten minutes', async () => {
      const state = await started();
      clock.advance({ minutes: 10 });

      expect(expectErr(await complete(state), LinearConnectionFailedError).reason).toBe('UNKNOWN_ATTEMPT');
      expect(authorizer.exchanges).toEqual([]);
    });

    it('refuses anybody but the organization administrator before consuming the attempt', async () => {
      const state = await started();

      expectErr(await complete(state, productAdmin), InsufficientRoleError);
      expectOk(await complete(state));
    });

    it('answers a code Linear refuses as a failed connection and keeps nothing, logging only the reason', async () => {
      authorizer.exchangeAnswer = { kind: 'REJECTED' };

      expect(expectErr(await complete(await started()), LinearConnectionFailedError).reason).toBe('CODE_REJECTED');
      expect(connections.stored()).toBeUndefined();
      expect(logger.warnings).toEqual([{ event: 'linear_connection_failed', fields: { code: 'LINEAR_CONNECTION_FAILED', reason: 'CODE_REJECTED' } }]);
    });

    it('answers a Linear that cannot be reached as unavailable, with when to retry', async () => {
      const retryAt = new Date('2026-11-26T12:01:00.000Z');
      authorizer.exchangeAnswer = { kind: 'UNAVAILABLE', retryAt };

      expect(expectErr(await complete(await started()), LinearUnavailableError).retryAt).toEqual(retryAt);
    });

    it('refuses a grant without a refresh token and revokes its access token', async () => {
      authorizer.exchangeAnswer = { kind: 'OK', accessToken: 'access-1', refreshToken: null, expiresInSeconds: 86_399 };

      expect(expectErr(await complete(await started()), LinearConnectionFailedError).reason).toBe('NO_REFRESH_TOKEN');
      expect(authorizer.revoked).toEqual([{ token: 'access-1', hint: 'access_token' }]);
    });

    it.each([
      ['refuses to show the workspace', { kind: 'REJECTED' } as const, LinearConnectionFailedError],
      ['answers an unexpected workspace', { kind: 'UNEXPECTED' } as const, LinearUnexpectedResponseError],
      ['answers a workspace the model refuses', { kind: 'OK', appActorId: 'app user', workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' } } as const, LinearUnexpectedResponseError],
      ['cannot be reached for the workspace', { kind: 'UNAVAILABLE' } as const, LinearUnavailableError],
    ])('revokes the fresh grant and keeps nothing when Linear %s', async (_, answer, error) => {
      authorizer.workspaceAnswer = answer;

      expectErr<DomainError>(await complete(await started()), error);
      expect(connections.stored()).toBeUndefined();
      expect(authorizer.revoked).toEqual([
        { token: 'refresh-1', hint: 'refresh_token' },
        { token: 'access-1', hint: 'access_token' },
      ]);
    });

    it('revokes the fresh grant when the tokens cannot be sealed', async () => {
      const state = await started();
      deps = { ...deps, sealer: new FakeSecretSealer(false) };

      expectErr(await complete(state), SecretSealingNotConfiguredError);
      expect(connections.stored()).toBeUndefined();
      expect(authorizer.revoked).toHaveLength(2);
    });

    it('replaces the connection of another workspace, deleting it with its event and revoking its tokens after the commit', async () => {
      await connected();
      const previous = connections.stored();
      authorizer.exchangeAnswer = { kind: 'OK', accessToken: 'access-9', refreshToken: 'refresh-9', expiresInSeconds: 86_399 };
      authorizer.workspaceAnswer = { kind: 'OK', appActorId: 'app-user-9', workspace: { id: 'org-9', name: 'Globex', urlKey: 'globex' } };

      expectOk(await complete(await started()));

      expect(connections.stored()).toMatchObject({ workspace: { id: 'org-9' }, appActorId: 'app-user-9' });
      expect([...workspaces.owners]).toEqual([['org-9', TEST_TENANT_ID]]); // the webhooks of the old workspace no longer reach the organization
      expect(connections.outbox.map((event) => [event.type, event.payload])).toEqual([
        [LINEAR_CONNECTED, { connectionId: previous?.id, workspaceId: 'org-1' }],
        [LINEAR_DISCONNECTED, { connectionId: previous?.id, workspaceId: 'org-1', reason: 'REPLACED' }],
        [LINEAR_CONNECTED, { connectionId: connections.stored()?.id, workspaceId: 'org-9' }],
      ]);
      expect(authorizer.revoked).toEqual([
        { token: 'refresh-1', hint: 'refresh_token' },
        { token: 'access-1', hint: 'access_token' },
      ]);
    });

    it('revokes only the fresh grant when the replacement cannot be committed, keeping the previous connection and its tokens', async () => {
      await connected();
      authorizer.exchangeAnswer = { kind: 'OK', accessToken: 'access-9', refreshToken: 'refresh-9', expiresInSeconds: 86_399 };
      authorizer.workspaceAnswer = { kind: 'OK', appActorId: 'app-user-9', workspace: { id: 'org-9', name: 'Globex', urlKey: 'globex' } };
      const state = await started();
      // A concurrent refresh rotated the previous connection between this one's read and its delete.
      connections.beforeNextWrite = () => {
        const current = connections.stored();
        if (current === undefined) throw new Error('no connection');
        connections.overwrite({ ...current, version: current.version + 1 });
      };

      expectErr(await complete(state), ConcurrencyError);

      expect(connections.stored()).toMatchObject({ workspace: { id: 'org-1' }, tokens: { refreshToken: `sealed(${linearRefreshTokenContext(TEST_TENANT_ID)})refresh-1` } });
      expect(connections.outbox.map((event) => event.type)).toEqual([LINEAR_CONNECTED]);
      expect(authorizer.revoked).toEqual([
        { token: 'refresh-9', hint: 'refresh_token' },
        { token: 'access-9', hint: 'access_token' },
      ]);
      expect(logger.warnings.at(-1)).toEqual({ event: 'linear_connection_failed', fields: { code: 'CONCURRENT_MODIFICATION' } });
    });

    it('revokes the fresh grant when another connection was stored meanwhile, which stays', async () => {
      const state = await started();
      connections.beforeNextWrite = () => {
        const other = expectOk(LinearConnection.connect({ workspace: { id: 'org-7', name: 'Initech', urlKey: 'initech' }, appActorId: 'app-user-7', tokens: { accessToken: 'v1.a7' as SealedSecret, refreshToken: 'v1.r7' as SealedSecret, accessExpiresAt: new Date(clock.now().getTime() + 86_399_000) } }, deps.contexts.create({ actor: otherAdmin })));
        connections.overwrite({ ...other.toSnapshot(), version: 1 });
      };

      expectErr(await complete(state), ConcurrencyError);

      expect(connections.stored()?.workspace.id).toBe('org-7');
      expect(authorizer.revoked).toEqual([
        { token: 'refresh-1', hint: 'refresh_token' },
        { token: 'access-1', hint: 'access_token' },
      ]);
    });

    it('reconnects the same workspace without revoking the previous tokens, which could revoke the fresh grant of the same app', async () => {
      await connected();
      authorizer.exchangeAnswer = { kind: 'OK', accessToken: 'access-9', refreshToken: 'refresh-9', expiresInSeconds: 86_399 };

      expectOk(await complete(await started()));

      expect(connections.stored()?.tokens.refreshToken).toBe(`sealed(${linearRefreshTokenContext(TEST_TENANT_ID)})refresh-9`);
      expect(authorizer.revoked).toEqual([]);
      expect(connections.outbox.map((event) => event.type)).toEqual([LINEAR_CONNECTED, LINEAR_DISCONNECTED, LINEAR_CONNECTED]);
      expect([...workspaces.owners]).toEqual([['org-1', TEST_TENANT_ID]]);
    });

    it('records the workspace for the organization, so its webhooks find it (ADR-0124 §7)', async () => {
      await connected();

      expect([...workspaces.owners]).toEqual([['org-1', TEST_TENANT_ID]]);
    });

    it("refuses a workspace another organization is connected to, keeping nothing and leaving the grant at Linear (revoking it could revoke the other organization's)", async () => {
      workspaces.owners.set('org-1', OTHER_TENANT_ID);
      const state = await started();

      expectErr(await complete(state), LinearWorkspaceTakenError);

      expect(connections.stored()).toBeUndefined();
      expect(connections.outbox).toEqual([]);
      expect([...workspaces.owners]).toEqual([['org-1', OTHER_TENANT_ID]]);
      expect(authorizer.revoked).toEqual([]);
      expect(logger.warnings.at(-1)).toEqual({ event: 'linear_connection_failed', fields: { code: 'LINEAR_WORKSPACE_TAKEN' } });
    });

    it('refuses the workspace when another organization records it between the check and the commit', async () => {
      const state = await started();
      const record = workspaces.record.bind(workspaces);
      workspaces.record = (workspaceId) => {
        workspaces.owners.set(workspaceId, OTHER_TENANT_ID); // the other organization won the race
        return record(workspaceId);
      };

      expectErr(await complete(state), LinearWorkspaceTakenError);
      expect(authorizer.revoked).toEqual([]);
    });
  });

  describe('DisconnectLinear', () => {
    const disconnect = (actor: ActorRef = admin) => new DisconnectLinear(deps).execute({ actor });

    it("forgets the organization's workspace with the connection: its webhooks are ignored from then on", async () => {
      await connected();

      expectOk(await disconnect());

      expect(workspaces.owners.size).toBe(0);
    });

    it('deletes the connection with its event and revokes both tokens at Linear', async () => {
      await connected();
      const id = connections.stored()?.id;

      expectOk(await disconnect());

      expect(connections.stored()).toBeUndefined();
      expect(connections.outbox.at(-1)).toMatchObject({ type: LINEAR_DISCONNECTED, payload: { connectionId: id, workspaceId: 'org-1', reason: 'BY_ADMIN' } });
      expect(authorizer.revoked).toEqual([
        { token: 'refresh-1', hint: 'refresh_token' },
        { token: 'access-1', hint: 'access_token' },
      ]);
    });

    it('is idempotent: without a connection it does nothing', async () => {
      expectOk(await disconnect());
      expect(connections.outbox).toEqual([]);
      expect(authorizer.revoked).toEqual([]);
    });

    it('still disconnects when Linear does not revoke, logging ids only', async () => {
      await connected();
      authorizer.revokeAnswer = false;

      expectOk(await disconnect());

      expect(connections.stored()).toBeUndefined();
      expect(logger.warnings).toEqual([{ event: 'linear_grant_not_revoked', fields: { connectionId: expect.any(String) as unknown } }]);
    });

    it('refuses anybody but the organization administrator', async () => {
      await connected();
      expectErr(await disconnect(productAdmin), InsufficientRoleError);
      expect(connections.stored()).toBeDefined();
    });
  });

  describe('GetLinearConnection', () => {
    const get = (actor: ActorRef = admin) => new GetLinearConnection(deps).execute({ actor });

    it('answers whether the installation can connect and the connection without any token', async () => {
      expect(expectOk(await get())).toEqual({ configured: true, connection: null });
      await connected();

      const answer = expectOk(await get());
      expect(answer).toEqual({ configured: true, connection: { workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' }, status: 'CONNECTED', connectedAt: clock.now(), connectedBy: ADMIN_ID } });
      expect(JSON.stringify(answer)).not.toMatch(/sealed|access-1|refresh-1/);
    });

    it('says so when the installation has no Linear OAuth app', async () => {
      authorizer.configured = false;
      expect(expectOk(await get())).toEqual({ configured: false, connection: null });
    });

    it('refuses anybody but the organization administrator', async () => {
      expectErr(await get(productAdmin), InsufficientRoleError);
    });
  });
});
