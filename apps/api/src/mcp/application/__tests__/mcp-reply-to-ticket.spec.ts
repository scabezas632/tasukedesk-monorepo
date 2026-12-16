import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { GetTicketQuery, TicketView } from '../../../ticketing/application/get-ticket.js';
import type { ReplyToCustomerCommand, ReplyToCustomerError } from '../../../ticketing/application/reply-to-customer.js';
import { InvalidMessageMarkdownError, MailboxReadOnlyError, ReplyNotAllowedError, TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpReplyToTicket } from '../mcp-reply-to-ticket.js';
import type { McpReplyAgent } from '../ports/mcp-reply-rate-limit.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const ATTACHMENT = '00000000-0000-7000-8000-0000000000f1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER, role: 'AGENT' }], teamIds: [] };
const agentId = (): string => (agent.type === 'AGENT' ? agent.agentId : '');
const sendAt = new Date('2026-12-15T12:01:00.000Z');
const SCOPES = ['mcp:tickets', 'mcp:reply'];

interface Switches {
  client: boolean;
  product: boolean;
  visible: boolean;
  found: Option<string>;
  decision: { allowed: boolean; retryAfterSeconds: number };
  replied: Result<{ messageId: string; sendAt: Date }, ReplyToCustomerError>;
  fault?: Error;
  refundFault?: Error;
}

function world(overrides: Partial<Switches> = {}) {
  const state: Switches = { client: true, product: true, visible: true, found: Some(TICKET), decision: { allowed: true, retryAfterSeconds: 0 }, replied: Ok({ messageId: MESSAGE, sendAt }), ...overrides };
  const logger = new FakeAppLogger();
  const calls = { clientKeys: [] as McpClientId[], productKeys: [] as string[], lookups: 0, reads: [] as GetTicketQuery[], consumed: [] as McpReplyAgent[], refunded: [] as McpReplyAgent[], replies: [] as ReplyToCustomerCommand[] };
  const read = new McpReplyToTicket({
    facts: { idOfNumber: () => { calls.lookups += 1; return Promise.resolve(state.found); } },
    tickets: {
      execute: (query) => {
        calls.reads.push(query);
        return Promise.resolve(state.visible ? Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT } as unknown as TicketView) : Err(new TicketNotFoundError()));
      },
    },
    clients: { replyAllowed: (client) => { calls.clientKeys.push(client); return Promise.resolve(state.client); } },
    products: {
      replyAllowed: (productId) => { calls.productKeys.push(productId); return Promise.resolve(state.product); },
      productsAllowingReply: (ids) => Promise.resolve(state.product ? ids.slice(0, 1) : []),
    },
    limit: {
      consume: (who) => { calls.consumed.push(who); return Promise.resolve(state.decision); },
      refund: (who) => { calls.refunded.push(who); return state.refundFault === undefined ? Promise.resolve() : Promise.reject(state.refundFault); },
    },
    reply: { execute: (command) => { calls.replies.push(command); return state.fault === undefined ? Promise.resolve(state.replied) : Promise.reject(state.fault); } },
    logger,
  });
  return { read, calls, state, logger };
}

const refusalOf = (result: Result<unknown, unknown>): unknown => {
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
};

const ask = (read: McpReplyToTicket, extra: { scopes?: readonly string[] | undefined; client?: McpClientId; actor?: ActorRef; body?: string } = {}) =>
  read.execute({ actor: extra.actor ?? agent, client: extra.client ?? 'claude', scopes: 'scopes' in extra ? extra.scopes : SCOPES, number: 'BIL-7', body: extra.body ?? 'Hello' });

/** ADR-0153 §1-§7: the keys, in order, then the limit, then `ReplyToCustomer` as the agent. */
describe('McpReplyToTicket (ADR-0153)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('writes the reply through ReplyToCustomer as the agent, as Markdown, with the minimum undo window and the client, and answers the facts', async () => {
    const view = expectOk(await ask(w.read));

    expect(view).toEqual({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', messageId: MESSAGE, sendAt });
    expect(w.calls.replies).toEqual([{ actor: agent, ticketId: TICKET, body: 'Hello', bodyFormat: 'MARKDOWN', minimumUndoWindowSeconds: 60, viaMcpClient: 'claude' }]);
    expect(w.calls.consumed).toEqual([{ tenantId: TEST_TENANT_ID, agentId: agent.type === 'AGENT' ? agent.agentId : '' }]);
    expect(w.calls.refunded).toEqual([]);
    expect(w.calls.clientKeys).toEqual(['claude']);
    expect(w.calls.productKeys).toEqual([PRODUCT]);
  });

  it('refuses the Slack gate (no scopes) before anything else is asked', async () => {
    expect(refusalOf(await ask(w.read, { scopes: undefined, client: 'slackbot' }))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ clientKeys: [], lookups: 0, consumed: [], replies: [] });
  });

  it('refuses a token without mcp:reply', async () => {
    expect(refusalOf(await ask(w.read, { scopes: ['mcp:tickets'] }))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ lookups: 0, consumed: [], replies: [] });
  });

  it('refuses when the client key is off, without looking up the ticket', async () => {
    w = world({ client: false });
    expect(refusalOf(await ask(w.read))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ lookups: 0, reads: [], consumed: [], replies: [] });
  });

  it('answers a ticket the agent cannot see exactly as a number nobody has', async () => {
    const unseen = world({ visible: false });
    const unknown = world({ found: None });

    expect(refusalOf(await ask(unseen.read))).toEqual({ kind: 'not_found' });
    expect(refusalOf(await ask(unknown.read))).toEqual({ kind: 'not_found' });
    expect(unseen.calls.consumed).toEqual([]);
    expect(unseen.calls.productKeys).toEqual([]); // the product key is read only for a ticket the agent sees
  });

  it('refuses when the product key is off, before spending the limit', async () => {
    w = world({ product: false });
    expect(refusalOf(await ask(w.read))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ consumed: [], replies: [] });
  });

  it.each([
    ['an attachment', `See ![chart](attachment:${ATTACHMENT})`],
    ['a file link', `[report](attachment:${ATTACHMENT})`],
    ['an image from an address', '![chart](https://example.com/chart.png)'],
  ])('refuses a text with %s as invalid before anything else', async (_name, body) => {
    expect(refusalOf(await ask(w.read, { body, scopes: undefined }))).toEqual({ kind: 'invalid' });
    expect(w.calls).toMatchObject({ clientKeys: [], lookups: 0, consumed: [], replies: [] });
  });

  it('refuses over the hourly limit with when to retry, and writes nothing', async () => {
    w = world({ decision: { allowed: false, retryAfterSeconds: 125 } });
    expect(refusalOf(await ask(w.read))).toEqual({ kind: 'rate_limited', retryAfterSeconds: 125 });
    expect(w.calls.replies).toEqual([]);
    expect(w.calls.refunded).toEqual([]); // nothing was spent
  });

  it.each([
    ['not allowed to reply', new ReplyNotAllowedError(), { kind: 'unavailable' }],
    ['a read-only mailbox', new MailboxReadOnlyError(), { kind: 'unavailable' }],
    ['a ticket that vanished', new TicketNotFoundError(), { kind: 'not_found' }],
    ['a text the domain refuses', new InvalidMessageMarkdownError('UNSUPPORTED_SYNTAX' as never), { kind: 'invalid' }],
  ])('gives the unit back when ReplyToCustomer refuses (%s)', async (_name, error, refusal) => {
    w = world({ replied: Err(error as ReplyToCustomerError) });
    expect(refusalOf(await ask(w.read))).toEqual(refusal);
    expect(w.calls.consumed).toHaveLength(1);
    expect(w.calls.refunded).toEqual(w.calls.consumed);
  });

  it('gives the unit back and rethrows when the use case faults', async () => {
    w = world({ fault: new Error('boom') });
    await expect(ask(w.read)).rejects.toThrow('boom');
    expect(w.calls.refunded).toEqual(w.calls.consumed);
  });

  it('still answers the typed refusal when the refund fails, and logs the failure by ids and error name', async () => {
    w = world({ replied: Err(new ReplyNotAllowedError()), refundFault: new TypeError('db down for jane@example.com') });
    expect(refusalOf(await ask(w.read, { body: 'Secret body text' }))).toEqual({ kind: 'unavailable' });
    expect(w.logger.errors).toEqual([{ event: 'mcp_reply_refund_failed', fields: { tenantId: TEST_TENANT_ID, agentId: agentId(), ticketId: TICKET, client: 'claude', errorName: 'TypeError' } }]);
    expect(JSON.stringify(w.logger.errors)).not.toContain('jane@example.com');
  });

  it('rethrows the original fault when the refund fails too, and logs the refund failure', async () => {
    w = world({ fault: new Error('boom'), refundFault: new RangeError('refund down') });
    await expect(ask(w.read)).rejects.toThrow('boom');
    expect(w.logger.errors).toMatchObject([{ event: 'mcp_reply_refund_failed', fields: { ticketId: TICKET, errorName: 'RangeError' } }]);
  });

  it('logs the closed code of a refusal collapsed into unavailable, never the body, the customer or the text', async () => {
    w = world({ replied: Err(new MailboxReadOnlyError()) });
    expect(refusalOf(await ask(w.read, { body: 'Canary body for jane@example.com' }))).toEqual({ kind: 'unavailable' });
    expect(w.logger.warnings).toEqual([{ event: 'mcp_reply_refused', fields: { tenantId: TEST_TENANT_ID, agentId: agentId(), ticketId: TICKET, client: 'claude', code: new MailboxReadOnlyError().code } }]);
    expect(JSON.stringify([w.logger.warnings, w.logger.errors, w.logger.infos])).not.toMatch(/Canary|jane@example\.com/u);
  });

  it('does not log the refusals that already have a typed answer', async () => {
    w = world({ replied: Err(new TicketNotFoundError()) });
    await ask(w.read);
    expect(w.logger.warnings).toEqual([]);
  });

  it.each([
    ['a contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c1', productId: PRODUCT } as unknown as ActorRef],
    ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000k1', scopes: ['tickets:read'] } satisfies ActorRef],
  ])('refuses %s with no lookup and no unit spent, and does not list the tool', async (_name, actor) => {
    expect(refusalOf(await ask(w.read, { actor }))).toEqual({ kind: 'unavailable' });
    expect(w.calls).toMatchObject({ clientKeys: [], lookups: 0, reads: [], consumed: [], replies: [] });
    expect(await w.read.listedFor({ actor, client: 'claude', scopes: SCOPES })).toBe(false);
    expect(w.calls.clientKeys).toEqual([]);
  });

  describe('listing', () => {
    it('lists to an OAuth agent whose client key is on and who has a product with the action on, whatever the token scopes', async () => {
      expect(await w.read.listedFor({ actor: agent, client: 'claude', scopes: ['mcp:tickets'] })).toBe(true);
    });

    it.each([
      ['the Slack gate', { client: true, product: true }, { scopes: undefined, client: 'slackbot' as McpClientId }],
      ['a client key that is off', { client: false, product: true }, { scopes: SCOPES, client: 'claude' as McpClientId }],
      ['no product of the agent with the action on', { client: true, product: false }, { scopes: SCOPES, client: 'claude' as McpClientId }],
    ])('does not list for %s', async (_name, switches, extra) => {
      const hidden = world(switches);
      expect(await hidden.read.listedFor({ actor: agent, client: extra.client, scopes: extra.scopes })).toBe(false);
    });
  });
});
