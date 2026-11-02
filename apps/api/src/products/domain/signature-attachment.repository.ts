import type { Option } from '../../shared/kernel/result.js';
import type { SignatureAttachment } from './signature-attachment.js';

/** How many detached files, and how many bytes, a retention would purge (ADR-0072 §10: what a run that only reports logs). */
export interface ExpirableSignatureTotals {
  readonly count: number;
  readonly bytes: number;
}

/**
 * The `product_signature_attachments` collection (ADR-0087 §5), in the organization of the context. Writes join the unit of work they are called in.
 *
 * A file the retention purges (ADR-0072 §7-§8) is claimed (`EXPIRING`) and then marked `EXPIRED`: its row stays, without name nor SHA-256, so its id still
 * names a file, one that is gone. From the claim on, `listOf` and `find` no longer return it (its bytes are being deleted, or are); `isPurged` tells it apart.
 */
export interface SignatureAttachmentRepository {
  add(file: SignatureAttachment): Promise<void>;
  /** The kept files of a product's signature, attached or detached, in the order of their ids (the order they were uploaded); a value that is not an id names none. */
  listOf(productId: string): Promise<SignatureAttachment[]>;
  /** One kept file of a product's signature, attached or detached, by its id in any letter case; `None` for a value that is not an id, a file of another product or a purged one. */
  find(productId: string, attachmentId: string): Promise<Option<SignatureAttachment>>;
  /** Whether this product's file was purged or is being purged (`EXPIRING` or `EXPIRED`): it answers expired, not not found; false for any other value. */
  isPurged(productId: string, attachmentId: string): Promise<boolean>;
  /** Records that the signature stopped having it (idempotent: a second call keeps the first instant). Its row and its bytes stay until its retention runs out. */
  markDetached(productId: string, attachmentId: string, at: Date): Promise<void>;
  /** Up to `limit` kept files of every product of the organization detached before `detachedBefore`, oldest detachment first. Never one still in a signature, nor one of `excluding`. */
  findExpirable(detachedBefore: Date, limit: number, excluding?: ReadonlySet<string>): Promise<SignatureAttachment[]>;
  /** How many files `findExpirable` would find without a limit, and their bytes. */
  countExpirable(detachedBefore: Date, excluding?: ReadonlySet<string>): Promise<ExpirableSignatureTotals>;
  /** Up to `limit` files a run claimed and did not finish (`EXPIRING`), oldest detachment first. */
  findExpiring(limit: number): Promise<SignatureAttachment[]>;
  /** Claims a kept detached file for its purge (conditional, kept → `EXPIRING`); false when it is not one (another run claimed it first, it is in the signature, it is gone). */
  claimForExpiry(attachmentId: string): Promise<boolean>;
  /** Gives a claim back (`EXPIRING` → kept); false when the file is not claimed. */
  releaseExpiryClaim(attachmentId: string): Promise<boolean>;
  /** `EXPIRING` → `EXPIRED` at `at`, deleting its name and its SHA-256 (ADR-0072 §8); false when the file is not claimed. */
  markExpired(attachmentId: string, at: Date): Promise<boolean>;
}
