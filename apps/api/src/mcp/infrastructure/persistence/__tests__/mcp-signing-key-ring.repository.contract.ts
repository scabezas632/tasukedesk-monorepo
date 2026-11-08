import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { McpSigningKeyRing } from '../../../domain/mcp-signing-key-ring.js';
import type { UnpublishedMcpSigningKey } from '../../../domain/mcp-signing-key-ring.js';
import type { McpSigningKeyRingRepository } from '../../../domain/mcp-signing-key-ring.repository.js';

export interface McpSigningKeyRingRepositoryWorld {
  readonly repository: McpSigningKeyRingRepository;
  reset(): Promise<void>;
}

const RING_ID = '00000000-0000-7000-8000-0000000000a1';
const OTHER_RING_ID = '00000000-0000-7000-8000-0000000000a2';
const keyOf = (kid: string, createdAt: Date): UnpublishedMcpSigningKey => ({
  kid,
  publicJwk: { kty: 'OKP', crv: 'Ed25519', x: `x-${kid}`, kid, alg: 'EdDSA', use: 'sig' },
  privateKey: `v1.sealed-${kid}` as SealedSecret,
  createdAt,
});

/** The suite both the in-memory and the Mongo MCP key ring repository must pass (ADR-0103 §3, Firma). */
export function mcpSigningKeyRingRepositoryContract(make: () => Promise<McpSigningKeyRingRepositoryWorld>): void {
  let world: McpSigningKeyRingRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
  const firstRing = (id = RING_ID, kid = 'k1') => McpSigningKeyRing.first(id, keyOf(kid, clock.now()), clock.now());
  const reload = async (): Promise<McpSigningKeyRing> => (await world.repository.find()).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None while the organization never signed a token', async () => {
    expect((await world.repository.find()).isNone()).toBe(true);
  });

  it('stores a new ring and reads it back whole', async () => {
    const ring = firstRing();
    expectOk(await world.repository.save(ring));

    expect((await reload()).toSnapshot()).toEqual({ ...ring.toSnapshot(), version: 1 });
  });

  it('keeps a rotation, with when each key signs from', async () => {
    expectOk(await world.repository.save(firstRing()));
    const ring = await reload();
    ring.rotate(keyOf('k2', clock.now()), clock.now());
    expectOk(await world.repository.save(ring));

    const stored = (await reload()).toSnapshot();
    expect(stored).toEqual({ ...ring.toSnapshot(), version: 2 });
    expect(stored.keys.map((key) => key.kid)).toEqual(['k2', 'k1']);
  });

  it('refuses a stale write with ConcurrencyError and writes nothing', async () => {
    expectOk(await world.repository.save(firstRing()));
    const first = await reload();
    const second = await reload();
    first.rotate(keyOf('k2', clock.now()), clock.now());
    expectOk(await world.repository.save(first));

    second.rotate(keyOf('k3', clock.now()), clock.now());
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await reload()).keys.map((key) => key.kid)).toEqual(['k2', 'k1']);
  });

  it('refuses a second ring of the same organization created at the same time, and keeps the first', async () => {
    expectOk(await world.repository.save(firstRing()));

    expectErr(await world.repository.save(firstRing(OTHER_RING_ID, 'other')), ConcurrencyError);
    expect((await reload()).keys.map((key) => key.kid)).toEqual(['k1']);
  });

  it('keeps each organization to its own ring (ADR-0030)', async () => {
    expectOk(await world.repository.save(firstRing()));

    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.find()).isNone()).toBe(true);
      expectOk(await world.repository.save(firstRing(OTHER_RING_ID, 'other')));
      expect((await reload()).keys.map((key) => key.kid)).toEqual(['other']);
    });
    expect((await reload()).keys.map((key) => key.kid)).toEqual(['k1']);
  });
}
