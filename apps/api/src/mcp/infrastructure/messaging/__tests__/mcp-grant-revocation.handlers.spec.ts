import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryMcpGrantRepository } from '../../../../../test/in-memory/in-memory-mcp-grant.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { MCP_GRANT_REVOKED, McpGrant } from '../../../domain/mcp-grant.js';
import { IdentityProviderGrantRevocation, McpClientsConfiguredGrantRevocation } from '../mcp-grant-revocation.handlers.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const BOB = '00000000-0000-7000-8000-0000000000b2';
const hash = (n: number): string => n.toString(16).padStart(64, '0');

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000e2',
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-11-08T12:00:00.000Z'),
  aggregateType: 'Test',
  aggregateId: '00000000-0000-7000-8000-0000000000e3',
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-00000000ad01' },
  correlationId: 'corr-1',
  causationId: 'cause-1',
  payload,
});

describe('the MCP grant revocation consumers (ADR-0103 §6, ADR-0046 §12)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-08T12:00:00.000Z')), new FakeIdGenerator());
  let grants: InMemoryMcpGrantRepository;

  beforeEach(async () => {
    grants = new InMemoryMcpGrantRepository();
    for (const [agentId, provider, n] of [[ADA, 'acme-entra', 1], [BOB, 'google', 2]] as const) {
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(await grants.save(expectOk(McpGrant.issue({ agentId, mcpClient: 'claude', clientId: 'https://claude.ai/oauth/claude-code-client-metadata', provider, subject: `s-${n}`, scopes: ['mcp:tickets'], tokenHash: hash(n) }, ctx))));
    }
    grants.outbox.length = 0;
  });

  it('are stable consumers of exactly their events (the names are part of the inbox key)', () => {
    const clients = new McpClientsConfiguredGrantRevocation(grants, contexts);
    const providers = new IdentityProviderGrantRevocation(grants, contexts);
    expect([clients.consumer, clients.eventTypes]).toEqual(['mcp-grants-client-disabled', ['installation.mcp-clients-configured']]);
    expect([providers.consumer, providers.eventTypes]).toEqual(['mcp-grants-provider-disabled', ['identity.identity-provider-disabled', 'identity.identity-provider-deleted']]);
  });

  it('revokes the grants of claude when the organization disables it, keeping the correlation; a redelivery revokes nothing more', async () => {
    const handler = new McpClientsConfiguredGrantRevocation(grants, contexts);
    await handler.handle(envelope('installation.mcp-clients-configured', { clients: [{ client: 'slackbot' }] }));
    expect(grants.snapshots().map((grant) => grant.revokedReason)).toEqual(['CLIENT_DISABLED', 'CLIENT_DISABLED']);
    expect(grants.outbox.map((event) => [event.type, event.correlationId, event.causationId])).toEqual([
      [MCP_GRANT_REVOKED, 'corr-1', '00000000-0000-7000-8000-0000000000e2'],
      [MCP_GRANT_REVOKED, 'corr-1', '00000000-0000-7000-8000-0000000000e2'],
    ]);
    await handler.handle(envelope('installation.mcp-clients-configured', { clients: [] }));
    expect(grants.outbox).toHaveLength(2);
  });

  it.each([
    ['chatgpt', 'https://chatgpt.com/oauth/client.json'],
    ['cursor', 'tasuke-cursor'],
    ['gemini', 'tasuke-gemini-cli'],
  ] as const)('ADR-0132 §1: revokes the grants of %s when the organization disables it, and only its own, keeping the claude ones while claude stays enabled', async (mcpClient, clientId) => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const other = expectOk(McpGrant.issue({ agentId: ADA, mcpClient, clientId, provider: 'acme-entra', subject: 's-9', scopes: ['mcp:tickets'], tokenHash: hash(9) }, ctx));
    expectOk(await grants.save(other));
    grants.outbox.length = 0;
    const handler = new McpClientsConfiguredGrantRevocation(grants, contexts);

    await handler.handle(envelope('installation.mcp-clients-configured', { clients: [{ client: 'claude' }] }));

    expect(grants.snapshots().map((grant) => [grant.mcpClient, grant.revokedReason])).toEqual([['claude', null], ['claude', null], [mcpClient, 'CLIENT_DISABLED']]);
    expect(grants.outbox.map((event) => [event.type, event.payload])).toEqual([[MCP_GRANT_REVOKED, expect.objectContaining({ client: mcpClient, reason: 'CLIENT_DISABLED' })]]);

    await handler.handle(envelope('installation.mcp-clients-configured', { clients: [{ client: mcpClient }, { client: 'claude' }] }));
    expect(grants.outbox).toHaveLength(1);
  });

  it('keeps the grants while claude stays enabled', async () => {
    await new McpClientsConfiguredGrantRevocation(grants, contexts).handle(envelope('installation.mcp-clients-configured', { clients: [{ client: 'claude' }] }));
    expect(grants.snapshots().every((grant) => grant.revokedAt === null)).toBe(true);
  });

  it.each(['identity.identity-provider-disabled', 'identity.identity-provider-deleted'])('revokes the grants authorized with the provider of %s, and only those; idempotent', async (type) => {
    const handler = new IdentityProviderGrantRevocation(grants, contexts);
    const event = envelope(type, { providerId: '00000000-0000-7000-8000-0000000000f1', slug: 'google' });
    await handler.handle(event);
    await handler.handle(event);
    expect(grants.snapshots().map((grant) => [grant.agentId, grant.revokedReason])).toEqual([[ADA, null], [BOB, 'PROVIDER_DISABLED']]);
    expect(grants.outbox).toHaveLength(1);
  });

  it('fails for good on a payload that breaks its contract', async () => {
    await expect(new IdentityProviderGrantRevocation(grants, contexts).handle(envelope('identity.identity-provider-disabled', { slug: 'Bad Slug' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(new McpClientsConfiguredGrantRevocation(grants, contexts).handle(envelope('installation.mcp-clients-configured', { clients: 'all' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
