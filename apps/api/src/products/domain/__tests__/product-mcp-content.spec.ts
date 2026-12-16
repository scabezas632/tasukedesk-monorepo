import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { NO_MCP_CONTENT } from '../../../shared/kernel/mcp-content.js';
import { Product } from '../product.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

describe('the MCP content a product lets out (ADR-0104 §7)', () => {
  it('is off, kind by kind, for a new product', () => {
    expect(product().mcpContent).toEqual(NO_MCP_CONTENT);
    expect(product().toSnapshot().mcpContent).toEqual(NO_MCP_CONTENT);
  });

  it('turns each kind on and off on its own, recording the flags as they are after each change', () => {
    const p = product();
    p.configureMcpContent({ ...NO_MCP_CONTENT, internalNotes: true }, ctx);
    expect(p.mcpContent).toEqual({ ...NO_MCP_CONTENT, internalNotes: true });
    p.configureMcpContent({ ...NO_MCP_CONTENT, conversation: true, ticketData: true }, ctx);
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      ['products.mcp-content-configured', { productId: p.id, conversation: false, internalNotes: true, escalationDialogue: false, ticketData: false, attachments: false }],
      ['products.mcp-content-configured', { productId: p.id, conversation: true, internalNotes: false, escalationDialogue: false, ticketData: true, attachments: false }],
    ]);
  });

  it('turns attachments on and off on its own, as the fifth kind (ADR-0157 §1), and a stored product without it reads it as off', () => {
    const p = product();
    p.configureMcpContent({ ...NO_MCP_CONTENT, attachments: true }, ctx);
    expect(p.mcpContent).toEqual({ ...NO_MCP_CONTENT, attachments: true });
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.mcp-content-configured', { productId: p.id, conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: true }]]);
    const snapshot: Parameters<typeof Product.fromSnapshot>[0] = { ...p.toSnapshot(), mcpContent: { conversation: true, internalNotes: true } as never };
    expect(Product.fromSnapshot(snapshot).mcpContent).toEqual({ ...NO_MCP_CONTENT, conversation: true, internalNotes: true });
  });

  it('changes nothing and records nothing when the flags are the same', () => {
    const p = product();
    p.configureMcpContent(NO_MCP_CONTENT, ctx);
    expect(p.peekEvents()).toEqual([]);
    p.configureMcpContent({ ...NO_MCP_CONTENT, escalationDialogue: true }, ctx);
    p.acknowledgeEvents(p.peekEvents());
    p.configureMcpContent({ ...NO_MCP_CONTENT, escalationDialogue: true }, ctx);
    expect(p.peekEvents()).toEqual([]);
  });

  it('survives a round trip through its snapshot, and reads a product stored before ADR-0104 as off', () => {
    const p = product();
    p.configureMcpContent({ ...NO_MCP_CONTENT, conversation: true }, ctx);
    expect(Product.fromSnapshot(p.toSnapshot()).mcpContent).toEqual({ ...NO_MCP_CONTENT, conversation: true });
    const before: Parameters<typeof Product.fromSnapshot>[0] = p.toSnapshot();
    delete (before as { mcpContent?: unknown }).mcpContent;
    expect(Product.fromSnapshot(before).mcpContent).toEqual(NO_MCP_CONTENT);
  });
});
