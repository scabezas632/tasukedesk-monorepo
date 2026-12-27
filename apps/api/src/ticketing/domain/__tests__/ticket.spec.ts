import { ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { cleanExternalId, cleanSubject, excerptOf, Ticket } from '../ticket.js';
import type { OpenTicketInput, TicketSnapshot } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { InvalidTicketDataError, TicketNotDiscardableError, TicketNotModifiableError, TicketNotMovableError, TicketNotReopenableError, TicketNotRestorableError, TicketTagLimitReachedError } from '../ticketing.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000de';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000e2';
const SECRET_EMAIL = 'canary.person@acme.example.com';
const SECRET_NAME = 'Canary Person';
const SECRET_EXTERNAL = 'ext-canary-7';

/** The state of a ticket that was discarded on the 1st of June at noon, from the NEW status it was in (ADR-0024). */
const DISCARDED_AT = new Date('2026-06-01T12:00:00.000Z');
const DISCARDED_STATE = {
  type: 'DISCARDED',
  reason: 'SPAM',
  discardedAt: DISCARDED_AT,
  previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 },
} as const;

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create'] }, correlationId: 'corr-1' });
const number = (sequence = 1042) => expectOk(TicketNumber.of('IBU', sequence));
const input = (override: Partial<OpenTicketInput> = {}): OpenTicketInput => ({
  number: number(),
  productId: PRODUCT,
  ownerTeamId: TEAM,
  statusId: STATUS,
  workflowVersion: 1,
  source: 'API',
  contactId: CONTACT,
  contact: { displayName: SECRET_NAME, email: SECRET_EMAIL, companyId: COMPANY },
  firstMessageId: MESSAGE,
  firstMessageBody: 'My invoice is wrong',
  ...override,
});
const aTicket = (override: Partial<OpenTicketInput> = {}): Ticket => expectOk(Ticket.open(input(override), ctx()));
const eventsOf = (ticket: Ticket) => ticket.peekEvents().map((e) => [e.type, e.payload]);
/** A ticket as the store hands it back (no events recorded). */
const loaded = (override: Partial<TicketSnapshot> = {}): Ticket => {
  const ticket = aTicket();
  const snapshot = ticket.toSnapshot();
  return Ticket.fromSnapshot({ ...snapshot, version: 1, ...override });
};

describe('Ticket (docs/03, ADR-0018, ADR-0025)', () => {
  describe('open', () => {
    it('is a product ticket in the default NEW status of the product, owned by its help desk, with the first message counted', () => {
      const ticket = aTicket({ topicId: TOPIC, externalId: ` ${SECRET_EXTERNAL} ` });
      expect(ticket.toSnapshot()).toEqual({
        id: ticket.id,
        version: 0,
        number: 'IBU-1042',
        productId: PRODUCT,
        ownerTeamId: TEAM,
        assigneeId: null,
        state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 },
        priority: 'NORMAL',
        topicId: TOPIC,
        source: 'API',
        externalId: SECRET_EXTERNAL,
        contactId: CONTACT,
        contact: { companyId: COMPANY, displayName: SECRET_NAME, email: SECRET_EMAIL },
        createdAt: clock.now(),
        firstResponseAt: null,
        lastMessageAt: clock.now(),
        statusChangedAt: clock.now(),
        retentionStartsAt: null,
        solvedAt: null,
        messageCount: 1,
        origin: null,
        subject: null,
        originalSubject: null,
        excerpt: 'My invoice is wrong',
        sla: null, // no clock until the use case starts them (ADR-0058 §8)
        resolutionCycle: 0,
        satisfactionSurveySuppressed: false,
        tagIds: [], // ADR-0091 §2: a ticket opens without tags
        bulletinId: null, // ADR-0173 §5: nor linked to a bulletin
        groupId: null, // ADR-0116 §8: it did not enter through a product group
        aliasId: null,
        aliasLabel: null,
        systemContext: null, // ADR-0118 §8: opened without one
        customFields: [], // ADR-0118 §3: opened without values
      });
    });

    it('takes the priority it is given, NORMAL otherwise, and no topic or external id by default', () => {
      expect(aTicket({ priority: 'URGENT' }).toSnapshot().priority).toBe('URGENT');
      expect(aTicket().toSnapshot()).toMatchObject({ priority: 'NORMAL', topicId: null, externalId: null });
    });

    it('records one event of ids and closed sets, stamped with the actor and the correlation', () => {
      const ticket = aTicket({ topicId: TOPIC });
      expect(eventsOf(ticket)).toEqual([
        ['ticketing.ticket-opened', { ticketId: ticket.id, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'API', contactId: CONTACT, topicId: TOPIC, messageId: MESSAGE, originKind: null, originTicketId: null, originMessageId: null }],
      ]);
      expect(ticket.peekEvents()[0]).toMatchObject({ aggregateType: 'Ticket', aggregateId: ticket.id, productId: PRODUCT, actor: { type: 'SERVICE' }, correlationId: 'corr-1' });
    });

    it('starts with the messages copied before its first one (ADR-0125 §1), and refuses a count below one', () => {
      expect(aTicket().toSnapshot().messageCount).toBe(1);
      expect(aTicket({ messageCount: 4 }).toSnapshot().messageCount).toBe(4);
      for (const messageCount of [0, 1.5]) expect(expectErr(Ticket.open(input({ messageCount }), ctx()), InvalidTicketDataError).field).toBe('messageCount');
    });

    // ADR-0118 §8: where the ticket was opened and the customer's technical data, for agents; never in an event (golden rule 7).
    describe('the system context it was opened with (ADR-0118 §8)', () => {
      const systemContext = { sourcePage: { url: 'https://app.example.com/obras/12', title: 'Planos de la obra' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };

      it('keeps the system context it is given, and none for a ticket opened without one', () => {
        expect(aTicket({ systemContext }).systemContext).toEqual(systemContext);
        expect(aTicket({ systemContext }).toSnapshot().systemContext).toEqual(systemContext);
        expect(aTicket().systemContext).toBeNull();
        expect(aTicket({ systemContext: null }).systemContext).toBeNull();
      });

      it('never names the system context in ticket-opened: the event carries ids and facts only', () => {
        const [, payload] = eventsOf(aTicket({ systemContext }))[0]!;
        expect(payload).not.toHaveProperty('systemContext');
        for (const value of ['app.example.com', 'Planos de la obra', 'Chrome 131', 'es-CL']) expect(JSON.stringify(payload)).not.toContain(value);
        expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse(payload).success).toBe(true);
      });

      it('reads a snapshot stored before ADR-0118, which has none, as a ticket without one', () => {
        const before: Partial<TicketSnapshot> = aTicket({ systemContext }).toSnapshot();
        delete before.systemContext;
        expect(Ticket.fromSnapshot(before as TicketSnapshot).systemContext).toBeNull();
      });
    });

    // ADR-0116 §8: a ticket opened through a product group keeps the group and the alias, and the label it showed; every other ticket keeps none of the three.
    describe('the group and the alias it entered through (ADR-0116 §8)', () => {
      const GROUP = '00000000-0000-7000-8000-0000000000a5';
      const ALIAS = '00000000-0000-7000-8000-0000000000a6';
      const entered = { groupId: GROUP, aliasId: ALIAS, aliasLabel: '  Facturación  ' };

      it('keeps the group, the alias and its label, trimmed', () => {
        expect(aTicket(entered).toSnapshot()).toMatchObject({ groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' });
        expect(aTicket(entered).entry).toEqual({ groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' });
      });

      it('keeps none of the three for a ticket that did not enter through a group', () => {
        expect(aTicket().toSnapshot()).toMatchObject({ groupId: null, aliasId: null, aliasLabel: null });
        expect(aTicket({ groupId: null, aliasId: null, aliasLabel: null }).entry).toBeNull();
      });

      it('names the group and the alias in the event by id, never the label (an administrator wrote it)', () => {
        const ticket = aTicket(entered);
        const [, payload] = eventsOf(ticket)[0]!;
        expect(payload).toMatchObject({ groupId: GROUP, aliasId: ALIAS });
        expect(JSON.stringify(payload)).not.toContain('Facturación');
        expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse(payload).success).toBe(true);
      });

      it('leaves the group and the alias out of the event of a ticket that did not enter through one', () => {
        expect(eventsOf(aTicket())[0]![1]).not.toHaveProperty('groupId');
        expect(eventsOf(aTicket())[0]![1]).not.toHaveProperty('aliasId');
      });

      it.each([
        ['a group without an alias', { groupId: GROUP }, 'aliasId'],
        ['an alias without a group', { aliasId: ALIAS, aliasLabel: 'Facturación' }, 'groupId'],
        ['a label without a group', { aliasLabel: 'Facturación' }, 'groupId'],
        ['a group and an alias without a label', { groupId: GROUP, aliasId: ALIAS }, 'aliasLabel'],
        ['a blank label', { ...entered, aliasLabel: '   ' }, 'aliasLabel'],
        ['a label over 100 characters', { ...entered, aliasLabel: 'a'.repeat(101) }, 'aliasLabel'],
        ['a label on two lines', { ...entered, aliasLabel: 'Factu\nración' }, 'aliasLabel'],
        ['a group that is not an id', { ...entered, groupId: 'Portal Acme' }, 'groupId'],
        ['an alias that is not an id', { ...entered, aliasId: 'facturacion' }, 'aliasId'],
      ] as const)('refuses %s', (_, override, field) => {
        expect(expectErr(Ticket.open(input(override), ctx()), InvalidTicketDataError).field).toBe(field);
      });

      // Characterization: a ticket that entered through a group always has a product and an owner team (only the triage queue opens a ticket without them, and
      // it carries no entry), so the access policy's guard on a null product or owner team never hides a group customer's ticket that entered through the group.
      it.each([
        ['a product', { productId: null }, 'productId'],
        ['an owner team', { ownerTeamId: null }, 'ownerTeamId'],
      ] as const)('never opens a ticket that entered through a group without %s', (_, override, field) => {
        expect(expectErr(Ticket.open(input({ ...entered, ...(override as unknown as Partial<OpenTicketInput>) }), ctx()), InvalidTicketDataError).field).toBe(field);
      });

      it('reloads the three from a snapshot, and none from a snapshot stored before ADR-0116', () => {
        const stored = aTicket(entered).toSnapshot();
        expect(Ticket.fromSnapshot(stored).entry).toEqual({ groupId: GROUP, aliasId: ALIAS, aliasLabel: 'Facturación' });
        const before: Partial<TicketSnapshot> = { ...stored };
        delete before.groupId;
        delete before.aliasId;
        delete before.aliasLabel;
        expect(Ticket.fromSnapshot(before as TicketSnapshot).toSnapshot()).toMatchObject({ groupId: null, aliasId: null, aliasLabel: null });
      });
    });

    // ADR-0035: a ticket that was born from another one says so (a follow-up of a CLOSED ticket, or a message split out of a thread), by ids.
    describe('where it came from (ADR-0035)', () => {
      const FROM = '00000000-0000-7000-8000-0000000000a1';
      const FROM_MESSAGE = '00000000-0000-7000-8000-0000000000d9';

      it('has no origin when it was opened by a request of its own', () => {
        expect(aTicket().toSnapshot().origin).toBeNull();
        expect(aTicket().origin).toBeNull();
      });

      it('is a follow-up of the ticket it continues, and ticket-opened says so by id', () => {
        const ticket = aTicket({ origin: { kind: 'FOLLOW_UP', ticketId: FROM } });
        expect(ticket.toSnapshot().origin).toEqual({ kind: 'FOLLOW_UP', ticketId: FROM });
        expect(ticket.peekEvents()[0]?.payload).toMatchObject({ originKind: 'FOLLOW_UP', originTicketId: FROM, originMessageId: null });
      });

      it('is a split of one message of another ticket, and ticket-opened names the ticket and the message', () => {
        const ticket = aTicket({ origin: { kind: 'SPLIT', ticketId: FROM, messageId: FROM_MESSAGE } });
        expect(ticket.toSnapshot().origin).toEqual({ kind: 'SPLIT', ticketId: FROM, messageId: FROM_MESSAGE });
        expect(ticket.peekEvents()[0]?.payload).toMatchObject({ originKind: 'SPLIT', originTicketId: FROM, originMessageId: FROM_MESSAGE });
      });

      it('is opened by moving another ticket to its product (ADR-0095 §4): the ticket it came from, by id, and ticket-opened says so', () => {
        const ticket = aTicket({ origin: { kind: 'MOVE', ticketId: FROM } });
        expect(ticket.toSnapshot().origin).toEqual({ kind: 'MOVE', ticketId: FROM });
        expect(Ticket.fromSnapshot(ticket.toSnapshot()).origin).toEqual({ kind: 'MOVE', ticketId: FROM });
        expect(ticket.peekEvents()[0]?.payload).toMatchObject({ originKind: 'MOVE', originTicketId: FROM, originMessageId: null });
        expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse(ticket.peekEvents()[0]?.payload).success).toBe(true);
      });

      it.each([
        ['a move that names a message', { kind: 'MOVE', ticketId: FROM, messageId: FROM_MESSAGE }],
        ['a move from a ticket that is not an id', { kind: 'MOVE', ticketId: 'IBU-77' }],
        ['a ticket that is not an id', { kind: 'FOLLOW_UP', ticketId: 'IBU-1' }],
        ['a split without the message', { kind: 'SPLIT', ticketId: FROM }],
        ['a split with a message that is not an id', { kind: 'SPLIT', ticketId: FROM, messageId: 'm1' }],
        ['a follow-up that names a message', { kind: 'FOLLOW_UP', ticketId: FROM, messageId: FROM_MESSAGE }],
        ['a kind that is not one', { kind: 'DUPLICATE', ticketId: FROM }],
      ])('refuses %s, recording nothing', (_, origin) => {
        expect(expectErr(Ticket.open(input({ origin: origin as never }), ctx()), InvalidTicketDataError).field).toBe('origin');
      });

      it('keeps its origin through a snapshot, and hands out a copy of it', () => {
        const ticket = aTicket({ origin: { kind: 'SPLIT', ticketId: FROM, messageId: FROM_MESSAGE } });
        const snapshot = ticket.toSnapshot();
        (snapshot.origin as { ticketId: string }).ticketId = 'tampered';
        expect(ticket.toSnapshot().origin).toEqual({ kind: 'SPLIT', ticketId: FROM, messageId: FROM_MESSAGE });
        expect(Ticket.fromSnapshot(ticket.toSnapshot()).origin).toEqual({ kind: 'SPLIT', ticketId: FROM, messageId: FROM_MESSAGE });
      });
    });

    // ADR-0039: the subject the creator sent (optional) and an excerpt of the first customer message; both PERSONAL DATA, kept under the ticket's `pii`.
    describe('subject and excerpt (ADR-0039)', () => {
      it('has no subject unless the creator sent one, and keeps it trimmed and in NFC', () => {
        expect(aTicket().toSnapshot().subject).toBeNull();
        expect(aTicket({ subject: null }).toSnapshot().subject).toBeNull();
        expect(aTicket({ subject: '  Factura duplicada\t' }).toSnapshot().subject).toBe('Factura duplicada');
        expect(aTicket({ subject: 'Cafe\u0301' }).toSnapshot().subject).toBe('Caf\u00e9');
      });

      it('takes a subject of exactly 200 characters, measured after trimming and normalizing', () => {
        expect(aTicket({ subject: ` ${'x'.repeat(200)} ` }).toSnapshot().subject).toHaveLength(200);
        expect(aTicket({ subject: `${'e\u0301'.repeat(200)}` }).toSnapshot().subject).toHaveLength(200); // 400 code units as typed, 200 once composed
      });

      it.each([
        ['a blank subject', '   '],
        ['an empty subject', ''],
        ['a subject over 200 characters', 'x'.repeat(201)],
        ['a subject with a line break', 'a\nb'],
        ['a subject with a line separator', 'a\u2028b'],
        ['a subject with a NUL', 'a\u0000b'],
      ])('refuses %s, recording nothing', (_, subject) => {
        expect(expectErr(Ticket.open(input({ subject }), ctx()), InvalidTicketDataError).field).toBe('subject');
      });

      it('keeps the first 140 characters of the first message with its blanks collapsed', () => {
        expect(aTicket({ firstMessageBody: '  Hello,\n\n  my   invoice\tis wrong  ' }).toSnapshot().excerpt).toBe('Hello, my invoice is wrong');
        expect(aTicket({ firstMessageBody: 'x'.repeat(500) }).toSnapshot().excerpt).toBe('x'.repeat(140));
      });

      // ADR-0043: the subject the ticket was opened with is the customer's, and it never changes; the working subject is the help desk's.
      it('keeps the subject it was opened with as its original subject, which a rewrite never touches', () => {
        const ticket = aTicket({ subject: '  No puedo entrar ' });
        expect(ticket.toSnapshot().originalSubject).toBe('No puedo entrar');
        const reloaded = Ticket.fromSnapshot({ ...ticket.toSnapshot(), version: 1 });
        expectOk(reloaded.changeSubject('Acceso: SSO caído', StatusCategory.OPEN, ctx()));
        expectOk(reloaded.changeSubject(null, StatusCategory.OPEN, ctx()));
        expect(reloaded.toSnapshot()).toMatchObject({ subject: null, originalSubject: 'No puedo entrar' });
      });

      it('has no original subject when it was opened without one, and a rewrite does not give it one', () => {
        const ticket = loaded();
        expect(ticket.toSnapshot().originalSubject).toBeNull();
        expectOk(ticket.changeSubject('Escrito por soporte', StatusCategory.OPEN, ctx()));
        expect(ticket.toSnapshot().originalSubject).toBeNull();
      });

      it('records neither the subject nor the excerpt in any event', () => {
        const text = JSON.stringify(aTicket({ subject: 'Canary subject', firstMessageBody: 'Canary excerpt body' }).peekEvents());
        expect(text).not.toMatch(/canary/i);
      });
    });

    // Golden rule 7: the event is ids and facts. The snapshot of the contact is personal data and lives in the ticket only.
    it('never puts a name, an address, the external id or the number in an event', () => {
      const text = JSON.stringify(aTicket({ externalId: SECRET_EXTERNAL }).peekEvents());
      for (const secret of [SECRET_EMAIL, SECRET_NAME, SECRET_EXTERNAL, 'IBU-1042', 'canary']) expect(text).not.toContain(secret);
    });

    it('is a ticket without a company when the contact has none', () => {
      expect(aTicket({ contact: { displayName: SECRET_NAME, email: SECRET_EMAIL, companyId: null } }).toSnapshot().contact.companyId).toBeNull();
    });

    it.each([
      ['a product id that is not a UUID', { productId: 'ibu' }, 'productId'],
      ['an owner team that is not a UUID', { ownerTeamId: 'help-desk' }, 'ownerTeamId'],
      ['a status that is not a UUID', { statusId: 'nuevo' }, 'statusId'],
      ['a contact that is not a UUID', { contactId: 'jane' }, 'contactId'],
      ['a first message that is not a UUID', { firstMessageId: 'm1' }, 'messageId'],
      ['a topic that is not a UUID', { topicId: 'billing' }, 'topicId'],
      ['a workflow version of zero', { workflowVersion: 0 }, 'workflowVersion'],
      ['a workflow version that is not an integer', { workflowVersion: 1.5 }, 'workflowVersion'],
      ['a priority outside the fixed set', { priority: 'CRITICAL' }, 'priority'],
      ['a priority in lower case', { priority: 'normal' }, 'priority'],
      ['a source that is not an intake source', { source: 'SLACK' }, 'source'],
      ['a blank external id', { externalId: '   ' }, 'externalId'],
      ['an external id over 200 characters', { externalId: 'x'.repeat(201) }, 'externalId'],
      ['an external id with a line break', { externalId: 'a\nb' }, 'externalId'],
      ['an external id with a line separator', { externalId: 'a\u2028b' }, 'externalId'],
      ['the triage prefix on a product ticket (TRI is reserved for tickets without a product, ADR-0018)', { number: expectOk(TicketNumber.of('TRI', 5)) }, 'number'],
      ['a company that is not a UUID', { contact: { displayName: 'J', email: 'j@acme.example.com', companyId: 'acme' } }, 'contact'],
      ['a contact without a name', { contact: { displayName: '  ', email: 'j@acme.example.com', companyId: null } }, 'contact'],
      ['a contact without an address', { contact: { displayName: 'J', email: '', companyId: null } }, 'contact'],
    ])('refuses %s, recording nothing', (_, override, field) => {
      expect(expectErr(Ticket.open(input(override as Partial<OpenTicketInput>), ctx()), InvalidTicketDataError).field).toBe(field);
    });

    it('accepts an external id of exactly 200 characters', () => {
      expect(aTicket({ externalId: 'x'.repeat(200) }).toSnapshot().externalId).toHaveLength(200);
    });

    // The length is that of the id as the ticket keeps it, once the blanks around it are gone: the key of intake is looked up with the same form.
    it('measures the external id after trimming it: 200 characters with blanks around them are accepted, 201 are not even with some of them blank', () => {
      expect(aTicket({ externalId: `  ${'x'.repeat(200)}\t` }).toSnapshot().externalId).toBe('x'.repeat(200));
      expect(expectErr(Ticket.open(input({ externalId: ` ${'x'.repeat(201)} ` }), ctx()), InvalidTicketDataError).field).toBe('externalId');
    });

    // The snapshot of the contact comes from the contacts context, which keeps its own limits; the ticket refuses what would not fit its own.
    const addressOfLength = (length: number): string => `${'a'.repeat(length - '@acme.example.com'.length)}@acme.example.com`;
    it.each([
      ['a name of 200 characters', { displayName: 'n'.repeat(200) }, true],
      ['a name of 201 characters', { displayName: 'n'.repeat(201) }, false],
      ['an address of 254 characters', { email: addressOfLength(254) }, true],
      ['an address of 255 characters', { email: addressOfLength(255) }, false],
      ['an address of blanks', { email: '   ' }, false],
    ])('takes %s as the snapshot of the contact: %s', (_, override, accepted) => {
      const contact = { displayName: SECRET_NAME, email: SECRET_EMAIL, companyId: null, ...override };
      expect(Ticket.open(input({ contact }), ctx()).isOk()).toBe(accepted);
    });
  });

  describe('acceptMessage (every message of a ticket counts; CLOSED tickets are immutable)', () => {
    it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.SOLVED])(
      'counts a message in a ticket of category %s, moving lastMessageAt to now and nothing else',
      (category) => {
        const ticket = loaded();
        clock.advance({ minutes: 5 });
        const before = ticket.toSnapshot();
        expectOk(ticket.acceptMessage(category, ctx()));
        expect(ticket.toSnapshot()).toEqual({ ...before, messageCount: 2, lastMessageAt: clock.now() });
        expect(ticket.peekEvents()).toEqual([]); // the message announces itself
      },
    );

    it('refuses a message in a CLOSED ticket, changing nothing (a follow-up ticket is not built yet)', () => {
      const ticket = loaded();
      const before = ticket.toSnapshot();
      expect(expectErr(ticket.acceptMessage(StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      expect(ticket.toSnapshot()).toEqual(before);
    });

    it('refuses a message in a DISCARDED ticket', () => {
      const ticket = loaded({ state: DISCARDED_STATE });
      expect(expectErr(ticket.acceptMessage(undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
    });

    it('takes a message in a ticket that is in triage: it has no status, so no category', () => {
      const ticket = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expectOk(ticket.acceptMessage(undefined, ctx()));
      expect(ticket.toSnapshot().messageCount).toBe(2);
    });

    // A product ticket is always in a status of its product: a missing category is a bug of the caller, not a business outcome.
    it('throws when a product ticket is asked without the category of its status', () => {
      expect(() => loaded().acceptMessage(undefined, ctx())).toThrow(/category/);
    });
  });

  // ADR-0063 §3: a ticket can be left without an assignee, with its own event so that `ticketing.ticket-assigned` keeps `to` an id.
  describe('unassign', () => {
    it('takes the assignee off the ticket and records who it was', () => {
      const ticket = loaded({ assigneeId: AGENT });
      expectOk(ticket.unassign(StatusCategory.OPEN, ctx()));
      expect(ticket.toSnapshot().assigneeId).toBeNull();
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-unassigned', { ticketId: ticket.id, productId: PRODUCT, from: AGENT }]]);
    });

    it('is idempotent: a ticket without an assignee changes nothing and records nothing', () => {
      const ticket = loaded();
      expectOk(ticket.unassign(StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses a CLOSED ticket and a DISCARDED one, changing nothing', () => {
      const closed = loaded({ assigneeId: AGENT });
      expect(expectErr(closed.unassign(StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = loaded({ assigneeId: AGENT, state: DISCARDED_STATE });
      expect(expectErr(discarded.unassign(undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      for (const ticket of [closed, discarded]) {
        expect(ticket.toSnapshot().assigneeId).toBe(AGENT);
        expect(ticket.peekEvents()).toEqual([]);
      }
    });
  });

  describe('assign (whether the assignee is an agent of the product is the use case\'s to check: agents are another context)', () => {
    it('puts an assignee on an unassigned ticket and records who it was and who it is now', () => {
      const ticket = loaded();
      expectOk(ticket.assign(AGENT, StatusCategory.NEW, ctx()));
      expect(ticket.toSnapshot().assigneeId).toBe(AGENT);
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-assigned', { ticketId: ticket.id, productId: PRODUCT, from: null, to: AGENT }]]);
    });

    it('replaces the assignee, naming the previous one', () => {
      const ticket = loaded({ assigneeId: AGENT });
      expectOk(ticket.assign(OTHER_AGENT, StatusCategory.OPEN, ctx()));
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-assigned', { ticketId: ticket.id, productId: PRODUCT, from: AGENT, to: OTHER_AGENT }]]);
    });

    it('is idempotent: the assignee it already has changes nothing and records nothing', () => {
      const ticket = loaded({ assigneeId: AGENT });
      expectOk(ticket.assign(AGENT, StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses an assignee that is not an id', () => {
      expect(expectErr(loaded().assign('ada', StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('assigneeId');
    });

    it('refuses a CLOSED ticket, a DISCARDED one and one that has no owner team yet (triage), changing nothing', () => {
      const closed = loaded();
      expect(expectErr(closed.assign(AGENT, StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = loaded({ state: DISCARDED_STATE });
      expect(expectErr(discarded.assign(AGENT, undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expect(expectErr(triage.assign(AGENT, undefined, ctx()), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
      for (const ticket of [closed, discarded, triage]) {
        expect(ticket.toSnapshot().assigneeId).toBeNull();
        expect(ticket.peekEvents()).toEqual([]);
      }
    });
  });

  describe('changeSubject (ADR-0039: the help desk rewrites it; the customer is not told)', () => {
    it('sets a subject, trimmed and in NFC, and records that it changed with ids only', () => {
      const ticket = loaded();
      expectOk(ticket.changeSubject('  Cafe\u0301 cerrado ', StatusCategory.OPEN, ctx()));
      expect(ticket.toSnapshot().subject).toBe('Caf\u00e9 cerrado');
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-subject-changed', { ticketId: ticket.id, productId: PRODUCT }]]);
      expect(JSON.stringify(ticket.peekEvents())).not.toMatch(/caf/i);
    });

    it('replaces a subject and clears it with null', () => {
      const ticket = loaded({ subject: 'Old' });
      expectOk(ticket.changeSubject('New', StatusCategory.NEW, ctx()));
      expect(ticket.toSnapshot().subject).toBe('New');
      expectOk(ticket.changeSubject(null, StatusCategory.NEW, ctx()));
      expect(ticket.toSnapshot().subject).toBeNull();
      expect(ticket.peekEvents()).toHaveLength(2);
    });

    it('is idempotent: the subject it already has (or none) changes nothing and records nothing', () => {
      const ticket = loaded({ subject: 'Same' });
      expectOk(ticket.changeSubject(' Same ', StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
      const bare = loaded();
      expectOk(bare.changeSubject(null, StatusCategory.OPEN, ctx()));
      expect(bare.peekEvents()).toEqual([]);
    });

    it.each(['', '   ', 'x'.repeat(201), 'a\nb'])('refuses %j as a subject, changing nothing', (subject) => {
      const ticket = loaded({ subject: 'Keep' });
      expect(expectErr(ticket.changeSubject(subject, StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('subject');
      expect(ticket.toSnapshot().subject).toBe('Keep');
    });

    it('refuses a CLOSED ticket and a DISCARDED one, changing nothing', () => {
      expect(expectErr(loaded().changeSubject('X', StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = loaded({ state: DISCARDED_STATE });
      expect(expectErr(discarded.changeSubject('X', undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(discarded.toSnapshot().subject).toBeNull();
    });
  });

  describe('changePriority (A7: the help desk sets how urgent it is)', () => {
    it('sets the priority and records the two ends of the change with ids only', () => {
      const ticket = loaded();
      expectOk(ticket.changePriority('URGENT', StatusCategory.OPEN, ctx()));
      expect(ticket.toSnapshot().priority).toBe('URGENT');
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-priority-changed', { ticketId: ticket.id, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' }]]);
    });

    it('goes down as well as up, and each step records its own event', () => {
      const ticket = loaded({ priority: 'HIGH' });
      expectOk(ticket.changePriority('LOW', StatusCategory.NEW, ctx()));
      expectOk(ticket.changePriority('NORMAL', StatusCategory.NEW, ctx()));
      expect(eventsOf(ticket).map(([, payload]) => [(payload as { from: string }).from, (payload as { to: string }).to])).toEqual([['HIGH', 'LOW'], ['LOW', 'NORMAL']]);
    });

    it('is idempotent: the priority it already has changes nothing and records nothing', () => {
      const ticket = loaded({ priority: 'HIGH' });
      expectOk(ticket.changePriority('HIGH', StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
    });

    it.each(['', 'critical', 'high', 'URGENT ', 'P1'])('refuses %j as a priority, changing nothing', (priority) => {
      const ticket = loaded({ priority: 'HIGH' });
      expect(expectErr(ticket.changePriority(priority, StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('priority');
      expect(ticket.toSnapshot().priority).toBe('HIGH');
    });

    it('refuses a CLOSED ticket and a DISCARDED one, changing nothing', () => {
      expect(expectErr(loaded().changePriority('HIGH', StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = loaded({ state: DISCARDED_STATE });
      expect(expectErr(discarded.changePriority('HIGH', undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(discarded.toSnapshot().priority).toBe('NORMAL');
    });
  });

  describe('changeTopic (ADR-0042: the owner team puts any topic of the tree on the ticket; it never takes it out)', () => {
    const TOPIC_A = '00000000-0000-7000-8000-0000000000d1';
    const TOPIC_B = '00000000-0000-7000-8000-0000000000d2';

    it('sets the topic and records the two ends by id', () => {
      const ticket = loaded();
      expectOk(ticket.changeTopic(TOPIC_A, StatusCategory.OPEN, ctx()));
      expect(ticket.toSnapshot().topicId).toBe(TOPIC_A);
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-topic-changed', { ticketId: ticket.id, productId: PRODUCT, from: null, to: TOPIC_A }]]);
    });

    it('changes one topic for another', () => {
      const ticket = loaded({ topicId: TOPIC_A });
      expectOk(ticket.changeTopic(TOPIC_B, StatusCategory.SOLVED, ctx()));
      expect(ticket.toSnapshot().topicId).toBe(TOPIC_B);
      expect(eventsOf(ticket).map(([, payload]) => payload)).toEqual([{ ticketId: ticket.id, productId: PRODUCT, from: TOPIC_A, to: TOPIC_B }]);
    });

    // Product decision (2026-10-09): a ticket may open without a topic, but a change never takes the topic out.
    it('refuses to take the topic out, changing nothing', () => {
      const ticket = loaded({ topicId: TOPIC_A });
      expect(expectErr(ticket.changeTopic(null as unknown as string, StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('topicId');
      expect(ticket.toSnapshot().topicId).toBe(TOPIC_A);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('is idempotent: the topic it already has changes nothing and records nothing', () => {
      const ticket = loaded({ topicId: TOPIC_A });
      expectOk(ticket.changeTopic(TOPIC_A, StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses a topic id that is not a canonical id, changing nothing', () => {
      const ticket = loaded();
      expect(expectErr(ticket.changeTopic('Facturación', StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('topicId');
      expect(ticket.toSnapshot().topicId).toBeNull();
    });

    it('refuses a CLOSED ticket and a DISCARDED one, changing nothing', () => {
      expect(expectErr(loaded().changeTopic(TOPIC_A, StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = loaded({ state: DISCARDED_STATE });
      expect(expectErr(discarded.changeTopic(TOPIC_A, undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(discarded.toSnapshot().topicId).toBeNull();
    });
  });

  describe('changeTags (ADR-0091 §2: tags to add and to remove, without duplicates, up to 50, also on a CLOSED or discarded ticket)', () => {
    const TAG_A = '00000000-0000-7000-8000-00000000a0a1';
    const TAG_B = '00000000-0000-7000-8000-00000000a0a2';
    const TAG_C = '00000000-0000-7000-8000-00000000a0a3';
    const tagsOf = (count: number): string[] => Array.from({ length: count }, (_, i) => `00000000-0000-7000-8000-${(0xb00000000000 + i).toString(16)}`);

    it('adds and removes tags, keeping their order, and records what entered and what left by id', () => {
      const ticket = loaded({ tagIds: [TAG_A, TAG_B] });
      expect(expectOk(ticket.changeTags({ add: [TAG_C], remove: [TAG_A] }, ctx()))).toEqual({ added: [TAG_C], removed: [TAG_A] });
      expect(ticket.toSnapshot().tagIds).toEqual([TAG_B, TAG_C]);
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-tags-changed', { ticketId: ticket.id, productId: PRODUCT, added: [TAG_C], removed: [TAG_A] }]]);
      expect(ticketingEventSchemas['ticketing.ticket-tags-changed'].safeParse(eventsOf(ticket)[0]?.[1]).success).toBe(true);
    });

    it('is idempotent: a tag it already has, one it does not have to remove and repeated ids change nothing more, and nothing at all records nothing', () => {
      const ticket = loaded({ tagIds: [TAG_A] });
      expect(expectOk(ticket.changeTags({ add: [TAG_A], remove: [TAG_B] }, ctx()))).toEqual({ added: [], removed: [] });
      expect(ticket.peekEvents()).toEqual([]);
      expect(expectOk(ticket.changeTags({ add: [TAG_B, TAG_B], remove: [] }, ctx()))).toEqual({ added: [TAG_B], removed: [] });
      expect(ticket.toSnapshot().tagIds).toEqual([TAG_A, TAG_B]);
    });

    // ADR-0091 §2: tagging is not work. A CLOSED or discarded ticket takes it, and nothing of its state, status or clocks moves.
    it.each<[string, Partial<TicketSnapshot>]>([
      ['a CLOSED ticket', { state: { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.CLOSED, workflowVersion: 1 } }],
      ['a discarded ticket', { state: DISCARDED_STATE }],
    ])('tags %s without reopening it or touching its status, retention or clocks', (_, override) => {
      const ticket = loaded(override);
      const before = ticket.toSnapshot();
      expectOk(ticket.changeTags({ add: [TAG_A], remove: [] }, ctx()));
      expect(ticket.toSnapshot()).toEqual({ ...before, tagIds: [TAG_A] });
    });

    it('takes the ids in their canonical form only: anything else, and the same tag added and removed at once, is invalid data', () => {
      const ticket = loaded({ tagIds: [TAG_A] });
      for (const change of [{ add: ['Churn'], remove: [] }, { add: [], remove: [TAG_B.toUpperCase()] }, { add: [TAG_B], remove: [TAG_B] }, { add: null as unknown as string[], remove: [] }]) {
        expect(expectErr(ticket.changeTags(change, ctx()), InvalidTicketDataError).field).toBe('tagIds');
      }
      expect(ticket.toSnapshot().tagIds).toEqual([TAG_A]);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('keeps at most 50 tags: one more is refused, changing nothing, unless as many leave in the same change', () => {
      const ticket = loaded({ tagIds: tagsOf(49) });
      expectOk(ticket.changeTags({ add: [TAG_A], remove: [] }, ctx()));
      expect(ticket.toSnapshot().tagIds).toHaveLength(50);
      expectErr(ticket.changeTags({ add: [TAG_B], remove: [] }, ctx()), TicketTagLimitReachedError);
      expect(ticket.toSnapshot().tagIds).toHaveLength(50);
      expectOk(ticket.changeTags({ add: [TAG_B], remove: [TAG_A] }, ctx()));
      expect(ticket.toSnapshot().tagIds).toHaveLength(50);
    });

    it('refuses a ticket in triage: without a product there is no catalog', () => {
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expect(expectErr(triage.changeTags({ add: [TAG_A], remove: [] }, ctx()), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
    });

    it('reads a snapshot stored before ADR-0091, which has no tags, as a ticket without tags', () => {
      const legacy: Partial<TicketSnapshot> = loaded().toSnapshot();
      delete legacy.tagIds;
      expect(Ticket.fromSnapshot(legacy as TicketSnapshot).toSnapshot().tagIds).toEqual([]);
    });
  });

  describe('changeContactCompany (ADR-0041: the company in the snapshot of the customer follows a link made from the ticket)', () => {
    it('puts the new company in the snapshot and records the two ends by id, nothing of the customer', () => {
      const ticket = loaded();
      expectOk(ticket.changeContactCompany(OTHER_COMPANY, StatusCategory.OPEN, ctx()));
      expect(ticket.toSnapshot().contact).toEqual({ companyId: OTHER_COMPANY, displayName: SECRET_NAME, email: SECRET_EMAIL });
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-company-changed', { ticketId: ticket.id, productId: PRODUCT, from: COMPANY, to: OTHER_COMPANY }]]);
      expect(JSON.stringify(ticket.peekEvents())).not.toContain(SECRET_EMAIL);
    });

    it('takes the company out with null and puts one in a ticket that had none', () => {
      const ticket = loaded();
      expectOk(ticket.changeContactCompany(null, StatusCategory.NEW, ctx()));
      expectOk(ticket.changeContactCompany(COMPANY, StatusCategory.NEW, ctx()));
      expect(eventsOf(ticket).map(([, payload]) => [(payload as { from: string | null }).from, (payload as { to: string | null }).to])).toEqual([[COMPANY, null], [null, COMPANY]]);
    });

    it('is idempotent: the company it already has changes nothing and records nothing', () => {
      const ticket = loaded();
      expectOk(ticket.changeContactCompany(COMPANY, StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('also moves a SOLVED ticket: the admin acts from it, and it can be reopened', () => {
      const ticket = loaded();
      expectOk(ticket.changeContactCompany(OTHER_COMPANY, StatusCategory.SOLVED, ctx()));
      expect(ticket.toSnapshot().contact.companyId).toBe(OTHER_COMPANY);
    });

    it('also moves a ticket in triage, which has no product yet: its event says so with a null product (ADR-0092 §2)', () => {
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null, contact: { companyId: null, displayName: SECRET_NAME, email: SECRET_EMAIL } });
      expectOk(triage.changeContactCompany(COMPANY, undefined, ctx()));
      expect(triage.toSnapshot().contact.companyId).toBe(COMPANY);
      expect(eventsOf(triage)).toEqual([['ticketing.ticket-company-changed', { ticketId: triage.id, productId: null, from: null, to: COMPANY }]]);
    });

    it.each(['', 'Acme', 'not-a-uuid'])('refuses %j as a company, changing nothing', (companyId) => {
      const ticket = loaded();
      expect(expectErr(ticket.changeContactCompany(companyId, StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('companyId');
      expect(ticket.toSnapshot().contact.companyId).toBe(COMPANY);
    });

    it('refuses a CLOSED ticket and a DISCARDED one, which are never rewritten', () => {
      const closed = loaded();
      expect(expectErr(closed.changeContactCompany(OTHER_COMPANY, StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const discarded = loaded({ state: DISCARDED_STATE });
      expect(expectErr(discarded.changeContactCompany(OTHER_COMPANY, undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(discarded.toSnapshot().contact.companyId).toBe(COMPANY);
    });
  });

  describe('changeBulletin (ADR-0173 §5: the help desk links the ticket to a bulletin of Shirase, one at most)', () => {
    const INCIDENT = '00000000-0000-7000-8000-00000000b001';
    const OTHER_INCIDENT = '00000000-0000-7000-8000-00000000b002';

    it('keeps the bulletin and records the one it has now and the one it had, by id', () => {
      const ticket = loaded();
      expectOk(ticket.changeBulletin(INCIDENT, StatusCategory.OPEN, ctx()));
      expect(ticket.bulletinId).toBe(INCIDENT);
      expectOk(ticket.changeBulletin(OTHER_INCIDENT, StatusCategory.OPEN, ctx()));
      expectOk(ticket.changeBulletin(null, StatusCategory.OPEN, ctx()));
      expect(ticket.bulletinId).toBeNull();
      expect(eventsOf(ticket)).toEqual([
        ['ticketing.ticket-bulletin-changed', { ticketId: ticket.id, productId: PRODUCT, bulletinId: INCIDENT, previousBulletinId: null }],
        ['ticketing.ticket-bulletin-changed', { ticketId: ticket.id, productId: PRODUCT, bulletinId: OTHER_INCIDENT, previousBulletinId: INCIDENT }],
        ['ticketing.ticket-bulletin-changed', { ticketId: ticket.id, productId: PRODUCT, bulletinId: null, previousBulletinId: OTHER_INCIDENT }],
      ]);
      for (const event of ticket.peekEvents()) expect(ticketingEventSchemas['ticketing.ticket-bulletin-changed'].safeParse(event.payload).success).toBe(true);
    });

    it.each([INCIDENT, null])('is idempotent: the link it already has (%s) changes nothing and records nothing', (bulletinId) => {
      const ticket = loaded({ bulletinId });
      expectOk(ticket.changeBulletin(bulletinId, StatusCategory.OPEN, ctx()));
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('moves nothing else of the ticket: neither its status, its clocks nor its messages', () => {
      const ticket = loaded();
      const before = ticket.toSnapshot();
      expectOk(ticket.changeBulletin(INCIDENT, StatusCategory.OPEN, ctx()));
      expect(ticket.toSnapshot()).toEqual({ ...before, bulletinId: INCIDENT });
    });

    it('takes a SOLVED ticket: the incident may be written after its tickets were answered', () => {
      const ticket = loaded();
      expectOk(ticket.changeBulletin(INCIDENT, StatusCategory.SOLVED, ctx()));
      expect(ticket.bulletinId).toBe(INCIDENT);
    });

    it('refuses to link a CLOSED ticket, a DISCARDED one and one in triage', () => {
      expect(expectErr(loaded().changeBulletin(INCIDENT, StatusCategory.CLOSED, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      expect(expectErr(loaded({ state: DISCARDED_STATE }).changeBulletin(INCIDENT, undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expect(expectErr(triage.changeBulletin(INCIDENT, undefined, ctx()), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
    });

    it('takes a wrong link away whatever became of the ticket', () => {
      const closed = loaded({ bulletinId: INCIDENT });
      expectOk(closed.changeBulletin(null, StatusCategory.CLOSED, ctx()));
      const discarded = loaded({ bulletinId: INCIDENT, state: DISCARDED_STATE });
      expectOk(discarded.changeBulletin(null, undefined, ctx()));
      expect([closed.bulletinId, discarded.bulletinId]).toEqual([null, null]);
    });

    it.each(['', 'Caída del ingreso', 'not-a-uuid', '00000000-0000-7000-8000-00000000B001'])('refuses %j as a bulletin, changing nothing', (bulletinId) => {
      const ticket = loaded({ bulletinId: OTHER_INCIDENT });
      expect(expectErr(ticket.changeBulletin(bulletinId, StatusCategory.OPEN, ctx()), InvalidTicketDataError).field).toBe('bulletinId');
      expect(ticket.bulletinId).toBe(OTHER_INCIDENT);
    });

    it('opens linked to the bulletin its customer writes about, and says so right after it opened', () => {
      const ticket = aTicket({ bulletinId: INCIDENT });
      expect(ticket.toSnapshot().bulletinId).toBe(INCIDENT);
      expect(ticket.peekEvents().map((event) => event.type)).toEqual(['ticketing.ticket-opened', 'ticketing.ticket-bulletin-changed']);
      expect(ticket.peekEvents()[1]?.payload).toEqual({ ticketId: ticket.id, productId: PRODUCT, bulletinId: INCIDENT, previousBulletinId: null });
      expect(aTicket({ bulletinId: null }).peekEvents()).toHaveLength(1);
    });

    it('does not open about something that is no bulletin', () => {
      expect(expectErr(Ticket.open(input({ bulletinId: 'Caída del ingreso' }), ctx()), InvalidTicketDataError).field).toBe('bulletinId');
    });

    it('reads a ticket stored before there were bulletins as linked to none', () => {
      const before = loaded().toSnapshot();
      delete (before as { bulletinId?: unknown }).bulletinId;
      expect(Ticket.fromSnapshot(before).bulletinId).toBeNull();
    });
  });

  describe('transitionTo (the workflow decides whether a ticket may move; the aggregate moves it and keeps what must stay true)', () => {
    const NEXT = '00000000-0000-7000-8000-0000000000c2';

    it('puts the ticket in the status and its category, on the same workflow version, and records who it was and who it is now', () => {
      const ticket = loaded();
      expectOk(ticket.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.OPEN }, ctx()));
      expect(ticket.toSnapshot().state).toEqual({ type: 'PRODUCT', statusId: NEXT, statusCategory: 'OPEN', workflowVersion: 1 });
      expect(eventsOf(ticket)).toEqual([
        ['ticketing.ticket-status-changed', { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: NEXT, from: 'NEW', to: 'OPEN', workflowVersion: 1 }],
      ]);
    });

    it('moves nothing else: the assignee, the counters and the last message instant stay', () => {
      const ticket = loaded({ assigneeId: AGENT });
      const before = ticket.toSnapshot();
      expectOk(ticket.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.WAITING_CUSTOMER }, ctx()));
      expect(ticket.toSnapshot()).toEqual({ ...before, state: { ...before.state, statusId: NEXT, statusCategory: 'WAITING_CUSTOMER' } });
    });

    it('setSatisfactionSurveySuppressed refuses triage without mutating the flag (ADR-0086 §4)', () => {
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      const before = triage.toSnapshot().satisfactionSurveySuppressed;
      expect(expectErr(triage.setSatisfactionSurveySuppressed(true, undefined, ctx()), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
      expect(triage.toSnapshot().satisfactionSurveySuppressed).toBe(before);
    });

    it('setSatisfactionSurveySuppressed records the flag for a product ticket', () => {
      const ticket = loaded();
      expectOk(ticket.setSatisfactionSurveySuppressed(true, StatusCategory.NEW, ctx()));
      expect(ticket.toSnapshot().satisfactionSurveySuppressed).toBe(true);
      expect(ticket.peekEvents()[0]?.type).toBe('ticketing.ticket-satisfaction-survey-suppressed');
      expectOk(ticket.setSatisfactionSurveySuppressed(true, StatusCategory.NEW, ctx()));
      expect(ticket.peekEvents()).toHaveLength(1);
    });

    it('increments the resolution cycle and names it on the event when the ticket enters SOLVED (ADR-0086 §1)', () => {
      const ticket = loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.OPEN, workflowVersion: 1 } });
      expectOk(ticket.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.SOLVED }, ctx()));
      expect(ticket.toSnapshot().resolutionCycle).toBe(1);
      expect(ticket.peekEvents()[0]?.payload).toMatchObject({ to: 'SOLVED', resolutionCycle: 1 });
      expectOk(ticket.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.OPEN }, ctx()));
      expect(ticket.toSnapshot().resolutionCycle).toBe(1);
      expectOk(ticket.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.SOLVED }, ctx()));
      expect(ticket.toSnapshot().resolutionCycle).toBe(2);
      const solved = ticket.peekEvents().filter((e) => e.payload?.to === 'SOLVED').map((e) => e.payload);
      expect(solved).toEqual([expect.objectContaining({ resolutionCycle: 1 }), expect.objectContaining({ resolutionCycle: 2 })]);
    });

    it('names no resolution cycle on a move within SOLVED: no cycle opens, even for a ticket stored before ADR-0086 with cycle 0', () => {
      const legacy = loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.SOLVED, workflowVersion: 1 }, resolutionCycle: 0 });
      expectOk(legacy.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.SOLVED }, ctx()));
      expect(legacy.toSnapshot().resolutionCycle).toBe(0);
      const payload = legacy.peekEvents()[0]?.payload;
      expect(payload).toMatchObject({ from: 'SOLVED', to: 'SOLVED' });
      expect(payload).not.toHaveProperty('resolutionCycle');
      expect(ticketingEventSchemas['ticketing.ticket-status-changed'].safeParse(payload).success).toBe(true);
    });

    it.each([
      [StatusCategory.OPEN, StatusCategory.SOLVED],
      [StatusCategory.SOLVED, StatusCategory.OPEN],
      [StatusCategory.ON_HOLD, StatusCategory.OPEN],
      [StatusCategory.SOLVED, StatusCategory.CLOSED],
    ])('records the categories on either side: %s to %s', (from, to) => {
      const ticket = loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: from, workflowVersion: 1 } });
      expectOk(ticket.transitionTo({ statusId: NEXT, statusCategory: to }, ctx()));
      expect(ticket.peekEvents()[0]?.payload).toMatchObject({ from, to });
    });

    it('is idempotent: moving to the status it is in changes nothing and records nothing', () => {
      const ticket = loaded();
      const before = ticket.toSnapshot();
      expectOk(ticket.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.NEW }, ctx()));
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses a CLOSED ticket, a DISCARDED one and one in triage, changing nothing: none of them has a workflow to move along', () => {
      const closed = loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } });
      expect(expectErr(closed.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.OPEN }, ctx()), TicketNotModifiableError).reason).toBe('CLOSED');
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expect(expectErr(triage.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.OPEN }, ctx()), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
      for (const ticket of [closed, triage]) expect(ticket.peekEvents()).toEqual([]);
      expect(closed.toSnapshot().state).toMatchObject({ statusId: STATUS });
    });

    it.each([
      ['a status that is not a UUID', { statusId: 'en-progreso', statusCategory: StatusCategory.OPEN }, 'statusId'],
      ['a category outside the fixed set', { statusId: NEXT, statusCategory: 'DONE' }, 'statusCategory'],
      ['a category in lower case', { statusId: NEXT, statusCategory: 'open' }, 'statusCategory'],
    ])('refuses %s, changing nothing', (_, move, field) => {
      const ticket = loaded();
      const before = ticket.toSnapshot();
      expect(expectErr(ticket.transitionTo(move as never, ctx()), InvalidTicketDataError).field).toBe(field);
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    // Golden rules 5 and 7: the event names statuses by id and category, never by name, and nobody's data.
    it('never puts a name, an address or the number in the event', () => {
      const ticket = loaded();
      expectOk(ticket.transitionTo({ statusId: NEXT, statusCategory: StatusCategory.OPEN }, ctx()));
      const text = JSON.stringify(ticket.peekEvents());
      for (const secret of [SECRET_EMAIL, SECRET_NAME, 'IBU-1042', 'canary']) expect(text).not.toContain(secret);
    });
  });

  // ADR-0035: a customer message on a SOLVED ticket puts it back to the OPEN category in the status that holds the REOPEN role, as the system: not
  // along an edge of its workflow, so no condition or validator applies. Which status that is, and whether the version of the workflow knows it, are the
  // products context's to say; the ticket keeps what must stay true of itself.
  describe('reopen (a SOLVED ticket goes back to OPEN because its customer wrote; the use case chooses the status and the SYSTEM actor)', () => {
    const REOPEN_STATUS = '00000000-0000-7000-8000-0000000000c3';
    const SOLVED_STATE = { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 3 } as const;
    const solved = (override: Partial<TicketSnapshot> = {}): Ticket => loaded({ state: SOLVED_STATE, assigneeId: AGENT, messageCount: 4, ...override });
    const reopenTo = (ticket: Ticket, statusId = REOPEN_STATUS, category: string = StatusCategory.OPEN) => ticket.reopen({ statusId, statusCategory: category as never }, { messageId: MESSAGE }, ctx());

    it('puts the ticket in the status and the OPEN category, on the same workflow version, and records who it was and who it is now', () => {
      const ticket = solved();
      expectOk(reopenTo(ticket));
      expect(ticket.toSnapshot().state).toEqual({ type: 'PRODUCT', statusId: REOPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 3 });
      expect(eventsOf(ticket)).toEqual([
        ['ticketing.ticket-reopened', { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: REOPEN_STATUS, from: 'SOLVED', to: 'OPEN', workflowVersion: 3, messageId: MESSAGE, resolutionCycle: 0 }],
      ]);
    });

    it('keeps the assignee and the owner team, and moves nothing else', () => {
      const ticket = solved();
      const before = ticket.toSnapshot();
      expectOk(reopenTo(ticket));
      expect(ticket.toSnapshot()).toEqual({ ...before, state: { ...before.state, statusId: REOPEN_STATUS, statusCategory: 'OPEN' } });
      expect([ticket.assigneeId, ticket.ownerTeamId]).toEqual([AGENT, TEAM]);
    });

    it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])('refuses a ticket in category %s: only a SOLVED one is reopened, changing nothing', (category) => {
      const ticket = solved({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 3 } });
      const before = ticket.toSnapshot();
      expect(expectErr(reopenTo(ticket), TicketNotReopenableError).reason).toBe('NOT_SOLVED');
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses a CLOSED ticket (immutable), a DISCARDED one and one in triage, changing nothing', () => {
      const closed = solved({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 3 } });
      const discarded = solved({ state: DISCARDED_STATE });
      const triage = solved({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expect([closed, discarded, triage].map((ticket) => expectErr(reopenTo(ticket), TicketNotModifiableError).reason)).toEqual(['CLOSED', 'DISCARDED', 'PENDING_TRIAGE']);
      for (const ticket of [closed, discarded, triage]) expect(ticket.peekEvents()).toEqual([]);
    });

    it.each([
      ['a status that is not a UUID', 'en-progreso', StatusCategory.OPEN, 'statusId'],
      ['a category that is not OPEN: a reopened ticket is OPEN', REOPEN_STATUS, StatusCategory.NEW, 'statusCategory'],
      ['a category outside the fixed set', REOPEN_STATUS, 'DONE', 'statusCategory'],
    ])('refuses %s, changing nothing', (_, statusId, category, field) => {
      const ticket = solved();
      const before = ticket.toSnapshot();
      expect(expectErr(reopenTo(ticket, statusId, category), InvalidTicketDataError).field).toBe(field);
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses a message that is not an id: the event names the message that caused it', () => {
      const ticket = solved();
      expect(expectErr(ticket.reopen({ statusId: REOPEN_STATUS, statusCategory: StatusCategory.OPEN }, { messageId: 'sigue sin andar' }, ctx()), InvalidTicketDataError).field).toBe('messageId');
      expect(ticket.peekEvents()).toEqual([]);
    });

    // Golden rules 5 and 7: the event names statuses by id and category, never by name, and nobody's data.
    it('never puts a name, an address or the number in the event', () => {
      const ticket = solved();
      expectOk(reopenTo(ticket));
      const text = JSON.stringify(ticket.peekEvents());
      for (const secret of [SECRET_EMAIL, SECRET_NAME, 'IBU-1042', 'canary']) expect(text).not.toContain(secret);
    });
  });

  describe('discard (ADR-0024: a product ticket in a NEW status, for one of three reasons; the use case checks who and the public replies)', () => {
    it('puts the ticket in the system state DISCARDED, remembering why, when and the place it was in, and records it', () => {
      const ticket = loaded({ assigneeId: AGENT });
      expectOk(ticket.discard('SPAM', ctx()));
      expect(ticket.toSnapshot().state).toEqual({ type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-discarded', { ticketId: ticket.id, productId: PRODUCT, reason: 'SPAM', previousStatusId: STATUS }]]);
      expect(ticket.peekEvents()[0]).toMatchObject({ actor: { type: 'SERVICE' }, correlationId: 'corr-1' });
      expect(ticket.toSnapshot()).toMatchObject({ assigneeId: AGENT, messageCount: 1 }); // nothing else changes: it is never deleted
    });

    it.each([['SPAM'], ['AUTOMATED'], ['NOT_SUPPORT']])('takes the reason %s', (reason) => {
      expect(loaded().discard(reason, ctx()).isOk()).toBe(true);
    });

    it.each([[''], ['spam'], ['OTHER'], ['  SPAM '], ['MOVED']])('refuses the reason %j: it is one of three, as they are written, changing nothing (MOVED is only markMovedTo\'s, ADR-0095 §3)', (reason) => {
      const ticket = loaded();
      const before = ticket.toSnapshot();
      expect(expectErr(ticket.discard(reason, ctx()), InvalidTicketDataError).field).toBe('reason');
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it.each([StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.SOLVED, StatusCategory.CLOSED])(
      'refuses a ticket in a status of category %s: only one that nobody has worked on is spam (the category, never the name of the status)',
      (category) => {
        const ticket = loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 1 } });
        expect(expectErr(ticket.discard('SPAM', ctx()), TicketNotDiscardableError).reason).toBe('NOT_NEW');
        expect(ticket.peekEvents()).toEqual([]);
      },
    );

    it('refuses a ticket that is already discarded (one in triage is discarded by the triage team: ticket-triage.spec.ts)', () => {
      expect(expectErr(loaded({ state: DISCARDED_STATE }).discard('SPAM', ctx()), TicketNotDiscardableError).reason).toBe('ALREADY_DISCARDED');
    });

    it('takes nothing once it is discarded: no message, no assignee, no move', () => {
      const ticket = loaded();
      expectOk(ticket.discard('AUTOMATED', ctx()));
      expect(expectErr(ticket.acceptMessage(undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(expectErr(ticket.assign(AGENT, undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      expect(expectErr(ticket.transitionTo({ statusId: '00000000-0000-7000-8000-0000000000c2', statusCategory: StatusCategory.OPEN }, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
    });

    it('never puts a name, an address or the number in the event', () => {
      const ticket = loaded();
      expectOk(ticket.discard('SPAM', ctx()));
      for (const secret of [SECRET_EMAIL, SECRET_NAME, 'IBU-1042', 'canary']) expect(JSON.stringify(ticket.peekEvents())).not.toContain(secret);
    });
  });

  // ADR-0095 §2, §3: moving a ticket to another product discards the origin as MOVED, from any category of open work, and remembers the ticket it became.
  describe('markMovedTo (ADR-0095 §3: the origin of a move is discarded as MOVED and points to the new ticket)', () => {
    const TO = '00000000-0000-7000-8000-0000000000f9';
    const inCategory = (statusCategory: StatusCategory): Ticket => loaded({ assigneeId: AGENT, state: { type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 2 } });

    it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])(
      'discards a ticket in a status of category %s as MOVED, remembering the place it was in and the ticket it was moved to, and records the usual discard',
      (category) => {
        const ticket = inCategory(category);
        expectOk(ticket.markMovedTo(TO, ctx()));
        expect(ticket.toSnapshot().state).toEqual({ type: 'DISCARDED', reason: 'MOVED', discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: category, workflowVersion: 2 }, movedToTicketId: TO });
        expect(ticket.discardInfo()).toEqual({ reason: 'MOVED', discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: category, workflowVersion: 2 }, movedToTicketId: TO });
        expect(eventsOf(ticket)).toEqual([['ticketing.ticket-discarded', { ticketId: ticket.id, productId: PRODUCT, reason: 'MOVED', previousStatusId: STATUS }]]);
        expect(ticketingEventSchemas['ticketing.ticket-discarded'].safeParse(ticket.peekEvents()[0]?.payload).success).toBe(true);
        expect(ticket.toSnapshot()).toMatchObject({ assigneeId: AGENT, number: 'IBU-1042', productId: PRODUCT, ownerTeamId: TEAM }); // it keeps its number, assignee and product
      },
    );

    it.each([
      ['a status of category SOLVED', { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 1 } as const, 'SOLVED'],
      ['a status of category CLOSED', { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } as const, 'CLOSED'],
      ['triage', { type: 'PENDING_TRIAGE' } as const, 'PENDING_TRIAGE'],
      ['the system state DISCARDED', DISCARDED_STATE, 'DISCARDED'],
    ])('refuses a ticket in %s with a fixed reason, changing and recording nothing', (_, state, reason) => {
      const ticket = loaded({ state, ...(state.type === 'PENDING_TRIAGE' ? { productId: null, ownerTeamId: null } : {}) });
      const before = ticket.toSnapshot();
      expect(expectErr(ticket.markMovedTo(TO, ctx()), TicketNotMovableError).reason).toBe(reason);
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('refuses a ticket already moved: a second move is the use case\'s idempotency to answer', () => {
      const ticket = loaded();
      expectOk(ticket.markMovedTo(TO, ctx()));
      expect(expectErr(ticket.markMovedTo('00000000-0000-7000-8000-0000000000fa', ctx()), TicketNotMovableError).reason).toBe('DISCARDED');
      expect(ticket.toSnapshot().state).toMatchObject({ movedToTicketId: TO });
    });

    it.each([['an id that is not one', 'IBU-1043'], ['the ticket itself', 'self']])('refuses %s as the ticket it was moved to', (_, raw) => {
      const ticket = loaded();
      const to = raw === 'self' ? ticket.id : raw;
      expect(expectErr(ticket.markMovedTo(to, ctx()), InvalidTicketDataError).field).toBe('movedToTicketId');
      expect(ticket.peekEvents()).toEqual([]);
    });

    it('is not restorable: there are never two live tickets for one case', () => {
      const ticket = loaded();
      expectOk(ticket.markMovedTo(TO, ctx()));
      expect(expectErr(ticket.restorable(ctx()), TicketNotRestorableError).reason).toBe('MOVED');
      expect(expectErr(ticket.restore({ statusId: STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 1 }, ctx()), TicketNotRestorableError).reason).toBe('MOVED');
      expect(ticket.toSnapshot().state.type).toBe('DISCARDED');
    });

    it('takes nothing once it is moved, and keeps the link through a snapshot, as a copy', () => {
      const ticket = loaded();
      expectOk(ticket.markMovedTo(TO, ctx()));
      expect(expectErr(ticket.acceptMessage(undefined, ctx()), TicketNotModifiableError).reason).toBe('DISCARDED');
      const snapshot = ticket.toSnapshot();
      (snapshot.state as { movedToTicketId: string }).movedToTicketId = 'tampered';
      expect(Ticket.fromSnapshot(ticket.toSnapshot()).discardInfo()?.movedToTicketId).toBe(TO);
    });

    it('never puts a name, an address or the number in the event', () => {
      const ticket = loaded();
      expectOk(ticket.markMovedTo(TO, ctx()));
      for (const secret of [SECRET_EMAIL, SECRET_NAME, 'IBU-1042', 'canary']) expect(JSON.stringify(ticket.peekEvents())).not.toContain(secret);
    });

    it('a plain discard points to no ticket', () => {
      const ticket = loaded();
      expectOk(ticket.discard('SPAM', ctx()));
      expect(ticket.discardInfo()).not.toHaveProperty('movedToTicketId');
    });
  });

  describe('restore (ADR-0024: back to a NEW status within 30 days; the use case chooses the status and checks who)', () => {
    const PLACE = { statusId: STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 1 };
    const DAY = 86_400_000;
    /** A context at an instant of its own, so these tests do not depend on what the others did to the shared clock. */
    const ctxAt = (instant: Date): DomainContext => new DefaultDomainContextFactory(new FakeClock(instant), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const afterDiscard = (ms: number): DomainContext => ctxAt(new Date(DISCARDED_AT.getTime() + ms));

    it('puts the ticket back in the place it is given and records it; it is no longer discarded', () => {
      const ticket = loaded({ state: DISCARDED_STATE, assigneeId: AGENT });
      expectOk(ticket.restore(PLACE, afterDiscard(5 * 60_000)));
      expect(ticket.toSnapshot()).toMatchObject({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }, assigneeId: AGENT });
      expect(ticket.discardInfo()).toBeUndefined();
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-restored', { ticketId: ticket.id, productId: PRODUCT, statusId: STATUS, workflowVersion: 1 }]]);
    });

    it('can put it in another NEW status on another workflow version: the product default, when the one it had was archived', () => {
      const ticket = loaded({ state: DISCARDED_STATE });
      const other = '00000000-0000-7000-8000-0000000000c2';
      expectOk(ticket.restore({ statusId: other, statusCategory: StatusCategory.NEW, workflowVersion: 4 }, afterDiscard(60_000)));
      expect(ticket.toSnapshot().state).toEqual({ type: 'PRODUCT', statusId: other, statusCategory: 'NEW', workflowVersion: 4 });
    });

    it('describes what it was discarded for, as a copy', () => {
      const info = loaded({ state: DISCARDED_STATE }).discardInfo();
      expect(info).toEqual({ reason: 'SPAM', discardedAt: DISCARDED_AT, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      info?.discardedAt.setFullYear(1999);
      expect(loaded({ state: DISCARDED_STATE }).discardInfo()?.discardedAt.getFullYear()).toBe(2026);
      expect(loaded().discardInfo()).toBeUndefined();
    });

    it('is possible for 30 days after the discard, to the millisecond, and not a moment later', () => {
      expectOk(loaded({ state: DISCARDED_STATE }).restore(PLACE, afterDiscard(30 * DAY)));
      const late = loaded({ state: DISCARDED_STATE });
      expect(expectErr(late.restore(PLACE, afterDiscard(30 * DAY + 1)), TicketNotRestorableError).reason).toBe('WINDOW_EXPIRED');
      expect(late.toSnapshot().state.type).toBe('DISCARDED');
      expect(late.peekEvents()).toEqual([]);
    });

    it('refuses a ticket that is not discarded, a product ticket and one in triage alike', () => {
      expect(expectErr(loaded().restore(PLACE, afterDiscard(60_000)), TicketNotRestorableError).reason).toBe('NOT_DISCARDED');
      const triage = loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expect(expectErr(triage.restore(PLACE, afterDiscard(60_000)), TicketNotRestorableError).reason).toBe('NOT_DISCARDED');
    });

    it('refuses to restore it twice', () => {
      const ticket = loaded({ state: DISCARDED_STATE });
      expectOk(ticket.restore(PLACE, afterDiscard(60_000)));
      expect(expectErr(ticket.restore(PLACE, afterDiscard(120_000)), TicketNotRestorableError).reason).toBe('NOT_DISCARDED');
    });

    it.each([
      ['a status that is not a UUID', { ...PLACE, statusId: 'nuevo' }, 'statusId'],
      ['a status that is not of category NEW', { ...PLACE, statusCategory: StatusCategory.OPEN }, 'statusCategory'],
      ['a workflow version of zero', { ...PLACE, workflowVersion: 0 }, 'workflowVersion'],
    ])('refuses %s, staying discarded', (_, place, field) => {
      const ticket = loaded({ state: DISCARDED_STATE });
      expect(expectErr(ticket.restore(place, afterDiscard(60_000)), InvalidTicketDataError).field).toBe(field);
      expect(ticket.toSnapshot().state.type).toBe('DISCARDED');
      expect(ticket.peekEvents()).toEqual([]);
    });
  });

  describe('adoptWorkflowVersion (ADR-0142: a ticket takes the current version of its workflow, and a status only when it needs one)', () => {
    const NEXT = '00000000-0000-7000-8000-0000000000c2';
    const PASS = '00000000-0000-7000-8000-0000000000a9';
    const SYSTEM = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'workflow-migration' }, correlationId: `workflow-migration:${PASS}` });
    const at = (category: string, version = 1, assigneeId: string | null = null) => loaded({ assigneeId, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category as StatusCategory, workflowVersion: version } });

    it('takes the version and keeps its status, assignee and counters, recording only the change of version with ids and numbers', () => {
      const ticket = at('OPEN', 1, AGENT);
      const before = ticket.toSnapshot();
      expect(expectOk(ticket.adoptWorkflowVersion({ toVersion: 3, migrationId: PASS }, SYSTEM()))).toEqual({ versionChanged: true, statusChanged: false });
      expect(ticket.toSnapshot()).toEqual({ ...before, state: { ...before.state, workflowVersion: 3 } });
      expect(eventsOf(ticket)).toEqual([['ticketing.ticket-workflow-version-changed', { ticketId: ticket.id, productId: PRODUCT, from: 1, to: 3, migrationId: PASS }]]);
      expect(ticket.peekEvents()[0]).toMatchObject({ actor: { type: 'SYSTEM' }, correlationId: `workflow-migration:${PASS}` });
      expect(ticketingEventSchemas['ticketing.ticket-workflow-version-changed'].safeParse(ticket.peekEvents()[0]?.payload).success).toBe(true);
    });

    it('moves to the destination as a status change that carries the NEW version, after the change of version', () => {
      const ticket = at('SOLVED', 1);
      expect(expectOk(ticket.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS, move: { statusId: NEXT, statusCategory: StatusCategory.OPEN } }, SYSTEM()))).toEqual({ versionChanged: true, statusChanged: true });
      expect(ticket.toSnapshot().state).toEqual({ type: 'PRODUCT', statusId: NEXT, statusCategory: 'OPEN', workflowVersion: 2 });
      expect(eventsOf(ticket)).toEqual([
        ['ticketing.ticket-workflow-version-changed', { ticketId: ticket.id, productId: PRODUCT, from: 1, to: 2, migrationId: PASS }],
        ['ticketing.ticket-status-changed', { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: NEXT, from: 'SOLVED', to: 'OPEN', workflowVersion: 2 }],
      ]);
      expect(ticketingEventSchemas['ticketing.ticket-status-changed'].safeParse(ticket.peekEvents()[1]?.payload).success).toBe(true);
    });

    it('lets a SOLVED ticket go to another SOLVED status, and no other category into SOLVED', () => {
      const solved = at('SOLVED');
      expectOk(solved.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS, move: { statusId: NEXT, statusCategory: StatusCategory.SOLVED } }, SYSTEM()));
      expect(solved.toSnapshot().state).toMatchObject({ statusId: NEXT, statusCategory: 'SOLVED', workflowVersion: 2 });
      const open = at('OPEN');
      expect(expectErr(open.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS, move: { statusId: NEXT, statusCategory: StatusCategory.SOLVED } }, SYSTEM()), InvalidTicketDataError).field).toBe('statusCategory');
      expect(open.peekEvents()).toEqual([]);
      expect(open.toSnapshot().state).toMatchObject({ statusId: STATUS, workflowVersion: 1 });
    });

    it('never moves into CLOSED, whatever the origin', () => {
      const ticket = at('SOLVED');
      expect(expectErr(ticket.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS, move: { statusId: NEXT, statusCategory: StatusCategory.CLOSED } }, SYSTEM()), InvalidTicketDataError).field).toBe('statusCategory');
      expect(ticket.peekEvents()).toEqual([]);
    });

    it.each([
      ['the same version', 2],
      ['a higher version', 3],
    ])('does nothing and records nothing when the ticket already has %s', (_, version) => {
      const ticket = at('OPEN', version);
      const before = ticket.toSnapshot();
      expect(expectOk(ticket.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS, move: { statusId: NEXT, statusCategory: StatusCategory.OPEN } }, SYSTEM()))).toEqual({ versionChanged: false, statusChanged: false });
      expect(ticket.toSnapshot()).toEqual(before);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it.each([
      ['CLOSED', loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } })],
      ['DISCARDED', loaded({ state: DISCARDED_STATE })],
      ['PENDING_TRIAGE', loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null })],
    ])('refuses a %s ticket, which is in no workflow or immutable', (reason, ticket) => {
      expect(expectErr(ticket.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS }, SYSTEM()), TicketNotModifiableError).reason).toBe(reason);
      expect(ticket.peekEvents()).toEqual([]);
    });

    it.each([
      ['a version of zero', { toVersion: 0, migrationId: PASS }, 'workflowVersion'],
      ['a fractional version', { toVersion: 1.5, migrationId: PASS }, 'workflowVersion'],
      ['a pass that is no id', { toVersion: 2, migrationId: 'pass-1' }, 'migrationId'],
      ['a destination that is no id', { toVersion: 2, migrationId: PASS, move: { statusId: 'Nuevo', statusCategory: StatusCategory.OPEN } }, 'statusId'],
      ['a category that is none', { toVersion: 2, migrationId: PASS, move: { statusId: NEXT, statusCategory: 'DONE' as StatusCategory } }, 'statusCategory'],
    ])('refuses %s without changing the ticket', (_, adoption, field) => {
      const ticket = at('OPEN');
      expect(expectErr(ticket.adoptWorkflowVersion(adoption, SYSTEM()), InvalidTicketDataError).field).toBe(field);
      expect(ticket.peekEvents()).toEqual([]);
      expect(ticket.toSnapshot().state).toMatchObject({ workflowVersion: 1 });
    });

    it('leaves the status where it is when the destination is the status it has, and still takes the version', () => {
      const ticket = at('OPEN');
      expect(expectOk(ticket.adoptWorkflowVersion({ toVersion: 2, migrationId: PASS, move: { statusId: STATUS, statusCategory: StatusCategory.OPEN } }, SYSTEM()))).toEqual({ versionChanged: true, statusChanged: false });
      expect(eventsOf(ticket).map(([type]) => type)).toEqual(['ticketing.ticket-workflow-version-changed']);
    });
  });

  describe('placeInWorkflow (where the ticket is, for the use case that moves it)', () => {
    it('answers the status, its category and the version the ticket runs on', () => {
      expect(expectOk(loaded().placeInWorkflow())).toEqual({ statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 });
    });

    it.each([
      ['CLOSED', loaded({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory: 'CLOSED', workflowVersion: 1 } })],
      ['DISCARDED', loaded({ state: DISCARDED_STATE })],
      ['PENDING_TRIAGE', loaded({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null })],
    ])('says why a %s ticket has none', (reason, ticket) => {
      expect(expectErr(ticket.placeInWorkflow(), TicketNotModifiableError).reason).toBe(reason);
    });
  });

  describe('snapshots', () => {
    it('reloads exactly what was stored, with the version it was stored with and no events recorded', () => {
      const original = aTicket({ topicId: TOPIC, externalId: SECRET_EXTERNAL });
      const reloaded = Ticket.fromSnapshot({ ...original.toSnapshot(), version: 3 });
      expect(reloaded.toSnapshot()).toEqual({ ...original.toSnapshot(), version: 3 });
      expect(reloaded.version).toBe(3);
      expect(reloaded.peekEvents()).toEqual([]);
    });

    it('hands out copies: changing a snapshot changes no ticket', () => {
      const ticket = aTicket();
      const snapshot = ticket.toSnapshot();
      snapshot.contact.displayName = 'Somebody Else';
      snapshot.createdAt.setFullYear(1999);
      expect(ticket.toSnapshot().contact.displayName).toBe(SECRET_NAME);
      expect(ticket.toSnapshot().createdAt.getFullYear()).toBe(2026);
    });

    it('exposes what the policies read: product, owner team, contact, assignee, state, number', () => {
      const ticket = loaded({ assigneeId: AGENT });
      expect([ticket.productId, ticket.ownerTeamId, ticket.contactId, ticket.assigneeId, ticket.ticketState, ticket.number]).toEqual([PRODUCT, TEAM, CONTACT, AGENT, { type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }, 'IBU-1042']);
    });
  });

  // The key of idempotent intake is looked up before a ticket is built, so the use case cleans the id the same way `open` does.
  describe('cleanExternalId (what the sender chose, in the one form a ticket keeps it)', () => {
    it.each([
      ['  ext-1  ', 'ext-1'],
      ['<CAF=abc@mail.example.com>', '<CAF=abc@mail.example.com>'],
      ['x'.repeat(200), 'x'.repeat(200)],
    ])('turns %j into %j', (raw, expected) => {
      expect(cleanExternalId(raw)).toBe(expected);
    });

    it.each([[''], ['   '], ['x'.repeat(201)], ['a\nb'], ['a\u0000b'], ['a\u2029b']])('refuses %j', (raw) => {
      expect(cleanExternalId(raw)).toBeUndefined();
    });
  });
});

describe('cleanSubject (what the creator sent, in the one form a ticket keeps it)', () => {
  it.each([
    ['  Billing  ', 'Billing'],
    ['Cafe\u0301', 'Caf\u00e9'],
    ['x'.repeat(200), 'x'.repeat(200)],
  ])('keeps %j as %j', (raw, kept) => {
    expect(cleanSubject(raw)).toBe(kept);
  });

  it.each(['', '  ', 'x'.repeat(201), 'a\tb', 'a\nb', 'a\u2029b', 'a\u0007b'])('refuses %j', (raw) => {
    expect(cleanSubject(raw)).toBeUndefined();
  });
});

describe('excerptOf (the first 140 characters of the first customer message)', () => {
  it('collapses every run of blanks and control characters to one space and trims the ends', () => {
    expect(excerptOf('\n Hello\r\n\r\n   world\t!\u0007 ')).toBe('Hello world !');
  });

  it('is the whole text when it fits in 140 characters and the first 140 when it does not', () => {
    expect(excerptOf('x'.repeat(140))).toBe('x'.repeat(140));
    expect(excerptOf('x'.repeat(141))).toBe('x'.repeat(140));
  });

  it('never cuts a surrogate pair: an emoji that would straddle the limit is left out whole', () => {
    const text = `${'x'.repeat(139)}\u{1F600}tail`; // the emoji starts at the 140th unit and ends at the 141st
    const excerpt = excerptOf(text);
    expect(excerpt).toBe('x'.repeat(139));
    expect(excerptOf(`${'x'.repeat(138)}\u{1F600}tail`)).toBe(`${'x'.repeat(138)}\u{1F600}`); // fits exactly
  });

  it('never cuts a grapheme: a letter with its combining accent, or an emoji sequence, goes whole or not at all', () => {
    expect(excerptOf(`${'x'.repeat(139)}e\u0301tail`)).toBe('x'.repeat(139));
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(excerptOf(`${'x'.repeat(135)}${family}`)).toBe('x'.repeat(135)); // 135 + 8 units would pass 140
  });

  it('has nothing to keep for a text of blanks only', () => {
    expect(excerptOf(' \n\t ')).toBe('');
  });
});
