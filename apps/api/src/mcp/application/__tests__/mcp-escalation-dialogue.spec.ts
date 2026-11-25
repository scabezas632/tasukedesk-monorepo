import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { GetTicketEscalationDialogueQuery, TicketEscalationDialogueView } from '../../../escalations/application/get-ticket-escalation-dialogue.js';
import { EscalatedTicketNotFoundError } from '../../../escalations/domain/escalation.errors.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { McpContentKind } from '../../../shared/kernel/mcp-content.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { McpEscalationDialogue } from '../mcp-escalation-dialogue.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER, role: 'AGENT' }], teamIds: [] };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, apiKeyId: 'k', productId: PRODUCT, scopes: [] } as unknown as ActorRef;
const at = new Date('2026-11-25T10:00:00.000Z');

const dialogueOf: TicketEscalationDialogueView = {
  ticketId: TICKET,
  productId: PRODUCT,
  escalations: [{ escalationId: '00000000-0000-7000-8000-0000000000f1', productId: PRODUCT, state: 'IN_PROGRESS', teamId: TEAM, level: 2, openedAt: at, closedAt: null, steps: [], earlierSteps: 0 }],
  moreEscalations: 0,
};

/** The escalations use case, as far as this class sees it: it asks whether the kind passes once the actor may read the ticket, and answers accordingly. */
class FakeDialogue {
  readonly allowed: boolean[] = [];
  readonly asked: GetTicketEscalationDialogueQuery[] = [];
  async execute(query: GetTicketEscalationDialogueQuery): Promise<Result<TicketEscalationDialogueView, EscalatedTicketNotFoundError>> {
    this.asked.push(query);
    const allowed = await query.allowedFor(PRODUCT);
    this.allowed.push(allowed);
    return allowed ? Ok(dialogueOf) : Err(new EscalatedTicketNotFoundError());
  }
}

class FakeAccess {
  readonly asked: { client: McpClientId; productIds: readonly string[] }[] = [];
  readonly kindsAsked: { client: McpClientId; productId: string | null }[] = [];
  constructor(private readonly kinds: readonly McpContentKind[]) {}
  kindsFor(client: McpClientId, productId: string | null): Promise<readonly McpContentKind[]> {
    this.kindsAsked.push({ client, productId });
    return Promise.resolve(this.kinds);
  }
  kindsInAnyOf(client: McpClientId, productIds: readonly string[]): Promise<readonly McpContentKind[]> {
    this.asked.push({ client, productIds });
    return Promise.resolve(this.kinds);
  }
}

const facts = (found: Option<string>) => ({ idOfNumber: () => Promise.resolve(found) });
const teams = { nameOf: (teamId: string) => Promise.resolve(teamId === TEAM ? Some('Tech L2') : None) };

function world(kinds: readonly McpContentKind[], found: Option<string> = Some(TICKET)) {
  const dialogue = new FakeDialogue();
  const access = new FakeAccess(kinds);
  return { dialogue, access, read: new McpEscalationDialogue({ facts: facts(found), dialogue, access, teams }) };
}

/**
 * ADR-0104 §5: the MCP side of `get_escalation_dialogue`. The escalations use case decides whether the agent may read the ticket and each escalation (step 1);
 * this class answers, for the ticket's product, whether the client's permission and the product's switch pass (steps 2 and 3), and, through OAuth, the scope.
 */
describe('McpEscalationDialogue', () => {
  it('hands the dialogue over only with its own kind on: another kind never opens it', async () => {
    const on = world(['escalationDialogue']);
    const other = world(['conversation', 'internalNotes', 'ticketData']);

    const view = expectOk(await on.read.execute({ actor: agent, client: 'claude', scopes: ['mcp:tickets', 'mcp:escalation-dialogue'], number: 'BIL-7' }));
    expectErr(await other.read.execute({ actor: agent, client: 'claude', scopes: ['mcp:tickets', 'mcp:escalation-dialogue'], number: 'BIL-7' }), EscalatedTicketNotFoundError);

    expect(view.escalations.map((escalation) => escalation.teamName)).toEqual(['Tech L2']);
    expect(on.dialogue.asked.map(({ actor, ticketId }) => ({ actor, ticketId }))).toEqual([{ actor: agent, ticketId: TICKET }]);
    expect(on.access.kindsAsked).toEqual([{ client: 'claude', productId: PRODUCT }]);
    expect(other.dialogue.allowed).toEqual([false]);
  });

  it('needs, through OAuth, the scope of the dialogue in the token; Slackbot, which has no scopes, only the two keys', async () => {
    const claude = world(['escalationDialogue']);
    const slackbot = world(['escalationDialogue']);

    expectErr(await claude.read.execute({ actor: agent, client: 'claude', scopes: ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes'], number: 'BIL-7' }), EscalatedTicketNotFoundError);
    expectOk(await slackbot.read.execute({ actor: agent, client: 'slackbot', scopes: undefined, number: 'BIL-7' }));
  });

  it('answers not found, without asking the use case, for a number nobody has or a caller who is not an agent', async () => {
    const unknown = world(['escalationDialogue'], None);
    const notAgent = world(['escalationDialogue']);

    expectErr(await unknown.read.execute({ actor: agent, client: 'claude', scopes: ['mcp:escalation-dialogue'], number: 'BIL-9' }), EscalatedTicketNotFoundError);
    expectErr(await notAgent.read.execute({ actor: service, client: 'claude', scopes: ['mcp:escalation-dialogue'], number: 'BIL-7' }), EscalatedTicketNotFoundError);
    expect([...unknown.dialogue.asked, ...notAgent.dialogue.asked]).toEqual([]);
  });

  it('is listed when the client may receive the dialogue in one of the agent\'s products, whatever the scopes of the token', async () => {
    const on = world(['escalationDialogue']);

    expect(await on.read.listedFor({ actor: agent, client: 'claude', scopes: ['mcp:tickets'] })).toBe(true);
    expect(on.access.asked).toEqual([{ client: 'claude', productIds: [PRODUCT, OTHER] }]);
    expect(await world(['conversation', 'internalNotes']).read.listedFor({ actor: agent, client: 'claude', scopes: ['mcp:escalation-dialogue'] })).toBe(false);
    expect(await world(['escalationDialogue']).read.listedFor({ actor: service, client: 'claude', scopes: undefined })).toBe(false);
  });
});
