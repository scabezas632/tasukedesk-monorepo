import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** One setup code of an organization that has no administrator yet (ADR-0052 §4): only its SHA-256, never the code itself. */
export interface SetupCodeEntry {
  readonly hash: string;
  readonly tenantId: TenantId;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/**
 * The setup codes of the organizations (ADR-0052 §4), kept in the directory database: they are asked for before anybody of the organization signed in. Every boot of
 * an unclaimed installation adds one, so several can be valid at once (several replicas); the claim burns them all.
 */
export interface SetupCodeStore {
  add(entry: SetupCodeEntry): Promise<void>;
  /** Whether `hash` is a code of the organization that has not expired at `now`. */
  isValid(hash: string, tenantId: TenantId, now: Date): Promise<boolean>;
  /**
   * Burns the code: `true` when `hash` was a valid code of the organization, and then every code of it is gone. Atomic: of two claims with one code exactly one wins.
   * Joins the unit of work it is called in, so a claim that fails after it gives the code back.
   */
  consume(hash: string, tenantId: TenantId, now: Date): Promise<boolean>;
  /** Forgets every code of the organization (it has an administrator). */
  clear(tenantId: TenantId): Promise<void>;
}

/** The randomness and the digest of the setup codes. */
export interface SetupCodeSecrets {
  /** A fresh code in its canonical form (`SETUP_CODE_LENGTH` characters of `SETUP_CODE_ALPHABET`, 150 random bits). */
  generate(): string;
  /** SHA-256, hex, of a canonical code: how it is kept and compared. */
  digestOf(code: string): string;
}
