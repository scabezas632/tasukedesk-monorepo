import { CommonReply } from '../../src/ticketing/domain/common-reply.js';
import type { CommonReplySnapshot } from '../../src/ticketing/domain/common-reply.js';
import type { CommonReplyRepository } from '../../src/ticketing/domain/common-reply.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version. */
export class InMemoryCommonReplyRepository implements CommonReplyRepository {
  private readonly rows = new TenantRows<CommonReplySnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<CommonReply>> {
    const canonical = canonicalUuid(id); // as the Mongo one: any letter case finds the row, and a value that is not an id finds nothing
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(CommonReply.fromSnapshot(row)));
  }

  findHoldingFiles(attachmentIds: readonly string[]): Promise<readonly CommonReply[]> {
    const holds = (row: CommonReplySnapshot): boolean => attachmentIds.some((id) => row.attachmentIds.includes(id) || row.tickets.some((ticket) => ticket.attachmentIds.includes(id)));
    return Promise.resolve(this.rows.values().filter(holds).map((row) => CommonReply.fromSnapshot(row)));
  }

  hasPreparingReplyFor(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    const holds = (row: CommonReplySnapshot): boolean =>
      row.status === 'PREPARING' && row.tickets.some((ticket) => ticket.ticketId === id && (ticket.result.status === 'PENDING' || ticket.result.status === 'PREPARED'));
    return Promise.resolve(id !== undefined && this.rows.values().some(holds));
  }

  save(reply: CommonReply): Promise<Result<void, ConcurrencyError>> {
    const snapshot = reply.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    if ((stored?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('CommonReply', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...reply.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** No transaction to conflict with here: only the condition. */
  touchReleased(id: string): Promise<boolean> {
    const canonical = canonicalUuid(id);
    return Promise.resolve(canonical !== undefined && this.rows.get(canonical)?.status === 'RELEASED');
  }

  /** The stored record, as it is (for tests). */
  snapshotOf(id: string): CommonReplySnapshot | undefined {
    const row = this.rows.get(id);
    return row === undefined ? undefined : CommonReply.fromSnapshot(row).toSnapshot();
  }
}
