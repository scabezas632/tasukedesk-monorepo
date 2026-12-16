import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok, Some } from '../../../shared/kernel/result.js';
import type { TicketView } from '../../../ticketing/application/get-ticket.js';
import { InvalidMessageMarkdownError, NoteNotAllowedError, TicketNotFoundError, TicketNotModifiableError } from '../../../ticketing/domain/ticketing.errors.js';
import { McpAddInternalNote } from '../mcp-add-internal-note.js';
import { McpTicketAction } from '../mcp-ticket-action.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const NOTE = '00000000-0000-7000-8000-0000000000d1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [], viaMcpClient: 'claude' };
const SCOPES = ['mcp:tickets', 'mcp:note'];

function world(error?: DomainError, groups: string[] = ['internalNote']) {
  const logger = new FakeAppLogger();
  const calls = { commands: [] as unknown[], keys: [] as string[], consumed: 0, refunded: 0 };
  const action = new McpTicketAction({
    facts: { idOfNumber: () => Promise.resolve(Some(TICKET)) },
    tickets: { execute: () => Promise.resolve(Ok({ viewer: 'AGENT', id: TICKET, number: 'BIL-7', productId: PRODUCT } as unknown as TicketView)) },
    clients: { actionAllowed: (_client, group) => { calls.keys.push(group); return Promise.resolve(groups.includes(group)); } },
    products: { allowed: (_p, group) => Promise.resolve(groups.includes(group)), productsAllowing: (_g, ids) => Promise.resolve(ids) },
    limit: { consume: () => { calls.consumed += 1; return Promise.resolve({ allowed: true, retryAfterSeconds: 0 }); }, refund: () => { calls.refunded += 1; return Promise.resolve(); } },
    logger,
  });
  const note = new McpAddInternalNote({
    action,
    note: { execute: (command) => { calls.commands.push(command); return Promise.resolve((error === undefined ? Ok({ messageId: NOTE }) : Err(error)) as never); } },
    logger,
  });
  return { note, calls, logger };
}

const ask = (w: ReturnType<typeof world>, body = 'Checked the invoice', extra: { scopes?: readonly string[]; client?: McpClientId } = {}) =>
  w.note.execute({ actor: agent, client: extra.client ?? 'claude', scopes: extra.scopes ?? SCOPES, number: 'BIL-7', body });

/** ADR-0156 §4: `add_internal_note` behind the shared pipeline of the group «Notas internas». */
describe('McpAddInternalNote (ADR-0156 §4)', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('adds the note through AddInternalNote as the agent, as Markdown without files, and answers the facts, keeping the unit', async () => {
    const view = (await ask(w)).unwrap();

    expect(view).toEqual({ ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', noteId: NOTE });
    expect(w.calls.commands).toEqual([{ actor: agent, ticketId: TICKET, body: 'Checked the invoice', bodyFormat: 'MARKDOWN' }]);
    expect(w.calls.keys).toEqual(['internalNote']);
    expect(w.calls).toMatchObject({ consumed: 1, refunded: 0 });
  });

  it.each([
    ['an image', '![x](https://example.com/a.png)'],
    ['an image of an attachment', '![x](attachment:00000000-0000-7000-8000-0000000000aa)'],
    ['a link to an attachment', '[file](attachment:00000000-0000-7000-8000-0000000000aa)'],
  ])('refuses a text with %s before the use case, giving the unit back', async (_name, body) => {
    expect((await ask(w, body)).unwrapErr()).toEqual({ kind: 'invalid' });
    expect(w.calls.commands).toEqual([]);
    expect(w.calls.refunded).toBe(1);
  });

  it('refuses Slackbot, a token without mcp:note and a client without the group, as the pipeline does', async () => {
    expect((await ask(w, 'x', { client: 'slackbot' })).unwrapErr()).toEqual({ kind: 'unavailable' });
    expect((await ask(w, 'x', { scopes: ['mcp:tickets', 'mcp:edit'] })).unwrapErr()).toEqual({ kind: 'unavailable' });
    const withoutGroup = world(undefined, ['editTicket']);
    expect((await ask(withoutGroup, 'x')).unwrapErr()).toEqual({ kind: 'unavailable' });
    expect(withoutGroup.calls.commands).toEqual([]);
    expect(w.calls.commands).toEqual([]);
  });

  it.each<[string, DomainError, { kind: string }]>([
    ['a missing ticket', new TicketNotFoundError(), { kind: 'not_found' }],
    ['an agent who may not note', new NoteNotAllowedError(), { kind: 'unavailable' }],
    ['a ticket that takes no note', new TicketNotModifiableError('CLOSED'), { kind: 'unavailable' }],
    ['a text the panel refuses', new InvalidMessageMarkdownError('x' as never), { kind: 'invalid' }],
  ])('answers %s with a closed refusal and gives the unit back', async (_name, error, refusal) => {
    w = world(error);
    expect((await ask(w)).unwrapErr()).toEqual(refusal);
    expect(w.calls.refunded).toBe(1);
  });

  it('logs the closed code of a refusal by ids, never the text', async () => {
    w = world(new NoteNotAllowedError());
    await ask(w, 'Secret canary text');

    expect(w.logger.warnings).toEqual([{ event: 'mcp_note_refused', fields: { tenantId: TEST_TENANT_ID, agentId: agent.type === 'AGENT' ? agent.agentId : '', ticketId: TICKET, client: 'claude', code: 'NOTE_NOT_ALLOWED' } }]);
    expect(JSON.stringify([w.logger.warnings, w.logger.errors])).not.toContain('canary');
  });

  it('lists with the keys of «Notas internas»', async () => {
    expect(await w.note.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(true);
    expect(await world(undefined, ['editTicket']).note.listedFor({ actor: agent, client: 'claude', scopes: SCOPES })).toBe(false); // only another group is on
    expect(await w.note.listedFor({ actor: agent, client: 'slackbot', scopes: undefined })).toBe(false);
  });
});
