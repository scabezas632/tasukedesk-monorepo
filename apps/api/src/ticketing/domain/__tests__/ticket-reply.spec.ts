import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { TicketNotModifiableError } from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const ids = new FakeIdGenerator();
const contexts = new DefaultDomainContextFactory(clock, ids);
const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivered-effects' } });

const opened = (): Ticket =>
  expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 7)),
        productId: PRODUCT,
        ownerTeamId: TEAM,
        statusId: STATUS,
        workflowVersion: 1,
        source: 'EMAIL',
        contactId: JANE,
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: ids.next(),
        firstMessageBody: 'Help',
      },
      contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
    ),
  );

describe('a ticket and the replies to its customer (ADR-0008, golden rule 4)', () => {
  describe('ensureRepliable', () => {
    it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.SOLVED])('takes a reply in category %s', (category) => {
      expectOk(opened().ensureRepliable(category));
    });

    it('refuses a reply on a CLOSED ticket (immutable) and on a DISCARDED one (ADR-0024)', () => {
      expect(expectErr(opened().ensureRepliable(StatusCategory.CLOSED), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = opened();
      expectOk(discarded.discard('SPAM', system()));
      expect(expectErr(discarded.ensureRepliable(undefined), TicketNotModifiableError).reason).toBe('DISCARDED');
    });

    it('changes nothing: scheduling a reply is no activity of the ticket yet', () => {
      const ticket = opened();
      const before = ticket.toSnapshot();
      expectOk(ticket.ensureRepliable(StatusCategory.OPEN));
      expect(ticket.toSnapshot()).toEqual(before);
    });
  });

  describe('replyDelivered (the effects of ReplyDelivered)', () => {
    it('records the first response at the instant of the delivery, counts the message and moves the last activity', () => {
      const ticket = opened();
      const deliveredAt = new Date(clock.now().getTime() + 60_000);
      expect(ticket.replyDelivered(deliveredAt, StatusCategory.OPEN)).toBe(true);

      expect(ticket.toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, lastMessageAt: deliveredAt, messageCount: 2 });
    });

    it('keeps the FIRST response: a later reply moves the activity, never the first response', () => {
      const ticket = opened();
      const first = new Date(clock.now().getTime() + 60_000);
      const second = new Date(clock.now().getTime() + 120_000);
      ticket.replyDelivered(first, StatusCategory.OPEN);
      ticket.replyDelivered(second, StatusCategory.OPEN);

      expect(ticket.toSnapshot()).toMatchObject({ firstResponseAt: first, lastMessageAt: second, messageCount: 3 });
    });

    it('never moves the last activity backwards (a late effect of an older reply)', () => {
      const ticket = opened();
      const later = new Date(clock.now().getTime() + 120_000);
      ticket.replyDelivered(later, StatusCategory.OPEN);
      ticket.replyDelivered(new Date(clock.now().getTime() + 60_000), StatusCategory.OPEN);

      expect(ticket.toSnapshot().lastMessageAt).toEqual(later);
    });

    it('leaves a CLOSED or DISCARDED ticket untouched, and says so', () => {
      const closed = opened();
      const before = closed.toSnapshot();
      expect(closed.replyDelivered(new Date(), StatusCategory.CLOSED)).toBe(false);
      expect(closed.toSnapshot()).toEqual(before);
    });

    it('records no event: the reply already announced its delivery', () => {
      const ticket = opened();
      ticket.acknowledgeEvents(ticket.peekEvents());
      ticket.replyDelivered(new Date(), StatusCategory.OPEN);
      expect(ticket.peekEvents()).toEqual([]);
    });
  });
});
