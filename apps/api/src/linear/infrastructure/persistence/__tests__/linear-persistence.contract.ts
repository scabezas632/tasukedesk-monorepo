import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { LinearConnectionAttemptStore } from '../../../application/ports/linear-connection-attempts.js';
import { LINEAR_CONNECTED, LINEAR_CONNECTION_REVOKED, LINEAR_DISCONNECTED, LinearConnection } from '../../../domain/linear-connection.js';
import type { LinearConnectionInput } from '../../../domain/linear-connection.js';
import type { LinearConnectionRepository } from '../../../domain/linear-connection.repository.js';

export interface LinearConnectionRepositoryWorld {
  readonly repository: LinearConnectionRepository;
  reset(): Promise<void>;
  /** The events written with the connections, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const AGENT = '00000000-0000-7000-8000-0000000000e2';

/** The suite both the in-memory and the Mongo connection repository must pass (ADR-0124 §1). */
export function linearConnectionRepositoryContract(make: () => Promise<LinearConnectionRepositoryWorld>): void {
  let world: LinearConnectionRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } }));
  const input = (workspaceId = 'org-1'): LinearConnectionInput => ({
    workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' },
    appActorId: 'app-user-1',
    tokens: { accessToken: 'v1.sealed-access' as SealedSecret, refreshToken: 'v1.sealed-refresh' as SealedSecret, accessExpiresAt: new Date('2026-11-27T12:00:00.000Z') },
  });
  const connected = (workspaceId?: string): LinearConnection => expectOk(LinearConnection.connect(input(workspaceId), ctx()));
  const reload = async (): Promise<LinearConnection> => (await world.repository.find()).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None while the organization has no connection', async () => {
    expect((await world.repository.find()).isNone()).toBe(true);
  });

  it('stores a connection with its sealed tokens and event, and reads it back whole', async () => {
    const connection = connected();
    const expected = { ...connection.toSnapshot(), version: 1 };
    expectOk(await world.repository.save(connection));

    expect((await reload()).toSnapshot()).toEqual(expected);
    expect(await world.events()).toEqual([{ type: LINEAR_CONNECTED, payload: { connectionId: connection.id, workspaceId: 'org-1' } }]);
  });

  it('keeps a rotated pair and a revocation', async () => {
    expectOk(await world.repository.save(connected()));
    const rotated = await reload();
    const tokens = { accessToken: 'v1.sealed-access-2' as SealedSecret, refreshToken: 'v1.sealed-refresh-2' as SealedSecret, accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') };
    expectOk(rotated.rotateTokens(tokens));
    expectOk(await world.repository.save(rotated));
    expect((await reload()).tokens).toEqual(tokens);

    const revoked = await reload();
    revoked.markRevoked(ctx());
    expectOk(await world.repository.save(revoked));
    expect((await reload()).toSnapshot()).toMatchObject({ status: 'REVOKED', revokedAt: clock.now(), version: 3 });
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_CONNECTED, LINEAR_CONNECTION_REVOKED]);
  });

  it('refuses a stale write with ConcurrencyError and writes nothing, so a newer refresh token is never overwritten', async () => {
    expectOk(await world.repository.save(connected()));
    const first = await reload();
    const second = await reload();
    expectOk(first.rotateTokens({ ...first.tokens, refreshToken: 'v1.newest' as SealedSecret }));
    expectOk(await world.repository.save(first));

    expectOk(second.rotateTokens({ ...second.tokens, refreshToken: 'v1.older' as SealedSecret }));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await reload()).tokens.refreshToken).toBe('v1.newest');
  });

  it('refuses a second connection of the same organization and writes nothing', async () => {
    expectOk(await world.repository.save(connected()));

    expectErr(await world.repository.save(connected('org-2')), ConcurrencyError);
    expect((await reload()).workspace.id).toBe('org-1');
    expect(await world.events()).toHaveLength(1);
  });

  it('deletes a connection with its disconnection event, and a new one can then be saved', async () => {
    expectOk(await world.repository.save(connected()));
    const stored = await reload();
    stored.disconnect('BY_ADMIN', ctx());

    expectOk(await world.repository.delete(stored));

    expect((await world.repository.find()).isNone()).toBe(true);
    expect((await world.events()).at(-1)).toEqual({ type: LINEAR_DISCONNECTED, payload: { connectionId: stored.id, workspaceId: 'org-1', reason: 'BY_ADMIN' } });
    expectOk(await world.repository.save(connected('org-2')));
  });

  it('refuses a stale delete with ConcurrencyError and writes nothing', async () => {
    expectOk(await world.repository.save(connected()));
    const first = await reload();
    const second = await reload();
    expectOk(first.rotateTokens(first.tokens));
    expectOk(await world.repository.save(first));

    second.disconnect('BY_ADMIN', ctx());
    expectErr(await world.repository.delete(second), ConcurrencyError);
    expect((await world.repository.find()).isSome()).toBe(true);
    expect(await world.events()).toHaveLength(1);
  });

  it('keeps each organization to its own connection (ADR-0030)', async () => {
    expectOk(await world.repository.save(connected()));

    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.find()).isNone()).toBe(true);
    });
    expect((await reload()).workspace.id).toBe('org-1');
  });
}

/** The suite both attempt stores must pass: single use, bound to the agent, expiring, per organization. */
export function linearConnectionAttemptStoreContract(make: () => Promise<{ readonly store: LinearConnectionAttemptStore; reset(): Promise<void> }>): void {
  let store: LinearConnectionAttemptStore;
  const now = new Date('2026-11-26T12:00:00.000Z');
  const attempt = { stateHash: 'a'.repeat(64), agentId: ADMIN, codeVerifier: 'v1.sealed-verifier' as SealedSecret, createdAt: now, expiresAt: new Date(now.getTime() + 600_000) };

  beforeEach(async () => {
    const world = await make();
    await world.reset();
    store = world.store;
  });

  it('answers a saved attempt once, to the agent who started it', async () => {
    await store.save(attempt);

    expect((await store.consume(attempt.stateHash, AGENT, now)).isNone()).toBe(true);
    expect((await store.consume(attempt.stateHash, ADMIN, now)).unwrap()).toEqual(attempt);
    expect((await store.consume(attempt.stateHash, ADMIN, now)).isNone()).toBe(true);
  });

  it('gives a state to exactly one of two concurrent returns', async () => {
    await store.save(attempt);

    const answers = await Promise.all([store.consume(attempt.stateHash, ADMIN, now), store.consume(attempt.stateHash, ADMIN, now)]);

    expect(answers.filter((answer) => answer.isSome())).toHaveLength(1);
  });

  it('refuses a second save of the same state, so a consumed attempt can never be consumed again', async () => {
    await store.save(attempt);
    expect((await store.consume(attempt.stateHash, ADMIN, now)).isSome()).toBe(true);

    await expect(store.save(attempt)).rejects.toThrow();
    expect((await store.consume(attempt.stateHash, ADMIN, now)).isNone()).toBe(true);
  });

  it('answers nothing once it expired', async () => {
    await store.save(attempt);
    expect((await store.consume(attempt.stateHash, ADMIN, attempt.expiresAt)).isNone()).toBe(true);
  });

  it('answers nothing for an unknown state, or in another organization', async () => {
    await store.save(attempt);
    expect((await store.consume('b'.repeat(64), ADMIN, now)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await store.consume(attempt.stateHash, ADMIN, now)).isNone()).toBe(true);
    });
  });
}
