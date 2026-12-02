import { PersonalAccessToken } from '../../src/identity/domain/personal-access-token.js';
import type { PersonalAccessTokenSnapshot } from '../../src/identity/domain/personal-access-token.js';
import type { PersonalAccessTokenRepository } from '../../src/identity/domain/personal-access-token.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository. `touches` counts the `lastUsedAt` writes, to prove the throttling. */
export class InMemoryPersonalAccessTokenRepository implements PersonalAccessTokenRepository {
  private readonly rows = new TenantRows<PersonalAccessTokenSnapshot>();
  readonly outbox: DomainEvent[] = [];
  touches = 0;

  findById(id: string): Promise<Option<PersonalAccessToken>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(PersonalAccessToken.fromSnapshot(row)));
  }

  findByPrefix(prefix: string): Promise<Option<PersonalAccessToken>> {
    const row = [...this.rows.values()].find((r) => r.prefix === prefix);
    return Promise.resolve(row === undefined ? None : Some(PersonalAccessToken.fromSnapshot(row)));
  }

  save(token: PersonalAccessToken): Promise<Result<void, ConcurrencyError>> {
    const snapshot = token.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('PersonalAccessToken', snapshot.id)));
    const lastUsedAt = this.rows.get(snapshot.id)?.lastUsedAt ?? snapshot.lastUsedAt; // like Mongo: a save never overwrites it
    this.rows.set(snapshot.id, { ...snapshot, lastUsedAt, version: snapshot.version + 1 });
    this.outbox.push(...token.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  countActiveOfAgent(agentId: string, now: Date): Promise<number> {
    return Promise.resolve([...this.rows.values()].filter((row) => row.agentId === agentId && PersonalAccessToken.fromSnapshot(row).isUsableAt(now)).length);
  }

  findUnrevokedOfAgent(agentId: string): Promise<PersonalAccessToken[]> {
    return Promise.resolve([...this.rows.values()].filter((row) => row.agentId === agentId && row.revokedAt === null).map((row) => PersonalAccessToken.fromSnapshot(row)));
  }

  touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void> {
    const row = this.rows.get(id);
    if (row !== undefined && (row.lastUsedAt === null || row.lastUsedAt <= olderThan)) {
      this.rows.set(id, { ...row, lastUsedAt: at });
      this.touches += 1;
    }
    return Promise.resolve();
  }

  /** Everything stored, for the in-memory read model (the reader of the tokens is built over it). */
  snapshots(): PersonalAccessTokenSnapshot[] {
    return [...this.rows.values()].map((row) => PersonalAccessToken.fromSnapshot(row).toSnapshot());
  }
}
