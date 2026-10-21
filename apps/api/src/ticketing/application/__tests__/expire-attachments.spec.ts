import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentRetentionStart, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { AttachmentType } from '../../domain/attachment-type.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { ATTACHMENTS_EXPIRED, ATTACHMENTS_EXPIRED_TOTAL, EXPIRE_ATTACHMENTS_TASK, ExpireAttachments, expireTaskOf, expiryCutoffOf } from '../attachment-expiry.js';
import type { AttachmentRetentionPolicy, AttachmentRetentionReader } from '../ports/attachment-retention.reader.js';

const DAY_MS = 86_400_000;
const NOW = new Date('2026-10-20T03:00:00.000Z');
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const ticketIdOf = (n: number): string => `00000000-0000-7000-8000-1000000000${String(n).padStart(2, '0')}`;
const fileIdOf = (n: number): string => `00000000-0000-7000-8000-2000000000${String(n).padStart(2, '0')}`;
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

/** The organization's retention as the installation context answers it, changed by the test between runs. */
class FakeRetention implements AttachmentRetentionReader {
  policy: AttachmentRetentionPolicy = { days: 90, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: false };
  readonly asked: Array<string | null> = [];

  policyFor(_tenantId: unknown, productId: string | null): Promise<AttachmentRetentionPolicy> {
    this.asked.push(productId);
    return Promise.resolve(this.policy);
  }
}

/** A repository whose claim of the files listed in `taken` is lost: another run claimed them first. */
class ContestedAttachments extends InMemoryAttachmentRepository {
  readonly taken = new Set<string>();

  override claimForExpiry(attachmentId: string): Promise<boolean> {
    return this.taken.has(attachmentId) ? Promise.resolve(false) : super.claimForExpiry(attachmentId);
  }
}

/** A store whose delete fails while `failing` is set, as an unreachable bucket does. */
class FailingStore extends InMemoryAttachmentStore {
  failing = false;

  override delete(key: Parameters<InMemoryAttachmentStore['delete']>[0]): Promise<void> {
    return this.failing ? Promise.reject(new Error('store unreachable')) : super.delete(key);
  }
}

describe('ExpireAttachments (the retention of attachments, ADR-0072 §7, §9, §10)', () => {
  let clock: FakeClock;
  let tickets: InMemoryTicketRepository;
  let attachments: ContestedAttachments;
  let store: FailingStore;
  let events: InMemoryEventRecorder;
  let retention: FakeRetention;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let contexts: DefaultDomainContextFactory;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    tickets = new InMemoryTicketRepository();
    attachments = new ContestedAttachments();
    store = new FailingStore();
    events = new InMemoryEventRecorder();
    retention = new FakeRetention();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });

  const expiry = (sizes: { batch?: number; ticketPage?: number } = {}) =>
    new ExpireAttachments({ tickets, attachments, store, retention, events, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, metrics, ...sizes });
  const run = (sizes: { batch?: number; ticketPage?: number } = {}) => expiry(sizes).execute(TEST_TENANT_ID);

  /** A ticket of the product, SOLVED since `resolvedAt`, or still OPEN with `null`. */
  const ticket = async (n: number, resolvedAt: Date | null): Promise<string> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', n)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'WEB', contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: MESSAGE, firstMessageBody: 'Help',
        },
        ctx,
      ),
    ).toSnapshot();
    const category = resolvedAt === null ? StatusCategory.OPEN : StatusCategory.SOLVED;
    const stored = Ticket.fromSnapshot({ ...opened, id: ticketIdOf(n), version: 0, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 1 }, retentionStartsAt: resolvedAt });
    expectOk(await tickets.save(stored));
    return stored.id;
  };

  /** A file of a customer's e-mail on `ticketId`, received at `at`. */
  const file = async (n: number, ticketId: string, at: Date, size = 100): Promise<string> => {
    const received = expectOk(
      Attachment.received(
        { id: fileIdOf(n), ticketId, messageId: MESSAGE, contactId: CONTACT, filename: `Jane Canary ${n}.pdf`, type: AttachmentType.PDF, size, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: at, derived: false },
        AttachmentLimits.DEFAULTS,
      ),
    );
    await attachments.add(received);
    return received.id;
  };
  const stateOf = (id: string) => attachments.snapshots().find((row) => row.id === id);
  const deleted = () => store.deleted.map((key) => key.attachmentId).sort();

  it('schedules itself once per organization, with an empty payload', () => {
    expect(expireTaskOf(NOW)).toEqual({ type: EXPIRE_ATTACHMENTS_TASK, payload: {}, runAt: NOW, dedupeKey: EXPIRE_ATTACHMENTS_TASK });
    expect(EXPIRE_ATTACHMENTS_TASK).toBe('ticketing.expire-attachments');
  });

  describe('while nobody saved the retention (it only reports, §10)', () => {
    it('counts what the defaults would delete, logs it, deletes nothing, records nothing and looks again in a day', async () => {
      const old = await ticket(1, daysAgo(91));
      await file(1, old, daysAgo(100), 300);
      await file(2, await ticket(2, daysAgo(10)), daysAgo(100));

      const outcome = await run();

      expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
      expect(logger.infos).toEqual([{ event: 'attachments_expiry_previewed', fields: { count: 1, bytes: 300 } }]);
      expect(attachments.snapshots().every((row) => row.state === AttachmentState.LINKED)).toBe(true);
      expect(store.deleted).toHaveLength(0);
      expect(events.events).toHaveLength(0);
      expect(metrics.count(ATTACHMENTS_EXPIRED_TOTAL, {})).toBe(0);
      expect(retention.asked).toEqual([null]);
    });

    it('leaves the files a run claimed before for a run that may delete', async () => {
      const id = await file(1, await ticket(1, daysAgo(200)), daysAgo(200));
      expect(await attachments.claimForExpiry(id)).toBe(true);

      await run();

      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRING);
      expect(store.deleted).toHaveLength(0);
    });
  });

  describe('once the retention is saved', () => {
    it('deletes the files of the tickets resolved before the cutoff, keeps the rest, and records one event per ticket without names', async () => {
      retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true };
      const first = await ticket(1, daysAgo(40));
      const second = await ticket(2, daysAgo(31));
      const recent = await ticket(3, daysAgo(29));
      const open = await ticket(4, null);
      const a = await file(1, first, daysAgo(100), 100);
      const b = await file(2, first, daysAgo(90), 200);
      const c = await file(3, second, daysAgo(60), 50);
      const kept = [await file(4, recent, daysAgo(100)), await file(5, open, daysAgo(100))];

      const outcome = await run({ ticketPage: 1 });

      expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
      expect(deleted()).toEqual([a, b, c].sort());
      for (const id of [a, b, c]) expect(stateOf(id)).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: NOW });
      for (const id of kept) expect(stateOf(id)?.state).toBe(AttachmentState.LINKED);
      expect(events.events.map((event) => [event.type, event.aggregateType, event.aggregateId, event.productId, event.actor.type, event.payload])).toEqual([
        [ATTACHMENTS_EXPIRED, 'Ticket', first, PRODUCT, 'SYSTEM', { ticketId: first, attachmentIds: [a, b], count: 2, bytes: 300, startsFrom: 'TICKET_RESOLVED' }],
        [ATTACHMENTS_EXPIRED, 'Ticket', second, PRODUCT, 'SYSTEM', { ticketId: second, attachmentIds: [c], count: 1, bytes: 50, startsFrom: 'TICKET_RESOLVED' }],
      ]);
      expect(JSON.stringify(events.events)).not.toMatch(/Canary|a{64}/);
      expect(logger.infos).toEqual([{ event: 'attachments_expired', fields: { count: 3, bytes: 350 } }]);
      expect(metrics.count(ATTACHMENTS_EXPIRED_TOTAL, {})).toBe(3);
    });

    it('deletes the files uploaded before the cutoff whatever their ticket does, with the same cutoff as the preview', async () => {
      retention.policy = { days: 7, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const open = await ticket(1, null);
      const cutoff = expiryCutoffOf(retention.policy, NOW);
      const due = await file(1, open, new Date(cutoff.getTime() - 1));
      const atCutoff = await file(2, open, cutoff);

      await run();

      expect(stateOf(due)?.state).toBe(AttachmentState.EXPIRED);
      expect(stateOf(atCutoff)?.state).toBe(AttachmentState.LINKED);
      expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: open, attachmentIds: [due], count: 1, bytes: 100, startsFrom: 'UPLOADED' }]);
    });

    it('reads the policy on every run: nothing is deleted before the save, everything due after it', async () => {
      await file(1, await ticket(1, daysAgo(100)), daysAgo(100));
      await run();
      expect(store.deleted).toHaveLength(0);

      retention.policy = { ...retention.policy, configured: true };
      await run();

      expect(store.deleted).toHaveLength(1);
      expect(retention.asked).toEqual([null, null]);
    });

    it('first finishes the files a run claimed and did not finish, even when they are no longer due', async () => {
      retention.policy = { days: 3650, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const owner = await ticket(1, null);
      const leftover = await file(1, owner, daysAgo(1));
      expect(await attachments.claimForExpiry(leftover)).toBe(true);

      await run();

      expect(stateOf(leftover)?.state).toBe(AttachmentState.EXPIRED);
      expect(deleted()).toEqual([leftover]);
      expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: owner, attachmentIds: [leftover], count: 1, bytes: 100, startsFrom: 'UPLOADED' }]);
    });

    it('skips a file another run claimed first: never deletes it nor counts it', async () => {
      retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const owner = await ticket(1, null);
      const lost = await file(1, owner, daysAgo(40));
      const won = await file(2, owner, daysAgo(40));
      attachments.taken.add(lost);

      await run();

      expect(deleted()).toEqual([won]);
      expect(stateOf(lost)?.state).toBe(AttachmentState.LINKED);
      expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: owner, attachmentIds: [won], count: 1, bytes: 100, startsFrom: 'UPLOADED' }]);
    });

    it('runs again at once while a batch was full, and in a day once it was not', async () => {
      retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true };
      const owner = await ticket(1, daysAgo(40));
      for (const n of [1, 2, 3]) await file(n, owner, daysAgo(50 - n));

      expect(await run({ batch: 2 })).toEqual({ kind: 'RESCHEDULED', runAt: NOW });
      expect(store.deleted).toHaveLength(2);
      expect(await run({ batch: 2 })).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
      expect(store.deleted).toHaveLength(3);
      expect(events.events.map((event) => (event.payload as { count: number }).count)).toEqual([2, 1]);
    });

    it('leaves the claimed files when the store fails, and the next run deletes them and records them once', async () => {
      retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const owner = await ticket(1, null);
      const id = await file(1, owner, daysAgo(40));
      store.failing = true;

      await expect(run()).rejects.toThrow('store unreachable');
      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRING);
      expect(events.events).toHaveLength(0);

      store.failing = false;
      await run();

      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRED);
      expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: owner, attachmentIds: [id], count: 1, bytes: 100, startsFrom: 'UPLOADED' }]);
    });

    it('logs a run that found nothing due, and counts nothing', async () => {
      retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true };

      expect(await run()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });
      expect(logger.infos).toEqual([{ event: 'attachments_expired', fields: { count: 0, bytes: 0 } }]);
      expect(events.events).toHaveLength(0);
    });
  });
});
