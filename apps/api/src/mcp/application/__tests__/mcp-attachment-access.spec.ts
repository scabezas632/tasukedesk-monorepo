import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { AgentTicketView, GetTicketQuery, TicketRead } from '../../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { MCP_ATTACHMENTS_SCOPE, MCP_CONVERSATION_SCOPE, MCP_INTERNAL_NOTES_SCOPE } from '../../domain/mcp-oauth-clients.js';
import { McpAttachmentAccess } from '../mcp-attachment-access.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PUBLIC_FILE = '00000000-0000-7000-8000-0000000000f1';
const NOTE_FILE = '00000000-0000-7000-8000-0000000000f2';
const PENDING_REPLY_FILE = '00000000-0000-7000-8000-0000000000f3';
const FIELD_FILE = '00000000-0000-7000-8000-0000000000f4';
const SENT_REPLY_FILE = '00000000-0000-7000-8000-0000000000f5';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };

const file = (id: string, filename: string | null = 'error.log') => ({ id, filename, expiredAt: null, contentType: 'text/plain', size: 10, scanStatus: 'CLEAN' }) as never;
const message = (id: string, visibility: 'PUBLIC' | 'INTERNAL', attachments: unknown[], reply: unknown = null) => ({ id, visibility, attachments, reply }) as never;

const view = {
  viewer: 'AGENT',
  id: TICKET,
  number: 'BIL-7',
  productId: PRODUCT,
  messages: [
    message('m1', 'PUBLIC', [file(PUBLIC_FILE)]),
    message('m2', 'INTERNAL', [file(NOTE_FILE)]),
    message('m3', 'PUBLIC', [file(PENDING_REPLY_FILE)], { status: 'SCHEDULED' }),
    message('m4', 'PUBLIC', [file(SENT_REPLY_FILE)], { status: 'SENT' }),
  ],
  fieldAttachments: [file(FIELD_FILE)],
} as unknown as AgentTicketView;

class FakeTickets {
  readonly asked: GetTicketQuery[] = [];
  constructor(private readonly result: Result<TicketRead, TicketNotFoundError> = Ok({ view, thread: [] })) {}
  readWithThread(query: GetTicketQuery): Promise<Result<TicketRead, TicketNotFoundError>> {
    this.asked.push(query);
    return Promise.resolve(this.result);
  }
}

const access = (kinds: readonly McpContentKind[], asked: (string | null)[] = []) => ({
  kindsFor: (_client: McpClientId, productId: string | null) => {
    asked.push(productId);
    return Promise.resolve(productId === PRODUCT ? kinds : []);
  },
});

const ALL: readonly McpContentKind[] = ['attachments', 'conversation', 'internalNotes'];
const SCOPES = [MCP_ATTACHMENTS_SCOPE, MCP_CONVERSATION_SCOPE, MCP_INTERNAL_NOTES_SCOPE];
const ask = (
  kinds: readonly McpContentKind[],
  attachmentId: string,
  extra: { scopes?: readonly string[]; tickets?: FakeTickets; client?: McpClientId; actor?: ActorRef; ticketId?: string; keysAsked?: (string | null)[] } = {},
) =>
  new McpAttachmentAccess({ tickets: extra.tickets ?? new FakeTickets(), access: access(kinds, extra.keysAsked) }).check({
    actor: extra.actor ?? agent,
    client: extra.client ?? 'claude',
    scopes: extra.scopes,
    ticketId: extra.ticketId ?? TICKET,
    attachmentId,
  });

/**
 * ADR-0157 §2: one check for `get_attachment` and for the re-check of a download link. An attachment leaves only when the agent reads the ticket, the file is in a
 * message the client may already read as text, and the two keys of `attachments` and of that message's kind are on (plus the scopes of the token, when there is one).
 */
describe('McpAttachmentAccess', () => {
  it('allows the file of a public message with the conversation and attachments keys, and tells its product and visibility', async () => {
    const granted = await ask(ALL, PUBLIC_FILE, { scopes: SCOPES });
    expect(granted).toMatchObject({ productId: PRODUCT, visibility: 'PUBLIC', file: { id: PUBLIC_FILE } });
  });

  it('allows the file of an internal note with the internal notes and attachments keys', async () => {
    expect(await ask(ALL, NOTE_FILE, { scopes: SCOPES })).toMatchObject({ visibility: 'INTERNAL' });
  });

  it.each([
    ['attachments', ['conversation', 'internalNotes']],
    ['conversation (public message)', ['attachments', 'internalNotes']],
  ] as const)('refuses a public file without the %s key', async (_name, kinds) => {
    expect(await ask(kinds, PUBLIC_FILE, { scopes: SCOPES })).toBeUndefined();
  });

  it('refuses a note file without the internal notes key, and one kind never opens the other', async () => {
    expect(await ask(['attachments', 'conversation'], NOTE_FILE, { scopes: SCOPES })).toBeUndefined();
    expect(await ask(['attachments', 'internalNotes'], PUBLIC_FILE, { scopes: SCOPES })).toBeUndefined();
    expect(await ask(['attachments', 'internalNotes'], NOTE_FILE, { scopes: SCOPES })).toMatchObject({ visibility: 'INTERNAL' });
  });

  it('refuses when the kinds are off for the ticket product (client permission or product switch: kindsFor answers none)', async () => {
    expect(await ask([], PUBLIC_FILE, { scopes: SCOPES })).toBeUndefined();
  });

  it('through OAuth also needs mcp:attachments and the scope of the message kind in the token', async () => {
    expect(await ask(ALL, PUBLIC_FILE, { scopes: [MCP_CONVERSATION_SCOPE] })).toBeUndefined();
    expect(await ask(ALL, PUBLIC_FILE, { scopes: [MCP_ATTACHMENTS_SCOPE, MCP_INTERNAL_NOTES_SCOPE] })).toBeUndefined();
    expect(await ask(ALL, NOTE_FILE, { scopes: [MCP_ATTACHMENTS_SCOPE, MCP_CONVERSATION_SCOPE] })).toBeUndefined();
    expect(await ask(ALL, PUBLIC_FILE, { scopes: [MCP_ATTACHMENTS_SCOPE, MCP_CONVERSATION_SCOPE] })).toBeDefined();
  });

  it('without a token (the re-check of a download link) the keys alone decide', async () => {
    expect(await ask(ALL, PUBLIC_FILE)).toBeDefined();
    expect(await ask(['attachments'], PUBLIC_FILE)).toBeUndefined();
  });

  it('refuses a file that is in no message of the ticket: another ticket, a file field, an unknown id', async () => {
    expect(await ask(ALL, FIELD_FILE, { scopes: SCOPES })).toBeUndefined();
    expect(await ask(ALL, '00000000-0000-7000-8000-0000000000ff', { scopes: SCOPES })).toBeUndefined();
  });

  it('refuses the file of a public reply that is not delivered yet, like the conversation does not show its text', async () => {
    expect(await ask(ALL, PENDING_REPLY_FILE, { scopes: SCOPES })).toBeUndefined();
  });

  it('allows the file of a public reply once it was delivered', async () => {
    expect(await ask(ALL, SENT_REPLY_FILE, { scopes: SCOPES })).toMatchObject({ visibility: 'PUBLIC', file: { id: SENT_REPLY_FILE } });
  });

  it('refuses when the agent cannot read the ticket, without asking the keys', async () => {
    const tickets = new FakeTickets(Err(new TicketNotFoundError()));
    const keysAsked: (string | null)[] = [];
    expect(await ask(ALL, PUBLIC_FILE, { scopes: SCOPES, tickets, keysAsked })).toBeUndefined();
    expect(tickets.asked).toEqual([{ actor: agent, ticketId: TICKET }]);
    expect(keysAsked).toEqual([]);
  });

  it('refuses Slackbot and any actor that is not an agent', async () => {
    expect(await ask(ALL, PUBLIC_FILE, { client: 'slackbot' })).toBeUndefined();
    expect(await ask(ALL, PUBLIC_FILE, { actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID } as unknown as ActorRef })).toBeUndefined();
  });

  it('refuses a ticket view that is not the agent one', async () => {
    const tickets = new FakeTickets(Ok({ view: { ...view, viewer: 'CONTACT' } as unknown as TicketRead['view'], thread: [] }));
    expect(await ask(ALL, PUBLIC_FILE, { tickets })).toBeUndefined();
  });
});
