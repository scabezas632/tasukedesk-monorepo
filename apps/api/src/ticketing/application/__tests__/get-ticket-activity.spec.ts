import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketActivity } from '../../../../test/in-memory/in-memory-ticket-activity.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketQueryError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { GetTicketActivity } from '../get-ticket-activity.js';
import type { ReadableEscalations } from '../ports/readable-escalations.js';
import type { TicketActivityEntry, TicketActivityFact } from '../ticket-activity.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { freezeTicket, officer } from '../../../../test/support/frozen-data.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const ESCALATION_SEEN = '00000000-0000-7000-8000-0000000000f1';
const ESCALATION_HIDDEN = '00000000-0000-7000-8000-0000000000f2';
const AT = new Date('2026-10-18T16:00:00.000Z');

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: GRACE, scopes: ['tickets:read'] };

/** The escalations port as a list of what the caller may read; it records what it was asked. */
class FakeReadableEscalations implements ReadableEscalations {
  readonly asked: Array<readonly string[]> = [];
  constructor(private readonly readable: (actor: ActorRef) => readonly string[]) {}
  readableOf(actor: ActorRef, escalationIds: readonly string[]): Promise<readonly string[]> {
    this.asked.push(escalationIds);
    return Promise.resolve(escalationIds.filter((id) => this.readable(actor).includes(id)));
  }
}

describe('GetTicketActivity (ADR-0067 §4, §7)', () => {
  let tickets: InMemoryTicketRepository;
  let activity: InMemoryTicketActivity;
  let escalations: FakeReadableEscalations;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let escalatedTeams: readonly string[];
  const query = () =>
    new GetTicketActivity({
      tickets,
      access: new TicketAccessPolicy(),
      escalatedTeams: { teamsOf: () => Promise.resolve(escalatedTeams), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) },
      activity,
      escalations,
    });
  let n = 0;
  const line = (fact: TicketActivityFact): TicketActivityEntry => {
    n += 1;
    return { ticketId, eventId: ids.next(), occurredAt: new Date(AT.getTime() + n * 60_000), actor: { type: 'AGENT', id: ADA }, fact };
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    activity = new InMemoryTicketActivity();
    escalatedTeams = [];
    escalations = new FakeReadableEscalations((actor) => (actor.type === 'AGENT' && actor.teamIds.includes(HELP_DESK) ? [ESCALATION_SEEN, ESCALATION_HIDDEN] : [ESCALATION_SEEN]));
    const contexts = new DefaultDomainContextFactory(new FakeClock(AT), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 7)),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          priority: 'NORMAL',
          topicId: null,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Help',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  it('answers the facts of the ticket newest first, in pages with an opaque cursor', async () => {
    const lines = [line({ type: 'SUBJECT_CHANGED' }), line({ type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'HIGH' }), line({ type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: 480 })];
    await activity.append(lines);
    const helpDesk = agent(ADA, 'AGENT', [HELP_DESK]);

    const first = expectOk(await query().execute({ actor: helpDesk, ticketId, limit: 2 }));
    expect(first.items).toEqual([lines[2], lines[1]]);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = expectOk(await query().execute({ actor: helpDesk, ticketId, limit: 2, cursor: first.nextCursor ?? '' }));
    expect(second).toEqual({ items: [lines[0]], nextCursor: null, ticketNumbers: [] });
  });

  // ADR-0191 §5: the facts stay, without what a person wrote; the four that an erasure empties.
  it('tells what happened to a ticket whose data are frozen without the words of anybody, and with them to the privacy officer', async () => {
    const lines = [
      line({ type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: STATUS, key: 'who', from: null, to: { value: 'Jane' } }] }),
      line({ type: 'ATTACHMENT_OBTAINED', attachmentId: STATUS, fileName: 'jane.pdf' }),
      line({ type: 'SATISFACTION_RATED', surveyId: STATUS, resolutionCycle: 1, rating: 2, scale: 'ONE_TO_FIVE', reasonTexts: ['Slow'], comment: 'Jane was not happy' }),
      line({ type: 'TICKET_IMPORTED', importedFrom: 'ZENDESK', externalNumber: '12345' }),
      line({ type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'HIGH' }),
    ];
    await activity.append(lines);
    await freezeTicket(tickets, ticketId);
    const helpDesk = agent(ADA, 'AGENT', [HELP_DESK]);
    const read = expectOk(await query().execute({ actor: helpDesk, ticketId })).items.map((entry) => entry.fact);
    expect(read.reverse()).toEqual([
      { type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: STATUS, key: 'who', from: null, to: null }] },
      { type: 'ATTACHMENT_OBTAINED', attachmentId: STATUS, fileName: '—' },
      { type: 'SATISFACTION_RATED', surveyId: STATUS, resolutionCycle: 1, rating: 2, scale: 'ONE_TO_FIVE', reasonTexts: ['Slow'], comment: null },
      { type: 'TICKET_IMPORTED', importedFrom: 'ZENDESK', externalNumber: '-' },
      { type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'HIGH' },
    ]);
    expect(expectOk(await query().execute({ actor: officer(helpDesk), ticketId })).items).toEqual([...lines].reverse());
  });

  // ADR-0095 §5, §8: «Movido a XYZ-12», «Dividido desde IBU-3»: events carry ids only, so the page names the numbers of the tickets its lines link to, read now.
  it('names the number of every ticket its moves, splits and origins link to, even of another product the reader cannot open', async () => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(AT), ids);
    const other = (prefix: string, sequence: number, productId: string) =>
      expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of(prefix, sequence)),
            productId,
            ownerTeamId: SPECIALISTS,
            statusId: STATUS,
            workflowVersion: 1,
            source: 'EMAIL',
            priority: 'NORMAL',
            topicId: null,
            contactId: JANE,
            contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
            firstMessageId: ids.next(),
            firstMessageBody: 'Help',
          },
          contexts.create({ actor: customer }),
        ),
      );
    const [moved, split, origin] = [other('XYZ', 12, OTHER_PRODUCT), other('IBU', 9, PRODUCT), other('IBU', 3, PRODUCT)];
    for (const ticket of [moved, split, origin]) expectOk(await tickets.save(ticket));
    const missing = '00000000-0000-7000-8000-00000000eeee';
    await activity.append([
      line({ type: 'TICKET_OPENED', source: 'EMAIL', contactId: JANE, originKind: 'SPLIT', originTicketId: origin.id }),
      line({ type: 'TICKET_SPLIT', newTicketId: split.id, messageId: ids.next() }),
      line({ type: 'TICKET_SPLIT', newTicketId: missing, messageId: ids.next() }),
      line({ type: 'TICKET_MOVED_TO_PRODUCT', toTicketId: moved.id, toProductId: OTHER_PRODUCT }),
      line({ type: 'SUBJECT_CHANGED' }),
    ]);

    const page = expectOk(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId }));
    expect([...(page.ticketNumbers ?? [])].sort((a, b) => a.number.localeCompare(b.number))).toEqual([
      { ticketId: origin.id, number: 'IBU-3' },
      { ticketId: split.id, number: 'IBU-9' },
      { ticketId: moved.id, number: 'XYZ-12' },
    ]);
  });

  it('names the ticket a move came from on the history of the new one', async () => {
    await activity.append([line({ type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId: ticketId, fromProductId: OTHER_PRODUCT })]);
    expect(expectOk(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId })).ticketNumbers).toEqual([{ ticketId, number: 'IBU-7' }]);
  });

  it.each(['ORIGIN_TICKET_RESOLVED', 'ORIGIN_TICKET_CLOSED', 'ORIGIN_TICKET_DISCARDED', 'ORIGIN_TICKET_REOPENED'] as const)(
    'names the origin ticket of an internal request on a %s line (ADR-0154 §2)',
    async (type) => {
      await activity.append([line({ type, originTicketId: ticketId, originProductId: OTHER_PRODUCT })]);
      expect(expectOk(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId })).ticketNumbers).toEqual([{ ticketId, number: 'IBU-7' }]);
    },
  );

  it('finds the ticket by any spelling of its id', async () => {
    await activity.append([line({ type: 'SUBJECT_CHANGED' })]);
    expect(expectOk(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId: ticketId.toUpperCase() })).items).toHaveLength(1);
  });

  it('shows the facts of an escalation only to whoever may read that escalation, and asks about the escalations the history names', async () => {
    const own = line({ type: 'SUBJECT_CHANGED' });
    const seen = line({ type: 'ESCALATION_OPENED', escalationId: ESCALATION_SEEN, teamId: SPECIALISTS });
    const hidden = line({ type: 'TICKET_LINKED', escalationId: ESCALATION_HIDDEN, teamId: SPECIALISTS });
    await activity.append([own, seen, hidden]);
    escalatedTeams = [SPECIALISTS];

    const specialist = expectOk(await query().execute({ actor: agent(GRACE, 'AGENT', [SPECIALISTS]), ticketId }));
    expect(specialist.items).toEqual([seen, own]);
    expect([...(escalations.asked[0] ?? [])].sort()).toEqual([ESCALATION_SEEN, ESCALATION_HIDDEN]);
    expect(expectOk(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId })).items).toEqual([hidden, seen, own]);
  });

  it.each<[string, ActorRef]>([
    ['the customer who owns it (agents only)', customer],
    ['a product backend', service],
    ['an agent without a role in its product', agent(GRACE, null, [HELP_DESK])],
    ['an agent of another product', agent(GRACE, 'SUPERVISOR', [HELP_DESK], OTHER_PRODUCT)],
  ])('answers "not found" to %s, as the ticket does', async (_, actor) => {
    await activity.append([line({ type: 'SUBJECT_CHANGED' })]);
    expectErr(await query().execute({ actor, ticketId }), TicketNotFoundError);
    expect(escalations.asked).toEqual([]);
  });

  it.each(['00000000-0000-7000-8000-00000000ffff', 'not-an-id'])('answers "not found" for %s', async (id) => {
    expectErr(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId: id }), TicketNotFoundError);
  });

  it.each([
    ['limit', { limit: 0 }],
    ['limit', { limit: 101 }],
    ['cursor', { cursor: 'not-a-cursor' }],
    ['cursor', { cursor: Buffer.from(JSON.stringify(['x', 'y'])).toString('base64url') }],
  ] as const)('refuses a page whose %s is not what it says', async (field, page) => {
    const error = expectErr(await query().execute({ actor: agent(ADA, 'AGENT', [HELP_DESK]), ticketId, ...page }), InvalidTicketQueryError);
    expect(error.field).toBe(field);
  });
});
