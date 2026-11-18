import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryTicketFactsReader } from '../../../../test/in-memory/in-memory-ticket-facts.reader.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { EscalatedTicketNotFoundError } from '../../../escalations/domain/escalation.errors.js';
import type { EscalationSummaryRow } from '../../../escalations/application/escalation-queries.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { AgentTicketView, TicketView } from '../../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { GetTicketFacts } from '../get-ticket-facts.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000d1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000d2';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const TAKER = '00000000-0000-7000-8000-0000000000a2';
const CANARY = 'CANARY';
const at = new Date('2026-11-07T10:00:00Z');
const clock = (standing: 'ON_TIME' | 'AT_RISK' | 'BREACHED') => ({ state: 'RUNNING' as const, standing, dueAt: at, breachedAt: null, metAt: null });

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId: PRODUCT, companyScope: false };

/** Everything the panel's detail carries, with a canary in every text a person wrote and every id: none of it may reach a tool's answer. */
const agentView: AgentTicketView = {
  viewer: 'AGENT',
  id: TICKET,
  number: 'BIL-7',
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  assigneeId: AGENT,
  statusId: '00000000-0000-7000-8000-0000000000s1',
  statusCategory: 'ON_HOLD',
  workflowVersion: 1,
  priority: 'HIGH',
  topicId: '00000000-0000-7000-8000-0000000000t1',
  source: 'EMAIL',
  contact: { contactId: '00000000-0000-7000-8000-0000000000c9', displayName: `${CANARY} contact in the view`, companyId: null },
  createdAt: at,
  lastMessageAt: at,
  messageCount: 2,
  subject: `${CANARY} raw subject jane.canary@acme.example.com`,
  originalSubject: `${CANARY} original subject`,
  excerpt: `${CANARY} excerpt`,
  discard: null,
  satisfactionSurveySuppressed: false,
  tagIds: [],
  groupId: null,
  aliasLabel: null,
  sla: { firstResponse: clock('BREACHED'), resolution: clock('AT_RISK') },
  messages: [
    { id: 'm1', visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: `${CANARY} internal note`, bodyFormat: 'PLAIN', createdAt: at, reply: null, attachments: [], email: null },
    {
      id: 'm2', visibility: 'PUBLIC', author: { type: 'CONTACT', id: 'c' }, body: `${CANARY} customer body`, bodyFormat: 'PLAIN', createdAt: at, reply: null,
      attachments: [{ id: 'f1', filename: `${CANARY}.pdf`, expiredAt: null, contentType: 'application/pdf', size: 1, scanStatus: 'CLEAN' }], email: null,
    },
  ],
};

const escalationRow: EscalationSummaryRow = {
  id: ESCALATION,
  productId: PRODUCT,
  ticketIds: [TICKET, '00000000-0000-7000-8000-0000000000e2'],
  ownerTeamId: HELP_DESK,
  state: 'IN_PROGRESS',
  teamId: SPECIALISTS,
  level: 2,
  takerId: TAKER,
  redirectCount: 0,
  openedAt: at,
  legStartedAt: at,
  levelSla: null,
  levelSlaDueKey: at,
  closedAt: null,
  tickets: [{ id: TICKET, number: 'BIL-7', subject: `${CANARY} linked subject`, excerpt: `${CANARY} linked excerpt`, priority: 'HIGH' }],
  sla: { take: { ...clock('ON_TIME'), state: 'STOPPED' }, resolve: clock('ON_TIME') },
};

const names = (table: Record<string, string>) => ({ nameOf: (id: string): Promise<Option<string>> => Promise.resolve(id in table ? Some(table[id] as string) : None) });

/** ADR-0077 §2–§3, ADR-0103 §1: `get_ticket` reads with the panel's own use cases, as the agent who asks, and answers facts only. */
describe('GetTicketFacts', () => {
  let facts: InMemoryTicketFactsReader;
  let ticketResult: Result<TicketView, TicketNotFoundError>;
  let escalationsResult: Result<readonly EscalationSummaryRow[], EscalatedTicketNotFoundError>;
  let asked: { ticketId: string; actor: ActorRef }[];
  let query: GetTicketFacts;

  beforeEach(() => {
    facts = new InMemoryTicketFactsReader();
    facts.put({ ticketId: TICKET, number: 'BIL-7', productName: 'Billing', subject: "Duplicated invoice, write to [customer's e-mail]", contactName: 'Jane Doe', companyName: 'Acme', statusName: 'Waiting for finance', topicName: 'Invoices', assigneeName: 'Ana' });
    ticketResult = Ok(agentView);
    escalationsResult = Ok([escalationRow]);
    asked = [];
    const teams = names({ [SPECIALISTS]: 'Finance' });
    const agents = { displayNameOf: names({ [TAKER]: 'Tomás' }).nameOf };
    query = new GetTicketFacts({
      facts,
      tickets: { execute: (q) => (asked.push(q), Promise.resolve(ticketResult)) },
      escalations: { execute: () => Promise.resolve(escalationsResult) },
      teams,
      agents,
    });
  });

  it('answers the facts of the ticket and of its escalations, names in place of ids', async () => {
    const view = expectOk(await query.execute({ actor: agent, number: 'BIL-7' }));

    expect(asked).toEqual([{ actor: agent, ticketId: TICKET }]);
    expect(view).toEqual({
      ticketId: TICKET,
      productId: PRODUCT,
      number: 'BIL-7',
      productName: 'Billing',
      subject: "Duplicated invoice, write to [customer's e-mail]",
      contactName: 'Jane Doe',
      companyName: 'Acme',
      statusName: 'Waiting for finance',
      statusCategory: 'ON_HOLD',
      priority: 'HIGH',
      topicName: 'Invoices',
      assigneeName: 'Ana',
      sla: { firstResponse: 'BREACHED', resolution: 'AT_RISK' },
      escalations: [{ escalationId: ESCALATION, productId: PRODUCT, state: 'IN_PROGRESS', teamName: 'Finance', level: 2, assigneeName: 'Tomás', sla: { take: 'ON_TIME', resolve: 'ON_TIME' }, linkedTickets: 2 }],
    });
    expect(JSON.stringify(view)).not.toContain(CANARY);
  });

  it('answers no SLA for a ticket without clocks, and no escalation when there is none', async () => {
    const withoutSla: AgentTicketView = { ...agentView };
    delete (withoutSla as { sla?: unknown }).sla;
    ticketResult = Ok(withoutSla);
    escalationsResult = Ok([]);

    const view = expectOk(await query.execute({ actor: agent, number: 'BIL-7' }));

    expect(view.sla).toBeNull();
    expect(view.escalations).toEqual([]);
  });

  it('answers at most 10 escalations', async () => {
    escalationsResult = Ok(Array.from({ length: 12 }, (_, n) => ({ ...escalationRow, id: `e${n}` })));

    expect(expectOk(await query.execute({ actor: agent, number: 'BIL-7' })).escalations).toHaveLength(10);
  });

  it('answers "not found" for a number nobody has, without asking the ticket', async () => {
    expectErr(await query.execute({ actor: agent, number: 'BIL-8' }), TicketNotFoundError);
    expect(asked).toEqual([]);
  });

  it('answers the same "not found" when the policy refuses the agent the ticket (golden rule: no oracle)', async () => {
    ticketResult = Err(new TicketNotFoundError());

    const refused = await query.execute({ actor: agent, number: 'BIL-7' });
    const missing = await query.execute({ actor: agent, number: 'BIL-8' });

    expect(expectErr(refused, TicketNotFoundError).message).toBe(expectErr(missing, TicketNotFoundError).message);
  });

  it('answers "not found" to anyone but an agent, before reading anything', async () => {
    expectErr(await query.execute({ actor: customer, number: 'BIL-7' }), TicketNotFoundError);
    expect(asked).toEqual([]);
  });

  it('answers the ticket without escalations when they cannot be read', async () => {
    escalationsResult = Err(new EscalatedTicketNotFoundError());

    expect(expectOk(await query.execute({ actor: agent, number: 'BIL-7' })).escalations).toEqual([]);
  });
});
