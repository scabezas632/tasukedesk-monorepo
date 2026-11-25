import { MCP_CONTENT_KINDS as WIRE_MCP_CONTENT_KINDS } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { MCP_CONTENT_KINDS, mcpContentKindsOn, mcpContentOf, NO_MCP_CONTENT, sameMcpContent } from '../mcp-content.js';

/** ADR-0104 §2: the four kinds of ticket content an MCP client may receive, each its own flag, off unless it is exactly `true`. */
describe('the kinds of MCP content (ADR-0104 §2)', () => {
  it('knows the same kinds as the contract, in the same order', () => {
    expect(MCP_CONTENT_KINDS).toEqual(WIRE_MCP_CONTENT_KINDS);
  });

  it('reads every kind as off when nothing was stored, and a kind as on only when it is true', () => {
    expect(mcpContentOf(undefined)).toEqual(NO_MCP_CONTENT);
    expect(mcpContentOf(null)).toEqual({ conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false });
    expect(mcpContentOf({ internalNotes: true, ticketData: undefined })).toEqual({ ...NO_MCP_CONTENT, internalNotes: true });
  });

  it('lists the kinds that are on, in a fixed order', () => {
    expect(mcpContentKindsOn({ conversation: false, internalNotes: true, escalationDialogue: false, ticketData: true })).toEqual(['internalNotes', 'ticketData']);
    expect(mcpContentKindsOn(NO_MCP_CONTENT)).toEqual([]);
  });

  it('compares two sets of flags kind by kind', () => {
    expect(sameMcpContent(NO_MCP_CONTENT, mcpContentOf({}))).toBe(true);
    expect(sameMcpContent(NO_MCP_CONTENT, { ...NO_MCP_CONTENT, escalationDialogue: true })).toBe(false);
  });
});
