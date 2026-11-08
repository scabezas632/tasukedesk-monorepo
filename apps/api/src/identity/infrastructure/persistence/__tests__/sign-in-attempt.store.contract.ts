import { beforeEach, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { SignInAttempt, SignInAttemptStore } from '../../../application/ports/oidc-sign-in.js';

export interface SignInAttemptStoreWorld {
  readonly store: SignInAttemptStore;
  reset(): Promise<void>;
}

const at = (seconds: number): Date => new Date(TTL_SAFE_EPOCH.getTime() + seconds * 1000);
const attempt = (stateHash: string): SignInAttempt => ({
  stateHash, tenantId: TEST_TENANT_ID, providerId: '00000000-0000-7000-8000-0000000000a1', redirectUri: 'https://acme.desk.example.com/cb',
  nonceHash: 'n'.repeat(64), codeVerifier: 'v1.k.sealed.verifier' as SealedSecret, createdAt: at(0), expiresAt: at(600),
});

/** The suite both the in-memory and the Mongo store must pass (ADR-0046 §3: single use, a few minutes). */
export function signInAttemptStoreContract(make: () => Promise<SignInAttemptStoreWorld>): void {
  let world: SignInAttemptStoreWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('SignInAttemptStore contract', () => {
    // F46: every test starts from an empty store; a world whose reset does not reach the store it hands out shares state between tests.
    it('holds no attempt once the world is reset', async () => {
      await world.store.save(attempt('f'.repeat(64)));
      await world.reset();
      expect((await world.store.consume('f'.repeat(64), at(1))).isNone()).toBe(true);
    });

    it('gives the attempt back once, every field as it was saved', async () => {
      await world.store.save(attempt('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(1))).unwrap()).toEqual(attempt('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(2))).isNone()).toBe(true);
    });

    it('gives back the MCP authorization an attempt was started for (ADR-0103 §2, purpose MCP_AUTHORIZATION)', async () => {
      const forMcp = { ...attempt('d'.repeat(64)), mcpAuthorization: 'r'.repeat(64) };
      await world.store.save(forMcp);
      expect((await world.store.consume('d'.repeat(64), at(1))).unwrap()).toEqual(forMcp);
    });

    it('gives back the digest of the setup code an attempt started with (ADR-0052)', async () => {
      const claim = { ...attempt('e'.repeat(64)), setupCodeHash: 's'.repeat(64) };
      await world.store.save(claim);
      expect((await world.store.consume('e'.repeat(64), at(1))).unwrap()).toEqual(claim);
    });

    it('gives back the agent a link attempt is bound to (ADR-0102 §4.4)', async () => {
      const linking = { ...attempt('c'.repeat(64)), linkAgentId: '00000000-0000-7000-8000-0000000000b7' };
      await world.store.save(linking);
      expect((await world.store.consume('c'.repeat(64), at(1))).unwrap()).toEqual(linking);
    });

    it('gives back the digest of the agent invitation an attempt started with (ADR-0069)', async () => {
      const invited = { ...attempt('f'.repeat(64)), invitationHash: 'i'.repeat(64) };
      await world.store.save(invited);
      expect((await world.store.consume('f'.repeat(64), at(1))).unwrap()).toEqual(invited);
    });

    it('gives nothing for an unknown state, or an attempt that expired', async () => {
      await world.store.save(attempt('b'.repeat(64)));
      expect((await world.store.consume('c'.repeat(64), at(1))).isNone()).toBe(true);
      expect((await world.store.consume('b'.repeat(64), at(600))).isNone()).toBe(true);
    });

    it('gives the attempt to exactly one of two concurrent returns', async () => {
      await world.store.save(attempt('d'.repeat(64)));
      const [first, second] = await Promise.all([world.store.consume('d'.repeat(64), at(1)), world.store.consume('d'.repeat(64), at(1))]);
      expect([first.isSome(), second.isSome()].filter(Boolean)).toHaveLength(1);
    });
  });
}
