import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { MCP_KEY_ROTATION_GRACE_SECONDS, MCP_RETIRED_KEY_RETENTION_SECONDS, McpSigningKeyRing } from '../mcp-signing-key-ring.js';
import type { UnpublishedMcpSigningKey } from '../mcp-signing-key-ring.js';

const RING_ID = '00000000-0000-7000-8000-0000000000a1';
const keyOf = (kid: string, createdAt: Date): UnpublishedMcpSigningKey => ({
  kid,
  publicJwk: { kty: 'OKP', crv: 'Ed25519', x: `x-${kid}`, kid, alg: 'EdDSA', use: 'sig' },
  privateKey: `sealed-${kid}` as SealedSecret,
  createdAt,
});

describe('McpSigningKeyRing (ADR-0103 §3, Firma)', () => {
  const start = () => {
    const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
    const ring = McpSigningKeyRing.first(RING_ID, keyOf('k1', clock.now()), clock.now());
    return { clock, ring };
  };

  it('signs with its first key at once: nobody holds anything of it yet', () => {
    const { clock, ring } = start();

    expect(ring.signingKey(clock.now()).kid).toBe('k1');
    expect(ring.verifyingKey('k1', clock.now())?.kid).toBe('k1');
    expect(ring.version).toBe(0);
  });

  it('keeps signing with the previous key until a rotated key has waited its grace', () => {
    const { clock, ring } = start();
    clock.advance({ minutes: 30 * 24 * 60 });

    const next = ring.rotate(keyOf('k2', clock.now()), clock.now());

    expect(next.kid).toBe('k2');
    expect(next.signsFrom).toEqual(new Date(clock.now().getTime() + MCP_KEY_ROTATION_GRACE_SECONDS * 1000));
    expect(ring.signingKey(clock.now()).kid).toBe('k1');
    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS - 1 });
    expect(ring.signingKey(clock.now()).kid).toBe('k1');
    clock.advance({ seconds: 1 });
    expect(ring.signingKey(clock.now()).kid).toBe('k2');
  });

  it('verifies with a rotated key that waits its grace: a replica whose clock runs ahead may already sign with it', () => {
    const { clock, ring } = start();
    ring.rotate(keyOf('k2', clock.now()), clock.now());

    expect(ring.verifyingKey('k2', clock.now())?.kid).toBe('k2');
  });

  it('answers the waiting key to a rotation asked during its grace, and adds none', () => {
    const { clock, ring } = start();
    ring.rotate(keyOf('k2', clock.now()), clock.now());
    clock.advance({ seconds: 30 });

    expect(ring.rotationPending(clock.now())?.kid).toBe('k2');
    expect(ring.rotate(keyOf('k3', clock.now()), clock.now()).kid).toBe('k2');
    expect(ring.keys.map((key) => key.kid)).toEqual(['k2', 'k1']);
  });

  it('keeps verifying with a retired key until every token it signed has expired, then no more', () => {
    const { clock, ring } = start();
    ring.rotate(keyOf('k2', clock.now()), clock.now());
    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS }); // k2 signs from now: k1 is retired

    clock.advance({ seconds: MCP_RETIRED_KEY_RETENTION_SECONDS - 1 });
    expect(ring.verifyingKey('k1', clock.now())?.kid).toBe('k1');
    clock.advance({ seconds: 1 });
    expect(ring.verifyingKey('k1', clock.now())).toBeUndefined();
    expect(ring.verifyingKey('k2', clock.now())?.kid).toBe('k2');
  });

  it('keeps a retired key whose tokens may still live past the retention of an older one', () => {
    const { clock, ring } = start();
    ring.rotate(keyOf('k2', clock.now()), clock.now());
    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS }); // k1 retired
    ring.rotate(keyOf('k3', clock.now()), clock.now());
    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS }); // k2 retired

    expect(ring.signingKey(clock.now()).kid).toBe('k3');
    expect(ring.verifyingKey('k1', clock.now())?.kid).toBe('k1'); // 10 of its 16 minutes gone
    expect(ring.verifyingKey('k2', clock.now())?.kid).toBe('k2');
  });

  it('drops the keys that verify nothing any more when it rotates, and keeps the others', () => {
    const { clock, ring } = start();
    ring.rotate(keyOf('k2', clock.now()), clock.now());
    clock.advance({ seconds: MCP_KEY_ROTATION_GRACE_SECONDS + MCP_RETIRED_KEY_RETENTION_SECONDS });

    ring.rotate(keyOf('k3', clock.now()), clock.now());

    expect(ring.keys.map((key) => key.kid)).toEqual(['k3', 'k2']);
  });

  it('never drops the key that signs, however old it is', () => {
    const { clock, ring } = start();
    clock.advance({ minutes: 400 * 24 * 60 });

    ring.rotate(keyOf('k2', clock.now()), clock.now());

    expect(ring.keys.map((key) => key.kid)).toEqual(['k2', 'k1']);
    expect(ring.signingKey(clock.now()).kid).toBe('k1');
  });

  it('does not verify with a kid it never held', () => {
    const { clock, ring } = start();

    expect(ring.verifyingKey('unknown', clock.now())).toBeUndefined();
  });

  it('reads back from its snapshot exactly as it was', () => {
    const { clock, ring } = start();
    ring.rotate(keyOf('k2', clock.now()), clock.now());

    const again = McpSigningKeyRing.fromSnapshot(ring.toSnapshot());

    expect(again.toSnapshot()).toEqual(ring.toSnapshot());
    expect(again.signingKey(clock.now()).kid).toBe('k1');
  });

  it('refuses a snapshot without keys: a ring always has one that signs', () => {
    expect(() => McpSigningKeyRing.fromSnapshot({ id: RING_ID, version: 1, keys: [] })).toThrow();
  });
});
