import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import { None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { GetTicketConversationQuery, TicketConversationView } from '../../../ticketing/application/get-ticket-conversation.js';
import type { MessageVisibility } from '../../../ticketing/domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpTicketConversation } from '../mcp-ticket-conversation.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER, role: 'AGENT' }], teamIds: [] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, apiKeyId: 'k', productId: PRODUCT, scopes: [] } as unknown as ActorRef;

const conversationOf: TicketConversationView = { ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', messages: [], earlierMessages: 0 };

/** The ticketing use case, as far as this class sees it: it asks the visibilities once the actor may read the ticket, and answers what it was told. */
class FakeConversation {
  readonly visibilities: (readonly MessageVisibility[])[] = [];
  readonly asked: GetTicketConversationQuery[] = [];
  readonly files: boolean[] = [];
  async execute(query: GetTicketConversationQuery): Promise<Result<TicketConversationView, TicketNotFoundError>> {
    this.asked.push(query);
    this.files.push(query.filesFor === undefined ? false : await query.filesFor(PRODUCT));
    this.visibilities.push(await query.visibilitiesFor(PRODUCT));
    return Ok(conversationOf);
  }
}

class FakeAccess {
  readonly asked: { client: McpClientId; productIds: readonly string[] }[] = [];
  constructor(private readonly kinds: readonly McpContentKind[]) {}
  kindsFor(): Promise<readonly McpContentKind[]> {
    return Promise.resolve(this.kinds);
  }
  kindsInAnyOf(client: McpClientId, productIds: readonly string[]): Promise<readonly McpContentKind[]> {
    this.asked.push({ client, productIds });
    return Promise.resolve(this.kinds);
  }
}

const facts = (found: Option<string>) => ({ idOfNumber: () => Promise.resolve(found) });

function world(kinds: readonly McpContentKind[], found: Option<string> = Some(TICKET)) {
  const conversation = new FakeConversation();
  const access = new FakeAccess(kinds);
  return { conversation, access, read: new McpTicketConversation({ facts: facts(found), conversation, access }) };
}

/**
 * ADR-0104 §5: the MCP side of `get_ticket_conversation`. The ticketing use case decides whether the agent may read the ticket (step 1); this class answers,
 * for its product, which visibilities pass the client's permission and the product's switch (steps 2 and 3), narrowed by the scopes of an OAuth token.
 */
describe('McpTicketConversation', () => {
  it('hands over the public messages with the conversation, the notes with the internal notes, each kind independent of the other', async () => {
    for (const [kinds, expected] of [
      [['conversation', 'internalNotes'], ['PUBLIC', 'INTERNAL']],
      [['conversation'], ['PUBLIC']],
      [['internalNotes', 'ticketData'], ['INTERNAL']],
      [['escalationDialogue', 'ticketData'], []],
      // ADR-0157 §1: attachments is a kind of its own; it never opens the public messages or the notes, whose attachments it only adds to later.
      [['attachments'], []],
      [['conversation', 'attachments'], ['PUBLIC']],
    ] as const) {
      const { conversation, read } = world(kinds);
      await read.execute({ actor: agent, client: 'slackbot', scopes: undefined, number: 'BIL-7' });
      expect(conversation.visibilities).toEqual([expected]);
    }
  });

  it('narrows to the content scopes of an OAuth token: with one of the two, only that kind', async () => {
    for (const [scopes, expected] of [
      [['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes'], ['PUBLIC', 'INTERNAL']],
      [['mcp:tickets', 'mcp:conversation'], ['PUBLIC']],
      [['mcp:tickets', 'mcp:internal-notes'], ['INTERNAL']],
      [['mcp:tickets'], []],
    ] as const) {
      const { conversation, read } = world(['conversation', 'internalNotes']);
      await read.execute({ actor: agent, client: 'claude', scopes, number: 'BIL-7' });
      expect(conversation.visibilities).toEqual([expected]);
    }
  });

  it('lists the files of the messages (ADR-0157 §3) only with the attachments kind and, through OAuth, the mcp:attachments scope: the kind alone, the scope alone or Slackbot never', async () => {
    for (const [client, kinds, scopes, expected] of [
      ['claude', ['conversation', 'attachments'], ['mcp:tickets', 'mcp:conversation', 'mcp:attachments'], true],
      ['claude', ['conversation', 'attachments'], ['mcp:tickets', 'mcp:conversation'], false],
      ['claude', ['conversation'], ['mcp:tickets', 'mcp:conversation', 'mcp:attachments'], false],
      ['slackbot', ['conversation', 'attachments'], undefined, false],
    ] as const) {
      const { conversation, read } = world(kinds);
      await read.execute({ actor: agent, client, scopes, number: 'BIL-7' });
      expect(conversation.files).toEqual([expected]);
    }
  });

  it('reads the ticket by its exact number as the agent who asks', async () => {
    const { conversation, read } = world(['conversation']);

    expect(expectOk(await read.execute({ actor: agent, client: 'claude', scopes: ['mcp:conversation'], number: 'BIL-7' }))).toEqual(conversationOf);
    expect(conversation.asked.map(({ actor, ticketId }) => ({ actor, ticketId }))).toEqual([{ actor: agent, ticketId: TICKET }]);
  });

  it('answers not found for a number nobody has, and to anyone but an agent, without reading anything', async () => {
    const missing = world(['conversation'], None);
    expectErr(await missing.read.execute({ actor: agent, client: 'claude', scopes: undefined, number: 'BIL-404' }), TicketNotFoundError);
    const other = world(['conversation']);
    expectErr(await other.read.execute({ actor: service, client: 'claude', scopes: undefined, number: 'BIL-7' }), TicketNotFoundError);
    expect([...missing.conversation.asked, ...other.conversation.asked]).toEqual([]);
  });

  describe('whether tools/list shows the tool', () => {
    it('is when the client may receive the conversation or the internal notes and one of the agent\'s products turned that kind on', async () => {
      for (const [kinds, listed] of [[['conversation'], true], [['internalNotes'], true], [['escalationDialogue', 'ticketData'], false], [['attachments'], false], [[], false]] as const) {
        const { access, read } = world(kinds);
        expect(await read.listedFor({ actor: agent, client: 'slackbot' })).toBe(listed);
        expect(access.asked).toEqual([{ client: 'slackbot', productIds: [PRODUCT, OTHER] }]);
      }
    });

    it('never depends on the scopes of the token: a client without them learns the tool exists and gets 403 to ask for them (ADR-0103 §3)', async () => {
      expect(await world(['conversation']).read.listedFor({ actor: agent, client: 'claude', scopes: ['mcp:tickets'] })).toBe(true);
    });

    it('is never for anyone but an agent', async () => {
      const { access, read } = world(['conversation']);
      expect(await read.listedFor({ actor: service, client: 'claude' })).toBe(false);
      expect(access.asked).toEqual([]);
    });
  });
});
