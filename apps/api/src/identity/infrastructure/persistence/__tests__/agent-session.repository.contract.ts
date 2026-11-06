import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { AgentSession } from '../../../domain/agent-session.js';
import type { AgentSessionPolicy } from '../../../domain/agent-session.js';
import type { AgentSessionRepository } from '../../../domain/agent-session.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface AgentSessionRepositoryWorld {
  readonly repository: AgentSessionRepository;
  reset(): Promise<void>;
  /** The events written so far, by type (the outbox of the store under test). */
  eventTypes(): Promise<string[]>;
  /** The type and payload of the events written so far. */
  events(): Promise<Array<{ readonly type: string; readonly payload: Record<string, unknown> }>>;
}

const AGENT = '00000000-0000-7000-8000-00000000a001';
const OTHER_AGENT = '00000000-0000-7000-8000-00000000a002';
const POLICY: AgentSessionPolicy = { maxSeconds: 36_000, idleSeconds: 7_200 };
const hash = (n: number): string => n.toString(16).padStart(64, '0');

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function agentSessionRepositoryContract(make: () => Promise<AgentSessionRepositoryWorld>): void {
  let world: AgentSessionRepositoryWorld;
  let ctx: DomainContext;
  let counter = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(TTL_SAFE_EPOCH), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aSession = (agentId = AGENT, provider = 'google'): AgentSession => {
    counter += 1;
    return expectOk(AgentSession.open({ agentId, provider, subject: `sub-${counter}`, tokenHash: hash(counter * 1000) }, POLICY, ctx));
  };
  const stored = async (session: AgentSession): Promise<AgentSession> => (await world.repository.findByTokenHash(session.toSnapshot().tokenHash)).unwrap();

  describe('AgentSessionRepository contract', () => {
    it('persists and reloads every field with the version, and writes the start event with it', async () => {
      const session = aSession();
      expectOk(await world.repository.save(session));
      expect((await stored(session)).toSnapshot()).toEqual({ ...session.toSnapshot(), version: 1 });
      expect(await world.eventTypes()).toEqual(['identity.agent-session-started']);
    });

    it('keeps the picture of the provider (ADR-0102 §2.7) and finds a session by its id, None for another id', async () => {
      counter += 1;
      const session = expectOk(AgentSession.open({ agentId: AGENT, provider: 'google', subject: `sub-${counter}`, tokenHash: hash(counter * 1000), pictureUrl: 'https://lh3.example.com/a.jpg' }, POLICY, ctx));
      expectOk(await world.repository.save(session));
      expect((await world.repository.findById(session.id)).unwrap().toSnapshot()).toEqual({ ...session.toSnapshot(), version: 1 });
      expect((await world.repository.findById('00000000-0000-7000-8000-00000000ffff')).isNone()).toBe(true);
    });

    it('finds a session by its current token and by a retired one, and answers None for any other hash', async () => {
      const session = aSession();
      const first = session.toSnapshot().tokenHash;
      expectOk(await world.repository.save(session));
      const loaded = await stored(session);
      expectOk(loaded.rotate(first, hash(2), POLICY, ctx));
      expectOk(await world.repository.save(loaded));
      expect((await world.repository.findByTokenHash(hash(2))).unwrap().id).toBe(session.id);
      expect((await world.repository.findByTokenHash(first)).unwrap().id).toBe(session.id);
      expect((await world.repository.findByTokenHash(hash(999))).isNone()).toBe(true);
    });

    it('saves a rotation without writing an event: a refresh is not audited', async () => {
      const session = aSession();
      expectOk(await world.repository.save(session));
      const loaded = await stored(session);
      expectOk(loaded.rotate(session.toSnapshot().tokenHash, hash(2), POLICY, ctx));
      expectOk(await world.repository.save(loaded));
      expect(await world.eventTypes()).toEqual(['identity.agent-session-started']);
      expect((await stored(loaded)).toSnapshot()).toMatchObject({ version: 2, tokenHash: hash(2), retiredHashes: [session.toSnapshot().tokenHash] });
    });

    it('lists the sessions of an agent that were not revoked, and nobody else\'s', async () => {
      const [a, b, c, other] = [aSession(), aSession(), aSession(), aSession(OTHER_AGENT)];
      for (const session of [a, b, c, other]) expectOk(await world.repository.save(session));
      const revoked = await stored(b);
      expectOk(revoked.revoke('LOGOUT', ctx));
      expectOk(await world.repository.save(revoked));
      expect((await world.repository.findActiveByAgent(AGENT)).map((s) => s.id).sort()).toEqual([a.id, c.id].sort());
    });

    // ADR-0046 §12 (F30): one bulk revocation per provider, of the sessions still open: neither revoked nor expired. Each revoked session is audited as today.
    it('revokes in bulk the open sessions opened through a provider, each with its event, and nothing else', async () => {
      const [a, b, other] = [aSession(AGENT, 'acme-sso'), aSession(OTHER_AGENT, 'acme-sso'), aSession(AGENT, 'google')];
      const revoked = aSession(AGENT, 'acme-sso');
      expectOk(revoked.revoke('LOGOUT', ctx));
      for (const session of [a, b, other, revoked]) expectOk(await world.repository.save(session));
      const before = (await world.events()).length;
      expect(expectOk(await world.repository.revokeOpenByProvider('acme-sso', 'PROVIDER_DISABLED', ctx))).toBe(2);
      const reasons = await Promise.all([a, b, other, revoked].map(async (s) => (await stored(s)).toSnapshot().revokedReason));
      expect(reasons).toEqual(['PROVIDER_DISABLED', 'PROVIDER_DISABLED', null, 'LOGOUT']);
      expect((await stored(a)).toSnapshot()).toMatchObject({ revokedAt: ctx.now, version: 2 });
      const written = (await world.events()).slice(before).map((event) => [event.type, event.payload]);
      expect(written.map((row) => JSON.stringify(row)).sort()).toEqual(
        [a, b].map((s) => JSON.stringify(['identity.agent-session-revoked', { sessionId: s.id, agentId: s.toSnapshot().agentId, reason: 'PROVIDER_DISABLED' }])).sort(),
      );
      expect(expectOk(await world.repository.revokeOpenByProvider('nobody', 'PROVIDER_DISABLED', ctx))).toBe(0);
    });

    it('leaves expired sessions alone: they are over already, a state and not an event', async () => {
      const session = aSession(AGENT, 'acme-sso');
      expectOk(await world.repository.save(session));
      const later = { ...ctx, now: new Date(session.toSnapshot().idleExpiresAt.getTime() + 1) };
      expect(expectOk(await world.repository.revokeOpenByProvider('acme-sso', 'PROVIDER_DISABLED', later))).toBe(0);
      expect((await stored(session)).toSnapshot()).toMatchObject({ revokedAt: null, version: 1 });
    });

    it('returns Err(ConcurrencyError) on a stale write and keeps the stored state', async () => {
      const session = aSession();
      expectOk(await world.repository.save(session));
      const [a, b] = [await stored(session), await stored(session)];
      expectOk(a.revoke('LOGOUT', ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(session)).toSnapshot().revokedReason).toBe('LOGOUT');
    });

    // The rotation is a version check: of many refreshes with the same token that read the session together, exactly one is stored, whatever the order they arrive in.
    it('lets exactly one of many concurrent rotations with the same token win, and keeps the winner\'s token only', async () => {
      const session = aSession();
      const first = session.toSnapshot().tokenHash;
      expectOk(await world.repository.save(session));
      const contenders = await Promise.all(Array.from({ length: 8 }, async () => stored(session)));
      contenders.forEach((c, n) => expectOk(c.rotate(first, hash(100 + n), POLICY, ctx)));
      const outcomes = await Promise.all(contenders.map((c) => world.repository.save(c)));
      expect(outcomes.filter((o) => o.isOk())).toHaveLength(1);
      for (const loser of outcomes.filter((o) => o.isErr())) expect(loser.unwrapErr()).toBeInstanceOf(ConcurrencyError);
      const winner = contenders[outcomes.findIndex((o) => o.isOk())] as AgentSession;
      expect((await world.repository.findByTokenHash(winner.toSnapshot().tokenHash)).unwrap().toSnapshot()).toMatchObject({ version: 2, retiredHashes: [first] });
    });

  describe('AgentSessionRepository isolation between tenants (ADR-0030)', () => {
    it('never finds, lists or updates a session of another tenant', async () => {
      const session = aSession();
      expectOk(await world.repository.save(session));
      const loaded = await stored(session);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findByTokenHash(session.toSnapshot().tokenHash)).isNone()).toBe(true);
        expect(await world.repository.findActiveByAgent(AGENT)).toEqual([]);
        expect(expectOk(await world.repository.revokeOpenByProvider('google', 'PROVIDER_DISABLED', ctx))).toBe(0);
        expectOk(loaded.revoke('LOGOUT', ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(session)).toSnapshot()).toMatchObject({ revokedAt: null, version: 1 });
    });
  });
  });
}
