import { beforeEach, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { McpAuthorizationCode, McpAuthorizationCodeStore, McpAuthorizationTransaction, McpAuthorizationTransactionStore } from '../../../application/ports/mcp-authorization.js';

const at = (seconds: number): Date => new Date(TTL_SAFE_EPOCH.getTime() + seconds * 1000);
const ADA = { agentId: '00000000-0000-7000-8000-0000000000a1', provider: 'acme-entra', subject: 'subject-of-ada' } as const;

const transaction = (idHash: string): McpAuthorizationTransaction => ({
  idHash,
  tenantId: TEST_TENANT_ID,
  clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
  mcpClient: 'claude',
  redirectUri: 'http://127.0.0.1:5000/callback',
  codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  state: 'client-state',
  scopes: ['mcp:tickets'],
  resource: 'https://acme.desk.example.com/v1/mcp',
  issuer: 'https://acme.desk.example.com',
  createdAt: at(0),
  expiresAt: at(600),
  browserHash: 'f'.repeat(64),
});

export interface McpAuthorizationTransactionStoreWorld {
  readonly store: McpAuthorizationTransactionStore;
  reset(): Promise<void>;
}

/** The suite both transaction stores pass (ADR-0103 §2: bound once, decided once, alive ten minutes). */
export function mcpAuthorizationTransactionStoreContract(make: () => Promise<McpAuthorizationTransactionStoreWorld>): void {
  let world: McpAuthorizationTransactionStoreWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('McpAuthorizationTransactionStore contract', () => {
    it('gives the transaction back, every field as it was saved, while it is alive', async () => {
      await world.store.save(transaction('a'.repeat(64)));
      expect((await world.store.find('a'.repeat(64), at(1))).unwrap()).toEqual(transaction('a'.repeat(64)));
      expect((await world.store.find('a'.repeat(64), at(600))).isNone()).toBe(true);
      expect((await world.store.find('b'.repeat(64), at(1))).isNone()).toBe(true);
    });

    it('binds an identity once, with its CSRF digest, and never to an expired transaction', async () => {
      await world.store.save(transaction('a'.repeat(64)));
      expect(await world.store.bindIdentity('a'.repeat(64), ADA, 'c'.repeat(64), at(1))).toBe(true);
      expect(await world.store.bindIdentity('a'.repeat(64), { ...ADA, agentId: '00000000-0000-7000-8000-0000000000b2' }, 'd'.repeat(64), at(2))).toBe(false);
      expect((await world.store.find('a'.repeat(64), at(3))).unwrap()).toEqual({ ...transaction('a'.repeat(64)), identity: ADA, csrfHash: 'c'.repeat(64) });
      await world.store.save(transaction('e'.repeat(64)));
      expect(await world.store.bindIdentity('e'.repeat(64), ADA, 'c'.repeat(64), at(600))).toBe(false);
    });

    it('is consumed once with the CSRF digest of its identity, and only then', async () => {
      await world.store.save(transaction('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), 'c'.repeat(64), at(1))).isNone()).toBe(true); // no identity yet
      await world.store.bindIdentity('a'.repeat(64), ADA, 'c'.repeat(64), at(1));
      expect((await world.store.consume('a'.repeat(64), 'x'.repeat(64), at(2))).isNone()).toBe(true);
      const [first, second] = await Promise.all([world.store.consume('a'.repeat(64), 'c'.repeat(64), at(2)), world.store.consume('a'.repeat(64), 'c'.repeat(64), at(2))]);
      expect([first?.isSome(), second?.isSome()].filter(Boolean)).toHaveLength(1);
      expect((await world.store.find('a'.repeat(64), at(3))).isNone()).toBe(true);
    });

    it('is cancelled once while no sign-in bound it, never after, and never once expired', async () => {
      await world.store.save(transaction('a'.repeat(64)));
      const [first, second] = await Promise.all([world.store.cancel('a'.repeat(64), at(1)), world.store.cancel('a'.repeat(64), at(1))]);
      expect([first?.isSome(), second?.isSome()].filter(Boolean)).toHaveLength(1);
      expect((await world.store.find('a'.repeat(64), at(2))).isNone()).toBe(true);
      await world.store.save(transaction('b'.repeat(64)));
      await world.store.bindIdentity('b'.repeat(64), ADA, 'c'.repeat(64), at(1));
      expect((await world.store.cancel('b'.repeat(64), at(2))).isNone()).toBe(true);
      await world.store.save(transaction('e'.repeat(64)));
      expect((await world.store.cancel('e'.repeat(64), at(600))).isNone()).toBe(true);
    });
  });
}

const code = (codeHash: string): McpAuthorizationCode => ({
  codeHash,
  clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
  mcpClient: 'claude',
  redirectUri: 'http://127.0.0.1:5000/callback',
  codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  resource: 'https://acme.desk.example.com/v1/mcp',
  scopes: ['mcp:tickets'],
  identity: ADA,
  createdAt: at(0),
  expiresAt: at(60),
});

export interface McpAuthorizationCodeStoreWorld {
  readonly store: McpAuthorizationCodeStore;
  reset(): Promise<void>;
}

/** The suite both code stores pass (ADR-0103 §4: single use, 60 s, a second presentation names the grant it issued). */
export function mcpAuthorizationCodeStoreContract(make: () => Promise<McpAuthorizationCodeStoreWorld>): void {
  let world: McpAuthorizationCodeStoreWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('McpAuthorizationCodeStore contract', () => {
    it('redeems a live code once, every field as it was saved', async () => {
      await world.store.save(code('a'.repeat(64)));
      expect(await world.store.redeem('a'.repeat(64), at(59))).toEqual({ kind: 'REDEEMED', code: code('a'.repeat(64)) });
      expect(await world.store.redeem('a'.repeat(64), at(59))).toEqual({ kind: 'ALREADY_USED', grantId: null });
    });

    it('shows a live, unused code without spending it, and no code once spent or expired', async () => {
      await world.store.save(code('a'.repeat(64)));
      expect((await world.store.peek('a'.repeat(64), at(1))).unwrap()).toEqual(code('a'.repeat(64)));
      expect(await world.store.redeem('a'.repeat(64), at(1))).toEqual({ kind: 'REDEEMED', code: code('a'.repeat(64)) });
      expect((await world.store.peek('a'.repeat(64), at(2))).isNone()).toBe(true);
      await world.store.save(code('b'.repeat(64)));
      expect((await world.store.peek('b'.repeat(64), at(60))).isNone()).toBe(true);
      expect((await world.store.peek('c'.repeat(64), at(1))).isNone()).toBe(true);
    });

    it('names the grant a used code issued, for its second presentation to revoke', async () => {
      await world.store.save(code('a'.repeat(64)));
      await world.store.redeem('a'.repeat(64), at(1));
      await world.store.issued('a'.repeat(64), '00000000-0000-7000-8000-00000000c0de');
      expect(await world.store.redeem('a'.repeat(64), at(2))).toEqual({ kind: 'ALREADY_USED', grantId: '00000000-0000-7000-8000-00000000c0de' });
    });

    it('knows no code that expired unused, nor one never issued', async () => {
      await world.store.save(code('a'.repeat(64)));
      expect(await world.store.redeem('a'.repeat(64), at(60))).toEqual({ kind: 'UNKNOWN' });
      expect(await world.store.redeem('b'.repeat(64), at(1))).toEqual({ kind: 'UNKNOWN' });
    });

    it('tells the redemption that records its grant whether the code was presented again meanwhile (the second use revokes what it issued)', async () => {
      await world.store.save(code('a'.repeat(64)));
      await world.store.redeem('a'.repeat(64), at(1));
      expect(await world.store.issued('a'.repeat(64), '00000000-0000-7000-8000-00000000c0de')).toEqual({ presentedAgain: false });
      await world.store.save(code('b'.repeat(64)));
      await world.store.redeem('b'.repeat(64), at(1));
      expect(await world.store.redeem('b'.repeat(64), at(2))).toEqual({ kind: 'ALREADY_USED', grantId: null });
      expect(await world.store.issued('b'.repeat(64), '00000000-0000-7000-8000-00000000c0df')).toEqual({ presentedAgain: true });
    });

    it('lets exactly one of two concurrent presentations redeem a code', async () => {
      await world.store.save(code('a'.repeat(64)));
      const outcomes = await Promise.all([world.store.redeem('a'.repeat(64), at(1)), world.store.redeem('a'.repeat(64), at(1))]);
      expect(outcomes.map((outcome) => outcome.kind).sort()).toEqual(['ALREADY_USED', 'REDEEMED']);
    });
  });
}
