import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeTagDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketDataError, TagChangeNotAllowedError, TagNotAvailableError, TicketNotFoundError, TicketNotModifiableError, TicketTagLimitReachedError } from '../../domain/ticketing.errors.js';
import { ChangeTicketTags } from '../change-ticket-tags.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const CHURN = '00000000-0000-7000-8000-00000000abd1'; // letters: its upper case is another spelling of the same id
const MIGRATION = '00000000-0000-7000-8000-0000000000d2';
const ARCHIVED = '00000000-0000-7000-8000-0000000000d9'; // never allowed by the directory: archived after tickets took it

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('ChangeTicketTags (ADR-0091 §2: every agent of the product adds active tags of its catalog and removes any)', () => {
  let tickets: InMemoryTicketRepository;
  let tags: FakeTagDirectory;
  let change: ChangeTicketTags;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 1041;

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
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
    return override.id ?? opened.id;
  };
  const stored = async (id = ticketId) => (await tickets.findById(id)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    tags = new FakeTagDirectory();
    tags.allow(PRODUCT, CHURN);
    tags.allow(PRODUCT, MIGRATION);
    change = new ChangeTicketTags(tickets, tags, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids));
    ticketId = await store();
  });

  it('adds tags to the ticket and records the change with ids only', async () => {
    expect(expectOk(await change.execute({ actor: ada, ticketId, add: [CHURN, MIGRATION], remove: [], correlationId: 'corr-1' }))).toEqual({ changed: true, tagIds: [CHURN, MIGRATION] });
    expect(await stored()).toMatchObject({ version: 2, tagIds: [CHURN, MIGRATION] });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['ticketing.ticket-tags-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, added: [CHURN, MIGRATION], removed: [] }],
    ]);
  });

  it('takes the tags in any spelling of their ids and asks the directory for the canonical ones', async () => {
    expectOk(await change.execute({ actor: ada, ticketId, add: [CHURN.toUpperCase()], remove: [] }));
    expect(tags.asked).toEqual([CHURN]);
    expect(await stored()).toMatchObject({ tagIds: [CHURN] });
  });

  // ADR-0091 §2: "quitar acepta también una archivada", and two agents tagging at once never undo each other.
  it('removes a tag that was archived meanwhile, without asking the directory, and keeps the tags another agent added', async () => {
    ticketId = await store({ tagIds: [ARCHIVED, CHURN] });
    expect(expectOk(await change.execute({ actor: ada, ticketId, add: [], remove: [ARCHIVED.toUpperCase()] }))).toEqual({ changed: true, tagIds: [CHURN] });
    expect(tags.asked).toEqual([]);
    expect(tickets.outbox.map((e) => e.payload)).toEqual([{ ticketId, productId: PRODUCT, added: [], removed: [ARCHIVED] }]);
  });

  it('writes nothing when nothing changes: a tag it has (even archived since) and one it does not have to remove', async () => {
    ticketId = await store({ tagIds: [ARCHIVED] });
    expect(expectOk(await change.execute({ actor: ada, ticketId, add: [ARCHIVED], remove: [MIGRATION] }))).toEqual({ changed: false, tagIds: [ARCHIVED] }); // a bulk action reports it as unchanged
    expect(tickets.outbox).toEqual([]);
    expect(await stored()).toMatchObject({ version: 1, tagIds: [ARCHIVED] });
    expect(tags.asked).toEqual([]);
  });

  it('refuses to add a tag that is not an active tag of the product (archived, another product\'s, unknown), changing nothing, not even the other tags of the change', async () => {
    ticketId = await store({ tagIds: [MIGRATION] });
    for (const tagId of [ARCHIVED, '00000000-0000-7000-8000-0000000000ef']) {
      expectErr(await change.execute({ actor: ada, ticketId, add: [CHURN, tagId], remove: [MIGRATION] }), TagNotAvailableError);
    }
    expect(await stored()).toMatchObject({ version: 1, tagIds: [MIGRATION] });
    expect(tickets.outbox).toEqual([]);
  });

  it('refuses a value that is not an id as invalid data, asking no directory', async () => {
    expect(expectErr(await change.execute({ actor: ada, ticketId, add: ['Riesgo de churn'], remove: [] }), InvalidTicketDataError).field).toBe('tagIds');
    expect(tags.asked).toEqual([]);
  });

  it('refuses a change that would leave the ticket with more than 50 tags', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `00000000-0000-7000-8000-${(0xb00000000000 + i).toString(16)}`);
    ticketId = await store({ tagIds: fifty });
    expectErr(await change.execute({ actor: ada, ticketId, add: [CHURN], remove: [] }), TicketTagLimitReachedError);
    expect((await stored()).tagIds).toEqual(fifty);
  });

  // ADR-0091 §2 (product decision, 2026-10-29): tagging is not work, so a CLOSED or discarded ticket takes it, and it reopens nothing.
  it.each<[string, Partial<TicketSnapshot>]>([
    ['a CLOSED ticket', { state: { type: 'PRODUCT', statusId: STATUS, statusCategory: StatusCategory.CLOSED, workflowVersion: 1 } }],
    ['a discarded ticket', { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } }],
  ])('tags %s without changing its state, status or clocks', async (_, override) => {
    ticketId = await store(override);
    const before = await stored();
    expectOk(await change.execute({ actor: ada, ticketId, add: [CHURN], remove: [] }));
    expect(await stored()).toEqual({ ...before, version: 2, tagIds: [CHURN] });
    expect(tickets.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-tags-changed']);
  });

  // ADR-0063 §2, ADR-0091 §2: the same readers who change the topic and the priority.
  it.each<[string, ActorRef]>([
    ['a SUPERVISOR outside the owner team', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['an AGENT of another team of the product, who only reads the ticket', agent(GRACE, 'AGENT', ['00000000-0000-7000-8000-0000000000b2'])],
  ])('lets %s change them', async (_, actor) => {
    expectOk(await change.execute({ actor, ticketId, add: [CHURN], remove: [] }));
    expect(await stored()).toMatchObject({ version: 2, tagIds: [CHURN] });
  });

  it('refuses the customer who owns the ticket: tags are internal marks, changing nothing and asking no directory', async () => {
    expectErr(await change.execute({ actor: customer, ticketId, add: [CHURN], remove: [] }), TagChangeNotAllowedError);
    expect(await stored()).toMatchObject({ version: 1, tagIds: [] });
    expect(tags.asked).toEqual([]);
  });

  it('answers "not found" to whoever does not see the ticket, and for a ticket that does not exist or an id that is not one', async () => {
    for (const actor of [agent(GRACE, null, [TEAM]), { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: GRACE, productId: PRODUCT, companyScope: false } as ActorRef]) {
      expectErr(await change.execute({ actor, ticketId, add: [CHURN], remove: [] }), TicketNotFoundError);
    }
    for (const id of ['00000000-0000-7000-8000-0000000000ee', 'IBU-1042']) expectErr(await change.execute({ actor: ada, ticketId: id, add: [CHURN], remove: [] }), TicketNotFoundError);
  });

  it('refuses a ticket in triage: without a product there is no catalog', async () => {
    const triage = await store({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
    const triageAgent: ActorRef = { ...agent(ADA, 'AGENT', [TEAM]) };
    const policy = new TicketAccessPolicy();
    vi.spyOn(policy, 'canRead').mockReturnValue(true);
    vi.spyOn(policy, 'canChangeTags').mockReturnValue(true);
    const anyone = new ChangeTicketTags(tickets, tags, policy, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids));
    expect(expectErr(await anyone.execute({ actor: triageAgent, ticketId: triage, add: [CHURN], remove: [] }), TicketNotModifiableError).reason).toBe('PENDING_TRIAGE');
  });

  it('finds the ticket by another spelling of its id', async () => {
    const lettered = await store({ id: '00000000-0000-7000-8000-00000000abcd' });
    const lookup = vi.spyOn(tickets, 'findById');
    expectOk(await change.execute({ actor: ada, ticketId: lettered.toUpperCase(), add: [CHURN], remove: [] }));
    expect(lookup.mock.calls).toEqual([[lettered]]);
  });
});
