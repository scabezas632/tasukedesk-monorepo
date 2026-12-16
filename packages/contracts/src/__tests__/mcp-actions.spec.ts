import { describe, expect, it } from 'vitest';
import {
  configureMcpActionLimitRequestSchema,
  configureMcpActionsDelegationRequestSchema,
  configureMcpClientsRequestSchema,
  configureMcpReplyLimitRequestSchema,
  configureProductMcpActionsRequestSchema,
  DEFAULT_MCP_ACTION_LIMIT_PER_HOUR,
  DEFAULT_MCP_REPLY_LIMIT_PER_HOUR,
  installationEventSchemas,
  mcpActionLimitSchema,
  mcpActionsDelegationSchema,
  mcpClientsSchema,
  mcpReplyLimitSchema,
  productMcpActionsSchema,
  productsEventSchemas,
} from '../index.js';

const groupsOff = { editTicket: false, internalNote: false, escalate: false, linearIssue: false };

describe('the MCP actions of ADR-0153', () => {
  it('reads the switch of a product with whether the caller may change it', () => {
    expect(productMcpActionsSchema.safeParse({ reply: false, ...groupsOff, mayConfigure: true }).success).toBe(true);
    expect(productMcpActionsSchema.safeParse({ reply: false, ...groupsOff }).success).toBe(false);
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

  it('says reply for every client it lists: the response refuses an entry that leaves it out', () => {
    const entry = { client: 'claude', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
    expect(mcpClientsSchema.safeParse({ clients: [{ ...entry, ...groupsOff, reply: true }], updatedAt: null, catalog: [] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ ...entry, ...groupsOff }], updatedAt: null, catalog: [] }).success).toBe(false);
  });

  it('takes reply per client in the request, left out when unchanged, but only as a boolean', () => {
    const entry = { client: 'claude', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [entry] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ ...entry, reply: true }] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ ...entry, reply: 'yes' }] }).success).toBe(false);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ ...entry, reply: null }] }).success).toBe(false);
  });

  it('records the events with their payloads', () => {
    expect(installationEventSchemas['installation.mcp-actions-delegation-configured'].safeParse({ productAdminsMayConfigure: true }).success).toBe(true);
    expect(installationEventSchemas['installation.mcp-reply-limit-configured'].safeParse({ perHour: 20 }).success).toBe(true);
    expect(installationEventSchemas['installation.mcp-reply-limit-configured'].safeParse({ perHour: 500 }).success).toBe(false);
    expect(productsEventSchemas['products.mcp-actions-configured'].safeParse({ productId: '00000000-0000-7000-8000-0000000000b1', reply: true }).success).toBe(true);
  });

  it('refuses extra keys and a non-boolean flag in the delegation payload', () => {
    const schema = installationEventSchemas['installation.mcp-actions-delegation-configured'];
    expect(schema.safeParse({ productAdminsMayConfigure: true, extra: 1 }).success).toBe(false);
    expect(schema.safeParse({ productAdminsMayConfigure: 'yes' }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('refuses extra keys and a non-whole or missing value in the reply-limit payload', () => {
    const schema = installationEventSchemas['installation.mcp-reply-limit-configured'];
    expect(schema.safeParse({ perHour: 20, extra: 1 }).success).toBe(false);
    expect(schema.safeParse({ perHour: '20' }).success).toBe(false);
    expect(schema.safeParse({ perHour: 2.5 }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('says the four groups of ADR-0156 §8 for a product: the response refuses a switch that leaves one out', () => {
    expect(productMcpActionsSchema.safeParse({ reply: true, editTicket: true, internalNote: false, escalate: true, linearIssue: false, mayConfigure: false }).success).toBe(true);
    expect(productMcpActionsSchema.safeParse({ reply: false, editTicket: false, mayConfigure: true }).success).toBe(false);
  });

  it('takes the four groups of a product in the request, left out as off, but only as booleans (ADR-0156 §8)', () => {
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: true, ...groupsOff }).success).toBe(true);
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: false, editTicket: true }).success).toBe(true);
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: false, editTicket: 'yes' }).success).toBe(false);
    expect(configureProductMcpActionsRequestSchema.safeParse({ reply: false, editTicket: null }).success).toBe(false);
    expect(configureProductMcpActionsRequestSchema.safeParse({ editTicket: true }).success).toBe(false);
  });

  it('says the four groups for every client it lists, and takes them per client as optional booleans (ADR-0156 §8)', () => {
    const entry = { client: 'claude', conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false, reply: false };
    expect(mcpClientsSchema.safeParse({ clients: [{ ...entry, ...groupsOff }], updatedAt: null, catalog: [] }).success).toBe(true);
    expect(mcpClientsSchema.safeParse({ clients: [{ ...entry, editTicket: true }], updatedAt: null, catalog: [] }).success).toBe(false);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [entry] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ ...entry, editTicket: true, internalNote: true, escalate: true, linearIssue: true }] }).success).toBe(true);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ ...entry, escalate: 'yes' }] }).success).toBe(false);
    expect(configureMcpClientsRequestSchema.safeParse({ clients: [{ ...entry, linearIssue: null }] }).success).toBe(false);
  });

  it('carries the five switches in the product event, the four of ADR-0156 optional for an event of before it', () => {
    const schema = productsEventSchemas['products.mcp-actions-configured'];
    const productId = '00000000-0000-7000-8000-0000000000b1';
    expect(schema.safeParse({ productId, reply: true, ...groupsOff }).success).toBe(true);
    expect(schema.safeParse({ productId, reply: true }).success).toBe(true);
    expect(schema.safeParse({ productId, reply: true, editTicket: 'yes' }).success).toBe(false);
    expect(schema.safeParse({ productId, reply: true, other: true }).success).toBe(false);
  });

  it('defaults the action limit to 60 and takes a whole number from 1 to 500 (ADR-0156 §10)', () => {
    expect(DEFAULT_MCP_ACTION_LIMIT_PER_HOUR).toBe(60);
    expect(mcpActionLimitSchema.safeParse({ perHour: 60, updatedAt: null }).success).toBe(true);
    for (const perHour of [1, 60, 500]) expect(configureMcpActionLimitRequestSchema.safeParse({ perHour }).success).toBe(true);
    for (const perHour of [0, 501, -1, 2.5, '60', null]) expect(configureMcpActionLimitRequestSchema.safeParse({ perHour }).success).toBe(false);
    expect(configureMcpActionLimitRequestSchema.safeParse({ perHour: 60, other: true }).success).toBe(false);
  });

  it('records the action limit event with a whole number in range and nothing else', () => {
    const schema = installationEventSchemas['installation.mcp-action-limit-configured'];
    expect(schema.safeParse({ perHour: 60 }).success).toBe(true);
    expect(schema.safeParse({ perHour: 501 }).success).toBe(false);
    expect(schema.safeParse({ perHour: 60, extra: 1 }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });
});
