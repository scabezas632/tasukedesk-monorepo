import type { NoticeChange, SupportAddressDirectory, SystemNoticeLog, SystemNoticeQuota, SystemNoticeRecord } from '../../src/ticketing/application/ports/system-notice.log.js';
import type { SystemNoticeKind } from '../../src/ticketing/application/system-notice.policy.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo log: one record per ticket and kind, and only a PENDING record moves. */
export class InMemorySystemNoticeLog implements SystemNoticeLog {
  private readonly rows = new TenantRows<SystemNoticeRecord>();

  open(input: { readonly id: string; readonly ticketId: string; readonly kind: SystemNoticeKind; readonly productId: string; readonly at: Date }): Promise<SystemNoticeRecord> {
    const existing = this.rows.values().find((row) => row.ticketId === input.ticketId && row.kind === input.kind);
    if (existing !== undefined) return Promise.resolve({ ...existing });
    const record: SystemNoticeRecord = { id: input.id, ticketId: input.ticketId, kind: input.kind, productId: input.productId, status: 'PENDING', reason: null, admitted: false, handedOver: 0, createdAt: input.at };
    this.rows.set(input.id, record);
    return Promise.resolve({ ...record });
  }

  admit(id: string): Promise<boolean> {
    return Promise.resolve(this.change(id, (row) => ({ ...row, admitted: true })));
  }

  handOver(id: string): Promise<boolean> {
    return Promise.resolve(this.change(id, (row) => ({ ...row, handedOver: row.handedOver + 1 })));
  }

  settle(id: string, change: NoticeChange): Promise<boolean> {
    return Promise.resolve(this.change(id, (row) => ({ ...row, status: change.status, reason: change.status === 'SENT' ? null : change.reason })));
  }

  /** Every record of the tenant, for assertions. */
  records(): SystemNoticeRecord[] {
    return this.rows.values().map((row) => ({ ...row }));
  }

  private change(id: string, apply: (row: SystemNoticeRecord) => SystemNoticeRecord): boolean {
    const row = this.rows.get(id);
    if (row?.status !== 'PENDING') return false;
    this.rows.set(id, apply(row));
    return true;
  }
}

/** Same contract as the Mongo quota: at most `limit` admissions per product, kind and recipient within the window before `at`. */
export class InMemorySystemNoticeQuota implements SystemNoticeQuota {
  private readonly stamps = new TenantRows<Date[]>();

  constructor(private readonly options: { readonly limit: number; readonly windowMs: number }) {}

  admit(input: { readonly productId: string; readonly kind: SystemNoticeKind; readonly recipient: string; readonly at: Date }): Promise<boolean> {
    const key = `${input.productId}:${input.kind}:${input.recipient.trim().toLowerCase()}`;
    const recent = (this.stamps.get(key) ?? []).filter((stamp) => stamp.getTime() > input.at.getTime() - this.options.windowMs);
    if (recent.length >= this.options.limit) return Promise.resolve(false);
    this.stamps.set(key, [...recent, input.at]);
    return Promise.resolve(true);
  }
}

/** The installation's mailbox addresses, set by the test. */
export class InMemorySupportAddressDirectory implements SupportAddressDirectory {
  private readonly addresses = new Set<string>();

  add(address: string): void {
    this.addresses.add(address.trim().toLowerCase());
  }

  isMailboxAddress(address: string): Promise<boolean> {
    return Promise.resolve(this.addresses.has(address.trim().toLowerCase()));
  }
}
