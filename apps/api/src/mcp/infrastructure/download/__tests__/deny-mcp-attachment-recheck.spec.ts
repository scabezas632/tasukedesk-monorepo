import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DenyMcpAttachmentRecheck } from '../deny-mcp-attachment-recheck.js';

describe('DenyMcpAttachmentRecheck', () => {
  it('fails closed: no link is served until the tool decides', async () => {
    const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: true, memberships: [], teamIds: [] } as const;
    expect(await new DenyMcpAttachmentRecheck().allows({ actor, client: 'claude', ticketId: 't', attachmentId: 'f' })).toBe(false);
  });
});
