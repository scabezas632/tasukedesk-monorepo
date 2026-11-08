import { describe, expect, it } from 'vitest';
import { configureMcpClientsRequestSchema, getTicketToolArgumentsSchema, MCP_CLIENT_IDS, mcpClientsSchema } from '../index.js';

describe('the MCP clients setting (ADR-0103 §6)', () => {
  it('knows the Slackbot client only, for now', () => {
    expect(MCP_CLIENT_IDS).toEqual(['slackbot', 'claude']);
  });

  const standing = (enabled: boolean, available: boolean) => ({ client: 'slackbot', enabled, available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' });

  it('reads the enabled clients, when the list last changed (null: never set, so none) and where each known client stands', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [standing(false, false)] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'slackbot' }], updatedAt: '2026-11-07T10:00:00.000Z', catalog: [standing(true, true)] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ client: 'slackbot' }], updatedAt: '2026-11-07T10:00:00.000Z', catalog: [standing(true, false)] }).success).toBe(true);
  });

  it('says that Slackbot waits for the signing secret of the Slack app (ADR-0077 §5)', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [{ ...standing(false, false), unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' }] }).success).toBe(true);
  });

  it('says why a client cannot be enabled with a fixed code, never a sentence', () => {
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null, catalog: [{ ...standing(false, false), unavailableReason: 'Connect Slack first' }] }).success).toBe(false);
    expect(mcpClientsSchema.safeParse({ clients: [], updatedAt: null }).success).toBe(false);
  });

  it('takes the whole list of clients to change it, and nothing else', () => {
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ client: 'slackbot' }] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [] }).success).toBe(true);
  });

  it.each([
    ['an unknown client', { clients: [{ client: 'chatgpt' }] }],
    ['the same client twice', { clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }],
    ['a client as a bare name', { clients: ['slackbot'] }],
    ['a flag of ADR-0104, not decided', { clients: [{ client: 'slackbot', conversation: true }] }],
    ['anything else beside the clients', { clients: [], productId: 'x' }],
  ])('refuses %s', (_, body) => {
    expect(configureMcpClientsRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('the get_ticket tool arguments (ADR-0077 §2)', () => {
  it('takes the exact number of a ticket', () => {
    expect(getTicketToolArgumentsSchema.parse({ number: 'IBU-1042' })).toEqual({ number: 'IBU-1042' });
  });

  it.each([
    ['a number in lower case', { number: 'ibu-1042' }],
    ['free text', { number: 'the ticket of Jane' }],
    ['no number', {}],
    ['anything else beside it', { number: 'IBU-1042', email: 'jane@example.com' }],
  ])('refuses %s', (_, args) => {
    expect(getTicketToolArgumentsSchema.safeParse(args).success).toBe(false);
  });
});
