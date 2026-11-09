import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { McpGrant } from '../../../domain/mcp-grant.js';
import type { McpGrantRepository } from '../../../domain/mcp-grant.repository.js';

export interface McpGrantRepositoryWorld {
  readonly repository: McpGrantRepository;
  reset(): Promise<void>;
  /** The outbox rows written, oldest first. */
  events(): Promise<Array<{ type: string; payload: unknown }>>;
}

const ADA = '00000000-0000-7000-8000-0000000000a1';
const BOB = '00000000-0000-7000-8000-0000000000b2';
const hash = (n: number): string => n.toString(16).padStart(64, '0');

/** The suite both grant repositories pass (ADR-0103 §3, §7). */
export function mcpGrantRepositoryContract(make: () => Promise<McpGrantRepositoryWorld>): void {
  let world: McpGrantRepositoryWorld;
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = (): DomainContext => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const issued = (agentId: string, tokenHash: string, provider = 'acme-entra'): McpGrant =>
    expectOk(McpGrant.issue({ agentId, mcpClient: 'claude', clientId: 'https://claude.ai/oauth/claude-code-client-metadata', provider, subject: `subject-of-${agentId}`, scopes: ['mcp:tickets'], tokenHash }, ctx()));

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('McpGrantRepository contract', () => {
    it('gives a grant back by id, by its current and by a retired refresh token, every field as saved, and writes its events', async () => {
      const grant = issued(ADA, hash(1));
      expectOk(await world.repository.save(grant));
      const loaded = (await world.repository.findById(grant.id)).unwrap();
      expectOk(loaded.rotate(hash(1), hash(2), ctx()));
      expectOk(await world.repository.save(loaded));
      const byCurrent = (await world.repository.findByTokenHash(hash(2))).unwrap();
      expect(byCurrent.toSnapshot()).toEqual({ ...loaded.toSnapshot(), version: 2 });
      expect((await world.repository.findByTokenHash(hash(1))).unwrap().id).toBe(grant.id);
      expect((await world.repository.findByTokenHash(hash(9))).isNone()).toBe(true);
      expect((await world.events()).map((event) => event.type)).toEqual(['mcp.grant-issued']);
    });

    it('refuses a save on a stale version', async () => {
      const grant = issued(ADA, hash(1));
      expectOk(await world.repository.save(grant));
      const first = (await world.repository.findById(grant.id)).unwrap();
      const second = (await world.repository.findById(grant.id)).unwrap();
      expectOk(first.rotate(hash(1), hash(2), ctx()));
      expectOk(await world.repository.save(first));
      expectOk(second.rotate(hash(1), hash(3), ctx()));
      expect((await world.repository.save(second)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    });

    it('keeps one unrevoked grant per agent and client: a second is a conflict, until the first is revoked', async () => {
      const first = issued(ADA, hash(1));
      expectOk(await world.repository.save(first));
      expect((await world.repository.save(issued(ADA, hash(2)))).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      expectOk(await world.repository.save(issued(BOB, hash(3))));
      expect((await world.repository.findUnrevoked(ADA, 'claude')).unwrap().id).toBe(first.id);
      const loaded = (await world.repository.findById(first.id)).unwrap();
      loaded.revoke('REPLACED', ctx());
      expectOk(await world.repository.save(loaded));
      expect((await world.repository.findUnrevoked(ADA, 'claude')).isNone()).toBe(true);
      expectOk(await world.repository.save(issued(ADA, hash(4))));
    });

    it('replaces a grant in one unit of work: both writes or neither, so a lost race keeps the previous grant as it was', async () => {
      const first = issued(ADA, hash(1));
      expectOk(await world.repository.save(first));
      const stale = (await world.repository.findById(first.id)).unwrap();
      const current = (await world.repository.findById(first.id)).unwrap();
      current.revoke('REPLACED', ctx());
      const second = issued(ADA, hash(2));
      expectOk(await world.repository.issue(second, Some(current)));
      stale.revoke('REPLACED', ctx());
      expect((await world.repository.issue(issued(ADA, hash(3)), Some(stale))).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      expect((await world.repository.findUnrevoked(ADA, 'claude')).unwrap().id).toBe(second.id);
      expect((await world.repository.issue(issued(ADA, hash(4)), None)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
      expect((await world.repository.findByTokenHash(hash(4))).isNone()).toBe(true);
      expect((await world.events()).map((event) => event.type)).toEqual(['mcp.grant-issued', 'mcp.grant-revoked', 'mcp.grant-issued']);
    });

    it('rolls the revocation of the previous grant back when the new grant is refused after it (an Err returned inside the unit of work aborts it)', async () => {
      const first = issued(ADA, hash(1));
      const bob = issued(BOB, hash(3));
      expectOk(await world.repository.save(first));
      expectOk(await world.repository.save(bob));
      const current = (await world.repository.findById(first.id)).unwrap();
      current.revoke('REPLACED', ctx());
      // The revocation is written first and succeeds; the new grant reuses a stored id, so its insert answers Err(ConcurrencyError) after it.
      const clash = McpGrant.fromSnapshot({ ...issued(ADA, hash(2)).toSnapshot(), id: bob.id, version: 0 });

      expect((await world.repository.issue(clash, Some(current))).unwrapErr()).toBeInstanceOf(ConcurrencyError);

      const kept = (await world.repository.findById(first.id)).unwrap().toSnapshot();
      expect([kept.revokedAt, kept.revokedReason, kept.version]).toEqual([null, null, 1]);
      expect((await world.repository.findUnrevoked(ADA, 'claude')).unwrap().id).toBe(first.id);
      expect((await world.repository.findByTokenHash(hash(2))).isNone()).toBe(true);
      expect((await world.events()).map((event) => event.type)).toEqual(['mcp.grant-issued', 'mcp.grant-issued']);
    });

    it('lists the unrevoked grants of one agent only, newest first; a revoked one and another agent\'s are not listed', async () => {
      const older = issued(ADA, hash(1));
      expectOk(await world.repository.save(older));
      clock.advance({ seconds: 5 });
      const newer = expectOk(McpGrant.issue({ agentId: ADA, mcpClient: 'claude', clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', provider: 'acme-entra', subject: 'subject-of-ada', scopes: ['mcp:tickets'], tokenHash: hash(2) }, ctx()));
      // One unrevoked grant per agent and client: the older one is revoked by its replacement, so only the newer is listed.
      const replaced = (await world.repository.findById(older.id)).unwrap();
      replaced.revoke('REPLACED', ctx());
      expectOk(await world.repository.issue(newer, Some(replaced)));
      expectOk(await world.repository.save(issued(BOB, hash(3))));
      expect((await world.repository.listUnrevokedOf(ADA)).map((grant) => grant.id)).toEqual([newer.id]);
      expect(await world.repository.listUnrevokedOf('00000000-0000-7000-8000-0000000000c3')).toEqual([]);
    });

    it('revokes every unrevoked grant of a client or of a provider at once, with one event each, and then none', async () => {
      const ada = issued(ADA, hash(1), 'acme-entra');
      const bob = issued(BOB, hash(2), 'google');
      expectOk(await world.repository.save(ada));
      expectOk(await world.repository.save(bob));
      expect(expectOk(await world.repository.revokeUnrevoked({ provider: 'google' }, 'PROVIDER_DISABLED', ctx()))).toBe(1);
      expect((await world.repository.findById(bob.id)).unwrap().toSnapshot()).toMatchObject({ revokedReason: 'PROVIDER_DISABLED', revokedAt: clock.now() });
      expect((await world.repository.findById(ada.id)).unwrap().toSnapshot().revokedAt).toBeNull();
      expect(expectOk(await world.repository.revokeUnrevoked({ mcpClient: 'claude' }, 'CLIENT_DISABLED', ctx()))).toBe(1);
      expect(expectOk(await world.repository.revokeUnrevoked({ mcpClient: 'claude' }, 'CLIENT_DISABLED', ctx()))).toBe(0);
      const revoked = (await world.events()).filter((event) => event.type === 'mcp.grant-revoked').map((event) => event.payload);
      expect(revoked).toEqual([
        { grantId: bob.id, agentId: BOB, client: 'claude', reason: 'PROVIDER_DISABLED' },
        { grantId: ada.id, agentId: ADA, client: 'claude', reason: 'CLIENT_DISABLED' },
      ]);
    });
  });
}
