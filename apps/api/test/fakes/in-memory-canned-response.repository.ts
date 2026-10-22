import { CannedResponseNameTakenError } from '../../src/canned-responses/domain/canned-response.errors.js';
import { CannedResponse, cannedResponseTitleKey } from '../../src/canned-responses/domain/canned-response.js';
import type { CannedResponseOwner, CannedResponseSnapshot } from '../../src/canned-responses/domain/canned-response.js';
import type { CannedResponseNames, CannedResponseOwnerKey, CannedResponseRepository } from '../../src/canned-responses/domain/canned-response.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

const ownerOf = (owner: CannedResponseOwner): CannedResponseOwner => (owner.scope === 'PRODUCT' ? { scope: 'PRODUCT' } : owner.scope === 'TEAM' ? { scope: 'TEAM', teamId: owner.teamId } : { scope: 'PERSONAL', agentId: owner.agentId });
const sameOwner = (row: CannedResponseSnapshot, key: CannedResponseOwnerKey): boolean => row.productId === key.productId && JSON.stringify(ownerOf(row.owner)) === JSON.stringify(ownerOf(key.owner));

/** Same contract as the Mongo repository: a write conditional on the version, and the title and shortcut unique per owner among the active replies. */
export class InMemoryCannedResponseRepository implements CannedResponseRepository {
  private readonly rows = new TenantRows<CannedResponseSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<CannedResponse>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(CannedResponse.fromSnapshot(row)));
  }

  save(reply: CannedResponse): Promise<Result<void, ConcurrencyError | CannedResponseNameTakenError>> {
    const snapshot = reply.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    if ((stored?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('CannedResponse', snapshot.id)));
    if (reply.isDeleted) {
      this.rows.delete(snapshot.id);
    } else {
      const taken = this.conflictOf(snapshot);
      if (taken !== undefined) return Promise.resolve(Err(new CannedResponseNameTakenError(taken)));
      this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    }
    this.outbox.push(...reply.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  countByOwner(key: CannedResponseOwnerKey): Promise<number> {
    return Promise.resolve(this.rows.values().filter((row) => sameOwner(row, key)).length);
  }

  findNameConflict(key: CannedResponseOwnerKey, names: CannedResponseNames): Promise<Option<'title' | 'shortcut'>> {
    const exceptId = names.exceptId === undefined ? undefined : canonicalUuid(names.exceptId);
    const active = this.rows.values().filter((row) => row.status === 'ACTIVE' && row.id !== exceptId && sameOwner(row, key));
    if (active.some((row) => cannedResponseTitleKey(row.title) === names.titleKey)) return Promise.resolve(Some('title'));
    if (names.shortcut !== null && active.some((row) => row.shortcut === names.shortcut)) return Promise.resolve(Some('shortcut'));
    return Promise.resolve(None);
  }

  listByOwners(productId: string, owners: readonly CannedResponseOwner[], options: { readonly includeArchived: boolean }): Promise<CannedResponse[]> {
    const product = canonicalUuid(productId);
    return Promise.resolve(
      this.rows
        .values()
        .filter((row) => row.productId === product && (options.includeArchived || row.status === 'ACTIVE') && owners.some((owner) => sameOwner(row, { productId: row.productId, owner })))
        .map((row) => CannedResponse.fromSnapshot(row)),
    );
  }

  /** What the unique partial indexes of the Mongo repository refuse. */
  private conflictOf(snapshot: CannedResponseSnapshot): 'title' | 'shortcut' | undefined {
    if (snapshot.status !== 'ACTIVE') return undefined;
    const key = { productId: snapshot.productId, owner: snapshot.owner };
    const others = this.rows.values().filter((row) => row.status === 'ACTIVE' && row.id !== snapshot.id && sameOwner(row, key));
    if (others.some((row) => cannedResponseTitleKey(row.title) === cannedResponseTitleKey(snapshot.title))) return 'title';
    if (snapshot.shortcut !== null && others.some((row) => row.shortcut === snapshot.shortcut)) return 'shortcut';
    return undefined;
  }
}
