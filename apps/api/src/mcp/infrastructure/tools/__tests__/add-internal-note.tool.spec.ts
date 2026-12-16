import { addInternalNoteToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpNoteRefusal, McpNoteView } from '../../../application/mcp-add-internal-note.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { actionRateLimitedText } from '../action-refusal.js';
import { ADD_INTERNAL_NOTE_INVALID_TEXT, ADD_INTERNAL_NOTE_UNAVAILABLE_TEXT, addInternalNoteTool } from '../add-internal-note.tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const NOTE = '00000000-0000-7000-8000-0000000000d1';
const CANARY = 'Canary note text for jane@example.com';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:note'] };
const view: McpNoteView = { ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', noteId: NOTE };

class FakeQuery {
  readonly asked: (McpCaller & { number: string; body: string })[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpNoteView, McpNoteRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string; body: string }): Promise<Result<McpNoteView, McpNoteRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_internal_note', arguments: args } });
type Answer = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };

describe('the add_internal_note tool (ADR-0156 §4)', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([addInternalNoteTool(query)], { clock: new FakeClock(), logger, version: '1' });
  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the facts of the note and the ticket link, never its text, and passes the call as the gate established it', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', body: CANARY }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    expect(addInternalNoteToolResultSchema.parse(answer.result.structuredContent)).toEqual({ ticket: 'BIL-7', noteId: NOTE, url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}` });
    expect(JSON.stringify(answer)).not.toContain('Canary');
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:note'], number: 'BIL-7', body: CANARY }]);
  });

  it.each([
    ['an attachment id', { attachmentIds: [] }],
    ['a visibility', { visibility: 'PUBLIC' }],
    ['a mention list', { mentions: [] }],
  ])('refuses %s as an unknown argument without calling the query', async (_name, extra) => {
    const query = new FakeQuery(Ok(view));
    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', body: 'Hello', ...extra }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(true);
    expect(query.asked).toEqual([]);
  });

  it.each<[string, McpNoteRefusal, string, string]>([
    ['a missing ticket', { kind: 'not_found' }, GET_TICKET_NOT_FOUND_TEXT, 'not_found'],
    ['a refusal without details', { kind: 'unavailable' }, ADD_INTERNAL_NOTE_UNAVAILABLE_TEXT, 'unavailable'],
    ['a text with files', { kind: 'invalid' }, ADD_INTERNAL_NOTE_INVALID_TEXT, 'invalid_arguments'],
    ['the hourly limit', { kind: 'rate_limited', retryAfterSeconds: 600 }, actionRateLimitedText(600), 'rate_limited'],
  ])('answers %s with its fixed text and isError', async (_name, refusal, text, outcome) => {
    const answer = await serverOf(new FakeQuery(Err(refusal))).handle(call({ ticket: 'BIL-7', body: CANARY }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } });
    expect(text).not.toMatch(/BIL-7|Canary|example\.com/u);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('logs ids, client and outcome only, never the text or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call({ ticket: 'BIL-7', body: CANARY }), ctx);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL-7|jane@/u);
  });

  it('lists with its own annotations only when its query says so, asks for approval first and needs mcp:note', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; description: string; annotations: Record<string, unknown> }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    const [tool] = await list(new FakeQuery(Ok(view)));
    expect(tool?.name).toBe('add_internal_note');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    expect(tool?.description).toMatch(/show the agent the full text.*explicit approval/su);
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call({ ticket: 'BIL-7', body: 'x' })))).toEqual(['mcp:note']);
  });
});
