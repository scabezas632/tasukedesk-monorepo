import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryTicketFactsReader } from '../../../../test/in-memory/in-memory-ticket-facts.reader.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { EscalatedTicketNotFoundError } from '../../../escalations/domain/escalation.errors.js';
import type { EscalationSummaryRow } from '../../../escalations/application/escalation-queries.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { AgentTicketView, TicketView } from '../../../ticketing/application/get-ticket.js';
import type { RelatedTicketRow } from '../../../ticketing/application/list-related-tickets.js';
import { TicketNotFoundError, TicketRelationNotAllowedError } from '../../../ticketing/domain/ticketing.errors.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import type { TicketData } from '../../../ticketing/application/ports/ticket-data.reader.js';
import { GetTicketFacts, RELATED_READ_CAP } from '../get-ticket-facts.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000d1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000d2';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const TAKER = '00000000-0000-7000-8000-0000000000a2';
const CANARY = 'CANARY';
const CLIENT: McpClientId = 'claude';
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
  bulletinId: '00000000-0000-7000-8000-0000000000b9',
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
  let relatedResult: Result<readonly RelatedTicketRow[], TicketNotFoundError | TicketRelationNotAllowedError>;
  let readable: Map<string, Result<TicketView, TicketNotFoundError>>;
  let asked: { ticketId: string; actor: ActorRef }[];
  let kinds: readonly McpContentKind[];
  let kindsAsked: { client: McpClientId; productId: string | null }[];
  let data: Map<string, TicketData>;
  let dataAsked: string[];
  let dataOptions: unknown[];
  let dataFails: 'access' | 'data' | undefined;
  let logger: FakeAppLogger;
  let query: GetTicketFacts;

  beforeEach(() => {
    facts = new InMemoryTicketFactsReader();
    facts.put({ ticketId: TICKET, number: 'BIL-7', productName: 'Billing', subject: "Duplicated invoice, write to [customer's e-mail]", contactName: 'Jane Doe', companyName: 'Acme', statusName: 'Waiting for finance', topicName: 'Invoices', assigneeName: 'Ana' });
    ticketResult = Ok(agentView);
    escalationsResult = Ok([escalationRow]);
    relatedResult = Ok([]);
    readable = new Map();
    asked = [];
    kinds = [];
    kindsAsked = [];
    data = new Map();
    dataAsked = [];
    dataOptions = [];
    dataFails = undefined;
    logger = new FakeAppLogger();
    const teams = names({ [SPECIALISTS]: 'Finance' });
    const agents = { displayNameOf: names({ [TAKER]: 'Tomás' }).nameOf };
    query = new GetTicketFacts({
      facts,
      tickets: { execute: (q) => (asked.push(q), Promise.resolve(q.ticketId === TICKET ? ticketResult : (readable.get(q.ticketId) ?? Err(new TicketNotFoundError())))) },
      escalations: { execute: () => Promise.resolve(escalationsResult) },
      related: { execute: () => Promise.resolve(relatedResult) },
      teams,
      agents,
      access: { kindsFor: (client, productId) => (kindsAsked.push({ client, productId }), dataFails === 'access' ? Promise.reject(new Error(`${CANARY} switch`)) : Promise.resolve(kinds)) },
      data: {
        dataOf: (ticketId, options) =>
          (dataAsked.push(ticketId), dataOptions.push(options), dataFails === 'data' ? Promise.reject(new Error(`${CANARY} Las Condes`)) : Promise.resolve(data.has(ticketId) ? Some(data.get(ticketId) as TicketData) : None)),
      },
      logger,
    });
  });

  it('answers the facts of the ticket and of its escalations, names in place of ids', async () => {
    const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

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
      related: [],
      moreRelated: false,
    });
    expect(JSON.stringify(view)).not.toContain(CANARY);
  });

  // ADR-0135 §5: a ticket without a live first-response clock has `firstResponse: null` in its SLA; the resolution is as before.
  it('answers `firstResponse: null` for a ticket without a live first-response clock', async () => {
    ticketResult = Ok({ ...agentView, sla: { firstResponse: null, resolution: clock('AT_RISK') } });

    const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

    expect(view.sla).toEqual({ firstResponse: null, resolution: 'AT_RISK' });
  });

  // ADR-0130 §5: a PENDING escalation may have a holder (assigned, not taken): the facts say so with the same assignee name and its PENDING state.
  it('answers the assignee of an escalation that is PENDING and assigned, with its state', async () => {
    escalationsResult = Ok([{ ...escalationRow, state: 'PENDING' }]);

    const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

    expect(view.escalations).toEqual([expect.objectContaining({ escalationId: ESCALATION, state: 'PENDING', assigneeName: 'Tomás' })]);
  });

  it('answers no SLA for a ticket without clocks, and no escalation when there is none', async () => {
    const withoutSla: AgentTicketView = { ...agentView };
    delete (withoutSla as { sla?: unknown }).sla;
    ticketResult = Ok(withoutSla);
    escalationsResult = Ok([]);

    const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

    expect(view.sla).toBeNull();
    expect(view.escalations).toEqual([]);
  });

  it('answers at most 10 escalations', async () => {
    escalationsResult = Ok(Array.from({ length: 12 }, (_, n) => ({ ...escalationRow, id: `e${n}` })));

    expect(expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' })).escalations).toHaveLength(10);
  });

  it('answers "not found" for a number nobody has, without asking the ticket', async () => {
    expectErr(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-8' }), TicketNotFoundError);
    expect(asked).toEqual([]);
  });

  it('answers the same "not found" when the policy refuses the agent the ticket (golden rule: no oracle)', async () => {
    ticketResult = Err(new TicketNotFoundError());

    const refused = await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' });
    const missing = await query.execute({ actor: agent, client: CLIENT, number: 'BIL-8' });

    expect(expectErr(refused, TicketNotFoundError).message).toBe(expectErr(missing, TicketNotFoundError).message);
  });

  it('answers "not found" to anyone but an agent, before reading anything', async () => {
    expectErr(await query.execute({ actor: customer, client: CLIENT, number: 'BIL-7' }), TicketNotFoundError);
    expect(asked).toEqual([]);
  });

  it('answers the ticket without escalations when they cannot be read', async () => {
    escalationsResult = Err(new EscalatedTicketNotFoundError());

    expect(expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' })).escalations).toEqual([]);
  });

  /** ADR-0104 §3: the related tickets always come, as facts, only the ones the agent may read with the same policy as `get_ticket` itself. */
  describe('the related tickets (ADR-0104 §3, ADR-0076)', () => {
    const relatedId = (n: number): string => `00000000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
    const aRelatedRow = (n: number): RelatedTicketRow => ({
      id: relatedId(n),
      number: `BIL-${100 + n}`,
      subject: `${CANARY} related subject`,
      statusId: '00000000-0000-7000-8000-0000000000s2',
      statusCategory: 'OPEN',
      assigneeId: TAKER,
      discard: null,
      relatedAt: at,
    });
    const readableRelated = (n: number, statusCategory: AgentTicketView['statusCategory'] = 'OPEN'): void => {
      readable.set(relatedId(n), Ok({ ...agentView, id: relatedId(n), number: `BIL-${100 + n}`, statusCategory }));
      facts.put({ ticketId: relatedId(n), number: `BIL-${100 + n}`, productName: 'Billing', subject: `${CANARY} subject`, contactName: `${CANARY} contact`, companyName: null, statusName: `Status ${n}`, topicName: null, assigneeName: `${CANARY} assignee` });
    };

    it('answers each one as facts only: number, status and its category, and product, in the order of the relations', async () => {
      relatedResult = Ok([aRelatedRow(2), aRelatedRow(1)]);
      readableRelated(1, 'SOLVED');
      readableRelated(2);

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(view.related).toEqual([
        { ticketId: relatedId(2), productId: PRODUCT, number: 'BIL-102', productName: 'Billing', statusName: 'Status 2', statusCategory: 'OPEN' },
        { ticketId: relatedId(1), productId: PRODUCT, number: 'BIL-101', productName: 'Billing', statusName: 'Status 1', statusCategory: 'SOLVED' },
      ]);
      expect(view.moreRelated).toBe(false);
      expect(asked).toContainEqual({ actor: agent, ticketId: relatedId(1) });
      expect(JSON.stringify(view)).not.toContain(CANARY);
    });

    it('leaves out, silently, one the policy refuses the agent, and does not count it', async () => {
      relatedResult = Ok([aRelatedRow(1), aRelatedRow(2), aRelatedRow(3)]);
      readableRelated(1);
      readableRelated(3);

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(view.related.map((row) => row.number)).toEqual(['BIL-101', 'BIL-103']);
      expect(view.moreRelated).toBe(false);
    });

    const relatedReads = (): number => asked.filter((q) => q.ticketId !== TICKET).length;

    it('answers at most 10, skipping the unreadable ones, and says there may be more without counting them', async () => {
      relatedResult = Ok(Array.from({ length: 14 }, (_, n) => aRelatedRow(n)));
      for (let n = 0; n < 14; n += 1) if (n !== 4 && n !== 12) readableRelated(n);

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(view.related).toHaveLength(10);
      expect(view.related.map((row) => row.number)).not.toContain('BIL-104');
      expect(view.moreRelated).toBe(true);
    });

    it('stops reading as soon as it has 10 readable ones, in the order of the relations', async () => {
      relatedResult = Ok(Array.from({ length: 25 }, (_, n) => aRelatedRow(n)));
      for (let n = 0; n < 25; n += 1) readableRelated(n);

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(view.related.map((row) => row.number)).toEqual(Array.from({ length: 10 }, (_, n) => `BIL-${100 + n}`));
      expect(relatedReads()).toBe(10);
      expect(view.moreRelated).toBe(true);
    });

    it('says there are no more when exactly the last relation fills the list', async () => {
      relatedResult = Ok(Array.from({ length: 11 }, (_, n) => aRelatedRow(n)));
      for (let n = 1; n < 11; n += 1) readableRelated(n);

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(view.related).toHaveLength(10);
      expect(view.moreRelated).toBe(false);
    });

    it('reads at most RELATED_READ_CAP related tickets per call, and says there may be more when relations are left unread', async () => {
      relatedResult = Ok(Array.from({ length: RELATED_READ_CAP + 10 }, (_, n) => aRelatedRow(n)));
      readableRelated(RELATED_READ_CAP + 1);

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(relatedReads()).toBe(RELATED_READ_CAP);
      expect(view.related).toEqual([]);
      expect(view.moreRelated).toBe(true);
    });

    it('says there are no more when the cap is reached with no relation left', async () => {
      relatedResult = Ok(Array.from({ length: RELATED_READ_CAP }, (_, n) => aRelatedRow(n)));

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(relatedReads()).toBe(RELATED_READ_CAP);
      expect(view).toMatchObject({ related: [], moreRelated: false });
    });

    it('answers the ticket with none when the agent may not list its related tickets (outside its owner help desk)', async () => {
      relatedResult = Err(new TicketRelationNotAllowedError());

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }));

      expect(view.related).toEqual([]);
      expect(view.moreRelated).toBe(false);
    });
  });

  /** ADR-0104 §2, §5: the ticket data, only with its two keys and, through OAuth, `mcp:ticket-data`; without them the answer is the facts, without saying why. */
  describe('the ticket data', () => {
    const someData = (change: Partial<TicketData> = {}): TicketData => ({
      productId: PRODUCT,
      tags: ['Churn risk'],
      companyTags: ['Enterprise'],
      fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', text: 'Pro' }],
      ...change,
    });

    it('answers the tags of the ticket and of its company and the shared field values when both keys and the scope pass', async () => {
      kinds = ['ticketData'];
      data.set(TICKET, someData());

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes: ['mcp:tickets', 'mcp:ticket-data'], number: 'BIL-7' }));

      expect(kindsAsked).toEqual([{ client: CLIENT, productId: PRODUCT }]);
      expect(view.ticketData).toEqual({
        tags: ['Churn risk'],
        moreTags: 0,
        companyTags: ['Enterprise'],
        moreCompanyTags: 0,
        fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', value: 'Pro', truncated: false }],
        moreFields: 0,
      });
    });

    it('answers them through Slackbot, which has no scopes, with the two keys alone', async () => {
      kinds = ['ticketData'];
      data.set(TICKET, someData());

      expect(expectOk(await query.execute({ actor: agent, client: 'slackbot', number: 'BIL-7' })).ticketData).toBeDefined();
    });

    it.each([
      ['the client or the product does not have the kind on', ['conversation', 'internalNotes', 'escalationDialogue'] as McpContentKind[], ['mcp:tickets', 'mcp:ticket-data']],
      ['the token lacks mcp:ticket-data', ['ticketData'] as McpContentKind[], ['mcp:tickets', 'mcp:conversation']],
    ])('leaves the ticket data out, and the rest of the answer as it was, when %s', async (_, on, scopes) => {
      kinds = on;
      data.set(TICKET, someData());

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes, number: 'BIL-7' }));

      expect(view).not.toHaveProperty('ticketData');
      expect(view.number).toBe('BIL-7');
      expect(dataAsked).toEqual([]);
    });

    // ADR-0143 §10 / ADR-0104: a FILE field says how many files it holds with the ticket data key; its names, type and size only with the public messages key too.
    describe('a FILE field (ADR-0143 §10)', () => {
      const file = (index: number, name = `plano-${index}.png`): { name: string; contentType: string; size: number } => ({ name, contentType: 'image/png', size: 1000 + index });
      const withFiles = (files: readonly { name: string; contentType: string; size: number }[]): TicketData =>
        someData({ fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', text: 'Pro' }, { key: 'drawings', label: 'Drawings', type: 'FILE', text: files.length === 1 ? '1 attachment' : `${files.length} attachments`, files }] });
      const BOTH = ['mcp:tickets', 'mcp:ticket-data', 'mcp:conversation'];

      it('answers the count alone, never a name, with only the ticket data key and when the token lacks mcp:conversation', async () => {
        data.set(TICKET, withFiles([file(1, 'CANARY-plano.png')]));

        kinds = ['ticketData'];
        const only = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes: BOTH, number: 'BIL-7' }));
        kinds = ['ticketData', 'conversation'];
        const noScope = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes: ['mcp:tickets', 'mcp:ticket-data'], number: 'BIL-7' }));

        for (const view of [only, noScope]) {
          expect(view.ticketData?.fields[1]).toEqual({ key: 'drawings', label: 'Drawings', type: 'FILE', value: '1 attachment', truncated: false });
          expect(JSON.stringify(view)).not.toContain('CANARY');
        }
        expect(dataOptions).toEqual([{ fileNames: false }, { fileNames: false }]);
      });

      it('answers the names, type and size too when the public messages key and scope also pass', async () => {
        kinds = ['ticketData', 'conversation'];
        data.set(TICKET, withFiles([file(1), file(2)]));

        const view = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes: BOTH, number: 'BIL-7' }));

        expect(dataOptions).toEqual([{ fileNames: true }]);
        expect(view.ticketData?.fields).toEqual([
          { key: 'plan', label: 'Plan', type: 'SELECT', value: 'Pro', truncated: false },
          { key: 'drawings', label: 'Drawings', type: 'FILE', value: '2 attachments', truncated: false, files: [file(1), file(2)], moreFiles: 0 },
        ]);
      });

      it('answers through Slackbot, which has no scopes, with the two keys alone', async () => {
        kinds = ['ticketData', 'conversation'];
        data.set(TICKET, withFiles([file(1)]));

        const view = expectOk(await query.execute({ actor: agent, client: 'slackbot', number: 'BIL-7' }));

        expect(view.ticketData?.fields[1]).toMatchObject({ files: [file(1)], moreFiles: 0 });
      });

      it('bounds the names like a message\'s attachments: 5 at most, each cut at 100 characters with an ellipsis, and how many more there are', async () => {
        kinds = ['ticketData', 'conversation'];
        data.set(TICKET, withFiles([file(1, '😀'.repeat(150)), ...[2, 3, 4, 5, 6, 7].map((index) => file(index))]));

        const field = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes: BOTH, number: 'BIL-7' })).ticketData?.fields[1];

        expect(field?.files).toHaveLength(5);
        expect(field?.files?.[0]?.name).toBe(`${'😀'.repeat(99)}…`);
        expect(field?.moreFiles).toBe(2);
      });
    });

    it('checks the keys only after the agent may read the ticket (the fixed order)', async () => {
      kinds = ['ticketData'];
      ticketResult = Err(new TicketNotFoundError());

      expectErr(await query.execute({ actor: agent, client: CLIENT, scopes: ['mcp:tickets', 'mcp:ticket-data'], number: 'BIL-7' }), TicketNotFoundError);
      expect(kindsAsked).toEqual([]);
      expect(dataAsked).toEqual([]);
    });

    it('answers at most 20 tags of each kind cut at 60 characters, and how many more there are', async () => {
      kinds = ['ticketData'];
      const long = '😀'.repeat(61);
      data.set(TICKET, someData({ tags: [long, ...Array.from({ length: 21 }, (_, n) => `t${n}`)], companyTags: Array.from({ length: 25 }, (_, n) => `c${n}`) }));

      const ticketData = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' })).ticketData;

      expect(ticketData?.tags).toHaveLength(20);
      expect(ticketData?.tags[0]).toBe('😀'.repeat(60));
      expect(ticketData?.moreTags).toBe(2);
      expect(ticketData?.companyTags).toHaveLength(20);
      expect(ticketData?.moreCompanyTags).toBe(5);
    });

    it('answers at most 20 field values, labels cut at 60 and values at 500 characters with the continuation mark', async () => {
      kinds = ['ticketData'];
      const fields = Array.from({ length: 22 }, (_, n) => ({ key: `f${n}`, label: n === 0 ? '😀'.repeat(70) : `F${n}`, type: 'TEXT' as const, text: n === 0 ? '😀'.repeat(501) : `v${n}` }));
      data.set(TICKET, someData({ fields }));

      const ticketData = expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' })).ticketData;

      expect(ticketData?.fields).toHaveLength(20);
      expect(ticketData?.moreFields).toBe(2);
      expect(ticketData?.fields[0]).toEqual({ key: 'f0', label: '😀'.repeat(60), type: 'TEXT', value: `${'😀'.repeat(500)} (continues in Tasuke Desk)`, truncated: true });
      expect(ticketData?.fields[1]).toEqual({ key: 'f1', label: 'F1', type: 'TEXT', value: 'v1', truncated: false });
    });

    it('leaves the ticket data out when the ticket has none to read (gone meanwhile)', async () => {
      kinds = ['ticketData'];

      expect(expectOk(await query.execute({ actor: agent, client: CLIENT, number: 'BIL-7' }))).not.toHaveProperty('ticketData');
    });

    it.each(['access', 'data'] as const)('answers the facts without the ticket data when reading the %s fails, logging the failure by its class only', async (failing) => {
      kinds = ['ticketData'];
      data.set(TICKET, someData());
      dataFails = failing;

      const view = expectOk(await query.execute({ actor: agent, client: CLIENT, scopes: ['mcp:tickets', 'mcp:ticket-data'], number: 'BIL-7' }));

      expect(view).not.toHaveProperty('ticketData');
      expect(view.number).toBe('BIL-7');
      expect(logger.warnings).toEqual([{ event: 'mcp_ticket_data_unavailable', fields: { errorName: 'Error' } }]);
      expect(JSON.stringify(logger)).not.toContain(CANARY);
    });
  });
});
