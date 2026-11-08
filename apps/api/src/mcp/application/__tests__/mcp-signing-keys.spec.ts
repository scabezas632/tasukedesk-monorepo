import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMcpSigningKeyRingRepository } from '../../../../test/in-memory/in-memory-mcp-signing-key-ring.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../test/support/tenant.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { MCP_KEY_ROTATION_GRACE_SECONDS, McpSigningKeyRing } from '../../domain/mcp-signing-key-ring.js';
import type { UnpublishedMcpSigningKey } from '../../domain/mcp-signing-key-ring.js';
import { McpSigningKeys } from '../mcp-signing-keys.js';
import type { McpSigningKeyFactory } from '../ports/mcp-signing-key-factory.js';

class CountingKeyFactory implements McpSigningKeyFactory {
  created = 0;
  constructor(private readonly canSeal = true) {}

  create(createdAt: Date): Promise<Result<UnpublishedMcpSigningKey, SecretSealingNotConfiguredError>> {
    if (!this.canSeal) return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
    this.created += 1;
    const kid = `k${this.created}`;
    return Promise.resolve(Ok({ kid, publicJwk: { kty: 'OKP', crv: 'Ed25519', x: `x-${kid}`, kid, alg: 'EdDSA', use: 'sig' }, privateKey: `sealed-${kid}` as SealedSecret, createdAt }));
  }
}

const world = (canSeal = true) => {
  const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
  const rings = new InMemoryMcpSigningKeyRingRepository();
  const factory = new CountingKeyFactory(canSeal);
  const keys = new McpSigningKeys({ rings, factory, clock, ids: new FakeIdGenerator() });
  return { clock, rings, factory, keys };
};

describe('McpSigningKeys (ADR-0103 §3, Firma)', () => {
  it('creates the organization\'s ring with its first key the first time a token is signed, and reuses it after', async () => {
    const { rings, factory, keys } = world();
    expect(rings.stored()).toBeUndefined();

    const first = expectOk(await keys.signingKey());
    const again = expectOk(await keys.signingKey());

    expect(first.kid).toBe('k1');
    expect(again.kid).toBe('k1');
    expect(factory.created).toBe(1);
    expect(rings.stored()?.keys.map((key) => key.kid)).toEqual(['k1']);
  });

  it('gives each organization a ring of its own: one organization\'s key never verifies another\'s token', async () => {
    const { keys } = world();
    const ours = expectOk(await keys.signingKey());

    const theirs = await inTenant(OTHER_TENANT_ID, async () => {
      expect((await keys.verifyingKey(ours.kid)).isNone()).toBe(true);
      return expectOk(await keys.signingKey());
    });

    expect(theirs.kid).not.toBe(ours.kid);
    expect((await keys.verifyingKey(theirs.kid)).isNone()).toBe(true);
    expect((await keys.verifyingKey(ours.kid)).unwrap().kid).toBe(ours.kid);
  });

  it('refuses to sign without a master key and stores nothing: never a key in the clear', async () => {
    const { rings, keys } = world(false);

    expectErr(await keys.signingKey(), SecretSealingNotConfiguredError);
    expectErr(await keys.rotate(), SecretSealingNotConfiguredError);
    expect(rings.stored()).toBeUndefined();
  });

  it('signs with the ring another replica created at the same moment, not with a second one', async () => {
    const { clock, rings, factory, keys } = world();
    const theirs = McpSigningKeyRing.first('00000000-0000-7000-8000-0000000000ff', { kid: 'theirs', publicJwk: { kid: 'theirs' }, privateKey: 'sealed-theirs' as SealedSecret, createdAt: clock.now() }, clock.now());
    const find = rings.find.bind(rings);
    let raced = false;
    rings.find = async () => {
      const found = await find();
      if (!raced) {
        raced = true;
        expectOk(await rings.save(theirs)); // the other replica wins between our read and our write
      }
      return found;
    };

    expect(expectOk(await keys.signingKey()).kid).toBe('theirs');
    expect(factory.created).toBe(1);
    expect(rings.stored()?.keys.map((key) => key.kid)).toEqual(['theirs']);
  });

  it('does not create a ring to verify a token: an organization that never signed one verifies nothing', async () => {
    const { rings, keys } = world();

    expect((await keys.verifyingKey('k1')).isNone()).toBe(true);
    expect(rings.stored()).toBeUndefined();
  });

  it('rotates: the new key signs once its grace ends, and the previous one keeps verifying', async () => {
    const { clock, keys } = world();
    expectOk(await keys.signingKey());

    const { key: next, generated } = expectOk(await keys.rotate());

    expect([next.kid, generated]).toEqual(['k2', true]);
    expect(expectOk(await keys.signingKey()).kid).toBe('k1');
    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS });
    expect(expectOk(await keys.signingKey()).kid).toBe('k2');
    expect((await keys.verifyingKey('k1')).isSome()).toBe(true);
  });

  it('answers the waiting key to a rotation asked during its grace, without generating another', async () => {
    const { factory, keys } = world();
    expectOk(await keys.signingKey());
    expectOk(await keys.rotate());

    expect(expectOk(await keys.rotate())).toMatchObject({ key: { kid: 'k2' }, generated: false });
    expect(factory.created).toBe(2);
  });

  it('creates the ring when the first thing asked of it is a rotation: its first key signs at once', async () => {
    const { clock, keys } = world();

    const { key, generated } = expectOk(await keys.rotate());

    expect([key.kid, generated]).toEqual(['k1', true]);
    expect(key.signsFrom).toEqual(clock.now());
  });
  it('answers a ConcurrencyError, and keeps one rotation, when two rotations race from the same reading (R3-rotate-conflict)', async () => {
    const { keys, rings } = world();
    expectOk(await keys.signingKey());
    const outcomes = await Promise.all([keys.rotate(), keys.rotate()]);
    expect(outcomes.filter((outcome) => outcome.isOk())).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.isErr())?.unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect(rings.stored()?.keys).toHaveLength(2);
  });
});
