import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { McpSigningKeyRing } from '../domain/mcp-signing-key-ring.js';
import type { McpSigningKey } from '../domain/mcp-signing-key-ring.js';
import type { McpSigningKeyRingRepository } from '../domain/mcp-signing-key-ring.repository.js';
import type { McpSigningKeyFactory } from './ports/mcp-signing-key-factory.js';

/** What a rotation answers: the ring, the key that signs next and whether this rotation generated it (false: it was waiting, or another replica made it). */
export interface McpSigningKeyRotationOutcome {
  readonly ringId: string;
  readonly key: McpSigningKey;
  readonly generated: boolean;
}

export interface McpSigningKeysDeps {
  readonly rings: McpSigningKeyRingRepository;
  readonly factory: McpSigningKeyFactory;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * The MCP key ring of the organization of the context (ADR-0103 §3, Firma; one per organization, decided 2026-11-07). The ring is created by the first token the
 * organization's MCP signs: its first key signs at once. Verifying never creates it. Without a master key nothing is generated nor stored (a typed refusal).
 */
export class McpSigningKeys {
  constructor(private readonly deps: McpSigningKeysDeps) {}

  /** The key that signs now, creating the ring on its first use. Two replicas creating it at once keep the first one stored. */
  async signingKey(): Promise<Result<McpSigningKey, SecretSealingNotConfiguredError>> {
    const ring = await this.ring();
    if (ring.isErr()) return ring;
    return Ok(ring.unwrap().ring.signingKey(this.deps.clock.now()));
  }

  /** The key a token with this `kid` verifies with now; None when the organization never signed a token, or the key is unknown or verifies nothing any more. */
  async verifyingKey(kid: string): Promise<Option<McpSigningKey>> {
    const found = await this.deps.rings.find();
    if (found.isNone()) return None;
    const key = found.unwrap().verifyingKey(kid, this.deps.clock.now());
    return key === undefined ? None : Some(key);
  }

  /**
   * Rotates the ring: a new key signs once its grace ends, the previous one keeps signing meanwhile and verifying after. During the grace of a previous rotation it
   * generates nothing and answers the waiting key. A ring that does not exist yet is created, and its first key signs at once. Answers the key that signs next.
   */
  async rotate(): Promise<Result<McpSigningKeyRotationOutcome, SecretSealingNotConfiguredError | ConcurrencyError>> {
    const now = this.deps.clock.now();
    const found = await this.deps.rings.find();
    if (found.isNone()) {
      const created = await this.ring();
      if (created.isErr()) return created;
      const { ring, generated } = created.unwrap();
      return Ok({ ringId: ring.id, key: ring.signingKey(now), generated });
    }
    const ring = found.unwrap();
    const pending = ring.rotationPending(now);
    if (pending !== undefined) return Ok({ ringId: ring.id, key: pending, generated: false });
    const key = await this.deps.factory.create(now);
    if (key.isErr()) return key;
    const next = ring.rotate(key.unwrap(), now);
    const saved = await this.deps.rings.save(ring);
    if (saved.isErr()) return saved;
    return Ok({ ringId: ring.id, key: next, generated: true });
  }

  private async ring(): Promise<Result<{ readonly ring: McpSigningKeyRing; readonly generated: boolean }, SecretSealingNotConfiguredError>> {
    const found = await this.deps.rings.find();
    if (found.isSome()) return Ok({ ring: found.unwrap(), generated: false });
    const now = this.deps.clock.now();
    const key = await this.deps.factory.create(now);
    if (key.isErr()) return key;
    const ring = McpSigningKeyRing.first(this.deps.ids.next(), key.unwrap(), now);
    const saved = await this.deps.rings.save(ring);
    if (saved.isOk()) return Ok({ ring, generated: true });
    // Another replica created the organization's ring between our read and our write: its key is the one that signs.
    const stored = await this.deps.rings.find();
    if (stored.isNone()) throw new Error('The MCP key ring was refused as a second ring, yet none is stored');
    return Ok({ ring: stored.unwrap(), generated: false });
  }
}
