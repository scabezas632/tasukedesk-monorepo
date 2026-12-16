import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { McpAttachmentAccess, McpAttachmentAccessQuery } from '../../../application/mcp-attachment-access.js';
import { AccessMcpAttachmentRecheck } from '../access-mcp-attachment-recheck.js';

const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: true, memberships: [], teamIds: [], viaMcpClient: 'claude' } as const;

class FakeAccess implements Pick<McpAttachmentAccess, 'check'> {
  readonly asked: McpAttachmentAccessQuery[] = [];
  constructor(private readonly granted: boolean) {}
  check(query: McpAttachmentAccessQuery): ReturnType<McpAttachmentAccess['check']> {
    this.asked.push(query);
    return Promise.resolve(this.granted ? ({ ticketId: 't', productId: 'p', visibility: 'PUBLIC', file: {} } as never) : undefined);
  }
}

/** ADR-0157 §5: a link is re-checked with the keys of §2, as the agent and the client of the link, with no token. */
describe('AccessMcpAttachmentRecheck', () => {
  it('allows what the shared check grants, asking it as the agent and the client of the link and without scopes', async () => {
    const access = new FakeAccess(true);
    expect(await new AccessMcpAttachmentRecheck(access).allows({ actor, client: 'claude', ticketId: 't', attachmentId: 'f' })).toBe(true);
    expect(access.asked).toEqual([{ actor, client: 'claude', ticketId: 't', attachmentId: 'f' }]);
    expect(access.asked[0]).not.toHaveProperty('scopes');
  });

  it('denies what the shared check refuses', async () => {
    expect(await new AccessMcpAttachmentRecheck(new FakeAccess(false)).allows({ actor, client: 'claude', ticketId: 't', attachmentId: 'f' })).toBe(false);
  });

  it('denies when the check itself fails (fail closed)', async () => {
    const failing = { check: () => Promise.reject(new Error('store down')) };
    expect(await new AccessMcpAttachmentRecheck(failing).allows({ actor, client: 'claude', ticketId: 't', attachmentId: 'f' })).toBe(false);
  });
});
