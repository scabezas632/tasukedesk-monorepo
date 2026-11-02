import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { COMMON_REPLY_REQUESTED, CommonReply, MAX_COMMON_REPLY_TICKETS } from '../common-reply.js';
import type { CommonReplyRequest, StoredCommonReplySnapshot } from '../common-reply.js';
import { CommonReplyCancelNotAllowedError, CommonReplyTicketsRefusedError, InvalidMessageDataError, InvalidMessageMarkdownError } from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SOURCE = '00000000-0000-7000-8000-0000000000f1';
const ticketId = (n: number): string => `00000000-0000-7000-8000-${(0x100 + n).toString(16).padStart(12, '0')}`;
const [ORIGIN, SECOND, THIRD] = [ticketId(1), ticketId(2), ticketId(3)];
const SECRET_BODY = 'The outage is over, jane@acme.example.com';

const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const clock = new FakeClock(new Date('2026-10-21T12:00:00.000Z'));
const ids = new FakeIdGenerator();
const ctx = () => new DefaultDomainContextFactory(clock, ids).create({ actor: ada, correlationId: 'corr-1' });

const request = (overrides: Partial<CommonReplyRequest> = {}): CommonReplyRequest => ({
  productId: PRODUCT,
  ownerTeamId: TEAM,
  group: { kind: 'RELATED', ticketId: ORIGIN },
  sourceTicketId: ORIGIN,
  authorId: ADA,
  body: SECRET_BODY,
  attachmentIds: [SOURCE],
  ticketIds: [ORIGIN, SECOND, THIRD],
  ...overrides,
});
const requested = (overrides: Partial<CommonReplyRequest> = {}): CommonReply => expectOk(CommonReply.request(request(overrides), ctx()));

/** ADR-0076 §4-5: the record of a common reply, one result per ticket, and one undo for the whole send. */
describe('CommonReply', () => {
  describe('request', () => {
    it('starts PREPARING with every chosen ticket PENDING, a copy of each file per ticket, and an event with ids only (golden rule 7)', () => {
      const reply = requested();
      const s = reply.toSnapshot();
      expect(s).toMatchObject({ status: 'PREPARING', sendAt: null, authorId: ADA, body: SECRET_BODY, attachmentIds: [SOURCE], productId: PRODUCT, ownerTeamId: TEAM });
      expect(s.tickets.map((ticket) => [ticket.ticketId, ticket.result])).toEqual([ORIGIN, SECOND, THIRD].map((id) => [id, { status: 'PENDING' }]));
      const copies = s.tickets.flatMap((ticket) => ticket.attachmentIds);
      expect(copies).toHaveLength(3);
      expect(new Set([...copies, SOURCE]).size).toBe(4); // a file of its own on every ticket
      const events = reply.peekEvents();
      expect(events.map((event) => [event.type, event.payload, event.correlationId])).toEqual([[COMMON_REPLY_REQUESTED, { commonReplyId: reply.id, productId: PRODUCT, ticketCount: 3 }, 'corr-1']]);
      expect(JSON.stringify(events)).not.toContain('jane@');
    });

    it.each([
      ['no ticket', [], 'EMPTY'],
      ['the same ticket twice', [ORIGIN, ORIGIN], 'DUPLICATE'],
      [`more than ${MAX_COMMON_REPLY_TICKETS} tickets`, Array.from({ length: MAX_COMMON_REPLY_TICKETS + 1 }, (_, n) => ticketId(n + 1)), 'TOO_MANY'],
    ] as const)('refuses %s', (_, ticketIds, reason) => {
      expect(expectErr(CommonReply.request(request({ ticketIds: [...ticketIds] }), ctx()), CommonReplyTicketsRefusedError).reason).toBe(reason);
    });

    it(`takes ${MAX_COMMON_REPLY_TICKETS} tickets, the origin one included`, () => {
      expect(CommonReply.request(request({ ticketIds: Array.from({ length: MAX_COMMON_REPLY_TICKETS }, (_, n) => ticketId(n + 1)) }), ctx()).isOk()).toBe(true);
    });

    it('refuses an empty body without files, and takes one with files', () => {
      expect(expectErr(CommonReply.request(request({ body: '  ', attachmentIds: [] }), ctx()), InvalidMessageDataError).field).toBe('body');
      expect(CommonReply.request(request({ body: '', attachmentIds: [SOURCE] }), ctx()).isOk()).toBe(true);
    });
  });

  describe('fan-out and release', () => {
    it('records each ticket once, prepared or skipped, and releases only when none is pending', () => {
      const reply = requested();
      expect(reply.prepare(ORIGIN, 'message-1')).toBe(true);
      expect(reply.prepare(ORIGIN, 'message-2')).toBe(false); // processed already: never two replies
      expect(reply.skip(SECOND, 'REPLY_NOT_ALLOWED')).toBe(true);
      expect(reply.release(new Date('2026-10-21T12:00:10.000Z'), clock.now())).toBe(false); // THIRD still pending
      expect(reply.pendingTicketIds()).toEqual([THIRD]);
      expect(reply.prepare(THIRD, 'message-3')).toBe(true);
      const sendAt = new Date('2026-10-21T12:00:10.000Z');
      expect(reply.release(sendAt, clock.now())).toBe(true);
      expect(reply.toSnapshot()).toMatchObject({ status: 'RELEASED', sendAt });
      expect(reply.toSnapshot().tickets.map((ticket) => ticket.result)).toEqual([
        { status: 'PREPARED', messageId: 'message-1' },
        { status: 'SKIPPED', code: 'REPLY_NOT_ALLOWED' },
        { status: 'PREPARED', messageId: 'message-3' },
      ]);
      expect(reply.preparedReplies()).toEqual([
        { ticketId: ORIGIN, messageId: 'message-1' },
        { ticketId: THIRD, messageId: 'message-3' },
      ]);
      expect(reply.release(sendAt, clock.now())).toBe(false);
    });
  });

  describe('cancel (the one undo, ADR-0076 §5)', () => {
    it('is for the author only', () => {
      expectErr(requested().cancel(GRACE, clock.now()), CommonReplyCancelNotAllowedError);
    });

    it('stops the fan-out: the pending tickets are cancelled with no reply, the prepared ones wait to be settled, and nothing more is prepared', () => {
      const reply = requested();
      reply.prepare(ORIGIN, 'message-1');
      reply.skip(SECOND, 'TICKET_NOT_MODIFIABLE');
      expect(expectOk(reply.cancel(ADA, clock.now()))).toBe(true);
      expect(reply.isCancelled).toBe(true);
      expect(reply.prepare(THIRD, 'message-3')).toBe(false);
      expect(reply.release(clock.now(), clock.now())).toBe(false);
      expect(reply.toSnapshot().tickets.map((ticket) => ticket.result)).toEqual([
        { status: 'PREPARED', messageId: 'message-1' },
        { status: 'SKIPPED', code: 'TICKET_NOT_MODIFIABLE' },
        { status: 'CANCELLED', messageId: null },
      ]);
      expect(reply.settle(ORIGIN, 'SENT')).toBe(true);
      expect(reply.settle(ORIGIN, 'CANCELLED')).toBe(false); // settled once
      expect(reply.toSnapshot().tickets[0]?.result).toEqual({ status: 'SENT', messageId: 'message-1' });
    });

    it('is idempotent: a second undo changes nothing', () => {
      const reply = requested();
      expectOk(reply.cancel(ADA, clock.now()));
      const before = reply.toSnapshot();
      expect(expectOk(reply.cancel(ADA, clock.now()))).toBe(false);
      expect(reply.toSnapshot()).toEqual(before);
    });

    it('settles a released reply that was cancelled before it left', () => {
      const reply = requested({ ticketIds: [ORIGIN] });
      reply.prepare(ORIGIN, 'message-1');
      reply.release(clock.now(), clock.now());
      expect(reply.settle(ORIGIN, 'CANCELLED')).toBe(false); // not cancelled yet
      expectOk(reply.cancel(ADA, clock.now()));
      expect(reply.settle(ORIGIN, 'CANCELLED')).toBe(true);
      expect(reply.toSnapshot()).toMatchObject({ status: 'CANCELLED', tickets: [{ result: { status: 'CANCELLED', messageId: 'message-1' } }] });
    });
  });

  describe('fail (decision of 2026-10-21: a hold that expired without a release)', () => {
    it('fails a common reply still preparing: nothing more is prepared or released, the pending tickets get no reply, the prepared ones wait to be settled', () => {
      const reply = requested();
      reply.prepare(ORIGIN, 'message-1');
      reply.skip(SECOND, 'TICKET_NOT_MODIFIABLE');
      const at = new Date('2026-10-21T13:00:00.000Z');
      expect(reply.fail(at)).toBe(true);
      expect(reply.toSnapshot()).toMatchObject({ status: 'FAILED', failedAt: at, sendAt: null });
      expect(reply.isWithdrawn).toBe(true);
      expect(reply.prepare(THIRD, 'message-3')).toBe(false);
      expect(reply.release(at, at)).toBe(false);
      expect(reply.toSnapshot().tickets.map((ticket) => ticket.result)).toEqual([
        { status: 'PREPARED', messageId: 'message-1' },
        { status: 'SKIPPED', code: 'TICKET_NOT_MODIFIABLE' },
        { status: 'CANCELLED', messageId: null },
      ]);
      expect(reply.settle(ORIGIN, 'CANCELLED')).toBe(true);
      expect(reply.toSnapshot().tickets[0]?.result).toEqual({ status: 'CANCELLED', messageId: 'message-1' });
    });

    it('fails only while preparing', () => {
      const released = requested({ ticketIds: [ORIGIN] });
      released.prepare(ORIGIN, 'message-1');
      released.release(clock.now(), clock.now());
      expect(released.fail(clock.now())).toBe(false);
      const cancelled = requested();
      expectOk(cancelled.cancel(ADA, clock.now()));
      expect(cancelled.fail(clock.now())).toBe(false);
      expect(cancelled.status).toBe('CANCELLED');
    });

    it('takes no undo once failed: there is nothing left to undo', () => {
      const reply = requested();
      reply.fail(clock.now());
      const before = reply.toSnapshot();
      expect(expectOk(reply.cancel(ADA, clock.now()))).toBe(false);
      expect(reply.toSnapshot()).toEqual(before);
    });
  });

  describe('settle (what became of each prepared reply once withdrawn)', () => {
    it.each([
      ['CANCELLED', { status: 'CANCELLED', messageId: 'message-1' }],
      ['SENT', { status: 'SENT', messageId: 'message-1' }],
      ['FAILED', { status: 'FAILED', messageId: 'message-1' }],
      ['MISSING', { status: 'MISSING', messageId: 'message-1' }],
    ] as const)('records %s as its own outcome', (outcome, result) => {
      const reply = requested({ ticketIds: [ORIGIN] });
      reply.prepare(ORIGIN, 'message-1');
      expectOk(reply.cancel(ADA, clock.now()));
      expect(reply.settle(ORIGIN, outcome)).toBe(true);
      expect(reply.toSnapshot().tickets[0]?.result).toEqual(result);
      expect(reply.preparedReplies()).toEqual([]);
    });
  });

  it('round-trips through its snapshot', () => {
    const reply = requested();
    reply.prepare(ORIGIN, 'message-1');
    expect(CommonReply.fromSnapshot(reply.toSnapshot()).toSnapshot()).toEqual(reply.toSnapshot());
  });

  /** ADR-0087 §1-§3: what an agent writes is markdown of the subset, checked when the common reply is requested, never first at the fan-out. */
  describe('forgetting an expired file (decision D1, ADR-0072 §8)', () => {
    const OTHER = '00000000-0000-7000-8000-0000000000f2';
    const body = `Va [contrato-juan.pdf](attachment:${SOURCE}) y [otro.pdf](attachment:${OTHER})`;
    const record = (): CommonReply => requested({ body, bodyFormat: 'MARKDOWN', attachmentIds: [SOURCE, OTHER], ticketIds: [ORIGIN, SECOND] });

    it('takes a source out when the file is that source', () => {
      const reply = record();
      expect(reply.forgetFiles(new Set([SOURCE]))).toBe('CHANGED');
      expect(reply.body).toBe(`Va y [otro.pdf](attachment:${OTHER})`);
    });

    it('takes a source out when the file is one ticket\'s copy of it, though the other tickets\' copies stay', () => {
      const reply = record();
      const copy = reply.ticket(SECOND)?.attachmentIds[0] as string;
      expect(reply.forgetFiles(new Set([copy]))).toBe('CHANGED');
      expect(reply.body).toBe(`Va y [otro.pdf](attachment:${OTHER})`);
      expect(reply.sourceAttachmentIds).toEqual([SOURCE, OTHER]);
      expect(reply.ticket(SECOND)?.attachmentIds[0]).toBe(copy);
    });

    it('changes nothing for another file or a PLAIN record, and says when the stored markdown does not parse', () => {
      const reply = record();
      expect(reply.forgetFiles(new Set(['00000000-0000-7000-8000-0000000000f9']))).toBe('UNCHANGED');
      expect(reply.body).toBe(body);
      expect(requested({ body: 'Plano', attachmentIds: [SOURCE] }).forgetFiles(new Set([SOURCE]))).toBe('UNCHANGED');
      const broken = CommonReply.fromSnapshot({ ...record().toSnapshot(), body: '<b>x</b>' });
      expect(broken.forgetFiles(new Set([SOURCE]))).toBe('UNREADABLE');
    });
  });

  describe('body format', () => {
    it('keeps a MARKDOWN body with the inline images it shows, each one of its own files', () => {
      const body = `**Fixed** ![the new screen](attachment:${SOURCE})`;
      const reply = requested({ body, bodyFormat: 'MARKDOWN' });
      expect(reply.toSnapshot()).toMatchObject({ body, bodyFormat: 'MARKDOWN' });
      expect(reply.bodyFormat).toBe('MARKDOWN');
      expect(reply.inlineImageIds).toEqual([SOURCE]);
    });

    it('is PLAIN when no format is given, and a PLAIN body is never read as markdown', () => {
      const reply = requested({ body: '<b>as typed</b> ![x](https://evil.example)' });
      expect(reply.bodyFormat).toBe('PLAIN');
      expect(reply.inlineImageIds).toEqual([]);
    });

    it.each([
      ['outside the subset', '<b>bold</b>', [SOURCE], 'HTML_NOT_ALLOWED'],
      ['a reference to a file it does not carry', `![x](attachment:${GRACE})`, [SOURCE], 'ATTACHMENT_NOT_LISTED'],
      ['a reference with no files at all', `[report](attachment:${SOURCE})`, [], 'ATTACHMENT_NOT_LISTED'],
      ['an inline image without alternative text', `![](attachment:${SOURCE})`, [SOURCE], 'IMAGE_ALT_REQUIRED'],
    ] as const)('refuses a MARKDOWN body %s, with the reason', (_, body, attachmentIds, reason) => {
      const refused = expectErr(CommonReply.request(request({ body, bodyFormat: 'MARKDOWN', attachmentIds: [...attachmentIds] }), ctx()), InvalidMessageMarkdownError);
      expect(refused.reason).toBe(reason);
    });

    it('measures a MARKDOWN body on the stored markdown, up to 25,000, and a PLAIN one up to 20,000 as before', () => {
      expect(CommonReply.request(request({ body: 'a'.repeat(25_000), bodyFormat: 'MARKDOWN' }), ctx()).isOk()).toBe(true);
      expect(expectErr(CommonReply.request(request({ body: 'a'.repeat(25_001), bodyFormat: 'MARKDOWN' }), ctx()), InvalidMessageDataError).field).toBe('body');
      expect(expectErr(CommonReply.request(request({ body: 'a'.repeat(20_001) }), ctx()), InvalidMessageDataError).field).toBe('body');
    });

    it('reads a record stored before the format as PLAIN (never migrated)', () => {
      const stored: StoredCommonReplySnapshot = { ...requested({ body: '**literal**' }).toSnapshot(), bodyFormat: undefined }; // as the store reads it
      const reply = CommonReply.fromSnapshot(stored);
      expect(reply.bodyFormat).toBe('PLAIN');
      expect(reply.toSnapshot().bodyFormat).toBe('PLAIN');
    });
  });
});
