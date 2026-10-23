import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CannedResponseNameTakenError } from './canned-response.errors.js';
import type { CannedResponse, CannedResponseOwner } from './canned-response.js';

/** The owner of a scope inside its product (ADR-0080 §6): the key of the uniqueness of titles and shortcuts, and of the limits. */
export interface CannedResponseOwnerKey {
  readonly productId: string;
  readonly owner: CannedResponseOwner;
}

/** A title (by `cannedResponseTitleKey`) and a shortcut to look for among the ACTIVE replies of one owner, leaving one reply out (the one being edited). */
export interface CannedResponseNames {
  readonly titleKey: string;
  readonly shortcut: string | null;
  readonly exceptId?: string | undefined;
}

/** The `canned_responses` collection (ADR-0080), in the organization of the context. */
export interface CannedResponseRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<CannedResponse>>;
  /**
   * Writes the reply with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. A
   * deleted reply (`isDeleted`) is removed instead, with its event. A title or a shortcut that another ACTIVE reply of the same owner holds is
   * `Err(CannedResponseNameTakenError)`: the unique indexes decide the race the use case's check cannot.
   */
  save(reply: CannedResponse): Promise<Result<void, ConcurrencyError | CannedResponseNameTakenError>>;
  /** How many replies the owner keeps, archived ones included (ADR-0080 §6). */
  countByOwner(key: CannedResponseOwnerKey): Promise<number>;
  /** Which name, if any, an ACTIVE reply of the owner already holds: the title first, then the shortcut (ADR-0080 §6). */
  findNameConflict(key: CannedResponseOwnerKey, names: CannedResponseNames): Promise<Option<'title' | 'shortcut'>>;
  /**
   * The replies of the owners named, in one product, in no particular order: the ACTIVE ones, and the archived ones too with `includeArchived`. Each owner keeps at
   * most 500 (ADR-0080 §6), so a list is bounded by the owners asked for and needs no pages. Empty for no owner and for a product that is not an id.
   */
  listByOwners(productId: string, owners: readonly CannedResponseOwner[], options: { readonly includeArchived: boolean }): Promise<CannedResponse[]>;
}
