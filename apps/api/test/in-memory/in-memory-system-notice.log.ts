import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { assertQuotaOptions } from '../../src/ticketing/application/ports/system-notice.log.js';
import type { NoticeChange, OpenNotice, QuotaAnswer, QuotaPlace, SupportAddressDirectory, SystemNoticeLog, SystemNoticeQuota, SystemNoticeRecord } from '../../src/ticketing/application/ports/system-notice.log.js';
import type { SystemNoticeKind } from '../../src/ticketing/application/system-notice.policy.js';
import { TenantRows } from './tenant-rows.js';

/** The escalation notice counts the automation notices that replaced it (ADR-0085 §9). */
const standsFor = (row: SystemNoticeRecord, kind: SystemNoticeKind): boolean => row.kind === kind || (kind === 'ESCALATION_NOTICE' && row.kind === 'AUTOMATION_NOTICE' && row.onEscalation);

/** Same contract as the Mongo log: one record per ticket, kind and window, and only a PENDING record moves. */
export class InMemorySystemNoticeLog implements SystemNoticeLog {
  private readonly rows = new TenantRows<SystemNoticeRecord>();
  private readonly settledAt = new Map<string, Date>();

  open(input: OpenNotice): Promise<SystemNoticeRecord> {
    const windowKey = input.windowKey ?? null;
    const existing = this.rows.values().find((row) => row.ticketId === input.ticketId && row.kind === input.kind && row.windowKey === windowKey);
    if (existing !== undefined) return Promise.resolve({ ...existing });
    const record: SystemNoticeRecord = { id: input.id, ticketId: input.ticketId, kind: input.kind, windowKey, ruleId: input.ruleId ?? null, onEscalation: input.onEscalation === true, productId: input.productId, status: 'PENDING', reason: null, admitted: false, handedOver: 0, waitingSince: null, createdAt: input.at };
    this.rows.set(input.id, record);
    return Promise.resolve({ ...record });
  }

  recordOf(ticketId: string, kind: SystemNoticeKind, windowKey: string | null): Promise<SystemNoticeRecord | undefined> {
    const row = this.rows.values().find((r) => r.ticketId === ticketId && r.kind === kind && r.windowKey === windowKey);
    return Promise.resolve(row === undefined ? undefined : { ...row });
  }

  lastSentAt(ticketId: string, kind: SystemNoticeKind): Promise<Date | undefined> {
    const sent = this.rows.values().filter((row) => row.ticketId === ticketId && standsFor(row, kind) && row.status === 'SENT').map((row) => this.settledAt.get(row.id)?.getTime() ?? 0);
    return Promise.resolve(sent.length === 0 ? undefined : new Date(Math.max(...sent)));
  }

  uncertainOther(ticketId: string, kind: SystemNoticeKind, exceptId: string, since: Date): Promise<boolean> {
    return Promise.resolve(
      this.rows.values().some((row) => row.ticketId === ticketId && standsFor(row, kind) && row.id !== exceptId && row.status === 'PENDING' && row.handedOver > 0 && row.createdAt >= since),
    );
  }

  recordsOf(ticketId: string, kind: SystemNoticeKind, since: Date, ruleId?: string): Promise<SystemNoticeRecord[]> {
    const rule = ruleId === undefined ? undefined : canonicalUuid(ruleId);
    if (ruleId !== undefined && rule === undefined) return Promise.resolve([]);
    return Promise.resolve(
      this.rows.values().filter((row) => row.ticketId === ticketId && row.kind === kind && row.createdAt >= since && (rule === undefined || (row.ruleId !== null && canonicalUuid(row.ruleId) === rule))).map((row) => ({ ...row })),
    );
  }

  admit(id: string): Promise<boolean> {
    return Promise.resolve(this.change(id, (row) => ({ ...row, admitted: true })));
  }

  handOver(id: string): Promise<boolean> {
    return Promise.resolve(this.change(id, (row) => ({ ...row, handedOver: row.handedOver + 1 })));
  }

  waitForChannel(id: string, at: Date): Promise<Date | undefined> {
    this.change(id, (row) => ({ ...row, waitingSince: row.waitingSince ?? at }));
    const row = this.rows.get(id);
    return Promise.resolve(row?.status === 'PENDING' ? (row.waitingSince ?? undefined) : undefined);
  }

  settle(id: string, change: NoticeChange): Promise<boolean> {
    const settled = this.change(id, (row) => ({ ...row, status: change.status, reason: change.status === 'SENT' ? null : change.reason }));
    if (settled) this.settledAt.set(id, change.at);
    return Promise.resolve(settled);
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

/** Same contract as the Mongo quota: at most `limit` places per product, kind and recipient within the window before `at`, one per notice. */
export class InMemorySystemNoticeQuota implements SystemNoticeQuota {
  private readonly places = new TenantRows<Array<{ readonly noticeId: string; readonly at: Date }>>();

  constructor(
    private readonly options: { readonly limit: number; readonly windowMs: number },
    /** False: as without a sealing key, it cannot count. */
    private readonly available = true,
  ) {
    assertQuotaOptions(options);
  }

  reserve(input: QuotaPlace & { readonly at: Date }): Promise<QuotaAnswer> {
    if (!this.available) return Promise.resolve('UNAVAILABLE');
    const key = keyOf(input);
    const recent = (this.places.get(key) ?? []).filter((place) => place.at.getTime() > input.at.getTime() - this.options.windowMs);
    if (recent.some((place) => place.noticeId === input.noticeId)) return Promise.resolve('RESERVED');
    if (recent.length >= this.options.limit) return Promise.resolve('LIMITED');
    this.places.set(key, [...recent, { noticeId: input.noticeId, at: input.at }]);
    return Promise.resolve('RESERVED');
  }

  release(input: QuotaPlace): Promise<void> {
    const key = keyOf(input);
    const held = this.places.get(key);
    if (held !== undefined) this.places.set(key, held.filter((place) => place.noticeId !== input.noticeId));
    return Promise.resolve();
  }
}

const keyOf = (place: QuotaPlace): string => `${place.productId}:${place.kind}${place.scope === undefined ? '' : `:${place.scope}`}:${place.recipient.trim().toLowerCase()}`;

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
