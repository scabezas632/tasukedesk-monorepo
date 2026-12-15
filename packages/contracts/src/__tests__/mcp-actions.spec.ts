import { describe, expect, it } from 'vitest';
import {
  configureMcpActionsDelegationRequestSchema,
  configureMcpReplyLimitRequestSchema,
  configureProductMcpActionsRequestSchema,
  DEFAULT_MCP_REPLY_LIMIT_PER_HOUR,
  installationEventSchemas,
  mcpActionsDelegationSchema,
  mcpClientsSchema,
  mcpReplyLimitSchema,
  productMcpActionsSchema,
  productsEventSchemas,
} from '../index.js';

describe('the MCP actions of ADR-0153', () => {
  it('reads the switch of a product with whether the caller may change it', () => {
    expect(productMcpActionsSchema.safeParse({ reply: false, mayConfigure: true }).success).toBe(true);
    expect(productMcpActionsSchema.safeParse({ reply: false }).success).toBe(false);
  });

  it('takes the switch of a product and nothing else', () => {
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: true }).success).toBe(true);
    expect(configureProductMcpActionsRequestSchema.safeParse({}).success).toBe(false);
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: true, mayConfigure: true }).success).toBe(false);
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: 'yes' }).success).toBe(false);
  });

  it('reads and takes the delegation flag alone, independent of the content delegation', () => {
    expect(mcpActionsDelegationSchema.safeParse({ productAdminsMayConfigure: false, updatedAt: null }).success).toBe(true);
    expect(configureMcpActionsDelegationRequestSchema.safeParse({ productAdminsMayConfigure: true }).success).toBe(true);
    expect(configureMcpActionsDelegationRequestSchema.safeParse({}).success).toBe(false);
    expect(configureMcpActionsDelegationRequestSchema.safeParse({ productAdminsMayConfigure: true, extra: 1 }).success).toBe(false);
  });

  it('defaults the reply limit to 20 and takes a whole number from 1 to 100', () => {
    expect(DEFAULT_MCP_REPLY_LIMIT_PER_HOUR).toBe(20);
    expect(mcpReplyLimitSchema.safeParse({ perHour: 20, updatedAt: null }).success).toBe(true);
    for (const perHour of [1, 20, 100]) expect(configureMcpReplyLimitRequestSchema.safeParse({ perHour }).success).toBe(true);
    for (const perHour of [0, 101, -1, 2.5, '20', null]) expect(configureMcpReplyLimitRequestSchema.safeParse({ perHour }).success).toBe(false);
    expect(configureMcpReplyLimitRequestSchema.safeParse({ perHour: 20, other: true }).success).toBe(false);
  });

  it('says reply for every client it lists, and accepts an entry that leaves it out', () => {
    const entry = { client: 'claude', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false };
    expect(mcpClientsSchema.safeParse({ clients: [{ ...entry, reply: true }], updatedAt: null, catalog: [] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [entry], updatedAt: null, catalog: [] }).success).toBe(false);
  });

  it('records the events with their payloads', () => {
    expect(installationEventSchemas['installation.mcp-actions-delegation-configured'].safeParse({ productAdminsMayConfigure: true }).success).toBe(true);
    expect(installationEventSchemas['installation.mcp-reply-limit-configured'].safeParse({ perHour: 20 }).success).toBe(true);
    expect(installationEventSchemas['installation.mcp-reply-limit-configured'].safeParse({ perHour: 500 }).success).toBe(false);
    expect(productsEventSchemas['products.mcp-actions-configured'].safeParse({ productId: '00000000-0000-7000-8000-0000000000b1', reply: true }).success).toBe(true);
  });
});
