import type { McpClients } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { clientsAfter, permissionsAfter, replyAfter } from '../ai-assistants';
import { DEFAULT_REPLY_LIMIT_PER_HOUR } from '../../../shared/utils/mcp-reply-limit';
import { canReplyFrom, isReplyLimit, replyOf } from '../mcp-actions';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false };
const view: McpClients = {
  updatedAt: null,
  catalog: [],
  clients: [
    { client: 'slackbot', ...OFF, reply: false },
    { client: 'claude', ...OFF, conversation: true, reply: true },
    { client: 'cursor', ...OFF, reply: false },
  ],
};

/** ADR-0153 §5, §6, §7: the reply permission of each AI assistant and the limit of replies per hour. Actions are not content kinds. */
describe('the MCP actions of the panel', () => {
  it('reads the reply flag as off unless it is exactly true (an entry of before ADR-0153 has none)', () => {
    expect(replyOf({ reply: true })).toBe(true);
    expect([replyOf({}), replyOf({ reply: false }), replyOf(undefined)]).toEqual([false, false, false]);
  });

  it('never offers replying from Slackbot (ADR-0153 §6), and offers it from every OAuth client', () => {
    expect(canReplyFrom('slackbot')).toBe(false);
    expect(['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'].map(canReplyFrom)).toEqual([true, true, true, true, true]);
  });

  it('accepts only a whole number from 1 to 100 as the limit, and shows 20 while it was never set', () => {
    expect(DEFAULT_REPLY_LIMIT_PER_HOUR).toBe(20);
    expect([1, 20, 100].map(isReplyLimit)).toEqual([true, true, true]);
    expect([0, 101, 1.5, Number.NaN, -3].map(isReplyLimit)).toEqual([false, false, false, false, false]);
  });

  it('changes the reply flag of one client and leaves every other client, and each content permission, as it was', () => {
    expect(replyAfter(view, 'cursor', true)).toEqual([
      { client: 'slackbot', ...OFF },
      { client: 'claude', ...OFF, conversation: true, reply: true },
      { client: 'cursor', ...OFF, reply: true },
    ]);
    expect(replyAfter(view, 'claude', false)[1]).toEqual({ client: 'claude', ...OFF, conversation: true });
  });

  it('keeps the reply flag of a client when a content permission changes or another client is enabled or disabled', () => {
    expect(permissionsAfter(view, 'claude', 'ticketData', true)[1]).toEqual({ client: 'claude', ...OFF, conversation: true, ticketData: true, reply: true });
    expect(clientsAfter(view, 'cursor', false).find((entry) => entry.client === 'claude')).toEqual({ client: 'claude', ...OFF, conversation: true, reply: true });
  });

  it('never sends the reply flag of Slackbot, not even a stale one', () => {
    const stale: McpClients = { ...view, clients: [{ client: 'slackbot', ...OFF, reply: true }] };
    expect(replyAfter(stale, 'claude', true)).toEqual([{ client: 'slackbot', ...OFF }]);
    expect(permissionsAfter(stale, 'slackbot', 'ticketData', true)).toEqual([{ client: 'slackbot', ...OFF, ticketData: true }]);
  });

  it('has the same copy keys in both languages, none of it a content kind', () => {
    for (const messages of [es, en]) {
      expect(Object.keys(messages.aiAssistants.actions)).toEqual(expect.arrayContaining(['title', 'reply', 'replyHint', 'replyNotice', 'delegation', 'limit', 'productReply']));
      expect(Object.keys(messages.aiAssistants.content.kinds)).toEqual(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData']);
    }
  });
});
