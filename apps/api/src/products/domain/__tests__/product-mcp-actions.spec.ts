import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { NO_MCP_ACTIONS, mcpActionsOf } from '../../../shared/kernel/mcp-actions.js';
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

describe('the MCP actions a product lets out (ADR-0153 §5)', () => {
  it('is off for a new product', () => {
    expect(product().mcpActions).toEqual(NO_MCP_ACTIONS);
    expect(product().toSnapshot().mcpActions).toEqual(NO_MCP_ACTIONS);
  });

  it('turns reply on and off, recording the switch as it is after each change, and leaves the MCP content alone', () => {
    const p = product();
    p.configureMcpActions(mcpActionsOf({ reply: true }), ctx);
    expect(p.mcpActions).toEqual({ ...NO_MCP_ACTIONS, reply: true });
    expect(p.mcpContent).toEqual(NO_MCP_CONTENT);
    p.configureMcpActions(mcpActionsOf({ reply: false }), ctx);
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      ['products.mcp-actions-configured', { productId: p.id, ...NO_MCP_ACTIONS, reply: true }],
      ['products.mcp-actions-configured', { productId: p.id, ...NO_MCP_ACTIONS, reply: false }],
    ]);
  });

  it('changes nothing and records nothing when the switch is the same', () => {
    const p = product();
    p.configureMcpActions(NO_MCP_ACTIONS, ctx);
    expect(p.peekEvents()).toEqual([]);
    p.configureMcpActions(mcpActionsOf({ reply: true }), ctx);
    p.acknowledgeEvents(p.peekEvents());
    p.configureMcpActions(mcpActionsOf({ reply: true }), ctx);
    expect(p.peekEvents()).toEqual([]);
  });

  it('survives a round trip through its snapshot, and reads a product stored before ADR-0153 as off', () => {
    const p = product();
    p.configureMcpActions(mcpActionsOf({ reply: true }), ctx);
    expect(Product.fromSnapshot(p.toSnapshot()).mcpActions).toEqual({ ...NO_MCP_ACTIONS, reply: true });
    const before: Parameters<typeof Product.fromSnapshot>[0] = p.toSnapshot();
    delete (before as { mcpActions?: unknown }).mcpActions;
    expect(Product.fromSnapshot(before).mcpActions).toEqual(NO_MCP_ACTIONS);
  });

  it('turns each group of ADR-0156 §8 on and off apart from reply and from the others, recording the five switches as they are after each change', () => {
    const p = product();
    p.configureMcpActions(mcpActionsOf({ editTicket: true }), ctx);
    expect(p.mcpActions).toEqual({ ...NO_MCP_ACTIONS, editTicket: true });
    p.configureMcpActions(mcpActionsOf({ editTicket: true, internalNote: true, escalate: true, linearIssue: true }), ctx);
    expect(p.mcpActions).toEqual({ reply: false, editTicket: true, internalNote: true, escalate: true, linearIssue: true });
    p.configureMcpActions(mcpActionsOf({ reply: true, escalate: true }), ctx);
    expect(p.peekEvents().map((e) => e.payload)).toEqual([
      { productId: p.id, ...NO_MCP_ACTIONS, editTicket: true },
      { productId: p.id, reply: false, editTicket: true, internalNote: true, escalate: true, linearIssue: true },
      { productId: p.id, reply: true, editTicket: false, internalNote: false, escalate: true, linearIssue: false },
    ]);
  });

  it('records a change of one group even when reply stays as it was, and nothing for the same five switches', () => {
    const p = product();
    p.configureMcpActions(mcpActionsOf({ reply: true }), ctx);
    p.acknowledgeEvents(p.peekEvents());
    p.configureMcpActions(mcpActionsOf({ reply: true }), ctx);
    expect(p.peekEvents()).toEqual([]);
    p.configureMcpActions(mcpActionsOf({ reply: true, linearIssue: true }), ctx);
    expect(p.peekEvents()).toHaveLength(1);
  });

  it('round-trips the four groups through its snapshot and reads a snapshot of before ADR-0156, with only reply, as the groups off', () => {
    const p = product();
    p.configureMcpActions(mcpActionsOf({ editTicket: true, linearIssue: true }), ctx);
    expect(Product.fromSnapshot(p.toSnapshot()).mcpActions).toEqual({ reply: false, editTicket: true, internalNote: false, escalate: false, linearIssue: true });
    const before: Parameters<typeof Product.fromSnapshot>[0] = { ...p.toSnapshot(), mcpActions: { reply: true } };
    expect(Product.fromSnapshot(before).mcpActions).toEqual({ ...NO_MCP_ACTIONS, reply: true });
  });
});
