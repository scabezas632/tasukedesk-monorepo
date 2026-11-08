import type { SealedSecret } from '../../shared/kernel/sealed-secret.js';

/** ADR-0103 §3 (open question 2, decided): an MCP access token lives 15 minutes, like `tasuke-api`. */
export const MCP_ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/**
 * How long a rotated key waits before it signs (ADR-0103 §3, Firma; mirrors F50 of the client key set): ten minutes, twice the five-minute cache of a key set, so a
 * replica or a verifier that read the ring just before the rotation knows the new key before any token carries it.
 */
export const MCP_KEY_ROTATION_GRACE_SECONDS = 10 * 60;
/** How long a key that stopped signing keeps verifying: the life of the last token it signed, plus a minute for the clocks of the replicas. */
export const MCP_RETIRED_KEY_RETENTION_SECONDS = MCP_ACCESS_TOKEN_TTL_SECONDS + 60;

/** An Ed25519 key pair of the organization's MCP key ring: the public half as a JWK, the private half sealed (ADR-0046 §4). */
export interface McpSigningKey {
  /** Random, not secret: the `kid` of the public JWK and of every token signed with it. */
  readonly kid: string;
  /** The public JWK (`kty: OKP`, `crv: Ed25519`, `x`, `kid`, `alg: EdDSA`, `use: sig`). */
  readonly publicJwk: Readonly<Record<string, string>>;
  readonly privateKey: SealedSecret;
  readonly createdAt: Date;
  /** When the key starts signing, set once as it joins the ring: the first key at once, a rotated one when its grace ends. */
  readonly signsFrom: Date;
}

/** A key just generated, not in a ring yet: joining the ring decides when it starts signing. */
export type UnpublishedMcpSigningKey = Omit<McpSigningKey, 'signsFrom'>;

export interface McpSigningKeyRingSnapshot {
  readonly id: string;
  readonly version: number;
  /** Newest first. Never empty. */
  readonly keys: readonly McpSigningKey[];
}

const plus = (at: Date, seconds: number): Date => new Date(at.getTime() + seconds * 1000);

/**
 * The key ring the MCP signs its access tokens with (ADR-0103 §3, Firma), one per organization. It follows the client key set (ADR-0046 §3, F50): the first key
 * signs at once; a rotated key waits `MCP_KEY_ROTATION_GRACE_SECONDS` while the previous one keeps signing; a key that stopped signing keeps verifying for
 * `MCP_RETIRED_KEY_RETENTION_SECONDS`, the life of the tokens it signed, and is dropped by the next rotation after that. The key that signs is never dropped.
 */
export class McpSigningKeyRing {
  private constructor(
    readonly id: string,
    readonly version: number,
    private ring: readonly McpSigningKey[],
  ) {}

  /** A new ring with its first key, which signs from `now`. */
  static first(id: string, key: UnpublishedMcpSigningKey, now: Date): McpSigningKeyRing {
    return new McpSigningKeyRing(id, 0, [{ ...key, signsFrom: now }]);
  }

  static fromSnapshot(snapshot: McpSigningKeyRingSnapshot): McpSigningKeyRing {
    if (snapshot.keys.length === 0) throw new Error(`The stored MCP key ring ${snapshot.id} is corrupt: it has no key`);
    return new McpSigningKeyRing(snapshot.id, snapshot.version, [...snapshot.keys]);
  }

  get keys(): readonly McpSigningKey[] {
    return this.ring;
  }

  /** The key that signs at `now`: the newest one whose grace ended, or, when none has, the oldest. */
  signingKey(now: Date): McpSigningKey {
    const ready = this.ring.find((key) => key.signsFrom.getTime() <= now.getTime());
    return ready ?? (this.ring.at(-1) as McpSigningKey);
  }

  /** The key a token with this `kid` is verified with at `now`, or `undefined` when the ring does not hold it or it verifies nothing any more. */
  verifyingKey(kid: string, now: Date): McpSigningKey | undefined {
    const key = this.ring.find((candidate) => candidate.kid === kid);
    return key !== undefined && this.verifies(key, now) ? key : undefined;
  }

  /** A rotated key still waiting for its grace, if there is one. */
  rotationPending(now: Date): McpSigningKey | undefined {
    const newest = this.ring[0];
    return newest !== undefined && newest.signsFrom.getTime() > now.getTime() ? newest : undefined;
  }

  /**
   * Adds `key`, which signs once its grace ends, and drops the keys that verify nothing any more. During the grace of a previous rotation it adds nothing and
   * answers the waiting key: rotating twice in a row must not leave a key that never signs. Answers the key that will sign next.
   */
  rotate(key: UnpublishedMcpSigningKey, now: Date): McpSigningKey {
    const pending = this.rotationPending(now);
    if (pending !== undefined) return pending;
    const added: McpSigningKey = { ...key, signsFrom: plus(now, MCP_KEY_ROTATION_GRACE_SECONDS) };
    this.ring = [added, ...this.ring.filter((kept) => this.verifies(kept, now))];
    return added;
  }

  toSnapshot(): McpSigningKeyRingSnapshot {
    return { id: this.id, version: this.version, keys: this.ring };
  }

  /** Whether `key` still verifies at `now`: until `MCP_RETIRED_KEY_RETENTION_SECONDS` after the first newer key started signing (a waiting key retires nothing). */
  private verifies(key: McpSigningKey, now: Date): boolean {
    const successors = this.ring.filter((other) => other.signsFrom.getTime() > key.signsFrom.getTime() && other.signsFrom.getTime() <= now.getTime());
    if (successors.length === 0) return true;
    const retiredAt = Math.min(...successors.map((other) => other.signsFrom.getTime()));
    return now.getTime() < retiredAt + MCP_RETIRED_KEY_RETENTION_SECONDS * 1000;
  }
}
