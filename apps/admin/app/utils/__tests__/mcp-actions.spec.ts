import type { McpClients } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { actionAfter, clientsAfter, permissionsAfter, replyAfter } from '../ai-assistants';
import { DEFAULT_ACTION_LIMIT_PER_HOUR } from '../../../shared/utils/mcp-action-limit';
import { DEFAULT_REPLY_LIMIT_PER_HOUR } from '../../../shared/utils/mcp-reply-limit';
import { mcpActionOf, mcpActionsOf, actionPartOf, canActFrom, canReplyFrom, isActionLimit, isReplyLimit, MCP_ACTIONS, replyOf } from '../mcp-actions';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
const G = { editTicket: false, internalNote: false, escalate: false, linearIssue: false };
const view: McpClients = {
  updatedAt: null,
  catalog: [],
  clients: [
    { client: 'slackbot', ...OFF, ...G, reply: false },
    { client: 'claude', ...OFF, ...G, conversation: true, reply: true },
    { client: 'cursor', ...OFF, ...G, reply: false },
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
    const stale: McpClients = { ...view, clients: [{ client: 'slackbot', ...OFF, ...G, reply: true, editTicket: true }] };
    expect(replyAfter(stale, 'claude', true)).toEqual([{ client: 'slackbot', ...OFF }]);
    expect(permissionsAfter(stale, 'slackbot', 'ticketData', true)).toEqual([{ client: 'slackbot', ...OFF, ticketData: true }]);
  });

  it('has the same copy keys in both languages, none of it a content kind', () => {
    for (const messages of [es, en]) {
      expect(Object.keys(messages.aiAssistants.actions)).toEqual(expect.arrayContaining(['title', 'reply', 'replyHint', 'replyNotice', 'delegation', 'limit', 'productReply']));
      expect(Object.keys(messages.aiAssistants.content.kinds)).toEqual(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments']);
    }
  });

  it('lists the five actions of ADR-0153 and ADR-0156, reads each as off unless it is exactly true, and names its part of a data-part', () => {
    expect(MCP_ACTIONS).toEqual(['reply', 'editTicket', 'internalNote', 'escalate', 'linearIssue']);
    expect(mcpActionOf({ editTicket: true }, 'editTicket')).toBe(true);
    expect([mcpActionOf({}, 'escalate'), mcpActionOf({ escalate: 'yes' }, 'escalate'), mcpActionOf(undefined, 'linearIssue')]).toEqual([false, false, false]);
    expect(mcpActionsOf({ reply: true, internalNote: true, linearIssue: 1 })).toEqual({ reply: true, editTicket: false, internalNote: true, escalate: false, linearIssue: false });
    expect(MCP_ACTIONS.map(actionPartOf)).toEqual(['reply', 'edit-ticket', 'internal-note', 'escalate', 'linear-issue']);
  });

  it('never offers any action from Slackbot (ADR-0156 §9), and offers them from every OAuth client', () => {
    expect(canActFrom('slackbot')).toBe(false);
    expect(['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'].map(canActFrom)).toEqual([true, true, true, true, true]);
  });

  it('accepts only a whole number from 1 to 500 as the action limit, and shows 60 while it was never set', () => {
    expect(DEFAULT_ACTION_LIMIT_PER_HOUR).toBe(60);
    expect([1, 60, 500].map(isActionLimit)).toEqual([true, true, true]);
    expect([0, 501, 1.5, Number.NaN, -3].map(isActionLimit)).toEqual([false, false, false, false, false]);
  });

  it('changes one action of one client and leaves every other client, every other action and each content permission as it was', () => {
    const wide: McpClients = { ...view, clients: [{ client: 'claude', ...OFF, ...G, conversation: true, reply: true, escalate: true }, { client: 'cursor', ...OFF, ...G, linearIssue: true, reply: false }] };
    expect(actionAfter(wide, 'claude', 'editTicket', true)[0]).toEqual({ client: 'claude', ...OFF, conversation: true, reply: true, escalate: true, editTicket: true });
    expect(actionAfter(wide, 'claude', 'escalate', false)[0]).toEqual({ client: 'claude', ...OFF, conversation: true, reply: true });
    expect(actionAfter(wide, 'claude', 'internalNote', true)[1]).toEqual({ client: 'cursor', ...OFF, linearIssue: true });
    expect(permissionsAfter(wide, 'claude', 'ticketData', true)[0]).toEqual({ client: 'claude', ...OFF, conversation: true, ticketData: true, reply: true, escalate: true });
    expect(clientsAfter(wide, 'chatgpt', true)[1]).toEqual({ client: 'cursor', ...OFF, linearIssue: true });
  });

  it('never sends an action of Slackbot, not even a stale one', () => {
    const stale: McpClients = { ...view, clients: [{ client: 'slackbot', ...OFF, ...G, reply: true, editTicket: true, linearIssue: true }] };
    expect(actionAfter(stale, 'slackbot', 'escalate', true)).toEqual([{ client: 'slackbot', ...OFF }]);
    expect(actionAfter(stale, 'claude', 'escalate', true)).toEqual([{ client: 'slackbot', ...OFF }]);
  });

  it('has the copy of every action in both languages: its label, hint and notice, with the fourth line only for editing', () => {
    for (const messages of [es, en]) {
      const actions = messages.aiAssistants.actions as unknown as Record<string, Record<string, string> | string>;
      for (const action of MCP_ACTIONS) {
        expect(typeof actions[action]).toBe('string');
        expect(typeof actions[`${action}Hint`]).toBe('string');
        expect(Object.keys(actions[`${action}Notice`] as Record<string, string>)).toEqual(action === 'editTicket' ? ['provider', 'unread', 'context', 'extra', 'accept', 'cancel'] : ['provider', 'unread', 'context', 'accept', 'cancel']);
      }
      expect(Object.keys(messages.aiAssistants.actions.productReply.groups)).toEqual(['editTicket', 'internalNote', 'escalate', 'linearIssue']);
      expect(Object.keys(messages.aiAssistants.actions.actionLimit)).toEqual(['title', 'label', 'hint', 'save', 'error', 'toast']);
      expect(Object.keys(messages.auth.mcp.consent.scopes)).toEqual(['tickets', 'conversation', 'internal-notes', 'escalation-dialogue', 'ticket-data', 'attachments', 'reply', 'edit', 'note', 'escalate', 'linear']);
    }
  });
});
