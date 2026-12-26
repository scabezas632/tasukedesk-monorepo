import type { BulletinReader } from '../../src/bulletins/application/ports/bulletin.reader.js';
import { Bulletin } from '../../src/bulletins/domain/bulletin.js';
import type { BulletinSnapshot } from '../../src/bulletins/domain/bulletin.js';
import type { BulletinRepository } from '../../src/bulletins/domain/bulletin.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

const listed = (row: BulletinSnapshot): BulletinSnapshot => ({ ...row, updates: row.updates.slice(-1) });

/** Same contract as the Mongo store: the bulletins of each organization, optimistic concurrency on each of them. */
export class InMemoryBulletinStore implements BulletinRepository, BulletinReader {
  private readonly rows = new TenantRows<BulletinSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Bulletin>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Bulletin.fromSnapshot(row)));
  }

  save(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>> {
    const snapshot = bulletin.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Bulletin', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...bulletin.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  discard(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>> {
    if (this.rows.get(bulletin.id)?.version !== bulletin.version) return Promise.resolve(Err(new ConcurrencyError('Bulletin', bulletin.id)));
    this.rows.delete(bulletin.id);
    return Promise.resolve(Ok(undefined));
  }

  names(componentId: string): Promise<boolean> {
    return Promise.resolve(this.rows.values().some((row) => row.components.some((c) => c.componentId === componentId)));
  }

  async countDrafts(): Promise<number> {
    return (await this.drafts()).length;
  }

  async open(): Promise<readonly BulletinSnapshot[]> {
    return (await this.openInFull()).map(listed);
  }

  openInFull(): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.publishedAt !== null && row.closedAt === null));
  }

  drafts(): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.publishedAt === null).map(listed));
  }

  closedSince(since: Date): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.closedAt !== null && row.closedAt >= since));
  }

  closedPage({ limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]> {
    return Promise.resolve(this.newest((row) => row.closedAt !== null && (after === undefined || row.id < after)).slice(0, limit).map(listed));
  }

  countClosed(): Promise<number> {
    return Promise.resolve(this.newest((row) => row.closedAt !== null).length);
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }

  private newest(matches: (row: BulletinSnapshot) => boolean): BulletinSnapshot[] {
    return this.rows.values().filter(matches).sort((a, b) => (a.id < b.id ? 1 : -1));
  }
}
