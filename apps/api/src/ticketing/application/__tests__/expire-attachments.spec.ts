import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryCommonReplyRepository } from '../../../../test/in-memory/in-memory-common-reply.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, AttachmentRetentionStart, AttachmentState, ScanStatus } from '../../domain/attachment.js';
import { AttachmentType } from '../../domain/attachment-type.js';
import { CommonReply } from '../../domain/common-reply.js';
import { Message } from '../../domain/message.js';
import { customerSubjectOf, excerptOf, Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { ATTACHMENTS_EXPIRED, ATTACHMENTS_EXPIRED_TOTAL, EXPIRE_ATTACHMENTS_TASK, ExpireAttachments, expireTaskOf, expiryCutoffOf } from '../attachment-expiry.js';
import type { AttachmentRetentionPolicy, AttachmentRetentionReader } from '../ports/attachment-retention.reader.js';
import { NO_TEXT } from '../receive-email.js';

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

/**
 * A repository whose claim of the files listed in `taken` is lost: another run claimed them first. `afterClaim` runs once a claim is won, before the run
 * deletes anything: what an administrator or an agent does while a run is in progress.
 */
class ContestedAttachments extends InMemoryAttachmentRepository {
  readonly taken = new Set<string>();
  afterClaim: (() => Promise<void>) | undefined;

  override async claimForExpiry(attachmentId: string): Promise<boolean> {
    if (this.taken.has(attachmentId)) return false;
    const won = await super.claimForExpiry(attachmentId);
    if (won) await this.afterClaim?.();
    return won;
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
  let messages: InMemoryMessageRepository;
  let commonReplies: InMemoryCommonReplyRepository;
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
    messages = new InMemoryMessageRepository();
    commonReplies = new InMemoryCommonReplyRepository();
    store = new FailingStore();
    events = new InMemoryEventRecorder();
    retention = new FakeRetention();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });

  const expiry = (sizes: { batch?: number; ticketPage?: number } = {}) =>
    new ExpireAttachments({ tickets, attachments, messages, commonReplies, store, retention, events, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, metrics, ...sizes });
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
  /** The ticket `id` back in an OPEN status: a reopen clears its `retentionStartsAt`. */
  const reopen = async (id: string): Promise<void> => {
    const stored = (await tickets.findById(id)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.OPEN, workflowVersion: 1 }, retentionStartsAt: null })));
  };
  const stateOf = (id: string) => attachments.snapshots().find((row) => row.id === id);
  const deleted = () => store.deleted.map((key) => key.attachmentId).sort();

  describe('the files of a ticket whose data are frozen (ADR-0191 §5)', () => {
    it.each([AttachmentRetentionStart.TICKET_RESOLVED, AttachmentRetentionStart.UPLOADED])('are kept, and never hide the others behind them, when the period starts from %s', async (startsFrom) => {
      const [frozen, other] = [await ticket(1, daysAgo(200)), await ticket(2, daysAgo(100))];
      const kept = [await file(1, frozen, daysAgo(200)), await file(2, frozen, daysAgo(199))];
      const due = await file(3, other, daysAgo(100));
      await freezeTicket(tickets, frozen);

      retention.policy = { days: 90, startsFrom, configured: false };
      await run();
      expect(logger.infos).toEqual([{ event: 'attachments_expiry_previewed', fields: { count: 1, bytes: 100 } }]);

      retention.policy = { days: 90, startsFrom, configured: true };
      await run({ batch: 1 });
      expect(deleted()).toEqual([due]);
      expect(kept.map((id) => stateOf(id)?.state)).toEqual([AttachmentState.LINKED, AttachmentState.LINKED]);
    });

    it.each([AttachmentRetentionStart.TICKET_RESOLVED, AttachmentRetentionStart.UPLOADED])('are given back when it was frozen once they were claimed (%s)', async (startsFrom) => {
      retention.policy = { days: 90, startsFrom, configured: true };
      const old = await ticket(1, daysAgo(200));
      const id = await file(1, old, daysAgo(200));
      attachments.afterClaim = () => freezeTicket(tickets, old);
      await run();
      expect(deleted()).toEqual([]);
      expect(stateOf(id)?.state).toBe(AttachmentState.LINKED);
    });
  });

  describe('the stored body forgets the name of an expired file (decision D1, ADR-0072 §8)', () => {
    const AGENT = '00000000-0000-7000-8000-0000000000e1';
    const OTHER_MESSAGE = '00000000-0000-7000-8000-0000000000d2';
    const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const due = () => (retention.policy = { days: 90, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true });
    /** A reply on `ticketId` naming `fileId` in its markdown, in the state it was saved. */
    const replyNaming = async (ticketId: string, fileId: string, body = `Va [contrato-juan-perez.pdf](attachment:${fileId}) y ![contrato-juan-perez](attachment:${fileId})`, attachmentIds = [fileId]): Promise<Message> => {
      const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: AGENT, body, bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ada', sendAt: NOW, attachmentIds }, ctx()));
      expectOk(await messages.save(reply));
      return (await messages.findById(reply.id)).unwrap();
    };
    const bodyOf = async (id: string) => (await messages.findById(id)).unwrap().toSnapshot().body;

    it('takes the reference out of the markdown and of the search form, in the run that marks it expired', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const reply = await replyNaming(old, id);

      await run();

      const stored = (await messages.findById(reply.id)).unwrap();
      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRED);
      expect(stored.toSnapshot().body).not.toContain('contrato-juan-perez');
      expect(stored.searchText()).not.toContain('contrato-juan-perez');
      expect(stored.inlineReferences()).toEqual({ images: [], files: [] });
      expect(stored.attachmentIds).toEqual([id]); // so the thread still lists it, as «Adjunto expirado»
    });

    it('keeps the words around it, the other files, the visibility and the delivery state of the message', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const [gone, kept] = [await file(1, old, daysAgo(100)), fileIdOf(9)];
      const reply = await replyNaming(old, gone, `Hola [a.pdf](attachment:${gone}) y [b.pdf](attachment:${kept})`, [gone, kept]);
      const outboxBefore = [...messages.outbox];

      await run();

      const stored = (await messages.findById(reply.id)).unwrap();
      expect(stored.toSnapshot().body).toBe(`Hola y [b.pdf](attachment:${kept})`);
      expect([stored.visibility, stored.deliveryStatus]).toEqual([reply.visibility, reply.deliveryStatus]);
      expect(messages.outbox).toEqual(outboxBefore);
    });

    it('reaches a reply undone before, which let the file go but still names it', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const undone = await replyNaming(old, id, `Va [contrato-juan-perez.pdf](attachment:${id})`, [id]);
      expectOk(undone.cancelDelivery(AGENT, ctx()));
      expectOk(await messages.save(undone));

      await run();

      expect(await bodyOf(undone.id)).not.toContain('contrato-juan-perez');
    });

    it('never rewrites a body while the claim is given back: the file is kept, and so is its name', async () => {
      retention.policy = { days: 90, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true };
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const reply = await replyNaming(old, id);
      attachments.afterClaim = async () => {
        await reopen(old);
      };

      await run();

      expect(stateOf(id)?.state).toBe(AttachmentState.LINKED);
      expect(await bodyOf(reply.id)).toContain('contrato-juan-perez');
    });

    it('leaves the file claimed when the message cannot be written, with its bytes gone and its name stored: the next run finishes both', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const reply = await replyNaming(old, id);
      const save = messages.save.bind(messages);
      messages.save = (message) => Promise.resolve(Err(new ConcurrencyError('Message', message.id)));

      expect(await run()).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + DAY_MS) });

      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRING);
      expect(deleted()).toEqual([id]);
      expect(events.events).toHaveLength(0);
      expect(logger.warnings.map((warn) => warn.event)).toContain('attachment_expiry_body_conflict');

      messages.save = save;
      await run();

      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRED);
      expect(await bodyOf(reply.id)).not.toContain('contrato-juan-perez');
      expect(events.events).toHaveLength(1);
    });

    it('writes a message once in a rerun: a body already without the reference is not saved again', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const reply = await replyNaming(old, id);
      await run();
      const { version } = (await messages.findById(reply.id)).unwrap().toSnapshot();

      await attachments.add(expectOk(Attachment.received({ id: fileIdOf(2), ticketId: old, messageId: OTHER_MESSAGE, contactId: CONTACT, filename: 'x.pdf', type: AttachmentType.PDF, size: 1, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, receivedAt: daysAgo(100), derived: false }, AttachmentLimits.DEFAULTS)));
      await run();

      expect(stateOf(fileIdOf(2))?.state).toBe(AttachmentState.EXPIRED); // the second run did walk this ticket's thread
      expect((await messages.findById(reply.id)).unwrap().toSnapshot().version).toBe(version);
    });

    describe('in a PLAIN e-mail, whose markers stand for its files (ADR-0073 §1)', () => {
      const mail = async (ticketId: string, body: string, markers: ReadonlyArray<{ text: string; attachmentId: string }>, attachmentIds: readonly string[], offsets: { signatureStart?: number; quoteStart?: number } = {}): Promise<Message> => {
        const inlineImages = markers.map(({ text, attachmentId }) => ({ start: body.indexOf(text), length: text.length, attachmentId }));
        const email = { messageId: `${String(body.length)}.${String(attachmentIds.length)}@mail.example.org`, senderAuthenticated: true, quoteStart: offsets.quoteStart ?? null, truncated: false, rejectedAttachments: [], signatureStart: offsets.signatureStart ?? null, inlineImages };
        const message = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: CONTACT, body, attachmentIds, email }, ctx()));
        expectOk(await messages.save(message));
        return message;
      };
      const stored = async (id: string) => (await messages.findById(id)).unwrap();
      const withExcerpt = async (id: string, excerpt: string): Promise<void> => {
        expectOk(await tickets.save(Ticket.fromSnapshot({ ...(await tickets.findById(id)).unwrap().toSnapshot(), excerpt })));
      };

      it('takes the marker out of the body and of what the search reads, and keeps the fold on the text it marked', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const kept = await file(2, old, daysAgo(100));
        attachments.taken.add(kept);
        const body = 'Mira\n[image: contrato-juan.png]\nChau\n\nAna\n[image: logo.png]\n\nEl lunes:\n> x';
        const message = await mail(old, body, [{ text: '[image: contrato-juan.png]', attachmentId: gone }, { text: '[image: logo.png]', attachmentId: kept }], [gone, kept], { signatureStart: body.indexOf('Ana'), quoteStart: body.indexOf('El lunes') });

        await run();

        const after = await stored(message.id);
        const { body: text, email } = after.toSnapshot();
        expect(text).toBe('Mira\nChau\n\nAna\n[image: logo.png]\n\nEl lunes:\n> x');
        expect(after.searchText()).not.toContain('contrato-juan');
        expect(text.slice(email?.signatureStart as number).startsWith('Ana')).toBe(true);
        expect(text.slice(email?.quoteStart as number).startsWith('El lunes')).toBe(true);
        expect(email?.inlineImages).toEqual([{ start: text.indexOf('[image: logo.png]'), length: 17, attachmentId: kept }]);
        expect(after.attachmentIds).toEqual([gone, kept]);
      });

      it('takes the file\'s name out of a later message that quotes it, which registered no marker for it', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const later = expectOk(Message.customerMessage({ ticketId: old, productId: PRODUCT, contactId: CONTACT, body: 'Sigo\n> [image: Jane Canary 1.pdf]\n> [image: logo remoto]' }, ctx()));
        expectOk(await messages.save(later));

        await run();

        expect(stateOf(gone)?.state).toBe(AttachmentState.EXPIRED);
        expect(await bodyOf(later.id)).toBe('Sigo\n> [image: logo remoto]');
      });

      it('takes a repeat and a quote of the label the file was registered with, though it is not its name', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const first = await mail(old, '[image: Foto] y [image: Foto]', [{ text: '[image: Foto]', attachmentId: gone }], [gone]);
        const later = expectOk(Message.customerMessage({ ticketId: old, productId: PRODUCT, contactId: CONTACT, body: 'Sigo\n> [image: Foto]' }, ctx()));
        expectOk(await messages.save(later));

        await run();

        expect(await bodyOf(first.id)).toBe(' y');
        expect(await bodyOf(later.id)).toBe('Sigo');
      });

      it('takes the marker out of the excerpt the ticket keeps from that body, which the search and the customer\'s subject read', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const body = '[image: contrato-juan.png]\nMi factura';
        await mail(old, body, [{ text: '[image: contrato-juan.png]', attachmentId: gone }], [gone]);
        await withExcerpt(old, excerptOf(body));

        await run();

        const after = (await tickets.findById(old)).unwrap().toSnapshot();
        expect(after.excerpt).toBe('Mi factura');
        expect(customerSubjectOf(after)).toBe('Mi factura');
      });

      it('reads «(sin texto)» in the excerpt when the marker was the whole first message', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const body = '[image: contrato-juan.png]';
        await mail(old, body, [{ text: body, attachmentId: gone }], [gone]);
        await withExcerpt(old, excerptOf(body));

        await run();

        expect((await tickets.findById(old)).unwrap().toSnapshot().excerpt).toBe(NO_TEXT);
      });

      it('reads «(sin texto)» in the excerpt when the markers leave nothing but blanks', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const body = '[image: contrato-juan.png]\n\n\n[image: contrato-juan.png]';
        const message = await mail(old, body, [{ text: '[image: contrato-juan.png]', attachmentId: gone }], [gone]);
        await withExcerpt(old, excerptOf(body));

        await run();

        expect((await stored(message.id)).toSnapshot().body.trim()).toBe('');
        expect((await tickets.findById(old)).unwrap().toSnapshot().excerpt).toBe(NO_TEXT);
      });

      it('takes a quote of a registered label with a closing bracket in it out of a later message', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        const body = 'Mira [image: foto [1].png] ya';
        const first = await mail(old, body, [{ text: '[image: foto [1].png]', attachmentId: gone }], [gone]);
        const later = expectOk(Message.customerMessage({ ticketId: old, productId: PRODUCT, contactId: CONTACT, body: 'Sigo\n> [image: foto [1].png]' }, ctx()));
        expectOk(await messages.save(later));

        await run();

        expect(await bodyOf(first.id)).toBe('Mira ya');
        expect(await bodyOf(later.id)).toBe('Sigo');
      });

      it('leaves an excerpt that did not come from the rewritten body', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const gone = await file(1, old, daysAgo(100));
        await mail(old, 'Sigo [image: x]', [{ text: '[image: x]', attachmentId: gone }], [gone]);

        await run();

        expect((await tickets.findById(old)).unwrap().toSnapshot().excerpt).toBe('Help');
      });
    });

    describe('in the record of a common reply, which is kept after its files (ADR-0076 §4)', () => {
      const SOURCE = '00000000-0000-7000-8000-3000000000f1';
      const OTHER_SOURCE = '00000000-0000-7000-8000-3000000000f2';
      const NAMING = `Va [contrato-juan.pdf](attachment:${SOURCE}) y [otro.pdf](attachment:${OTHER_SOURCE})`;
      const agent = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } });
      /** A stored record whose first ticket's copies of its two sources are `copies`. */
      const record = async (ticketId: string, copies: readonly string[], body = NAMING, bodyFormat: 'MARKDOWN' | 'PLAIN' = 'MARKDOWN'): Promise<string> => {
        const requested = expectOk(CommonReply.request({ productId: PRODUCT, ownerTeamId: TEAM, group: { kind: 'RELATED', ticketId }, sourceTicketId: ticketId, authorId: AGENT, body, bodyFormat, attachmentIds: [SOURCE, OTHER_SOURCE], ticketIds: [ticketId] }, agent())).toSnapshot();
        const [first] = requested.tickets;
        const stored = CommonReply.fromSnapshot({ ...requested, tickets: [{ ...(first as (typeof requested.tickets)[number]), attachmentIds: [...copies] }] });
        expectOk(await commonReplies.save(stored));
        return stored.id;
      };
      const recordBody = (id: string) => commonReplies.snapshotOf(id)?.body;

      it('takes a source out of the body when a ticket\'s copy of it expires, and leaves the other source', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const copy = await file(1, old, daysAgo(100));
        const id = await record(old, [copy, fileIdOf(9)]);

        await run();

        expect(stateOf(copy)?.state).toBe(AttachmentState.EXPIRED);
        expect(recordBody(id)).toBe(`Va y [otro.pdf](attachment:${OTHER_SOURCE})`);
      });

      it('leaves a record that names no expired file, and a PLAIN one, which holds no reference', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const copy = await file(1, old, daysAgo(100));
        const unrelated = await record(old, [fileIdOf(8), fileIdOf(9)]);
        const plain = await record(old, [copy, fileIdOf(9)], 'Sin referencias', 'PLAIN');

        await run();

        expect(recordBody(unrelated)).toBe(NAMING);
        expect(recordBody(plain)).toBe('Sin referencias');
      });

      it('leaves the files claimed when the record cannot be written: the next run finishes both', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const copy = await file(1, old, daysAgo(100));
        const id = await record(old, [copy, fileIdOf(9)]);
        const save = commonReplies.save.bind(commonReplies);
        commonReplies.save = () => Promise.resolve(Err(new ConcurrencyError('CommonReply', id)));

        await run();

        expect(stateOf(copy)?.state).toBe(AttachmentState.EXPIRING);
        expect(logger.warnings.map((line) => line.event)).toContain('attachment_expiry_body_conflict');

        commonReplies.save = save;
        await run();

        expect(stateOf(copy)?.state).toBe(AttachmentState.EXPIRED);
        expect(recordBody(id)).not.toContain('contrato-juan');
      });

      it('never selects a source that stayed a pending upload: only a copy, or a source a message linked, starts the expiry', async () => {
        due();
        const old = await ticket(1, daysAgo(91));
        const pending = expectOk(Attachment.upload({ id: SOURCE, ticketId: old, agentId: AGENT, filename: 'contrato-juan.pdf', type: AttachmentType.PDF, size: 1, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: daysAgo(200) }, AttachmentLimits.DEFAULTS));
        await attachments.add(pending);
        const id = await record(old, [fileIdOf(8), fileIdOf(9)]);

        await run();

        expect(stateOf(SOURCE)?.state).toBe(AttachmentState.PENDING);
        expect(recordBody(id)).toBe(NAMING);
      });
    });

    it('leaves a PLAIN body as it is', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const plain = expectOk(Message.customerMessage({ ticketId: old, productId: PRODUCT, contactId: CONTACT, body: `Va [contrato.pdf](attachment:${id})`, attachmentIds: [id] }, ctx()));
      expectOk(await messages.save(plain));

      await run();

      expect(await bodyOf(plain.id)).toBe(`Va [contrato.pdf](attachment:${id})`);
    });

    it('marks the file expired and warns, by id, when a stored markdown body does not parse: a broken store that retrying would not mend', async () => {
      due();
      const old = await ticket(1, daysAgo(91));
      const id = await file(1, old, daysAgo(100));
      const reply = await replyNaming(old, id);
      const broken = Message.fromSnapshot({ ...reply.toSnapshot(), body: '<b>roto</b>' });
      expectOk(await messages.save(broken));

      await run();

      expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRED);
      expect(logger.warnings).toContainEqual({ event: 'attachment_expiry_body_unreadable', fields: { tenant: TEST_TENANT_ID, message: reply.id } });
    });
  });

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
      expect(retention.asked.length).toBeGreaterThanOrEqual(2);
      expect(retention.asked.every((productId) => productId === null)).toBe(true);
    });

    it('first finishes the files a run claimed and did not finish that are still due', async () => {
      retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const owner = await ticket(1, null);
      const leftover = await file(1, owner, daysAgo(40));
      expect(await attachments.claimForExpiry(leftover)).toBe(true);

      await run();

      expect(stateOf(leftover)?.state).toBe(AttachmentState.EXPIRED);
      expect(deleted()).toEqual([leftover]);
      expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: owner, attachmentIds: [leftover], count: 1, bytes: 100, startsFrom: 'UPLOADED' }]);
    });

    it('gives back a file a run claimed and did not finish once the current policy no longer makes it due (§10)', async () => {
      retention.policy = { days: 3650, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const owner = await ticket(1, null);
      const leftover = await file(1, owner, daysAgo(1));
      await store.put({ tenantId: TEST_TENANT_ID, attachmentId: leftover }, [Buffer.from('%PDF')]);
      expect(await attachments.claimForExpiry(leftover)).toBe(true);

      await run();

      expect(stateOf(leftover)).toMatchObject({ state: AttachmentState.LINKED, filename: 'Jane Canary 1.pdf' });
      expect(store.has({ tenantId: TEST_TENANT_ID, attachmentId: leftover })).toBe(true);
      expect(store.deleted).toHaveLength(0);
      expect(events.events).toHaveLength(0);
      expect(logger.infos).toContainEqual({ event: 'attachment_expiry_released', fields: { tenant: TEST_TENANT_ID, attachment: leftover } });
      expect(logger.infos).toContainEqual({ event: 'attachments_expired', fields: { count: 0, bytes: 0 } });
    });

    it('finishes a leftover no longer due whose bytes the run that died already deleted: a linked file without content would fail every download', async () => {
      retention.policy = { days: 3650, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
      const owner = await ticket(1, null);
      const gone = await file(1, owner, daysAgo(1));
      const kept = await file(2, owner, daysAgo(1));
      await store.put({ tenantId: TEST_TENANT_ID, attachmentId: kept }, [Buffer.from('%PDF')]);
      for (const id of [gone, kept]) expect(await attachments.claimForExpiry(id)).toBe(true);

      await run();

      expect(stateOf(gone)).toMatchObject({ state: AttachmentState.EXPIRED, filename: null, sha256: null, expiredAt: NOW });
      expect(stateOf(kept)?.state).toBe(AttachmentState.LINKED);
      expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: owner, attachmentIds: [gone], count: 1, bytes: 100, startsFrom: 'UPLOADED' }]);
      expect(logger.infos).toContainEqual({ event: 'attachments_expired', fields: { count: 1, bytes: 100 } });
      expect(metrics.count(ATTACHMENTS_EXPIRED_TOTAL, {})).toBe(1);
    });

    describe('when the retention or the ticket changes while a run is in progress (§10: never broader than the policy saved now)', () => {
      it('gives the claim back when the period is lengthened between the run start and the delete', async () => {
        retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
        const owner = await ticket(1, null);
        const id = await file(1, owner, daysAgo(40));
        attachments.afterClaim = () => {
          retention.policy = { ...retention.policy, days: 60 };
          return Promise.resolve();
        };

        await run();

        expect(stateOf(id)?.state).toBe(AttachmentState.LINKED);
        expect(store.deleted).toHaveLength(0);
        expect(events.events).toHaveLength(0);
        expect(metrics.count(ATTACHMENTS_EXPIRED_TOTAL, {})).toBe(0);
        expect(logger.infos).toContainEqual({ event: 'attachment_expiry_released', fields: { tenant: TEST_TENANT_ID, attachment: id } });
      });

      it('gives the claim back when the mode changes from UPLOADED to TICKET_RESOLVED and the ticket is still open', async () => {
        retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
        const id = await file(1, await ticket(1, null), daysAgo(40));
        attachments.afterClaim = () => {
          retention.policy = { ...retention.policy, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED };
          return Promise.resolve();
        };

        await run();

        expect(stateOf(id)?.state).toBe(AttachmentState.LINKED);
        expect(store.deleted).toHaveLength(0);
      });

      it('gives the claim back when the ticket is reopened during the run', async () => {
        retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true };
        const owner = await ticket(1, daysAgo(40));
        const id = await file(1, owner, daysAgo(50));
        attachments.afterClaim = () => reopen(owner);

        await run();

        expect(stateOf(id)?.state).toBe(AttachmentState.LINKED);
        expect(store.deleted).toHaveLength(0);
        expect(events.events).toHaveLength(0);
      });

      it('still expires what the changed policy keeps due, recording the mode that rules now', async () => {
        retention.policy = { days: 30, startsFrom: AttachmentRetentionStart.UPLOADED, configured: true };
        const owner = await ticket(1, daysAgo(45));
        const id = await file(1, owner, daysAgo(50));
        attachments.afterClaim = () => {
          retention.policy = { days: 40, startsFrom: AttachmentRetentionStart.TICKET_RESOLVED, configured: true };
          return Promise.resolve();
        };

        await run();

        expect(stateOf(id)?.state).toBe(AttachmentState.EXPIRED);
        expect(deleted()).toEqual([id]);
        expect(events.events.map((event) => event.payload)).toEqual([{ ticketId: owner, attachmentIds: [id], count: 1, bytes: 100, startsFrom: 'TICKET_RESOLVED' }]);
      });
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
