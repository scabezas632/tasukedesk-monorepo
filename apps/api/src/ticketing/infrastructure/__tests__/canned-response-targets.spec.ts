import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { TicketAccessPolicy } from '../../application/ticket-access.policy.js';
import { Ticket } from '../../domain/ticket.js';
import type { CustomFieldCatalogField, TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketingCannedResponseTargets } from '../canned-response-targets.js';
import { freezeTicket, officer } from '../../../../test/support/frozen-data.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c9';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000e9';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const UNREADABLE_ESCALATION = '00000000-0000-7000-8000-0000000000f2';
const ORPHAN_ESCALATION = '00000000-0000-7000-8000-0000000000f3';

const agent = (role: ProductRole | null, productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-0000000000e1',
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [HELP_DESK],
});

/** What ticketing answers canned-responses about the target of a composer (ADR-0080 §5): the reading rule of the ticket or the escalation, and no contact data. */
describe('TicketingCannedResponseTargets', () => {
  let tickets: InMemoryTicketRepository;
  let ticketId: string;
  let catalog: CustomFieldCatalogField[];
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    catalog = [];
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          topicId: TOPIC,
          contactId: JANE,
          contact: { displayName: 'Jane Canary Doe', email: 'jane.canary@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  const targets = () =>
    new TicketingCannedResponseTargets(
      tickets,
      new TicketAccessPolicy(),
      { readableOf: (_actor, escalationIds) => Promise.resolve(escalationIds.filter((id) => id !== UNREADABLE_ESCALATION)) },
      { groupOf: (escalationId) => Promise.resolve(canonicalUuid(escalationId) === ESCALATION ? Some({ originTicketId: ticketId, ticketIds: [ticketId] }) : None) },
      { catalogOf: (productId) => Promise.resolve(productId === PRODUCT ? catalog : []) },
      () => Promise.resolve('en'),
    );
  const expected = () => ({ ticketId, productId: PRODUCT, ticketNumber: 'IBU-1042', topicId: TOPIC, contactFirstName: 'Jane', customFields: { customer: {}, internal: {} } });

  it('answers the product, number and topic of a ticket the agent reads, and the first name of its contact only', async () => {
    const found = await targets().ticketOf(agent('AGENT'), { ticketId: ticketId.toUpperCase() });
    expect(found.unwrap()).toEqual(expected());
    expect(JSON.stringify(found.unwrap())).not.toMatch(/canary|Doe/i);
  });

  it('answers the origin ticket of an escalation the agent reads', async () => {
    expect((await targets().ticketOf(agent('AGENT'), { escalationId: ESCALATION })).unwrap()).toEqual(expected());
  });

  // ADR-0191 §5: a quick reply would say them in the composer.
  it('answers nothing of the person of a ticket whose data are frozen, except to the privacy officer', async () => {
    const fieldId = '00000000-0000-7000-8000-00000000f101';
    catalog = [{ fieldId, key: 'plan', type: 'TEXT', fill: 'MANUAL', archived: false, visibleToCustomer: true }];
    const ticket = (await tickets.findById(ticketId)).unwrap();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), customFields: [{ fieldId, key: 'plan', type: 'TEXT', fill: 'MANUAL', value: 'of Jane' }] })));
    await freezeTicket(tickets, ticketId);
    for (const target of [{ ticketId }, { escalationId: ESCALATION }]) {
      expect((await targets().ticketOf(agent('AGENT'), target)).unwrap()).toEqual({ ...expected(), contactFirstName: '' });
      expect((await targets().ticketOf(officer(agent('AGENT')), target)).unwrap()).toMatchObject({ contactFirstName: 'Jane', customFields: { customer: { plan: 'of Jane' } } });
    }
  });

  it('answers the text of its custom field values: the ones the customer sees apart, and for notes every one but a CONTEXT one the page reported (ADR-0118 §13)', async () => {
    const f = (n: number): string => `00000000-0000-7000-8000-00000000f1${String(n).padStart(2, '0')}`;
    catalog = [
      { fieldId: f(1), key: 'plan', type: 'SELECT', fill: 'MANUAL', archived: false, visibleToCustomer: true },
      { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', archived: false },
      { fieldId: f(3), key: 'appVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', archived: false },
      { fieldId: f(4), key: 'account', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', archived: false },
    ];
    const ticket = (await tickets.findById(ticketId)).unwrap();
    const values: TicketCustomFieldValue[] = [
      { fieldId: f(1), key: 'plan', type: 'SELECT', fill: 'MANUAL', value: 'pro', label: 'Pro' },
      { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: true },
      { fieldId: f(3), key: 'appVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2.1' },
      { fieldId: f(4), key: 'account', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: 'acc-7' },
    ];
    const stored = Ticket.fromSnapshot({ ...ticket.toSnapshot(), customFields: values });
    expectOk(await tickets.save(stored));
    expect((await targets().ticketOf(agent('AGENT'), { ticketId })).unwrap().customFields).toEqual({ customer: { plan: 'Pro' }, internal: { plan: 'Pro', urgent: 'Yes', account: 'acc-7' } });
  });

  it('answers nothing for a ticket the agent does not read, an unknown one, a value that is not an id, and an escalation that is not readable or links nothing', async () => {
    const t = targets();
    expect((await t.ticketOf(agent(null), { ticketId })).isNone()).toBe(true);
    expect((await t.ticketOf(agent('PRODUCT_ADMIN', OTHER_PRODUCT), { ticketId })).isNone()).toBe(true);
    expect((await t.ticketOf({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false }, { ticketId })).isNone()).toBe(true);
    expect((await t.ticketOf(agent('AGENT'), { ticketId: '00000000-0000-7000-8000-0000000000ff' })).isNone()).toBe(true);
    expect((await t.ticketOf(agent('AGENT'), { ticketId: 'not-an-id' })).isNone()).toBe(true);
    expect((await t.ticketOf(agent('AGENT'), { escalationId: UNREADABLE_ESCALATION })).isNone()).toBe(true);
    expect((await t.ticketOf(agent('AGENT'), { escalationId: ORPHAN_ESCALATION })).isNone()).toBe(true);
    expect((await t.ticketOf(agent('AGENT'), { escalationId: 'not-an-id' })).isNone()).toBe(true);
  });
});
