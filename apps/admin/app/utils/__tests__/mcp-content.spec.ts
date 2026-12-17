import type { McpClients } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { clientsAfter, permissionsAfter } from '../ai-assistants';
import { clientsAllowed, contentKindsFor, contentOf, MCP_CONTENT_KINDS, mcpContentWarningKeys } from '../mcp-content';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
const view: McpClients = {
  updatedAt: null,
  catalog: [],
  clients: [
    { client: 'slackbot', ...OFF, internalNotes: true, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false },
    { client: 'claude', ...OFF, internalNotes: true, conversation: true, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false },
  ],
};

/** ADR-0104 §7, §8: the content permissions of each AI assistant and the third-party warning of each one. */
describe('the MCP content of the panel', () => {
  it('keeps the permissions of the other clients when one is enabled or disabled, and enables a client with every kind off', () => {
    expect(clientsAfter(view, 'slackbot', false)).toEqual([{ client: 'claude', ...OFF, internalNotes: true, conversation: true }]);
    expect(clientsAfter({ ...view, clients: [view.clients[1]!] }, 'slackbot', true)).toEqual([{ client: 'claude', ...OFF, internalNotes: true, conversation: true }, { client: 'slackbot', ...OFF }]);
  });

  it('changes one permission of one client and leaves every other as it was', () => {
    expect(permissionsAfter(view, 'claude', 'ticketData', true)).toEqual([
      { client: 'slackbot', ...OFF, internalNotes: true },
      { client: 'claude', ...OFF, internalNotes: true, conversation: true, ticketData: true },
    ]);
    expect(permissionsAfter(view, 'slackbot', 'internalNotes', false)[0]).toEqual({ client: 'slackbot', ...OFF });
  });

  it('offers every kind to an OAuth client and everything but attachments to Slackbot (ADR-0157 §1)', () => {
    expect(contentKindsFor('claude')).toEqual(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments']);
    expect(contentKindsFor('slackbot')).toEqual(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData']);
  });

  it('reads attachments as off unless exactly true, and changes it apart from the other kinds', () => {
    expect(contentOf(undefined).attachments).toBe(false);
    expect(contentOf({ attachments: 'yes' }).attachments).toBe(false);
    expect(permissionsAfter(view, 'claude', 'attachments', true)[1]).toEqual({ client: 'claude', ...OFF, internalNotes: true, conversation: true, attachments: true });
    expect(mcpContentWarningKeys('claude', 'attachments')).toEqual(['aiAssistants.content.warning.attachments']);
  });

  it('lists the clients allowed to receive a kind, in the order of the list', () => {
    expect(clientsAllowed(view, 'internalNotes')).toEqual(['slackbot', 'claude']);
    expect(clientsAllowed(view, 'conversation')).toEqual(['claude']);
    expect(clientsAllowed(view, 'escalationDialogue')).toEqual([]);
    expect(clientsAllowed(null, 'conversation')).toEqual([]);
  });

  it('warns of a Slack channel for every kind sent to Slackbot, and of an external Slack Connect channel for internal notes and escalation dialogue', () => {
    expect(mcpContentWarningKeys('claude', 'internalNotes')).toEqual(['aiAssistants.content.warning.internalNotes']);
    expect(mcpContentWarningKeys('slackbot', 'conversation')).toEqual(['aiAssistants.content.warning.conversation', 'aiAssistants.content.warning.slackChannel']);
    expect(mcpContentWarningKeys('slackbot', 'internalNotes')).toEqual(['aiAssistants.content.warning.internalNotes', 'aiAssistants.content.warning.slackChannel', 'aiAssistants.content.warning.externalChannel']);
    expect(mcpContentWarningKeys('slackbot', 'escalationDialogue')).toContain('aiAssistants.content.warning.externalChannel');
    expect(mcpContentWarningKeys('slackbot', 'ticketData')).not.toContain('aiAssistants.content.warning.externalChannel');
  });

  it.each([['es', es], ['en', en]] as const)('names copy that exists in %s for every kind and every warning', (_, locale) => {
    const content = locale.aiAssistants.content as unknown as { kinds: Record<string, { label: string; hint: string }>; warning: Record<string, string> };
    for (const kind of MCP_CONTENT_KINDS) {
      expect(typeof content.kinds[kind]?.label).toBe('string');
      expect(typeof content.kinds[kind]?.hint).toBe('string');
      expect(typeof content.warning[kind]).toBe('string');
    }
    expect(typeof content.warning['externalChannel']).toBe('string');
  });

  it('never uses voseo in the Spanish copy', () => {
    const text = JSON.stringify(es.aiAssistants);
    for (const voseo of ['habilitá', 'tenés', 'podés', 'querés', 'encendé', 'aceptá']) expect(text).not.toContain(voseo);
  });
});
