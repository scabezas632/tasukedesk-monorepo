import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryMcpAttachmentDownloadLinkStore } from '../../../../test/in-memory/in-memory-mcp-attachment-download-links.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { MCP_DOWNLOAD_LINK_TTL_SECONDS } from '../../domain/mcp-attachment-delivery.js';
import { CryptoMcpDownloadTokens } from '../../infrastructure/download/crypto-mcp-download-tokens.js';
import { IssueMcpAttachmentDownloadLink } from '../issue-mcp-attachment-download-link.js';

const TICKET = '00000000-0000-7000-8000-0000000000b1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const actor: AgentActorRef & { viaMcpClient: 'claude' } = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [], viaMcpClient: 'claude' };

function world() {
  const clock = new FakeClock();
  const links = new InMemoryMcpAttachmentDownloadLinkStore();
  const tokens = new CryptoMcpDownloadTokens();
  return { clock, links, tokens, issue: new IssueMcpAttachmentDownloadLink({ links, tokens, clock }) };
}

describe('IssueMcpAttachmentDownloadLink (ADR-0157 §5)', () => {
  it('answers an absolute URL under the origin of the organization and the moment it expires, five minutes on', async () => {
    const w = world();
    const issued = await w.issue.execute({ actor, ticketId: TICKET, attachmentId: FILE, origin: 'https://acme.desk.example.com' });
    expect(issued.url).toMatch(/^https:\/\/acme\.desk\.example\.com\/v1\/mcp\/attachment-downloads\/tsd_[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(issued.expiresAt).toEqual(new Date(w.clock.now().getTime() + MCP_DOWNLOAD_LINK_TTL_SECONDS * 1000));
    expect(MCP_DOWNLOAD_LINK_TTL_SECONDS).toBe(300);
  });

  it('keeps the link of the agent, the client, the ticket and the file, found by the hash of the token and alive until it expires', async () => {
    const w = world();
    const issued = await w.issue.execute({ actor, ticketId: TICKET, attachmentId: FILE, origin: 'https://desk.example.com' });
    const token = issued.url.slice(issued.url.lastIndexOf('/') + 1);
    const parsed = w.tokens.parse(token);
    expect(parsed?.tenantId).toBe(TEST_TENANT_ID);
    const link = (await w.links.consume(parsed?.hash ?? '', w.clock.now())).unwrap();
    expect(link).toMatchObject({ tenantId: TEST_TENANT_ID, ticketId: TICKET, attachmentId: FILE, agentId: AGENT, mcpClient: 'claude', expiresAt: issued.expiresAt });
  });

  it('stores only a hash: the token is nowhere in what is kept', async () => {
    const w = world();
    const issued = await w.issue.execute({ actor, ticketId: TICKET, attachmentId: FILE, origin: 'https://desk.example.com' });
    const token = issued.url.slice(issued.url.lastIndexOf('/') + 1);
    expect(w.links.hashes()).toHaveLength(1);
    expect(w.links.hashes()[0]).not.toContain(token);
    expect(w.links.hashes()[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('draws a different link every time', async () => {
    const w = world();
    const first = await w.issue.execute({ actor, ticketId: TICKET, attachmentId: FILE, origin: 'https://desk.example.com' });
    const second = await w.issue.execute({ actor, ticketId: TICKET, attachmentId: FILE, origin: 'https://desk.example.com' });
    expect(first.url).not.toBe(second.url);
  });
});
