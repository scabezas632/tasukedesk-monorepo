import { describe, expect, it } from 'vitest';
import { configureMcpContentDelegationRequestSchema, configureProductMcpContentRequestSchema, MCP_CONTENT_KINDS, mcpContentDelegationSchema, productMcpContentSchema } from '../index.js';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };

describe('the MCP content of ADR-0104', () => {
  it('knows five kinds of content, in a fixed order', () => {
    expect(MCP_CONTENT_KINDS).toEqual(['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments']);
  });

  it('reads the switches of a product with whether the caller may change them', () => {
    expect(productMcpContentSchema.safeParse({ ...OFF, mayConfigure: false }).success).toBe(true);
    expect(productMcpContentSchema.safeParse(OFF).success).toBe(false);
  });

  it('takes the five switches of a product, all of them, and nothing else', () => {
    expect(configureProductMcpContentRequestSchema.safeParse({ ...OFF, internalNotes: true }).success).toBe(true);
    expect(configureProductMcpContentRequestSchema.safeParse({ conversation: true }).success).toBe(false);
    expect(configureProductMcpContentRequestSchema.safeParse({ ...OFF, mayConfigure: true }).success).toBe(false);
    expect(configureProductMcpContentRequestSchema.safeParse({ ...OFF, ticketData: 'yes' }).success).toBe(false);
    expect(configureProductMcpContentRequestSchema.safeParse({ ...OFF, attachments: true }).success).toBe(true);
    expect(configureProductMcpContentRequestSchema.safeParse({ conversation: true }).success).toBe(false);
  });

  it('still takes a request of before ADR-0157, with the four flags, and reads the attachments it leaves out as off', () => {
    const request = { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true };
    const parsed = configureProductMcpContentRequestSchema.safeParse(request);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.attachments).toBeUndefined();
    expect(configureProductMcpContentRequestSchema.safeParse({ ...request, attachments: 'yes' }).success).toBe(false);
    expect(configureProductMcpContentRequestSchema.safeParse({ ...request, extra: true }).success).toBe(false);
  });

  it('reads the delegation flag with when it last changed, null while it was never set', () => {
    expect(mcpContentDelegationSchema.safeParse({ productAdminsMayConfigure: false, updatedAt: null }).success).toBe(true);
    expect(mcpContentDelegationSchema.safeParse({ productAdminsMayConfigure: true, updatedAt: '2026-11-25T10:00:00.000Z' }).success).toBe(true);
  });

  it('takes the delegation flag alone', () => {
    expect(configureMcpContentDelegationRequestSchema.safeParse({ productAdminsMayConfigure: true }).success).toBe(true);
    expect(configureMcpContentDelegationRequestSchema.safeParse({}).success).toBe(false);
    expect(configureMcpContentDelegationRequestSchema.safeParse({ productAdminsMayConfigure: true, productId: 'x' }).success).toBe(false);
  });
});
