import { ApiKey } from '../../src/identity/domain/api-key.js';
import type { ApiKeySnapshot } from '../../src/identity/domain/api-key.js';
import type { ApiKeyRepository } from '../../src/identity/domain/api-key.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository. `touches` counts the `lastUsedAt` writes, to prove the throttling. */
export class InMemoryApiKeyRepository implements ApiKeyRepository {
  private readonly rows = new TenantRows<ApiKeySnapshot>();
  readonly outbox: DomainEvent[] = [];
  touches = 0;

  findById(id: string): Promise<Option<ApiKey>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(ApiKey.fromSnapshot(row)));
  }

  findByPrefix(prefix: string): Promise<Option<ApiKey>> {
    const row = [...this.rows.values()].find((r) => r.prefix === prefix);
    return Promise.resolve(row === undefined ? None : Some(ApiKey.fromSnapshot(row)));
  }

  save(key: ApiKey): Promise<Result<void, ConcurrencyError>> {
    const snapshot = key.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('ApiKey', snapshot.id)));
    const lastUsedAt = this.rows.get(snapshot.id)?.lastUsedAt ?? snapshot.lastUsedAt; // like Mongo: a save never overwrites it
    this.rows.set(snapshot.id, { ...snapshot, lastUsedAt, version: snapshot.version + 1 });
    this.outbox.push(...key.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the in-memory read model (the reader of the API keys is built over it). */
  snapshots(): ApiKeySnapshot[] {
    return [...this.rows.values()].map((row) => ApiKey.fromSnapshot(row).toSnapshot());
  }

  touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void> {
    const row = this.rows.get(id);
    if (row !== undefined && (row.lastUsedAt === null || row.lastUsedAt <= olderThan)) {
      this.rows.set(id, { ...row, lastUsedAt: at });
      this.touches += 1;
    }
    return Promise.resolve();
  }
}
