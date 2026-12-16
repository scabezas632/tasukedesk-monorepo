import { MCP_ACTIONS as WIRE_MCP_ACTIONS } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { MCP_ACTIONS, NO_MCP_ACTIONS, mcpActionsOf, mcpActionsOn, sameMcpActions } from '../mcp-actions.js';

describe('the MCP actions of ADR-0153 §5 and ADR-0156 §8', () => {
  it('lists the actions the contracts name, in the same order', () => {
    expect(MCP_ACTIONS).toEqual(WIRE_MCP_ACTIONS);
  });

  it('is all off for none, with every action said', () => {
    expect(NO_MCP_ACTIONS).toEqual({ reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false });
  });

  it('reads an input that leaves an action out (a document or a request of before ADR-0156) as off, and turns on only an exact true', () => {
    expect(mcpActionsOf({ reply: true })).toEqual({ reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: false });
    expect(mcpActionsOf(undefined)).toEqual(NO_MCP_ACTIONS);
    expect(mcpActionsOf(null)).toEqual(NO_MCP_ACTIONS);
    expect(mcpActionsOf({ editTicket: true, linearIssue: true })).toEqual({ reply: false, editTicket: true, internalNote: false, escalate: false, linearIssue: true });
    const sloppy = { reply: 'yes', editTicket: 1, internalNote: 'true', escalate: {} } as unknown as Parameters<typeof mcpActionsOf>[0];
    expect(mcpActionsOf(sloppy)).toEqual(NO_MCP_ACTIONS);
  });

  it('compares every action, and turning one on never turns on another', () => {
    expect(sameMcpActions(NO_MCP_ACTIONS, mcpActionsOf({}))).toBe(true);
    for (const action of MCP_ACTIONS) {
      const one = mcpActionsOf({ [action]: true });
      expect(sameMcpActions(one, NO_MCP_ACTIONS)).toBe(false);
      expect(mcpActionsOn(one)).toEqual([action]);
    }
    expect(mcpActionsOn(mcpActionsOf({ linearIssue: true, reply: true }))).toEqual(['reply', 'linearIssue']);
  });
});
