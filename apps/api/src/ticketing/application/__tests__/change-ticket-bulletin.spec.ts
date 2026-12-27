import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeBulletinDirectory, FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { BulletinNotAvailableError, InvalidTicketDataError, TicketBulletinNotAllowedError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { ChangeTicketBulletin } from '../change-ticket-bulletin.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const [HELP_DESK, OTHER_TEAM] = ['00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-0000000000b2'];
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const [JANE, ADA, GRACE] = ['00000000-0000-7000-8000-0000000000c9', '00000000-0000-7000-8000-0000000000e1', '00000000-0000-7000-8000-0000000000e2'];
const INCIDENT = '00000000-0000-7000-8000-00000000ab01'; // letters: its upper case is another spelling of the same id
const MAINTENANCE = '00000000-0000-7000-8000-00000000ab02';
const DRAFT = '00000000-0000-7000-8000-00000000ab03';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [HELP_DESK]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('ChangeTicketBulletin (ADR-0173 §5: the help desk that owns a ticket links it to a bulletin of Shirase)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let bulletins: FakeBulletinDirectory;
  let change: ChangeTicketBulletin;
  let ticketId: string;
  let sequence = 1041;
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My login fails',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const stored = async (id = ticketId) => (await tickets.findById(id)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    bulletins = new FakeBulletinDirectory();
    bulletins.publish(INCIDENT);
    bulletins.publish(MAINTENANCE);
    change = new ChangeTicketBulletin(tickets, statuses, bulletins, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
    ticketId = await store();
  });

  it('links the ticket, in any spelling of the id, and records it with ids only', async () => {
    const before = await stored();
    expect(expectOk(await change.execute({ actor: ada, ticketId, bulletinId: INCIDENT.toUpperCase(), correlationId: 'corr-1' }))).toEqual({ changed: true });
    // «Un comunicado nunca responde, cierra ni cambia un ticket, ni pausa su SLA»: only the link moved.
    expect(await stored()).toEqual({ ...before, version: 2, bulletinId: INCIDENT });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['ticketing.ticket-bulletin-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, bulletinId: INCIDENT, previousBulletinId: null }],
    ]);
  });

  it('puts another bulletin in the place of the one it had: a ticket has one at most', async () => {
    ticketId = await store({ bulletinId: INCIDENT });
    expect(expectOk(await change.execute({ actor: ada, ticketId, bulletinId: MAINTENANCE }))).toEqual({ changed: true });
    expect(await stored()).toMatchObject({ bulletinId: MAINTENANCE });
    expect(tickets.outbox.map((e) => e.payload)).toEqual([{ ticketId, productId: PRODUCT, bulletinId: MAINTENANCE, previousBulletinId: INCIDENT }]);
  });

  it('takes the link away without asking about the bulletin', async () => {
    ticketId = await store({ bulletinId: DRAFT });
    expect(expectOk(await change.execute({ actor: ada, ticketId, bulletinId: null }))).toEqual({ changed: true });
    expect(await stored()).toMatchObject({ bulletinId: null });
    expect(bulletins.asked).toEqual([]);
  });

  it('writes nothing for the bulletin it already has, nor to take away one it has not', async () => {
    const linked = await store({ bulletinId: INCIDENT });
    expect(expectOk(await change.execute({ actor: ada, ticketId: linked, bulletinId: INCIDENT }))).toEqual({ changed: false });
    expect(expectOk(await change.execute({ actor: ada, ticketId, bulletinId: null }))).toEqual({ changed: false });
    expect(tickets.outbox).toEqual([]);
    expect([await stored(linked), await stored()]).toMatchObject([{ version: 1 }, { version: 1 }]);
  });

  it('refuses a bulletin that is not published or does not exist, and a value that is no id, changing nothing', async () => {
    for (const bulletinId of [DRAFT, '00000000-0000-7000-8000-00000000abff']) expectErr(await change.execute({ actor: ada, ticketId, bulletinId }), BulletinNotAvailableError);
    expect(expectErr(await change.execute({ actor: ada, ticketId, bulletinId: 'the outage' }), InvalidTicketDataError).field).toBe('bulletinId');
    expect(bulletins.asked).toEqual([DRAFT, '00000000-0000-7000-8000-00000000abff']);
    expect(await stored()).toMatchObject({ version: 1, bulletinId: null });
  });

  // Golden rule 1, as for the related tickets (ADR-0076 §1): the linked ones are who a common reply goes to.
  it.each<[string, ActorRef]>([
    ['an agent of another team of the product', agent(GRACE, 'AGENT', [OTHER_TEAM])],
    ['a SUPERVISOR outside the help desk', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the help desk', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['a VIEWER', agent(GRACE, 'VIEWER', [])],
    ['the customer of the ticket', customer],
  ])('refuses %s, who sees the ticket, asking about no bulletin', async (_, actor) => {
    expectErr(await change.execute({ actor, ticketId, bulletinId: INCIDENT }), TicketBulletinNotAllowedError);
    expectErr(await change.execute({ actor, ticketId, bulletinId: null }), TicketBulletinNotAllowedError);
    expect(bulletins.asked).toEqual([]);
    expect(await stored()).toMatchObject({ version: 1 });
  });

  it('answers "not found" to whoever does not see the ticket, whatever they publish, and for one that does not exist', async () => {
    const publisher: ActorRef = { ...(agent(GRACE, null, [HELP_DESK]) as Extract<ActorRef, { type: 'AGENT' }>), tenantAdmin: true, bulletinPublisher: true };
    for (const actor of [publisher, { ...customer, contactId: GRACE } as ActorRef]) expectErr(await change.execute({ actor, ticketId, bulletinId: INCIDENT }), TicketNotFoundError);
    for (const id of ['00000000-0000-7000-8000-0000000000ee', 'IBU-1042']) expectErr(await change.execute({ actor: ada, ticketId: id, bulletinId: INCIDENT }), TicketNotFoundError);
    const triage = await store({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null }); // no help desk has it yet (ADR-0018)
    expectErr(await change.execute({ actor: ada, ticketId: triage, bulletinId: INCIDENT }), TicketNotFoundError);
  });

  // Assumption of S43, the rule of the related tickets: a solved ticket may still be answered with the others, a closed or a discarded one not.
  it('links a solved ticket, refuses a closed and a discarded one before asking about the bulletin, and unlinks them all', async () => {
    statuses.set(PRODUCT, STATUS, StatusCategory.SOLVED);
    expectOk(await change.execute({ actor: ada, ticketId, bulletinId: INCIDENT }));
    bulletins.asked.length = 0;
    statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
    expect(expectErr(await change.execute({ actor: ada, ticketId, bulletinId: DRAFT }), TicketNotModifiableError).reason).toBe('CLOSED');
    expect(expectOk(await change.execute({ actor: ada, ticketId, bulletinId: null }))).toEqual({ changed: true });
    const discarded = await store({
      bulletinId: INCIDENT,
      state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } },
    });
    expect(expectErr(await change.execute({ actor: ada, ticketId: discarded, bulletinId: DRAFT }), TicketNotModifiableError).reason).toBe('DISCARDED');
    expect(expectOk(await change.execute({ actor: ada, ticketId: discarded, bulletinId: null }))).toEqual({ changed: true });
    expect(bulletins.asked).toEqual([]);
  });
});
